#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

repo=Leon-Achteresch/skinwatch
server=https://skinwatch.leon-achteresch.de
version=${1:-}
notes=${2:-}
export GH_HOST=github.com CI=true

fail() { echo "$1" >&2; exit 1; }

[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && -n $notes ]] || fail 'So geht es: ./release.sh 0.2.0 "Was ist neu"'
[[ $(git branch --show-current) == main ]] || fail 'Releases gehen nur von main.'
[[ -z $(git status --porcelain) ]] || fail 'Es gibt noch Änderungen ohne Commit.'
gh auth status --hostname github.com >/dev/null 2>&1 || fail 'Melde dich zuerst mit gh auth login an.'
git fetch -q origin main --tags
git merge-base --is-ancestor origin/main HEAD || fail 'main ist nicht auf dem Stand von GitHub.'
[[ -z $(git tag -l "v$version") ]] || fail "v$version gibt es schon."
current=$(node -p 'require("./package.json").version')
[[ $(printf '%s\n%s\n' "$current" "$version" | sort -V | tail -1) == "$version" ]] || fail "Neuer als $current muss es sein."
gitleaks git . --log-opts=HEAD --redact --no-banner --log-level error || fail 'Im Verlauf steht ein Schlüssel.'

files=(Cargo.toml Cargo.lock package.json)
out=$(mktemp -d)
trap 'git checkout -q HEAD -- "${files[@]}"; rm -rf "$out"' EXIT
perl -pi -e "s/^version = \"\Q$current\E\"/version = \"$version\"/" Cargo.toml
perl -pi -e "s/^  \"version\": \"\Q$current\E\"/  \"version\": \"$version\"/" package.json
cargo metadata --format-version 1 >/dev/null

npx tsc --noEmit
npx vitest run --reporter=dot --silent
cargo clippy --workspace --all-targets -- -D warnings
cargo nextest run --workspace --status-level fail

TAURI_SIGNING_PRIVATE_KEY=$(cat ~/.tauri/skinwatch-updater.key)
TAURI_SIGNING_PRIVATE_KEY_PASSWORD=$(security find-generic-password -s skinwatch-updater -a release -w)
export TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD
export VITE_SKINWATCH_SERVER=$server APPLE_SIGNING_IDENTITY='Apple Development' SKINWATCH_UPDATES=1
npx tauri build --bundles app,dmg --config '{"bundle":{"createUpdaterArtifacts":true}}'

app=target/release/bundle/macos/Skinwatch.app
codesign --verify --deep --strict "$app"
[[ $(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist") == "$version" ]] || fail 'Die App hat die falsche Version.'
cp target/release/bundle/dmg/Skinwatch_"$version"_aarch64.dmg "$out/"
cp "$app.tar.gz" "$out/Skinwatch_${version}_aarch64.app.tar.gz"
VERSION=$version NOTES=$notes REPO=$repo SIGNATURE=$(cat "$app.tar.gz.sig") node > "$out/latest.json" <<'NODE'
const { VERSION, NOTES, REPO, SIGNATURE } = process.env
const url = `https://github.com/${REPO}/releases/download/v${VERSION}/Skinwatch_${VERSION}_aarch64.app.tar.gz`
const platforms = { 'darwin-aarch64': { signature: SIGNATURE, url } }
console.log(JSON.stringify({ version: VERSION, notes: NOTES, pub_date: new Date().toISOString(), platforms }, null, 2))
NODE

[[ -z $(git status --porcelain | grep -vE '^ M (Cargo\.toml|Cargo\.lock|package\.json)$') ]] || fail 'Beim Bauen hat sich noch etwas geändert.'
if [[ -n $(git status --porcelain) ]]; then
  git commit -qm "Version $version" -- "${files[@]}"
fi
git push -q origin main
gh release create "v$version" "$out"/* --repo "$repo" --target "$(git rev-parse HEAD)" --title "Skinwatch $version" --notes "$notes"
git fetch -q origin --tags
