# Reproduce discovery and paging

Use this evaluation tree with the JS packages and baseline skills at `83502e99`, a server clone containing `786dc6e3`, Docker Compose, Node 22, npm and Python 3.12. Use a private directory outside the checkout. The fixture starts a pinned server image and a local PostGIS container. It owns the compose projects whose names begin with `honua-skill-paging`. Run these commands from the JS repository root.

```bash
umask 077
state=$(mktemp -d)
evaldir=mcp/evals/discovery-paging
server_repo=../honua-server
npm ci
npm run build
node scripts/prepare-split-packages.mjs
npm ci --prefix mcp
npm run build --prefix mcp
npm run verify:skills
npm run docs:mcp-scorecard:check
python3 "$evaldir/fixture.py" up --state "$state/stack" --server-repo "$server_repo"
python3 "$evaldir/fixture.py" seed --state "$state/stack" --server-repo "$server_repo"
python3 "$evaldir/grade.py" "$state/stack/observations.json" --challenge 100
```

The server migration and seed require the pinned configuration. Allow time for a cold PostGIS image build and migrations. The HTTP and database ports bind to loopback. The stock server enforces a minimum page cap of 100. The development case contains 181 records, including 135 matches. Store each provider response privately and grade it against the original observations.

```bash
export HONUA_BASE_URL=http://127.0.0.1:38480
node examples/discover-filtered-ids.mjs "$HONUA_BASE_URL" 'Harbor gauges' inspection_note > "$state/js.json"
python3 "$evaldir/grade.py" "$state/stack/observations.json" --answer "$state/js.json"

# Load only the local bootstrap key for these references.
HONUA_API_KEY=$( . "$state/stack/stack.env" && printf '%s' "$HONUA_ADMIN_PASSWORD" )
export HONUA_API_KEY
printf '%s' "$HONUA_API_KEY" > "$state/native.key"
chmod 600 "$state/native.key"
node "$evaldir/catalog.mjs" "$state/catalog" > "$state/catalog-summary.jsonl"
for mode in native standalone proxy; do
  node "$evaldir/mcp-reference.mjs" --mode "$mode" --layer 'Harbor gauges' --output "$state/$mode.json"
  python3 "$evaldir/grade.py" "$state/stack/observations.json" --answer "$state/$mode.json"
done
unset HONUA_API_KEY
```

The standalone reference uses REST by default. Set `HONUA_TRANSPORT=grpc-web` to rerun with the standalone deployment default. The native and proxy references use the local MCP key. The public SDK paths access the anonymous data service. Run the Python example in an environment with the pinned wheel and dependencies from `python-seat/requirements.txt`.

```bash
python3 "$evaldir/python-reference.py" --url "$HONUA_BASE_URL" --layer 'Harbor gauges' --page-size 100 --output "$state/python.json"
python3 "$evaldir/grade.py" "$state/stack/observations.json" --answer "$state/python.json"
```

The .NET example uses the supported OGC Features package. Use the repository's remote build shim to publish `dotnet/Paging.csproj` against a pinned SDK checkout or released package. Read the .NET example's argument handling before invoking the published program. Grade its output using the same verifier.

## Fresh agents

Read [the comparison protocol](PROTOCOL.md) before opening a held-out case. Seat execution requires a local Codex CLI and a separately authenticated Codex profile. Docker mounts a copy of its auth file for the single run and removes it at teardown. The isolated server and an inference gateway are the seat's only network connections. Select each SDK or MCP surface using the harness flag. The user prompt remains the same within the task. `--force-skill` marks a diagnostic retry. Keep its score separate.

```bash
seat_image=node@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
docker pull "$seat_image"
python3 "$evaldir/seat.py" --help
python3 "$evaldir/seat.py" --state "$state" --case development --arm none --surface sdk-js \
  --layer 'Harbor gauges' --source "$state/stack/observations.json" --codex "$(command -v codex)"
python3 "$evaldir/measurements.py" "$state/runs" > "$state/metrics.jsonl"
```

Install both admitted JS skills for current and candidate trials. The skill bundle root supplied to `--skills` contains one directory per skill. Determine the current bundle from the baseline commit and use the qualified candidate verbatim. Use `--mcp-key-file` for native and proxy seats. It accepts a 0600 file containing only the local bootstrap key. The Python seat image builds from `python-seat/Dockerfile`. Inspect the actual model ID and CLI usage from each run. A null token field means unavailable. Cached input is a subset of input.

For selection use `--slot selection --case selection` in a separate state directory for fixture setup and seed. Pass `--fixture-network honua-skill-paging-selection_default` and the selection observations to the seat. Substitute `final` for the untouched evaluation. Native and proxy seats also need `--mcp-key-file` pointing to the key from that slot's own `stack.env`. Each seat sees a single fixture at its own loopback URL. Use `fixture.py down` with the matching state and slot once done. It deletes only that compose project's disposable volumes. Keep raw output, secrets and generated apps in private state. Only export the allowlisted observations.

The [compiled .NET replay](dotnet/README.md) includes its remote build and the evaluation image. The SDK example and the deterministic probes are reference implementations. The seat has a clean working directory and a separate profile on each invocation. Use a native Codex distribution that supplies the nearby vendor binaries expected by the seat runner. Preserve a frozen SDK/MCP build before running concurrent seats. `--js-build` accepts its root. Run `fixture.py check` with the matching state, case, slot and server repo before scored sessions. It reads through the live feature endpoint and compares the fixture to the independently derived source IDs.

