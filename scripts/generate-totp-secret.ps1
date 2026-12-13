param(
    [string]$Account = 'admin@dingbantongshi.dev',
    [string]$Issuer = 'DingBanTongShi'
)

$ErrorActionPreference = 'Stop'
$bytes = New-Object byte[] 20
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try {
    $rng.GetBytes($bytes)
}
finally {
    $rng.Dispose()
}

$alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
$bits = 0
$buffer = 0
$secret = New-Object System.Text.StringBuilder

foreach ($byte in $bytes) {
    $buffer = ($buffer -shl 8) -bor $byte
    $bits += 8
    while ($bits -ge 5) {
        $bits -= 5
        [void]$secret.Append($alphabet[($buffer -shr $bits) -band 0x1f])
    }
}
if ($bits -gt 0) {
    [void]$secret.Append($alphabet[($buffer -shl (5 - $bits)) -band 0x1f])
}

$value = $secret.ToString()
$label = [System.Uri]::EscapeDataString($Issuer) + ':' + [System.Uri]::EscapeDataString($Account)
$issuer = [System.Uri]::EscapeDataString($Issuer)
$url = "otpauth://totp/${label}?secret=$value&issuer=$issuer&algorithm=SHA1&digits=6&period=30"

Write-Host "TOTP secret: $value"
Write-Host "otpauth URL: $url"
Write-Host ''
Write-Host 'Set DINGBANTONGSHI_ADMIN_TOTP_SECRET to the secret and add the URL to an authenticator app.'
