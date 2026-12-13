param(
    [int]$Iterations = 10,
    [double]$IntervalSeconds = 1,
    [string]$RuntimeDir = 'apps/desktop/src-tauri/runtime',
    [string]$OutputDir = 'dist/soak'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$runtime = Join-Path $repoRoot $RuntimeDir
$node = Join-Path $runtime 'node/node.exe'
$worker = Join-Path $runtime 'workers/browser-worker'
$script = Join-Path $worker 'bin/run-workflow.mjs'
$workflow = Join-Path $worker 'examples/demo-workflow.json'

if (-not (Test-Path $node) -or -not (Test-Path $script)) {
    throw 'Pilot runtime not found. Run scripts/prepare-pilot-runtime.ps1 first.'
}

$outputPath = Join-Path $repoRoot $OutputDir
New-Item -ItemType Directory -Force -Path $outputPath | Out-Null

$env:DINGBANTONGSHI_BROWSER_CHANNEL = 'msedge'
$env:DINGBANTONGSHI_DATA_WORKER_EXE = Join-Path $runtime 'workers/data-worker/dingbantongshi-data-worker.exe'
$env:DINGBANTONGSHI_DESKTOP_WORKER_EXE = Join-Path $runtime 'workers/desktop-worker/dingbantongshi-desktop-worker.exe'
$env:DINGBANTONGSHI_OCR_WORKER_EXE = Join-Path $runtime 'workers/ocr-worker/dingbantongshi-ocr-worker.exe'

$results = @()
$failures = 0
for ($i = 1; $i -le $Iterations; $i++) {
    $started = Get-Date
    $previousEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $output = & $node $script $workflow 2>$null
    $exitCode = $LASTEXITCODE
    $ErrorActionPreference = $previousEap
    $duration = [math]::Round(((Get-Date) - $started).TotalMilliseconds)
    $status = 'failed'
    try {
        $parsed = ($output -join "`n") | ConvertFrom-Json
        $status = $parsed.status
    }
    catch {
        $status = 'parse-error'
    }
    if ($status -ne 'success') {
        $failures += 1
    }
    $results += [pscustomobject]@{
        iteration = $i
        status = $status
        exitCode = $exitCode
        durationMs = $duration
        at = (Get-Date).ToUniversalTime().ToString('o')
    }
    Write-Host "[$i/$Iterations] $status ${duration}ms"
    if ($i -lt $Iterations) {
        Start-Sleep -Seconds $IntervalSeconds
    }
}

$durations = $results | Select-Object -ExpandProperty durationMs
$summary = [ordered]@{
    startedAt = (Get-Date).ToUniversalTime().ToString('o')
    iterations = $Iterations
    successes = $Iterations - $failures
    failures = $failures
    successRate = if ($Iterations -gt 0) { [math]::Round(($Iterations - $failures) / $Iterations, 4) } else { 0 }
    avgDurationMs = [math]::Round(($durations | Measure-Object -Average).Average, 1)
    maxDurationMs = ($durations | Measure-Object -Maximum).Maximum
    results = $results
}
$file = Join-Path $outputPath ("soak-" + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.json')
$summary | ConvertTo-Json -Depth 5 | Set-Content $file -Encoding UTF8

Write-Host "Soak complete: $($summary.successes)/$($summary.iterations) success, avg $($summary.avgDurationMs) ms"
Write-Host "Report: $file"
if ($failures -gt 0) {
    exit 1
}
