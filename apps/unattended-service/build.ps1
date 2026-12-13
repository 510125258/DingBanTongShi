$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$runtime = Join-Path $repoRoot 'apps/desktop/src-tauri/runtime'

Write-Host 'Building DingBanTongShi unattended service...'
cargo build --release --manifest-path (Join-Path $PSScriptRoot 'Cargo.toml')
if ($LASTEXITCODE -ne 0) {
    throw "cargo build failed with exit code $LASTEXITCODE"
}

$serviceTarget = Join-Path $runtime 'service'
$agentTarget = Join-Path $runtime 'unattended-agent'
New-Item -ItemType Directory -Force -Path $serviceTarget, $agentTarget | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'target/release/dingbantongshi-unattended-service.exe') $serviceTarget -Force
Copy-Item (Join-Path $repoRoot 'workers/unattended-agent/agent.mjs') $agentTarget -Force
Copy-Item (Join-Path $repoRoot 'packages/local-scheduler/dist/index.js') (Join-Path $agentTarget 'local-scheduler.js') -Force

Write-Host "Unattended service prepared: $serviceTarget"
