$ErrorActionPreference = 'Stop'

Push-Location $PSScriptRoot
try {
    ..\..\.venv\Scripts\pyinstaller.exe `
        --noconfirm `
        --onefile `
        --name dingbantongshi-data-worker `
        --paths . `
        --collect-all openpyxl `
        --collect-all docx `
        --collect-all pptx `
        --collect-all redis `
        --collect-all pymongo `
        --collect-all oracledb `
        --collect-all reportlab `
        --collect-all pypdf `
        --collect-all qrcode `
        --collect-all zxingcpp `
        bin\server.py
}
finally {
    Pop-Location
}
