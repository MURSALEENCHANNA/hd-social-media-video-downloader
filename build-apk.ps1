# Rebuild HD-Video-Grabber.apk from apk-builder\www (the Android-ready copy of the UI).
# If you change public\*, copy the files into apk-builder\www and re-apply the
# small Capacitor tweaks in www/app.js and www/capacitor-bridge.js first.
# Requires Android Studio (SDK 36 + build-tools) and Node.js.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host 'Syncing Capacitor…'
Push-Location (Join-Path $root 'apk-builder')
npx cap sync android
Pop-Location

Write-Host 'Building APK…'
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
Push-Location (Join-Path $root 'apk-builder\android')
.\gradlew.bat assembleDebug --no-daemon
Pop-Location

$apk = Join-Path $root 'apk-builder\android\app\build\outputs\apk\debug\app-debug.apk'
$dest = Join-Path $root 'HD-Video-Grabber.apk'
Copy-Item $apk $dest -Force
Write-Host "Done: $dest"
