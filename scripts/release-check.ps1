param(
    [switch]$SkipRust,
    [switch]$SkipAudit
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$results = @()

function Invoke-Check {
    param([string]$Name, [scriptblock]$Command)
    Write-Host "==> $Name"
    & $Command
    if ($LASTEXITCODE -ne 0) {
        $script:results += [pscustomobject]@{ Check = $Name; Status = 'FAIL' }
        throw "$Name failed with exit code $LASTEXITCODE"
    }
    $script:results += [pscustomobject]@{ Check = $Name; Status = 'PASS' }
}

Push-Location $repoRoot
try {
    Invoke-Check 'format' { pnpm format:check }
    Invoke-Check 'lint' { pnpm lint }
    Invoke-Check 'typecheck' { pnpm typecheck }
    Invoke-Check 'tests' { pnpm test }
    Invoke-Check 'build' { pnpm build }
    Invoke-Check 'browser e2e' { pnpm --filter @dingbantongshi/browser-worker test:e2e }
    Invoke-Check 'secret scan' { pnpm secretlint }
    if (-not $SkipAudit) {
        Invoke-Check 'dependency audit' { pnpm audit --audit-level high }
    }
    if (-not $SkipRust) {
        Invoke-Check 'rust tests' {
            cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --lib
        }
        Invoke-Check 'cargo check' {
            cargo check --manifest-path apps/desktop/src-tauri/Cargo.toml
        }
    }
}
finally {
    Pop-Location
}

Write-Host ''
Write-Host 'Release checks:'
$results | Format-Table -AutoSize
Write-Host 'All release checks passed. Still required: signed installer, clean VM, Lighthouse, real pilots.'
