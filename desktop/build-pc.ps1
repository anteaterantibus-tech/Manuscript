# Build Windows desktop app "Manuscript" (Electron) from the web sources.
# Run from the repository root:  powershell -ExecutionPolicy Bypass -File desktop\build-pc.ps1
# Requires: Node.js (npm install in desktop\ first).
$ErrorActionPreference = "Continue"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$web = Split-Path -Parent $here

foreach ($f in @("index.html","styles.css","app.js","fonts.css","server.js")) {
    Copy-Item (Join-Path $web $f) (Join-Path $here $f) -Force
}
if (Test-Path (Join-Path $here "fonts")) { Remove-Item -Recurse -Force (Join-Path $here "fonts") }
Copy-Item (Join-Path $web "fonts") (Join-Path $here "fonts") -Recurse -Force

Push-Location $here
& npx electron-packager . Manuscript --platform=win32 --arch=x64 --out=dist --overwrite `
    --win32metadata.CompanyName=Manuscript --win32metadata.FileDescription=Manuscript --win32metadata.ProductName=Manuscript 2>&1 | ForEach-Object { $_ }
$code = $LASTEXITCODE
Pop-Location
if ($code -ne 0) { throw "electron-packager failed" }
Write-Host "DONE: $(Join-Path $here 'dist\Manuscript-win32-x64\Manuscript.exe')"
