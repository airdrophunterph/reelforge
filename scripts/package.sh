#!/bin/bash
# Build fresh portable zip files on macOS. Only tracked runtime files go into the archives.
set -euo pipefail
cd "$(dirname "$0")/.."
export COPYFILE_DISABLE=1
./build.sh ui
PORTABLE=1 desktop/build.sh
mkdir -p release
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
app="$stage/ReelForge"
mkdir -p "$app"
git archive HEAD README.md LICENSE NOTICE.md media docs worker vendor voice/voices web/package.json web/components/editor/studio/{draw,timeline}.ts setup.py | tar -x -C "$app"
compile() {
  (cd api && GOOS="$1" GOARCH="$2" CGO_ENABLED=0 go build -buildvcs=false -trimpath -ldflags="-s -w" -o "$3" .)
}
compile windows amd64 "$app/ReelForge.exe"
cp Setup.cmd "$app/"
(cd "$stage" && zip -Xqr windows.zip ReelForge)
mv "$stage/windows.zip" release/ReelForge-Windows-x64.zip
rm "$app/ReelForge.exe" "$app/Setup.cmd"
mkdir "$app/bin"
cp Setup.command "$app/"
cp -R dist/Reelforge.app "$app/"
compile darwin arm64 "$stage/arm64"
compile darwin amd64 "$stage/amd64"
lipo -create "$stage/arm64" "$stage/amd64" -output "$app/bin/reelforge"
codesign --force --sign - "$app/bin/reelforge"
codesign --verify --strict "$app/Reelforge.app"
(cd "$stage" && zip -Xqr macOS.zip ReelForge)
mv "$stage/macOS.zip" release/ReelForge-macOS-universal.zip
(cd release && shasum -a 256 ReelForge-*.zip > SHA256SUMS.txt)
