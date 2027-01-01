param([string]$Sdk = 'D:/Apps/android-sdk', [string]$Output = 'D:/ZIAN-Ideas-Android')
$ErrorActionPreference = 'Stop'
$bt = "$Sdk/build-tools/36.0.0"
$jar = "$Sdk/platforms/android-36/android.jar"
$work = Join-Path $Output ("build-" + [guid]::NewGuid())
$root = Split-Path $PSScriptRoot
$manifest = "$PSScriptRoot/AndroidManifest.xml"
$version = ([xml](Get-Content $manifest -Raw -Encoding UTF8)).manifest.versionName
function Invoke-AndroidTool($exe) {
    & $exe @args
    if ($LASTEXITCODE) { throw "$exe failed with $LASTEXITCODE" }
}
New-Item -ItemType Directory -Path "$work/dex","$work/classes","$work/assets","$work/res/drawable-nodpi" -Force | Out-Null
Copy-Item "$root/bin/zian-ideas-icon.png" "$work/res/drawable-nodpi/ideas.png"
foreach ($name in 'mobile.html','mobile.css','mobile.js','mobile-reader.js','markdown.js') {
    Copy-Item "$root/public/$name" "$work/assets/$name"
}
Copy-Item "$PSScriptRoot/offline.js" "$work/assets/offline.js"
$page = "$work/assets/mobile.html"
$html = [IO.File]::ReadAllText($page).Replace('v0.8.0', "v$version").Replace('<script defer src="/mobile.js">','<script defer src="/offline.js"></script><script defer src="/mobile.js">')
[IO.File]::WriteAllText($page, $html)
Invoke-AndroidTool "$bt/aapt2.exe" compile --dir "$work/res" -o "$work/res.zip"
Invoke-AndroidTool "$bt/aapt2.exe" link -o "$work/app.apk" -I $jar --manifest $manifest -A "$work/assets" "$work/res.zip"
$files = (Get-ChildItem "$PSScriptRoot/*.java").FullName
Invoke-AndroidTool javac -encoding UTF-8 --release 8 -classpath $jar -d "$work/classes" @files
$classes = (Get-ChildItem "$work/classes" -Recurse -Filter *.class).FullName
Invoke-AndroidTool java -cp "$bt/lib/d8.jar" com.android.tools.r8.D8 --lib $jar --min-api 26 --output "$work/dex" @classes
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::Open("$work/app.apk",'Update')
try {
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,"$work/dex/classes.dex","classes.dex") | Out-Null
} finally { $zip.Dispose() }
Invoke-AndroidTool "$bt/zipalign.exe" -f -P 16 4 "$work/app.apk" "$work/aligned.apk"
$key = "$Output/ideas.p12"
$secret = "$Output/signing-password.dpapi"
if (!(Test-Path $secret)) {
    if (Test-Path $key) { throw 'Restore the original signing password before building.' }
    $password = [guid]::NewGuid().ToString('N')
    ConvertTo-SecureString $password -AsPlainText -Force | ConvertFrom-SecureString | Set-Content $secret
}
$secure = Get-Content $secret | ConvertTo-SecureString
$env:ZIAN_APK_PASS = [Net.NetworkCredential]::new('', $secure).Password
try {
    if (!(Test-Path $key)) {
        Invoke-AndroidTool keytool -genkeypair -storetype PKCS12 -keystore $key '-storepass:env' ZIAN_APK_PASS '-keypass:env' ZIAN_APK_PASS -alias ideas -keyalg RSA -keysize 3072 -validity 10000 -dname "CN=ZIAN Ideas Local"
    }
    Invoke-AndroidTool java -jar "$bt/lib/apksigner.jar" sign --ks $key --ks-pass env:ZIAN_APK_PASS --out "$work/ideas.apk" "$work/aligned.apk"
} finally { Remove-Item Env:ZIAN_APK_PASS }
Invoke-AndroidTool java -jar "$bt/lib/apksigner.jar" verify --verbose "$work/ideas.apk"
Invoke-AndroidTool "$bt/zipalign.exe" -c -P 16 4 "$work/ideas.apk"
$apk = "$Output/ZIAN-Ideas-$version.apk"
Copy-Item "$work/ideas.apk" $apk -Force
Get-FileHash $apk
