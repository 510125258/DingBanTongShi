param(
    [switch]$UseCachedNsis
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$tauriRoot = Join-Path $repoRoot 'apps/desktop/src-tauri'
$config = Get-Content (Join-Path $tauriRoot 'tauri.conf.json') -Raw | ConvertFrom-Json
$version = $config.version
$installerName = "DingBanTongShi_${version}_x64-setup.exe"
$bundleDir = Join-Path $tauriRoot 'target/release/bundle/nsis'
$output = Join-Path $bundleDir $installerName

if (-not $UseCachedNsis) {
    Push-Location (Join-Path $repoRoot 'apps/desktop')
    try {
        pnpm exec tauri build --bundles nsis --ci
        if ($LASTEXITCODE -eq 0) {
            Write-Output "installer built by tauri: $bundleDir"
            exit 0
        }
    }
    finally {
        Pop-Location
    }
    Write-Warning 'Tauri bundling failed (usually the NSIS plugin download). Falling back to cached NSIS.'
}

$nsisDir = Join-Path $tauriRoot 'target/release/nsis/x64'
$template = Join-Path $nsisDir 'installer.nsi'
if (-not (Test-Path $template)) {
    throw "NSIS template not found: $template. Run tauri build once to generate it."
}

$makensis = Join-Path $env:LOCALAPPDATA 'tauri/NSIS/makensis.exe'
if (-not (Test-Path $makensis)) {
    $makensis = Join-Path $env:LOCALAPPDATA 'tauri/NSIS-3.13/makensis.exe'
}
if (-not (Test-Path $makensis)) {
    throw 'makensis.exe not found in the Tauri NSIS cache.'
}

$pluginDir = Join-Path $env:LOCALAPPDATA 'tauri/NSIS-plugins/nsis_tauri_utils-0.6.1/Plugins/x86-unicode'
if (-not (Test-Path $pluginDir)) {
    throw "NSIS plugin cache not found: $pluginDir"
}

New-Item -ItemType Directory -Force -Path $bundleDir | Out-Null
$content = [System.IO.File]::ReadAllText($template)
$content = [regex]::Replace($content, '!define VERSION "[^"]*"', "!define VERSION `"$version`"")
$content = [regex]::Replace(
    $content,
    '!define VERSIONWITHBUILD "[^"]*"',
    '!define VERSIONWITHBUILD "1.0.0.0"'
)
$content = [regex]::Replace(
    $content,
    '!define OUTFILE "[^"]*"',
    "!define OUTFILE `"$output`""
)

$runtimeDir = Join-Path $tauriRoot 'runtime'
$runtimeBytes = 0
if (Test-Path $runtimeDir) {
    $runtimeBytes = (Get-ChildItem $runtimeDir -Recurse -File | Measure-Object -Property Length -Sum).Sum
    $estimatedSize = [math]::Max(1, [math]::Round(($runtimeBytes + (Get-Item (Join-Path $tauriRoot 'target/release/dingbantongshi-desktop.exe')).Length) / 1KB))
    $content = [regex]::Replace(
        $content,
        '!define ESTIMATEDSIZE "[^"]*"',
        "!define ESTIMATEDSIZE `"$estimatedSize`""
    )

    $resourceBlock = @"
  SetOutPath "`$INSTDIR\runtime"
  File /r "$runtimeDir\*.*"
  SetOutPath "`$INSTDIR"

"@
    $content = $content.Replace('  ; Copy external binaries', $resourceBlock + '  ; Copy external binaries')
    $content = $content.Replace(
        '  ; Delete external binaries',
        "  RMDir /r `"`$INSTDIR\runtime`"`r`n`r`n  ; Delete external binaries"
    )
}

$tempScript = Join-Path $nsisDir "installer-pilot-$version.nsi"
[System.IO.File]::WriteAllText($tempScript, $content, [System.Text.UTF8Encoding]::new($false))

try {
    & $makensis "/DADDITIONALPLUGINSPATH=$pluginDir" $tempScript
    if ($LASTEXITCODE -ne 0) {
        throw "makensis failed with exit code $LASTEXITCODE"
    }
}
finally {
    Remove-Item $tempScript -Force -ErrorAction SilentlyContinue
}
if (-not (Test-Path $output)) {
    throw "installer not found after makensis: $output"
}

$item = Get-Item $output
Write-Output "installer: $($item.FullName)"
Write-Output "size: $([math]::Round($item.Length / 1MB, 1)) MB"
Write-Output "sha256: $((Get-FileHash -Algorithm SHA256 $item.FullName).Hash)"
