# Build APK "Mashinka" from the web prototype without Gradle (aapt2 + javac + d8 + apksigner).
# Run:  powershell -ExecutionPolicy Bypass -File typewriter\android\build.ps1
$ErrorActionPreference = "Continue"

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$web = Split-Path -Parent $here
$sdk = if ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } elseif ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $web "android-sdk" }
$bt = Join-Path $sdk "build-tools\android-15"
$platform = Join-Path $sdk "platforms\android-12"
$androidJar = Join-Path $platform "android.jar"

if (-not (Test-Path $androidJar)) { throw "android.jar not found: $androidJar" }

$build = Join-Path $here "build"
if (Test-Path $build) { Remove-Item -Recurse -Force $build }
New-Item -ItemType Directory -Force -Path "$build\gen","$build\classes","$build\dex","$build\res","$here\assets\www\fonts" | Out-Null

# 1. Copy web prototype into assets
foreach ($f in @("index.html","styles.css","app.js","fonts.css")) {
    Copy-Item (Join-Path $web $f) (Join-Path "$here\assets\www" $f) -Force
}
Copy-Item (Join-Path $web "fonts\*.woff2") "$here\assets\www\fonts" -Force
if (Test-Path (Join-Path $web "spell")) {
    New-Item -ItemType Directory -Force -Path "$here\assets\www\spell" | Out-Null
    Copy-Item (Join-Path $web "spell\*") "$here\assets\www\spell" -Force
}
if (Test-Path (Join-Path $web "sounds")) {
    New-Item -ItemType Directory -Force -Path "$here\assets\www\sounds" | Out-Null
    Copy-Item (Join-Path $web "sounds\*") "$here\assets\www\sounds" -Force
}

# 2. Compile resources
Write-Host "== aapt2 compile =="
& "$bt\aapt2.exe" compile --dir "$here\res" -o "$build\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "== aapt2 link =="
& "$bt\aapt2.exe" link -o "$build\base.apk" -I "$androidJar" --manifest "$here\AndroidManifest.xml" `
    "$build\res.zip" --java "$build\gen" -A "$here\assets" `
    --min-sdk-version 24 --target-sdk-version 31 --version-code 5 --version-name 1.3.1
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

# 3. Compile Java
Write-Host "== javac =="
$sources = Get-ChildItem -Path "$here\src","$build\gen" -Recurse -Filter *.java | ForEach-Object { $_.FullName }
$sourcesFile = Join-Path $build "sources.txt"
Set-Content -Path $sourcesFile -Value ($sources | ForEach-Object { '"' + ($_ -replace '\\','/') + '"' }) -Encoding ASCII
& javac --release 11 -classpath "$androidJar" -d "$build\classes" "@$sourcesFile" 2>&1 | ForEach-Object { $_ }
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

Write-Host "== d8 =="
$classes = Get-ChildItem "$build\classes" -Recurse -Filter *.class | ForEach-Object { $_.FullName }
& "$bt\d8.bat" --lib "$androidJar" --min-api 26 --output "$build\dex" $classes 2>&1 | ForEach-Object { $_ }
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

Write-Host "== add classes.dex =="
& python "$here\add_dex.py" "$build\base.apk" "$build\dex\classes.dex" "$build\unaligned.apk"
if ($LASTEXITCODE -ne 0) { throw "add_dex failed" }

Write-Host "== zipalign =="
& "$bt\zipalign.exe" -f -p 4 "$build\unaligned.apk" "$build\aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

# 4. Debug keystore and signing
$ks = Join-Path $here "debug.keystore"
if (-not (Test-Path $ks)) {
    Write-Host "== keytool: create debug.keystore =="
    & keytool -genkeypair -keystore "$ks" -storepass android -alias androiddebugkey -keypass android `
        -keyalg RSA -keysize 2048 -validity 20000 -dname "CN=Mashinka Debug,O=Android,C=US" 2>&1 | ForEach-Object { $_ }
    if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
}

Write-Host "== apksigner =="
$outApk = Join-Path $web "Manuscript.apk"
& "$bt\apksigner.bat" sign --ks "$ks" --ks-pass pass:android --key-pass pass:android --ks-key-alias androiddebugkey `
    --out "$outApk" "$build\aligned.apk" 2>&1 | ForEach-Object { $_ }
if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

& "$bt\apksigner.bat" verify --verbose "$outApk" 2>&1 | ForEach-Object { $_ }
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

Get-Item "$outApk" | Select-Object FullName, Length, LastWriteTime | Format-List
Write-Host "DONE: $outApk"
