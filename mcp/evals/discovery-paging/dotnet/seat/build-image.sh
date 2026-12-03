#!/usr/bin/env bash
set -euo pipefail
if [[ $# -ne 2 ]]; then
  echo "Usage: bash build-image.sh <clean honua-sdk-dotnet checkout> <private staging directory>" >&2
  exit 2
fi
umask 077
recipe=$(cd -- "$(dirname -- "$0")" && pwd)
checkout=$(cd -- "$1" && pwd)
mkdir -p -- "$2"
staging=$(mktemp -d -- "$(cd -- "$2" && pwd)/seat-XXXXXXXX")
revision=$(git -C "$checkout" rev-parse HEAD)
if [[ $revision != 5060d82321fa7a6e5cb96403b681bb6c47805e78 ]]; then
  echo "The 6.4.0 replay image requires SDK revision 5060d82321fa7a6e5cb96403b681bb6c47805e78." >&2
  exit 2
fi
if [[ -n $(git -C "$checkout" status --porcelain) ]]; then
  echo "The SDK checkout has local changes. Use the clean revision recorded for this comparison." >&2
  exit 2
fi
(
  cd -- "$checkout"
  "${HONUA_REMOTE_RUN:-remote-run}" bash -c 'set -euo pipefail
    out=$(mktemp -d)
    trap '\''rm -rf -- "$out"'\'' EXIT
    dotnet publish src/Honua.Sdk/Honua.Sdk.csproj -c Release -f net11.0 -o "$out" -m:4
    tar -C "$out" --exclude="*.pdb" -czf "$1" .' bash "$staging/sdk.tar.gz"
)
install -m 644 "$recipe"/{Dockerfile,honua-pwsh,invoke.ps1} "$staging/"
docker build --build-arg "SOURCE_REVISION=$revision" --tag honua-eval-sdk-dotnet:6.4.0 "$staging"
