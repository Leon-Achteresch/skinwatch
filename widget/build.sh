#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

identity=${APPLE_SIGNING_IDENTITY:--}
app_id=$(plutil -extract identifier raw ../src-tauri/tauri.conf.json)
min_macos=$(plutil -extract bundle.macOS.minimumSystemVersion raw ../src-tauri/tauri.macos.conf.json)
version=$(sed -n '/^version = /{s/.*"\(.*\)"/\1/p;q;}' ../Cargo.toml)
case ${TAURI_ENV_ARCH:-$(uname -m)} in
  universal) archs=(arm64 x86_64) ;;
  x86_64) archs=(x86_64) ;;
  *) archs=(arm64) ;;
esac

rm -rf build
appex=build/SkinwatchWidget.appex
binary=$appex/Contents/MacOS/SkinwatchWidget
info=$appex/Contents/Info.plist
mkdir -p "$appex/Contents/MacOS" "$appex/Contents/Resources"
cp ../src/assets/markets/csmoney.png "$appex/Contents/Resources/csmoneytrade.png"
cp ../src/assets/markets/*.png "$appex/Contents/Resources/"

slices=()
for arch in "${archs[@]}"; do
  xcrun swiftc -parse-as-library -O -wmo -application-extension \
    -target "$arch-apple-macos$min_macos" -module-name SkinwatchWidget \
    -Xlinker -e -Xlinker _NSExtensionMain \
    Model.swift SnapshotFile.swift Thumbnails.swift Views.swift Widget.swift -o "build/widget-$arch"
  slices+=("build/widget-$arch")
done
lipo -create "${slices[@]}" -output "$binary"
codesign --force --sign "$identity" "$binary"
team=$(codesign -dv "$binary" 2>&1 | sed -n 's/^TeamIdentifier=//p')

cp Info.plist "$info"
plutil -replace CFBundleIdentifier -string "$app_id.widget" "$info"
plutil -replace CFBundleShortVersionString -string "$version" "$info"
plutil -replace CFBundleVersion -string "$version" "$info"
plutil -replace LSMinimumSystemVersion -string "$min_macos" "$info"
cp widget.entitlements build/widget.entitlements
plutil -create xml1 build/app.entitlements

if [[ -n $team && $team != "not set" ]]; then
  group=$team.$app_id
  plutil -insert SkinwatchAppGroup -string "$group" "$info"
  for entitlements in build/widget.entitlements build/app.entitlements; do
    plutil -insert 'com\.apple\.security\.application-groups' -json "[\"$group\"]" "$entitlements"
  done
else
  directory="Library/Application Support/$app_id/widget"
  plutil -insert SkinwatchSnapshotDirectory -string "$directory" "$info"
  plutil -insert 'com\.apple\.security\.temporary-exception\.files\.home-relative-path\.read-only' \
    -json "[\"/$directory/\"]" build/widget.entitlements
fi

codesign --force --options runtime --entitlements build/widget.entitlements --sign "$identity" "$appex"
echo "Widget $version signed with team: ${team:-not set}"
