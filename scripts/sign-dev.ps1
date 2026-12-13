param(
    [Parameter(Mandatory = $true)]
    [string]$Installer,
    [string]$Subject = 'CN=DingBanTongShi Dev (M0)'
)

$ErrorActionPreference = 'Stop'
$resolved = (Resolve-Path $Installer).Path

$cert = New-SelfSignedCertificate `
    -Type CodeSigningCert `
    -Subject $Subject `
    -KeyUsage DigitalSignature `
    -CertStoreLocation Cert:\CurrentUser\My `
    -KeyExportPolicy Exportable `
    -NotAfter (Get-Date).AddYears(1)

$thumbprint = $cert.Thumbprint
$cer = Join-Path $env:TEMP "dingbantongshi-dev-$thumbprint.cer"

try {
    Export-Certificate -Cert $cert -FilePath $cer | Out-Null
    certutil -addstore -user Root $cer | Out-Null

    try {
        Set-AuthenticodeSignature `
            -FilePath $resolved `
            -Certificate $cert `
            -HashAlgorithm SHA256 `
            -TimestampServer 'http://timestamp.digicert.com' | Out-Null
    }
    catch {
        Write-Warning "Timestamp failed, signing without timestamp: $_"
        Set-AuthenticodeSignature `
            -FilePath $resolved `
            -Certificate $cert `
            -HashAlgorithm SHA256 | Out-Null
    }

    $signature = Get-AuthenticodeSignature -FilePath $resolved
    [pscustomobject]@{
        Installer = $resolved
        Thumbprint = $thumbprint
        Status = $signature.Status
        Timestamp = $signature.TimeStamperCertificate.Subject
    } | Format-List
}
finally {
    certutil -delstore -user Root $thumbprint | Out-Null
    Remove-Item "Cert:\CurrentUser\My\$thumbprint" -Force -ErrorAction SilentlyContinue
    Remove-Item $cer -Force -ErrorAction SilentlyContinue
}
