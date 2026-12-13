param(
    [switch]$OneFile
)

$ErrorActionPreference = 'Stop'
$mode = if ($OneFile) { '--onefile' } else { '--onedir' }

Push-Location $PSScriptRoot
try {
    ..\..\.venv\Scripts\pyinstaller.exe `
        --noconfirm `
        $mode `
        --name dingbantongshi-ocr-worker `
        --paths . `
        --collect-all rapidocr_onnxruntime `
        --collect-all onnxruntime `
        --collect-all cv2 `
        bin\smoke.py
}
finally {
    Pop-Location
}
