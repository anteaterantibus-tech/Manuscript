# Build Windows desktop app "Mashinka" (Electron) from the web prototype.
# Run:  powershell -ExecutionPolicy Bypass -File typewriter\desktop\build-pc.ps1
$ErrorActionPreference = "Continue"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$web = Split-Path -Parent $here

foreach ($f in @("index.html","styles.css","app.js","fonts.css","server.js")) {
    Copy-Item (Join-Path $web $f) (Join-Path $here $f) -Force
}
if (Test-Path (Join-Path $here "fonts")) { Remove-Item -Recurse -Force (Join-Path $here "fonts") }
Copy-Item (Join-Path $web "fonts") (Join-Path $here "fonts") -Recurse -Force
if (Test-Path (Join-Path $web "spell")) {
    if (Test-Path (Join-Path $here "spell")) { Remove-Item -Recurse -Force (Join-Path $here "spell") }
    Copy-Item (Join-Path $web "spell") (Join-Path $here "spell") -Recurse -Force
}
if (Test-Path (Join-Path $web "sounds")) {
    if (Test-Path (Join-Path $here "sounds")) { Remove-Item -Recurse -Force (Join-Path $here "sounds") }
    Copy-Item (Join-Path $web "sounds") (Join-Path $here "sounds") -Recurse -Force
}

Push-Location $here
& npx electron-packager . Manuscript --platform=win32 --arch=x64 --out=dist --overwrite `
    --win32metadata.CompanyName=Manuscript --win32metadata.FileDescription=Manuscript --win32metadata.ProductName=Manuscript 2>&1 | ForEach-Object { $_ }
$code = $LASTEXITCODE
Pop-Location
if ($code -ne 0) { throw "electron-packager failed" }
Write-Host "DONE: $(Join-Path $here 'dist\Manuscript-win32-x64\Manuscript.exe')"
