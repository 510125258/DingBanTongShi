param(
    [string]$Installer,
    [string]$PreviousInstaller,
    [string]$ExpectedSha256,
    [string]$TrustCertificate,
    [string]$ReportPath = "$env:USERPROFILE\Desktop\dingbantongshi-clean-vm-report.json",
    [int]$StartupWaitSeconds = 30,
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$startedAt = (Get-Date).ToUniversalTime().ToString('o')
$checks = [System.Collections.Generic.List[object]]::new()

function Add-Check {
    param([string]$Name, [bool]$Passed, [string]$Detail)
    $script:checks.Add([pscustomobject]@{
        name = $Name
        passed = $Passed
        detail = $Detail
    })
    if ($Passed) {
        Write-Host "PASS  $Name  $Detail"
    }
    else {
        Write-Host "FAIL  $Name  $Detail"
    }
}

function Get-VersionOf {
    param([string]$Path)
    if (Test-Path $Path) {
        return (Get-Item $Path).VersionInfo.ProductVersion
    }
    return $null
}

$os = Get-CimInstance Win32_OperatingSystem
$isSupportedWindows = $os.Caption -like '*Windows 10*' -or $os.Caption -like '*Windows 11*'
$is64 = [Environment]::Is64BitOperatingSystem
Add-Check 'os-windows-10-11' $isSupportedWindows $os.Caption
Add-Check 'os-x64' $is64 ([Environment]::Is64BitProcess)

$edge = @(
    'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
    'C:\Program Files\Microsoft\Edge\Application\msedge.exe'
) | Where-Object { Test-Path $_ } | Select-Object -First 1
Add-Check 'edge-present' ($null -ne $edge) ($(if ($edge) { $edge } else { 'Microsoft Edge not found' }))

$running = Get-Process dingbantongshi-desktop -ErrorAction SilentlyContinue
Add-Check 'dingbantongshi-not-running' ($null -eq $running) ($(if ($running) { 'dingbantongshi-desktop is running' } else { 'none' }))

$defaultPaths = @(
    (Join-Path $env:LOCALAPPDATA 'DingBanTongShi'),
    (Join-Path $env:LOCALAPPDATA 'Programs\DingBanTongShi')
)
$existing = $defaultPaths | Where-Object { Test-Path $_ }
Add-Check 'dingbantongshi-not-installed' ($existing.Count -eq 0) ($(if ($existing) { $existing -join '; ' } else { 'none' }))

$node = Get-Command node -ErrorAction SilentlyContinue
$python = Get-Command python -ErrorAction SilentlyContinue
Add-Check 'node-not-required-present' $true ($(if ($node) { "node present: $($node.Source)" } else { 'node absent (expected for clean VM)' }))
Add-Check 'python-not-required-present' $true ($(if ($python) { "python present: $($python.Source)" } else { 'python absent (expected for clean VM)' }))

if (-not $Installer -and $PSScriptRoot) {
    $candidate = Get-ChildItem (Join-Path $PSScriptRoot '..\dist\pilot') -Filter 'DingBanTongShi_*-setup.exe' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
    if ($candidate) {
        $Installer = $candidate.FullName
    }
}

$installerExists = $Installer -and (Test-Path $Installer)
Add-Check 'installer-present' $installerExists ($(if ($Installer) { $Installer } else { 'installer not found' }))

$actualHash = $null
if ($TrustCertificate) {
    $trusted = Test-Path $TrustCertificate
    if ($trusted) {
        certutil -addstore -user Root $TrustCertificate | Out-Null
        certutil -addstore -user TrustedPublisher $TrustCertificate | Out-Null
    }
    Add-Check 'certificate-trusted' $trusted $TrustCertificate
}

if ($installerExists) {
    $actualHash = (Get-FileHash -Algorithm SHA256 $Installer).Hash
    if ($ExpectedSha256) {
        Add-Check 'installer-sha256' ($actualHash -eq $ExpectedSha256.ToUpperInvariant()) $actualHash
    }
    else {
        Add-Check 'installer-sha256-recorded' $true $actualHash
    }
    $signature = Get-AuthenticodeSignature -FilePath $Installer
    Add-Check 'installer-signer' ($signature.SignerCertificate.Subject -like '*DingBanTongShi*') "$($signature.Status) / $($signature.SignerCertificate.Subject)"
}

$previousExists = $PreviousInstaller -and (Test-Path $PreviousInstaller)
Add-Check 'upgrade-source-optional' $true ($(if ($previousExists) { "upgrade from $PreviousInstaller" } else { 'fresh install only' }))

$report = [ordered]@{
    startedAt = $startedAt
    finishedAt = $null
    dryRun = [bool]$DryRun
    host = @{
        caption = $os.Caption
        version = $os.Version
        build = $os.BuildNumber
        user = $env:USERNAME
        computer = $env:COMPUTERNAME
    }
    installer = $Installer
    expectedSha256 = $ExpectedSha256
    actualSha256 = $actualHash
    checks = $checks
    steps = @()
    passed = $false
}

function Write-Report {
    param([bool]$Passed, [array]$Steps)
    $report.finishedAt = (Get-Date).ToUniversalTime().ToString('o')
    $report.passed = $Passed
    $report.steps = $Steps
    $directory = Split-Path $ReportPath -Parent
    if ($directory) {
        New-Item -ItemType Directory -Force -Path $directory | Out-Null
    }
    $report | ConvertTo-Json -Depth 8 | Set-Content $ReportPath -Encoding UTF8
    Write-Host "Report: $ReportPath"
}

if ($DryRun) {
    $passed = ($checks | Where-Object { -not $_.passed }).Count -eq 0
    Write-Report $passed @()
    if (-not $passed) { exit 1 }
    exit 0
}

if (-not $installerExists) {
    Write-Report $false @()
    exit 1
}

$steps = [System.Collections.Generic.List[object]]::new()
$installDir = Join-Path $env:LOCALAPPDATA 'DingBanTongShiCleanVmTest'
$demoLog = Join-Path $env:LOCALAPPDATA 'com.dingbantongshi.desktop/logs/dingbantongshi.log'
$previousEap = $ErrorActionPreference

function Test-RuntimeReady {
    $files = @(
        'runtime/node/node.exe',
        'runtime/workers/browser-worker/bin/run-workflow.mjs',
        'runtime/workers/data-worker/dingbantongshi-data-worker.exe',
        'runtime/workers/desktop-worker/dingbantongshi-desktop-worker.exe',
        'runtime/workers/ocr-worker/dingbantongshi-ocr-worker.exe',
        'runtime/service/dingbantongshi-unattended-service.exe',
        'runtime/unattended-agent/agent.mjs',
        'runtime/unattended-agent/local-scheduler.js'
    )
    foreach ($relative in $files) {
        if (-not (Test-Path (Join-Path $installDir $relative))) {
            return $false
        }
    }
    return $true
}

function Wait-ForNoInstaller {
    $deadline = (Get-Date).AddSeconds(90)
    while ((Get-Date) -lt $deadline) {
        $others = Get-Process -ErrorAction SilentlyContinue |
            Where-Object { $_.Id -ne $PID -and ($_.ProcessName -like 'DingBanTongShi*setup*' -or $_.ProcessName -like 'dingbantongshi-desktop*') }
        if (-not $others) {
            return
        }
        Start-Sleep -Milliseconds 500
    }
    throw 'another DingBanTongShi installer or client process is still running'
}

function Install-Package {
    param([string]$Package, [string]$Expected)
    Wait-ForNoInstaller
    $process = Start-Process -FilePath $Package -ArgumentList '/S', "/D=$installDir" -PassThru
    $deadline = (Get-Date).AddSeconds(240)
    while ((Get-Date) -lt $deadline) {
        $exe = Join-Path $installDir 'dingbantongshi-desktop.exe'
        if (Test-Path $exe) {
            $version = (Get-Item $exe).VersionInfo.ProductVersion
            if ($version -like $Expected) {
                $ready = if ($Expected -like '1.0.0*') { Test-RuntimeReady } else { $true }
                if ($ready) {
                    for ($wait = 0; $wait -lt 120; $wait++) {
                        if ($process.HasExited) { break }
                        Start-Sleep -Milliseconds 500
                    }
                    # NSIS can hand off to a helper process; let file locks settle
                    # before the next install starts.
                    Start-Sleep -Seconds 3
                    return $version
                }
            }
        }
        if ($process.HasExited -and $process.ExitCode -ne 0) {
            throw "installer exited with $($process.ExitCode) for $Package"
        }
        Start-Sleep -Milliseconds 500
    }
    throw "version/runtime did not become $Expected for $Package"
}

function Uninstall-Package {
    $uninstaller = Join-Path $installDir 'uninstall.exe'
    if (Test-Path $uninstaller) {
        Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait
        Start-Sleep -Seconds 1
    }
    return -not (Test-Path $installDir)
}

try {
    Remove-Item $installDir -Recurse -Force -ErrorAction SilentlyContinue

    if ($previousExists) {
        $previousVersion = Install-Package $PreviousInstaller '0.0.0*'
        $steps.Add(@{ step = 'install-previous'; status = 'passed'; version = $previousVersion })
        Write-Host "Installed previous: $previousVersion"
    }

    $version = Install-Package $Installer '1.0.0*'
    $steps.Add(@{ step = 'install-current'; status = 'passed'; version = $version })
    Write-Host "Installed current: $version"

    $runtimeFiles = @(
        'runtime/node/node.exe',
        'runtime/workers/browser-worker/bin/run-workflow.mjs',
        'runtime/workers/data-worker/dingbantongshi-data-worker.exe',
        'runtime/workers/desktop-worker/dingbantongshi-desktop-worker.exe',
        'runtime/workers/ocr-worker/dingbantongshi-ocr-worker.exe',
        'runtime/service/dingbantongshi-unattended-service.exe',
        'runtime/unattended-agent/agent.mjs',
        'runtime/unattended-agent/local-scheduler.js'
    )
    foreach ($relative in $runtimeFiles) {
        $exists = Test-Path (Join-Path $installDir $relative)
        Add-Check "runtime:$relative" $exists $relative
    }

    Remove-Item $demoLog -Force -ErrorAction SilentlyContinue
    $env:DINGBANTONGSHI_M7_RUN_DEMO = '1'
    $env:PATH = "$env:SystemRoot\System32"
    $app = Start-Process -FilePath (Join-Path $installDir 'dingbantongshi-desktop.exe') -PassThru
    try {
        Start-Sleep -Seconds $StartupWaitSeconds
    }
    finally {
        Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue
        Remove-Item Env:\DINGBANTONGSHI_M7_RUN_DEMO -ErrorAction SilentlyContinue
        $env:PATH = "$env:SystemRoot\System32;$env:SystemRoot"
    }

    $content = if (Test-Path $demoLog) { Get-Content $demoLog -Raw } else { '' }
    Add-Check 'packaged-demo-ran' ($content -match 'M7 packaged workflow demo ok') 'packaged runtime demo'
    Add-Check 'packaged-demo-success' ($content -match '"status": "success"') 'workflow success'
    $steps.Add(@{ step = 'packaged-demo'; status = 'passed' })

    $removed = Uninstall-Package
    Add-Check 'uninstall-clean' $removed 'install directory removed'
    $steps.Add(@{ step = 'uninstall'; status = 'passed' })

    $dataDir = Join-Path $env:LOCALAPPDATA 'com.dingbantongshi.desktop'
    Add-Check 'app-data-retained' (Test-Path $dataDir) $dataDir
}
catch {
    Add-Check 'execution' $false $_.Exception.Message
    $ErrorActionPreference = $previousEap
    Write-Report $false $steps
    throw
}

$ErrorActionPreference = $previousEap
$passed = ($checks | Where-Object { -not $_.passed }).Count -eq 0
Write-Report $passed $steps
if (-not $passed) {
    exit 1
}
Write-Host 'Clean VM test passed.'
