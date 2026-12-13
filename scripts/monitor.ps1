param(
    [string]$BaseUrl = 'http://127.0.0.1:8788',
    [string]$Email = $env:DINGBANTONGSHI_MONITOR_EMAIL,
    [string]$Password = $env:DINGBANTONGSHI_MONITOR_PASSWORD,
    [double]$MaxFailureRate = 0.2,
    [int]$ExpiringDays = 30
)

$ErrorActionPreference = 'Stop'

if (-not $Email -or -not $Password) {
    throw 'Set DINGBANTONGSHI_MONITOR_EMAIL and DINGBANTONGSHI_MONITOR_PASSWORD.'
}

$health = Invoke-RestMethod -Uri "$BaseUrl/health" -TimeoutSec 10
if (-not $health.ok) {
    throw 'Health check failed'
}

$loginBody = @{ email = $Email; password = $Password } | ConvertTo-Json
$login = Invoke-RestMethod -Uri "$BaseUrl/v1/auth/login" -Method Post -ContentType 'application/json' -Body $loginBody -TimeoutSec 10
$headers = @{ Authorization = "Bearer $($login.token)" }
$metrics = Invoke-RestMethod -Uri "$BaseUrl/v1/admin/metrics" -Headers $headers -TimeoutSec 10

$alerts = @()
if ($metrics.failureRate -gt $MaxFailureRate) {
    $alerts += "failureRate $($metrics.failureRate) > $MaxFailureRate"
}
if ($metrics.expiringLicenses -gt 0) {
    $alerts += "$($metrics.expiringLicenses) licenses expiring within $ExpiringDays days"
}
if ($metrics.pendingDevices -gt 0) {
    $alerts += "$($metrics.pendingDevices) devices pending approval"
}

Write-Output "health=ok tenants=$($metrics.tenants) devices=$($metrics.devices) runs=$($metrics.totalRuns) failureRate=$([math]::Round($metrics.failureRate, 3))"
if ($alerts.Count -gt 0) {
    $alerts | ForEach-Object { Write-Warning $_ }
    exit 1
}
Write-Output 'monitor: no alerts'
