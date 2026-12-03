# Replay the .NET comparison

The reference program and the fresh model trials use .NET SDK packages from Honua 6.4.0, revision `5060d82321fa7a6e5cb96403b681bb6c47805e78`. Build from a clean checkout of that revision. The examples below assume Bash, Docker, a configured fleet `remote-run` shim, and the fixture and private state directory from the [parent instructions](../README.md).

## Compiled reference program

From the JS repository root, set `sdk_checkout` to the absolute path of the clean .NET SDK checkout. Set `HONUA_REMOTE_RUN` to the full path of the installed fleet shim if it is outside the shell's PATH. Pass staging paths as separate arguments so the shim can upload the sources and retrieve the final archive.

```bash
umask 077
evaldir=$(realpath mcp/evals/discovery-paging)
sdk_checkout=$(realpath ../honua-sdk-dotnet)
reference=$(mktemp -d "$(realpath "$state")/dotnet-reference-XXXXXXXX")
mkdir "$reference/source" "$reference/publish"
cp "$evaldir"/dotnet/{Program.cs,Paging.csproj} "$reference/source/"
(
  cd "$sdk_checkout"
  "${HONUA_REMOTE_RUN:-remote-run}" bash -c 'set -euo pipefail
    cp global.json "$1/global.json"
    dotnet publish "$1/Paging.csproj" -c Release -p:HonuaSdkRoot="$PWD" -o "$1/bin/publish" -m:4
    tar -C "$1/bin/publish" -czf "$2" .' bash "$reference/source" "$reference/publish.tar.gz"
)
tar -C "$reference/publish" -xzf "$reference/publish.tar.gz"
"$reference/publish/Paging" http://127.0.0.1:38480 'Harbor gauges' 'inspection note' 3 \
  > "$reference/result.json" 2> "$reference/http.jsonl"
python3 "$evaldir/grade.py" "$state/dev/observations.json" --answer "$reference/result.json"
```

The final executable requires a compatible Linux host with the .NET 11 runtime. Its four arguments are the server root, collection display title, nullable field label and positive page size. The example looks up the collection and property through public OGC Features methods and follows SDK page iteration. A successful result contains the IDs in response order, SDK version, request count, page sizes and elapsed time. The trace and result belong in private state. Omitting the `HonuaSdkRoot` build property selects the versioned NuGet package and requires a configured package source carrying that version.

## Fresh model trials

The seat image contains the published umbrella `Honua.Sdk` assemblies and their XML API documentation. Each agent writes and executes its own PowerShell using the public .NET types. The seat has no C# build step. Its launcher only loads the installed assemblies and invokes the agent's script. The reference program, its result, fixture sources and host verifier stay outside the seat image.

```bash
bash "$evaldir/dotnet/seat/build-image.sh" "$sdk_checkout" "$state/dotnet-build"
for arm in none current candidate; do
  bundle=()
  if [[ $arm != none ]]; then bundle=(--skills "$state/$arm-bundle"); fi
  python3 "$evaldir/seat.py" --state "$state" --case development --surface sdk-dotnet \
    --arm "$arm" "${bundle[@]}" --layer 'Harbor gauges' --source "$state/dev/observations.json"
done
```

Prepare the named current and candidate bundles using the [comparison protocol](../PROTOCOL.md). The builder uses the fleet shim for the full SDK publish, then assembles an image locally from the resulting binaries and pinned runtime images. Record the image ID and SDK revision in each trial. Compare the three .NET seats with one another. The C# reference is a separate measurement of the public API.
