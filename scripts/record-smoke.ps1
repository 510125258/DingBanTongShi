param(
    [string]$Url = 'https://example.com',
    [int]$WaitSeconds = 4
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node -ErrorAction Stop).Source
$recorder = Join-Path $repoRoot 'workers/browser-worker/bin/record.mjs'

if (-not (Test-Path $recorder)) {
    throw "recorder not found: $recorder"
}

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $node
$psi.Arguments = "`"$recorder`" `"$Url`""
$psi.WorkingDirectory = $repoRoot
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.UseShellExecute = $false
$psi.EnvironmentVariables['DINGBANTONGSHI_BROWSER_CHANNEL'] = 'msedge'

$process = [System.Diagnostics.Process]::Start($psi)
try {
    Start-Sleep -Seconds $WaitSeconds
    $process.StandardInput.WriteLine('')
    $process.StandardInput.Close()
    $stdout = $process.StandardOutput.ReadToEnd()
    $stderr = $process.StandardError.ReadToEnd()
    $process.WaitForExit()

    if ($process.ExitCode -ne 0) {
        throw "recorder failed ($($process.ExitCode)): $stderr"
    }
    $result = $stdout | ConvertFrom-Json
    if (-not $result.workflow -or $result.workflow.nodes.Count -eq 0) {
        throw 'recorder returned no workflow nodes'
    }

    Write-Host "Recorder smoke passed: $($result.workflow.nodes.Count) step(s)"
    Write-Host "  first: $($result.workflow.nodes[0].type) - $($result.workflow.nodes[0].title)"
    Write-Host "  events: $($result.events.Count)"
}
finally {
    if (-not $process.HasExited) {
        $process.Kill()
    }
}
