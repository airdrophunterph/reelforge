#!/usr/bin/env bash
# Builds dist/Reelforge.app. It remembers this folder, where the program, the animation kit and your videos are.
set -euo pipefail
cd "$(dirname "$0")/.."
A=dist/Reelforge.app; mkdir -p "$A/Contents/MacOS" "$A/Contents/Resources"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
for cpu in arm64 x86_64; do
  swiftc -target "$cpu-apple-macos13.0" -O -swift-version 5 desktop/main.swift desktop/Speech.swift -o "$TMP/$cpu"
done
lipo -create "$TMP/arm64" "$TMP/x86_64" -output "$A/Contents/MacOS/Reelforge"
T="$TMP/icon.iconset"; mkdir "$T"
swift desktop/icon.swift web/app/icon.svg "$T"
iconutil -c icns "$T" -o "$A/Contents/Resources/AppIcon.icns"
cat > "$A/Contents/Info.plist" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Reelforge</string><key>CFBundleExecutable</key><string>Reelforge</string>
<key>CFBundleIdentifier</key><string>${REELFORGE_APP_ID:-app.reelforge.desktop}</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1.1</string><key>CFBundleVersion</key><string>2</string>
<key>CFBundleIconFile</key><string>AppIcon</string><key>LSMinimumSystemVersion</key><string>13.0</string><key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
<key>CFBundleURLTypes</key><array><dict><key>CFBundleURLName</key><string>Connect to Reelforge on the web</string><key>CFBundleURLSchemes</key><array><string>reelforge</string></array></dict></array>
<key>NSMicrophoneUsageDescription</key><string>Speak editing commands in Studio.</string>
<key>NSSpeechRecognitionUsageDescription</key><string>Transcribe Studio commands on this Mac.</string>
</dict></plist>
P
[ "${PORTABLE:-0}" = 1 ] || /usr/libexec/PlistBuddy -c "Add :ReelforgeHome string $PWD" "$A/Contents/Info.plist"
codesign --force -s - "$A"
echo "built $A"
