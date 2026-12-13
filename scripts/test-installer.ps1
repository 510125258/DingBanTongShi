param(
    [string]$Installer,
    [string]$PreviousInstaller,
    [string]$InstallDir = (Join-Path $env:TEMP 'dingbantongshi-installer-lifecycle-test'),
    [int]$StartupWaitSeconds = 20
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$reports = @()

function Assert-True {
    param([bool]$Condition, [string]$Message)
    if (-not $Condition) {
        throw "assertion failed: $Message"
    }
}

if (-not $Installer) {
    $Installer = Get-ChildItem (Join-Path $repoRoot 'apps/desktop/src-tauri/target/release/bundle/nsis') -Filter 'DingBanTongShi_*-setup.exe' |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1 -ExpandProperty FullName
}
if (-not $PreviousInstaller) {
    $PreviousInstaller = Get-ChildItem (Join-Path $repoRoot 'apps/desktop/src-tauri/target/release/bundle/nsis') -Filter 'DingBanTongShi_0.0.0_x64-setup.exe' |
        Select-Object -First 1 -ExpandProperty FullName
}

Assert-True (Test-Path $Installer) "installer exists: $Installer"
$current = (Resolve-Path $Installer).Path
$previous = if ($PreviousInstaller -and (Test-Path $PreviousInstaller)) { (Resolve-Path $PreviousInstaller).Path } else { $null }

Remove-Item $InstallDir -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $InstallDir -Recurse -Force -ErrorAction SilentlyContinue

function Install-Package {
    param([string]$Package, [string]$ExpectedVersion)
    $process = Start-Process -FilePath $Package -ArgumentList '/S', "/D=$InstallDir" -PassThru
    $deadline = (Get-Date).AddSeconds(180)
    while ((Get-Date) -lt $deadline) {
        $exe = Join-Path $InstallDir 'dingbantongshi-desktop.exe'
        if (Test-Path $exe) {
            $version = (Get-Item $exe).VersionInfo.ProductVersion
            if ($version -like $ExpectedVersion) {
                if ($ExpectedVersion -notlike '1.0.0*') {
                    return $version
                }
                $runtimeReady =
                    (Test-Path (Join-Path $InstallDir 'runtime/node/node.exe')) -and
                    (Test-Path (Join-Path $InstallDir 'runtime/workers/browser-worker/bin/run-workflow.mjs')) -and
                    (Test-Path (Join-Path $InstallDir 'runtime/workers/data-worker/dingbantongshi-data-worker.exe')) -and
                    (Test-Path (Join-Path $InstallDir 'runtime/workers/desktop-worker/dingbantongshi-desktop-worker.exe')) -and
                    (Test-Path (Join-Path $InstallDir 'runtime/workers/ocr-worker/dingbantongshi-ocr-worker.exe')) -and
                    (Test-Path (Join-Path $InstallDir 'runtime/service/dingbantongshi-unattended-service.exe')) -and
                    (Test-Path (Join-Path $InstallDir 'runtime/unattended-agent/agent.mjs'))
                if ($runtimeReady) {
                    for ($wait = 0; $wait -lt 60; $wait++) {
                        if ($process.HasExited) {
                            break
                        }
                        Start-Sleep -Milliseconds 500
                    }
                    return $version
                }
            }
        }
        if ($process.HasExited -and $process.ExitCode -ne 0) {
            throw "installer exited with $($process.ExitCode) for $Package"
        }
        Start-Sleep -Milliseconds 500
    }
    throw "installed version did not become $ExpectedVersion for $Package"
}

function Uninstall-Package {
    $uninstaller = Join-Path $InstallDir 'uninstall.exe'
    if (Test-Path $uninstaller) {
        Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait
        Start-Sleep -Milliseconds 800
    }
    Assert-True (-not (Test-Path $InstallDir)) "install dir removed"
}

try {
    if ($previous) {
        Write-Host "1. Installing previous version: $previous"
        $oldVersion = Install-Package $previous '0.0.0*'
        $reports += "previous installed: $oldVersion"
        Write-Host "2. Upgrading with: $current"
        $version = Install-Package $current '1.0.0*'
    }
    else {
        Write-Host "1. Installing: $current"
        $version = Install-Package $current '1.0.0*'
    }

    Assert-True ($version -like '1.0.0*') "new version installed: $version"
    Assert-True (Test-Path (Join-Path $InstallDir 'runtime/node/node.exe')) 'bundled node exists'
    Assert-True (Test-Path (Join-Path $InstallDir 'runtime/workers/browser-worker/bin/run-workflow.mjs')) 'browser worker exists'
    Assert-True (Test-Path (Join-Path $InstallDir 'runtime/workers/data-worker/dingbantongshi-data-worker.exe')) 'data worker exists'
    Assert-True (Test-Path (Join-Path $InstallDir 'runtime/workers/desktop-worker/dingbantongshi-desktop-worker.exe')) 'desktop worker exists'
    Assert-True (Test-Path (Join-Path $InstallDir 'runtime/workers/ocr-worker/dingbantongshi-ocr-worker.exe')) 'ocr worker exists'
    Assert-True (Test-Path (Join-Path $InstallDir 'runtime/service/dingbantongshi-unattended-service.exe')) 'unattended service exists'
    Assert-True (Test-Path (Join-Path $InstallDir 'runtime/unattended-agent/agent.mjs')) 'unattended agent exists'
    $reports += "upgrade installed: $version"

    $signature = Get-AuthenticodeSignature -FilePath $current
    $reports += "signature: $($signature.Status) / $($signature.SignerCertificate.Subject)"

    Write-Host '3. Running packaged demo (Tauri runtime)'
    $log = Join-Path $env:LOCALAPPDATA 'com.dingbantongshi.desktop/logs/dingbantongshi.log'
    Remove-Item $log -Force -ErrorAction SilentlyContinue
    $env:DINGBANTONGSHI_M7_RUN_DEMO = '1'
    $process = Start-Process -FilePath (Join-Path $InstallDir 'dingbantongshi-desktop.exe') -PassThru
    try {
        Start-Sleep -Seconds $StartupWaitSeconds
    }
    finally {
        Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
        Remove-Item Env:\DINGBANTONGSHI_M7_RUN_DEMO -ErrorAction SilentlyContinue
    }

    Assert-True (Test-Path $log) 'client log exists'
    $content = Get-Content $log -Raw
    Assert-True ($content -match 'M7 packaged workflow demo ok') 'packaged demo ran'
    Assert-True ($content -match '"status": "success"') 'packaged demo succeeded'
    $reports += 'packaged workflow: success'

    Write-Host '4. Uninstalling'
    Uninstall-Package
    $reports += 'uninstall: success'
}
catch {
    $reports += "FAILED: $($_.Exception.Message)"
    Write-Host ($reports -join "`n")
    throw
}

Write-Host ''
Write-Host 'Installer lifecycle test passed:'
$reports | ForEach-Object { Write-Host "  - $_" }
