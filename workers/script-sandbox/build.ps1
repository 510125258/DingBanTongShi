$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$repoRoot = Split-Path -Parent $root
$exe = Join-Path $PSScriptRoot 'target/release/dingbantongshi-script-sandbox.exe'
$target = Join-Path $repoRoot 'apps/desktop/src-tauri/runtime/script-sandbox'

cargo build --release --manifest-path (Join-Path $PSScriptRoot 'Cargo.toml')
if ($LASTEXITCODE -ne 0) {
    throw "script sandbox build failed with exit code $LASTEXITCODE"
}
New-Item -ItemType Directory -Force -Path $target | Out-Null
Copy-Item $exe (Join-Path $target 'dingbantongshi-script-sandbox.exe') -Force
Write-Host "script sandbox prepared: $target"
