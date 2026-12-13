param(
    [string]$JavaHome = $env:DINGBANTONGSHI_JAVA_HOME,
    [string]$SdkRoot = (Join-Path $env:LOCALAPPDATA 'Android/Sdk')
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$source = Join-Path $PSScriptRoot 'src'
$manifest = Join-Path $PSScriptRoot 'AndroidManifest.xml'
$assets = Join-Path $root 'assets'
$output = Join-Path $assets 'dingbantongshi-appcatalog.apk'
$build = Join-Path $PSScriptRoot 'build'

$tools = Get-ChildItem (Join-Path $SdkRoot 'build-tools') -Directory |
    Sort-Object { [version]$_.Name } -Descending |
    Select-Object -First 1
$platform = Get-ChildItem (Join-Path $SdkRoot 'platforms') -Directory |
    Sort-Object Name -Descending |
    Select-Object -First 1
$androidJar = Join-Path $platform.FullName 'android.jar'
$debugKeystore = Join-Path $env:USERPROFILE '.android/debug.keystore'
if (-not $JavaHome) {
    throw 'Set DINGBANTONGSHI_JAVA_HOME to a JDK 17 installation'
}

$env:JAVA_HOME = $JavaHome
$env:PATH = (Join-Path $JavaHome 'bin') + ';' + $env:PATH
New-Item -ItemType Directory -Force -Path $build, $assets | Out-Null
Remove-Item (Join-Path $build '*') -Recurse -Force -ErrorAction SilentlyContinue

$baseApk = Join-Path $build 'base.apk'
& (Join-Path $tools.FullName 'aapt2.exe') link -o $baseApk --manifest $manifest -I $androidJar
if ($LASTEXITCODE -ne 0) { throw 'aapt2 link failed' }

$classes = Join-Path $build 'classes'
New-Item -ItemType Directory -Force -Path $classes | Out-Null
$sources = Get-ChildItem -Path $source -Filter *.java -Recurse | ForEach-Object { $_.FullName }
& (Join-Path $JavaHome 'bin/javac.exe') -source 8 -target 8 -classpath $androidJar -d $classes $sources
if ($LASTEXITCODE -ne 0) { throw 'javac failed' }

$dex = Join-Path $build 'dex'
New-Item -ItemType Directory -Force -Path $dex | Out-Null
$classFiles = Get-ChildItem -Path $classes -Filter *.class -Recurse | ForEach-Object { $_.FullName }
& cmd /c "`"$(Join-Path $tools.FullName 'd8.bat')`" --lib `"$androidJar`" --output `"$dex`" $($classFiles -join ' ')"
if ($LASTEXITCODE -ne 0) { throw 'd8 failed' }

Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [System.IO.Compression.ZipFile]::Open($baseApk, 'Update')
[System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
    $archive,
    (Join-Path $dex 'classes.dex'),
    'classes.dex'
) | Out-Null
$archive.Dispose()

$aligned = Join-Path $build 'aligned.apk'
& (Join-Path $tools.FullName 'zipalign.exe') -f 4 $baseApk $aligned
if ($LASTEXITCODE -ne 0) { throw 'zipalign failed' }

& cmd /c "`"$(Join-Path $tools.FullName 'apksigner.bat')`" sign --ks `"$debugKeystore`" --ks-pass pass:android --key-pass pass:android --out `"$output`" `"$aligned`""
if ($LASTEXITCODE -ne 0) { throw 'apksigner failed' }

Write-Host "Built $output"
