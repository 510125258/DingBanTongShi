param(
    [switch]$SkipBuild,
    [switch]$Sign
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$tauriRoot = Join-Path $repoRoot 'apps/desktop/src-tauri'
$bundleDir = Join-Path $tauriRoot 'target/release/bundle/nsis'
$websiteDownloads = Join-Path $repoRoot 'apps/website/static/downloads'
$releaseFile = Join-Path $repoRoot 'apps/website/release.json'
$config = Get-Content (Join-Path $tauriRoot 'tauri.conf.json') -Raw | ConvertFrom-Json
$version = $config.version

if (-not $SkipBuild) {
    Write-Host "Building DingBanTongShi $version NSIS installer..."
    Push-Location (Join-Path $repoRoot 'apps/desktop')
    try {
        pnpm exec tauri build --bundles nsis --ci
        if ($LASTEXITCODE -ne 0) {
            throw "tauri build failed with exit code $LASTEXITCODE"
        }
    }
    finally {
        Pop-Location
    }
}

$installer = Get-ChildItem $bundleDir -Filter '*.exe' |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

if (-not $installer) {
    throw "No NSIS installer found in $bundleDir"
}

if ($Sign) {
    & (Join-Path $PSScriptRoot 'sign-dev.ps1') -Installer $installer.FullName
    if ($LASTEXITCODE -ne 0) {
        throw "sign-dev.ps1 failed"
    }
}

$hash = (Get-FileHash -Algorithm SHA256 $installer.FullName).Hash
$sizeMb = [math]::Round($installer.Length / 1MB, 1)
$releaseDate = (Get-Date).ToString('yyyy-MM-dd')

New-Item -ItemType Directory -Force -Path $websiteDownloads | Out-Null
$target = Join-Path $websiteDownloads 'DingBanTongShi-setup.exe'
Copy-Item $installer.FullName $target -Force

$release = [ordered]@{
    version = $version
    releaseDate = $releaseDate
    installer = 'downloads/DingBanTongShi-setup.exe'
    size = "$sizeMb MB"
    sha256 = $hash
}
$release | ConvertTo-Json | Set-Content $releaseFile -Encoding UTF8

$env:DINGBANTONGSHI_VERSION = $version
$env:DINGBANTONGSHI_RELEASE_DATE = $releaseDate
$env:DINGBANTONGSHI_INSTALLER_SIZE = "$sizeMb MB"
$env:DINGBANTONGSHI_INSTALLER_SHA256 = $hash

Push-Location $repoRoot
try {
    pnpm --filter @dingbantongshi/website build
    if ($LASTEXITCODE -ne 0) {
        throw "website build failed"
    }
}
finally {
    Pop-Location
}

Write-Host "Release prepared:"
Write-Host "  installer: $target"
Write-Host "  version:   $version"
Write-Host "  size:      $sizeMb MB"
Write-Host "  sha256:    $hash"
Write-Host "  website:   apps/website/dist"
Write-Host "Next: sign with an OV/EV certificate before public distribution."
