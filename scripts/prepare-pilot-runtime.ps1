param(
    [switch]$IncludeOcr,
    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $repoRoot 'apps/desktop/src-tauri/runtime'
$workers = Join-Path $runtime 'workers'
$venvPyInstaller = Join-Path $repoRoot '.venv/Scripts/pyinstaller.exe'

if (-not $SkipBuild) {
    Push-Location $repoRoot
    try {
        pnpm build
        if ($LASTEXITCODE -ne 0) {
            throw "pnpm build failed with exit code $LASTEXITCODE"
        }
    }
    finally {
        Pop-Location
    }
}

New-Item -ItemType Directory -Force -Path $runtime, $workers | Out-Null
Remove-Item (Join-Path $runtime 'node') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $workers -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force -Path (Join-Path $runtime 'node'), $workers | Out-Null

$node = (Get-Command node -ErrorAction Stop).Source
Copy-Item $node (Join-Path $runtime 'node/node.exe') -Force

$browserOut = Join-Path $workers 'browser-worker'
$browserStaging = Join-Path $repoRoot 'dist/browser-worker-pilot'
Remove-Item $browserStaging -Recurse -Force -ErrorAction SilentlyContinue
Write-Host 'Deploying browser worker...'
Push-Location $repoRoot
try {
    pnpm --config.node-linker=hoisted --filter @dingbantongshi/browser-worker deploy --prod --legacy $browserStaging
    if ($LASTEXITCODE -ne 0) {
        throw "pnpm deploy failed with exit code $LASTEXITCODE"
    }
}
finally {
    Pop-Location
}
Remove-Item (Join-Path $browserStaging 'test') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $browserStaging 'src') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $browserOut -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item $browserStaging $browserOut -Recurse -Force

$mobileOut = Join-Path $workers 'mobile-worker'
$mobileStaging = Join-Path $repoRoot 'dist/mobile-worker-pilot'
Remove-Item $mobileStaging -Recurse -Force -ErrorAction SilentlyContinue
Write-Host 'Deploying mobile worker...'
Push-Location $repoRoot
try {
    pnpm --config.node-linker=hoisted --filter @dingbantongshi/mobile-worker deploy --prod --legacy $mobileStaging
    if ($LASTEXITCODE -ne 0) {
        throw "mobile worker deploy failed with exit code $LASTEXITCODE"
    }
}
finally {
    Pop-Location
}
Remove-Item (Join-Path $mobileStaging 'test') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $mobileStaging 'src') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $mobileOut -Recurse -Force -ErrorAction SilentlyContinue
Copy-Item $mobileStaging $mobileOut -Recurse -Force

function Copy-PyInstallerExe {
    param([string]$Worker, [string]$ExeName)
    Write-Host "Building $Worker sidecar..."
    & (Join-Path $repoRoot "workers/$Worker/build-server.ps1")
    if ($LASTEXITCODE -ne 0) {
        throw "$Worker build failed with exit code $LASTEXITCODE"
    }
    $target = Join-Path $workers $Worker
    New-Item -ItemType Directory -Force -Path $target | Out-Null
    Copy-Item (Join-Path $repoRoot "workers/$Worker/dist/$ExeName") $target -Force
}

Copy-PyInstallerExe -Worker 'data-worker' -ExeName 'dingbantongshi-data-worker.exe'
Copy-PyInstallerExe -Worker 'desktop-worker' -ExeName 'dingbantongshi-desktop-worker.exe'

if ($IncludeOcr) {
    Write-Host 'Building OCR sidecar (large)...'
    & (Join-Path $repoRoot 'workers/ocr-worker/build-server.ps1')
    if ($LASTEXITCODE -ne 0) {
        throw "OCR build failed with exit code $LASTEXITCODE"
    }
    $ocrTarget = Join-Path $workers 'ocr-worker'
    New-Item -ItemType Directory -Force -Path $ocrTarget | Out-Null
    Copy-Item (Join-Path $repoRoot 'workers/ocr-worker/dist/dingbantongshi-ocr-worker/*') $ocrTarget -Recurse -Force
}

Write-Host 'Building Windows script sandbox...'
& (Join-Path $repoRoot 'workers/script-sandbox/build.ps1')
if ($LASTEXITCODE -ne 0) {
    throw "script sandbox build failed with exit code $LASTEXITCODE"
}

Write-Host 'Building unattended Windows service...'
& (Join-Path $repoRoot 'apps/unattended-service/build.ps1')
if ($LASTEXITCODE -ne 0) {
    throw "unattended service build failed with exit code $LASTEXITCODE"
}

$config = Get-Content (Join-Path $repoRoot 'apps/desktop/src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json
$manifest = [ordered]@{
    version = $config.version
    builtAt = (Get-Date).ToUniversalTime().ToString('o')
    node = (Split-Path $node -Leaf)
    browserChannel = 'msedge'
    service = 'service/dingbantongshi-unattended-service.exe'
    unattendedAgent = 'unattended-agent/agent.mjs'
    workers = @(
        'browser-worker',
        'data-worker',
        'desktop-worker'
    ) + $(if ($IncludeOcr) { @('ocr-worker') } else { @() })
}
$manifest | ConvertTo-Json | Set-Content (Join-Path $runtime 'manifest.json') -Encoding UTF8

Write-Host "Pilot runtime prepared: $runtime"
Write-Host "Includes OCR: $IncludeOcr"
