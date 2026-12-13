param(
    [Parameter(Mandatory = $true)]
    [string]$Installer,
    [Parameter(Mandatory = $true)]
    [string]$SignatureFile,
    [string]$Version = '0.0.1',
    [string]$OutputDir = (Join-Path $env:TEMP 'dingbantongshi-update-feed')
)

$ErrorActionPreference = 'Stop'
$resolvedInstaller = (Resolve-Path $Installer).Path
$signature = (Get-Content $SignatureFile -Raw).Trim()
$name = Split-Path $resolvedInstaller -Leaf

New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
Copy-Item $resolvedInstaller (Join-Path $OutputDir $name) -Force

$payload = [ordered]@{
    version = $Version
    notes = 'DingBanTongShi M0 update feed test'
    pub_date = (Get-Date).ToUniversalTime().ToString('o')
    platforms = @{
        'windows-x86_64' = @{
            signature = $signature
            url = "http://127.0.0.1:8787/$name"
        }
    }
}

$json = $payload | ConvertTo-Json -Depth 6
$jsonPath = Join-Path $OutputDir 'latest.json'
[System.IO.File]::WriteAllText($jsonPath, $json, (New-Object System.Text.UTF8Encoding($false)))
Write-Output "Feed written to $OutputDir"
Write-Output "Serve with: python -m http.server 8787 --bind 127.0.0.1 --directory `"$OutputDir`""
