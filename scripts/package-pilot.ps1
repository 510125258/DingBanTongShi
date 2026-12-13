param(
    [string]$Installer,
    [string]$OutputDir = 'dist/pilot',
    [string]$Subject = 'CN=DingBanTongShi Pilot Signing 2026'
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot

if (-not $Installer) {
    $Installer = Get-ChildItem (Join-Path $repoRoot 'apps/desktop/src-tauri/target/release/bundle/nsis') -Filter 'DingBanTongShi_*-setup.exe' |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1 -ExpandProperty FullName
}
if (-not $Installer -or -not (Test-Path $Installer)) {
    throw 'Installer not found. Run scripts/build-installer.ps1 first.'
}

$installerPath = (Resolve-Path $Installer).Path
$outputPath = Join-Path $repoRoot $OutputDir
New-Item -ItemType Directory -Force -Path $outputPath | Out-Null

$cert = Get-ChildItem Cert:\CurrentUser\My |
    Where-Object { $_.Subject -eq $Subject -and $_.HasPrivateKey } |
    Select-Object -First 1
if (-not $cert) {
    Write-Host "Creating pilot signing certificate: $Subject"
    $cert = New-SelfSignedCertificate `
        -Type CodeSigningCert `
        -Subject $Subject `
        -KeyUsage DigitalSignature `
        -CertStoreLocation Cert:\CurrentUser\My `
        -KeyExportPolicy Exportable `
        -NotAfter (Get-Date).AddYears(3)
}

$publicCert = Join-Path $outputPath 'DingBanTongShi-Pilot.cer'
Export-Certificate -Cert $cert -FilePath $publicCert -Force | Out-Null

$thumbprint = $cert.Thumbprint
$trusted = $false
try {
    certutil -addstore -user Root $publicCert | Out-Null
    $trusted = $true
    try {
        Set-AuthenticodeSignature `
            -FilePath $installerPath `
            -Certificate $cert `
            -HashAlgorithm SHA256 `
            -TimestampServer 'http://timestamp.digicert.com' | Out-Null
    }
    catch {
        Write-Warning "Timestamp failed, signing without timestamp: $_"
        Set-AuthenticodeSignature `
            -FilePath $installerPath `
            -Certificate $cert `
            -HashAlgorithm SHA256 | Out-Null
    }

    $signature = Get-AuthenticodeSignature -FilePath $installerPath
    if ($signature.SignerCertificate.Subject -ne $Subject) {
        throw "Unexpected signer: $($signature.SignerCertificate.Subject)"
    }
    $signatureStatus = $signature.Status
}
finally {
    if ($trusted) {
        certutil -delstore -user Root $thumbprint | Out-Null
    }
}

$name = Split-Path $installerPath -Leaf
$targetInstaller = Join-Path $outputPath $name
Copy-Item $installerPath $targetInstaller -Force
$hash = (Get-FileHash -Algorithm SHA256 $targetInstaller).Hash
$sizeMb = [math]::Round((Get-Item $targetInstaller).Length / 1MB, 1)
$certHash = (Get-FileHash -Algorithm SHA256 $publicCert).Hash

Copy-Item (Join-Path $PSScriptRoot 'clean-vm-test.ps1') (Join-Path $outputPath 'clean-vm-test.ps1') -Force

$previousSource = Get-ChildItem (Join-Path $repoRoot 'apps/desktop/src-tauri/target/release/bundle/nsis') -Filter 'DingBanTongShi_0.0.0_x64-setup.exe' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
$previousName = $null
if ($previousSource) {
    $previousDir = Join-Path $outputPath 'previous'
    New-Item -ItemType Directory -Force -Path $previousDir | Out-Null
    Copy-Item $previousSource.FullName (Join-Path $previousDir $previousSource.Name) -Force
    $previousName = $previousSource.Name
}

$sandboxReportDir = Join-Path $outputPath 'sandbox-report'
New-Item -ItemType Directory -Force -Path $sandboxReportDir | Out-Null

$sandboxArguments = "-Installer `"C:\DingBanTongShiPilot\$name`" -TrustCertificate `"C:\DingBanTongShiPilot\DingBanTongShi-Pilot.cer`" -ReportPath C:\DingBanTongShiReport\clean-vm-report.json -StartupWaitSeconds 30"
if ($previousName) {
    $sandboxArguments = "-Installer `"C:\DingBanTongShiPilot\$name`" -PreviousInstaller `"C:\DingBanTongShiPilot\previous\$previousName`" -TrustCertificate `"C:\DingBanTongShiPilot\DingBanTongShi-Pilot.cer`" -ReportPath C:\DingBanTongShiReport\clean-vm-report.json -StartupWaitSeconds 30"
}
$sandboxCommand = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\DingBanTongShiPilot\clean-vm-test.ps1 $sandboxArguments"
$escapedOutput = [System.Security.SecurityElement]::Escape($outputPath)
$escapedReport = [System.Security.SecurityElement]::Escape($sandboxReportDir)
$escapedCommand = [System.Security.SecurityElement]::Escape($sandboxCommand)

@"
<Configuration>
  <MappedFolders>
    <MappedFolder>
      <HostFolder>$escapedOutput</HostFolder>
      <SandboxFolder>C:\DingBanTongShiPilot</SandboxFolder>
      <ReadOnly>true</ReadOnly>
    </MappedFolder>
    <MappedFolder>
      <HostFolder>$escapedReport</HostFolder>
      <SandboxFolder>C:\DingBanTongShiReport</SandboxFolder>
      <ReadOnly>false</ReadOnly>
    </MappedFolder>
  </MappedFolders>
  <LogonCommand>
    <Command>$escapedCommand</Command>
  </LogonCommand>
</Configuration>
"@ | Set-Content (Join-Path $outputPath 'DingBanTongShi-Pilot.wsb') -Encoding UTF8

@"
$hash *$name
$certHash *DingBanTongShi-Pilot.cer
"@ | Set-Content (Join-Path $outputPath 'SHA256SUMS.txt') -Encoding ASCII

$readme = @"
DingBanTongShi v1 Pilot Package
==========================

Installer: $name
Size: $sizeMb MB
SHA256: $hash
Signing cert: DingBanTongShi-Pilot.cer
Signing cert SHA256: $certHash

This installer is signed with a private pilot certificate, not a public OV/EV
certificate. It must not be redistributed publicly.

Pilot install steps
-------------------
1. Verify SHA256:
   Get-FileHash -Algorithm SHA256 "$name"
2. Install the pilot certificate for the current user:
   - Open DingBanTongShi-Pilot.cer
   - Install Certificate -> Current User
   - Place in "Trusted Root Certification Authorities"
   - Also place in "Trusted Publishers"
   (Or let IT deploy it via Group Policy.)
3. Run $name and complete the current-user install.
4. Open DingBanTongShi and activate with the license activation code issued by the
   platform admin.
5. Wait for device approval, then refresh authorization.
6. Keep DingBanTongShi open and the Windows session unlocked for scheduled tasks.

Runtime included
----------------
- Node runtime and Playwright worker (uses installed Microsoft Edge).
- Data worker (Excel/CSV/PDF/files).
- Desktop worker (UIA).
- OCR worker (RapidOCR, local).
- No Python or Node installation is required on the pilot PC.

Prerequisites
-------------
- Windows 10/11 x64.
- Microsoft Edge installed (used as the browser channel).
- User session unlocked; RDP disconnected and locked screens are unsupported.
- Network access to the DingBanTongShi Cloud API for activation and summaries.

Clean VM acceptance
-------------------
- clean-vm-test.ps1: automated clean-VM install/upgrade/runtime/uninstall test.
- DingBanTongShi-Pilot.wsb: Windows Sandbox launcher (Windows 10/11 Pro/Enterprise).
- previous/: previous 0.0.0 installer for the upgrade test, when available.
- sandbox-report/: JSON report written by the Sandbox run.

To run in Windows Sandbox:
  1. Double-click DingBanTongShi-Pilot.wsb on a Pro/Enterprise host.
  2. Wait about 2 minutes. The sandbox runs the test and writes
     sandbox-report\clean-vm-report.json.
  3. Close the sandbox. Do not reuse it for other tests.

Windows Home cannot run Windows Sandbox. Use a Hyper-V, VMware or VirtualBox
clean Windows 10/11 VM instead, share this folder read-only, and run:
  powershell -ExecutionPolicy Bypass -File clean-vm-test.ps1 `
    -Installer .\$name -TrustCertificate .\DingBanTongShi-Pilot.cer `
    -ReportPath .\\clean-vm-report.json
Add -PreviousInstaller .\previous\$previousName for the upgrade path.

Support
-------
Collect: client version, task name, run time, error code, screenshot path and
diagnostic package path. Do not send business files, passwords or full logs.
Support: support@dingbantongshi.example
"@

$readme | Set-Content (Join-Path $outputPath 'PILOT-README.txt') -Encoding UTF8

Write-Host "Pilot package ready: $outputPath"
Write-Host "  installer: $targetInstaller"
Write-Host "  size:      $sizeMb MB"
Write-Host "  sha256:    $hash"
Write-Host "  cert:      $publicCert"
Write-Host "  signer status on build machine: $signatureStatus"
Write-Host '  Certificate remains in the current-user certificate store for future builds.'
