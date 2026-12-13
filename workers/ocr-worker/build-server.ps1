$ErrorActionPreference = 'Stop'

Push-Location $PSScriptRoot
try {
    ..\..\.venv\Scripts\pyinstaller.exe `
        --noconfirm `
        --onedir `
        --name dingbantongshi-ocr-worker `
        --paths . `
        --collect-all rapidocr_onnxruntime `
        --collect-all onnxruntime `
        --collect-all cv2 `
        bin\server.py
}
finally {
    Pop-Location
}
