$ErrorActionPreference = 'Stop'

Push-Location $PSScriptRoot
try {
    ..\..\.venv\Scripts\pyinstaller.exe `
        --noconfirm `
        --onefile `
        --name dingbantongshi-desktop-worker `
        --paths . `
        --collect-all pywinauto `
        --collect-all comtypes `
        bin\smoke.py
}
finally {
    Pop-Location
}
