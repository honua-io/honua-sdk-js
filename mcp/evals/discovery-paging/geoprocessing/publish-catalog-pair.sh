#!/usr/bin/env bash
# Run from a disposable honua-server checkout containing only the frozen catalog edit.
set -euo pipefail
revision=${1:?provide the baseline commit adjacent to the edited catalog}
root=$(git rev-parse --show-toplevel)
cd "$root"
catalog=src/Honua.Geoprocessing/Core/Features/Geoprocessing/BuiltInProcessCatalog.cs
if [[ $(git rev-parse "$revision") != "$(git rev-parse HEAD)" ]] &&
   [[ $(git rev-parse "$revision") != "$(git rev-parse HEAD^)" ]]; then
  echo 'The matched build requires the baseline checkout or its direct build snapshot.' >&2
  exit 1
fi
work=$(mktemp -d)
cp "$catalog" "$work/candidate.cs"
trap 'cp "$work/candidate.cs" "$catalog"; rm -rf "$work"' EXIT
out="$root/artifacts/gp-catalog"
mkdir -p "$out"
settings=(-c Release -r linux-x64 --self-contained true -p:PublishAot=false
          -p:PublishTrimmed=false -p:HonuaStoreProfile=postgis -p:HonuaBuildProfile=full
          -p:HonuaProtocolProfile=all -p:HonuaSkipRepoAnalyzers=true -p:RunAnalyzersDuringBuild=false
          -p:HonuaUseSkiaNoDependencies=true -p:DebugType=None -p:DebugSymbols=false -m:4)
dotnet publish src/Honua.Server/Honua.Server.csproj "${settings[@]}" -o "$work/server"
tar -C "$work/server" -czf "$out/candidate-server.tgz" .
git show "$revision:$catalog" > "$catalog"
dotnet publish src/Honua.Server/Honua.Server.csproj "${settings[@]}" --no-restore -o "$work/server"
cp "$work/server/Honua.Geoprocessing.dll" "$out/baseline-Honua.Geoprocessing.dll"
sha256sum "$out/candidate-server.tgz" "$out/baseline-Honua.Geoprocessing.dll"
