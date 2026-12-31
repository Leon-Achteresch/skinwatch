#!/bin/sh
set -eu

here=$(cd "$(dirname "$0")" && pwd)
export CS2_DIR="${CS2_DIR:-$here/work}"
export CS2_TOOLS="${CS2_TOOLS:-$CS2_DIR/tools}"
export DOTNET_ROOT="$CS2_TOOLS/dotnet" DOTNET_CLI_HOME="$CS2_TOOLS/dotnet-home" NUGET_PACKAGES="$CS2_TOOLS/nuget-packages"
export DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1

for tool in node npm bun git curl cwebp ffmpeg; do
  command -v "$tool" >/dev/null || { echo "$tool fehlt" >&2; exit 1; }
done
mkdir -p "$CS2_TOOLS/vrf-feed"

if [ ! -x "$DOTNET_ROOT/dotnet" ]; then
  curl -fsSL https://dot.net/v1/dotnet-install.sh -o "$CS2_TOOLS/dotnet-install.sh"
  bash "$CS2_TOOLS/dotnet-install.sh" --channel 10.0 --install-dir "$DOTNET_ROOT" --no-path
fi

if [ ! -x "$CS2_TOOLS/depot-downloader/DepotDownloader" ]; then
  rm -rf "${CS2_TOOLS:?}/depot-downloader-src"
  git clone -q https://github.com/SteamRE/DepotDownloader.git "$CS2_TOOLS/depot-downloader-src"
  cd "$CS2_TOOLS/depot-downloader-src"
  git checkout -q d4a47ed109ac9ecbaac6d225492254761f67bb76
  git apply "$here/pipeline/depotdownloader.patch"
  "$DOTNET_ROOT/dotnet" build DepotDownloader/DepotDownloader.csproj -c Release -o "$CS2_TOOLS/depot-downloader" -v quiet
fi

package="$CS2_TOOLS/vrf-feed/ValveResourceFormat.20.1.7467.nupkg"
if [ ! -f "$package" ]; then
  curl -fsSL https://github.com/ValveResourceFormat/ValveResourceFormat/releases/download/20.1/ValveResourceFormat.nupkg -o "$package.part"
  echo "640e8612e09654ac2e0e9c74d076e0ddc1f72ea61ba6e7f5efeaa84565f9d3ee  $package.part" | shasum -a 256 -c -
  mv "$package.part" "$package"
fi
"$DOTNET_ROOT/dotnet" build "$here/pipeline/shader-dump" -c Release -o "$CS2_TOOLS/shader-dump" "-p:BaseIntermediateOutputPath=$CS2_TOOLS/shader-dump-obj/" -v quiet

cd "$here/pipeline"
node fetch.mjs
node convert-shaders.mjs
node build.mjs --plan "$CS2_DIR/textures.txt"
node fetch.mjs "$CS2_DIR/textures.txt"
node build.mjs
node sounds.mjs
node agentposes.mjs
npm ci --prefix ../viewer --no-audit --no-fund
npm run build --prefix ../viewer
node pack.mjs
node maps.mjs
bun light.ts "$CS2_DIR/delivery/maps"