Prepare the shared frozen build and the installed operator bundles from the repository root. The build commands above populate the two dist trees. For the server skill bundle use the roster revision in [the inventory](INVENTORY.md).

```bash
mkdir -p "$state/public-js/dist" "$state/public-js/mcp/dist" "$state/current-operator" "$state/candidate-operator" "$state/baseline"
cp package.json "$state/public-js/"
cp mcp/package.json "$state/public-js/mcp/"
cp -a dist/src dist/packages dist/config "$state/public-js/dist/"
cp -a mcp/dist/src "$state/public-js/mcp/dist/"
git archive 83502e99 skills | tar -x -C "$state/baseline"
mkdir -p "$state/server-baseline"
git -C "$server_repo" archive 5fc3d086e71dd1a288f5e76831b4420d372c994e skills | tar -x -C "$state/server-baseline"
for arm in current candidate; do
  cp -a "$state/server-baseline"/skills/honua-* "$state/$arm-operator/"
done
cp -a "$state/baseline"/skills/connect-data "$state/baseline"/skills/build-a-map-app "$state/current-operator/"
cp -a skills/connect-data skills/build-a-map-app "$state/candidate-operator/"
for arm in current candidate; do
  mkdir -p "$state/$arm-bundle"
  cp -a "$state/$arm-operator/connect-data" "$state/$arm-operator/build-a-map-app" "$state/$arm-bundle/"
done
```

Use `--js-build "$state/public-js"` for fresh JS/MCP seats. The reference directory convention is development in `$state/stack`, selection in `$state/selection-stack`, final in `$state/final-stack` and independent reproduction in `$state/reviewer/stack`. For each additional fixture pass **both** `--slot` and `--case` to up, seed and check. The following Bash commands run and independently grade the three reproduction arms. Each invocation writes its private response below the same review directory.

```bash
(
set -e
review="$state/reviewer"
for action in up seed check; do
  python3 "$evaldir/fixture.py" "$action" --state "$review/stack" --slot reproduction \
    --case reproduction --server-repo "$server_repo"
done
for arm in none current candidate; do
  bundle=()
  if [[ $arm != none ]]; then bundle=(--skills "$state/$arm-bundle"); fi
  python3 "$evaldir/seat.py" --state "$review" --case reproduction --task ids --surface sdk-js \
    --arm "$arm" "${bundle[@]}" --fixture-network honua-skill-paging-reproduction_default \
    --layer 'Inlet observation sites' --source "$review/stack/observations.json" --js-build "$state/public-js"
done
node "$evaldir/independent-grade.mjs" "$review"
)
```

Use `$state/baseline/skills` for the current two-skill paging arm and this checkout's `skills` directory for the candidate. The wider operator trials use the eight-skill directories above. The fixture generator defines all four case identities. Shut down each initialized fixture with its own slot and state, for example `python3 "$evaldir/fixture.py" down --state "$state/final-stack" --slot final --server-repo "$server_repo"`.

[Workflow outcomes and replay](WORKFLOWS.md) · [Paging results](REPORT.md) · [Inventory](INVENTORY.md) · [Optimization provenance](OPTIMIZATION.md)

## Compare two server builds

Use a server checkout containing both source revisions, with each pinned server image available to Docker. The recorded second digest identifies a locally built image. Set `PYTHON_CLIENT` to a Python interpreter with the pinned wheel installed and `DOTNET_CLIENT` to the published Paging executable. Set `DOTNET_ROOT` if needed. `JS_ROOT` points to a built SDK and MCP checkout containing the same reference programs. Choose two free fixture slots and use the same case on both.

```bash
set -e
umask 077
evaldir=mcp/evals/discovery-paging
states=$(mktemp -d)
ledger="$evaldir/evidence/paging-release-replay.json"
common=(--server-repo "$server_repo" --case final --python "$PYTHON_CLIENT"
        --dotnet "$DOTNET_CLIENT" --js-root "$JS_ROOT")
for build in baseline comparison; do
  slot=development
  if [[ $build == comparison ]]; then slot=final; fi
  rev=$(jq -r --arg build "$build" '.builds[$build].revision' "$ledger")
  image=$(jq -r --arg build "$build" '.builds[$build].image' "$ledger")
  python3 "$evaldir/replay.py" paging "${common[@]}" --state "$states/$build" \
    --slot "$slot" --server-revision "$rev" --server-image "$image" \
    > "$states/$build.json" || test -s "$states/$build.json"
done
python3 "$evaldir/replay.py" compare "$states/baseline.json" "$states/comparison.json"
```

The paging command exits nonzero on verification or preparation failure. The loop preserves both reports so the comparison can identify a regression and its owning repository. A preparation error, absent surface or failed verifier control makes the comparison invalid. A path that fails on both builds is reported as a gap and needs investigation. Use the private per-run logs to diagnose failures. This command runs reference programs and records no model-token measurement. For a previous SDK buffer run, use `python3 "$evaldir/replay.py" projected-buffer --help` for independent job and polygon readback.

When finished, release both disposable deployments using the same state and slot used to provision them.

```bash
python3 "$evaldir/fixture.py" down --state "$states/baseline/stack" --slot development --server-repo "$server_repo"
python3 "$evaldir/fixture.py" down --state "$states/comparison/stack" --slot final --server-repo "$server_repo"
```
