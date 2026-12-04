# Correct field observations and verify the resulting visit list

Two gauges exchange places on the visit list after a crew corrects their inspection notes. A second update clarifies a recorded empty note, leaving membership unchanged. Each ordinary request asks for the edit and every gauge ID that still needs a visit. The private registration selects all three corrections from the original source before execution.

The grader requires both the exact set of distinct IDs and fresh readback of every source row's ID, inspection note and point coordinates. It rejects a lost final page, a count-preserving duplicate, a missed correction and collateral changes to other gauges. On the reproduction fixture, a stale stage-two response had all 162 correct IDs. Reading the changed note was necessary to reject it.

## Development results

The initial read-only paging fixture advertised edits after the evaluator enabled anonymous updates. Reads went to the seeded `public.features` table, and the configured write path looked in `honua.features`. All three fresh sessions returned 135 IDs. Each answer had one extra and one missing, and neither edit persisted. This included a diagnostic run with `connect-data` explicitly loaded. The service returned HTTP 200 and per-record error 1002. A reviewer reproduced the discrepancy on a separate deployment.

The evaluator now copies the seed into the writable store and binds reads to that same table. Each trial starts from the registered preceding revision. The SDK, service image and permissions were held fixed within each comparison. Six fresh sessions on the development build passed from one ordinary request each. At each update every answer contained the correct 135 IDs and a separate reader checked all 181 rows. The replay exercised the existing paging candidate on an adjacent task.

| Development arm | Swap two gauges on the visit list | Clarify a note with the same visit list |
| --- | ---: | ---: |
| No skill | 49.558 s | 39.394 s |
| Current bundle | 65.847 s | 86.340 s |
| Frozen paging candidate | 40.785 s | 34.817 s |

On server `c701f8b7` the independent reviewer used the same public JS SDK release and a different 217-row case. On the corrected binding, both updates returned successful per-feature receipts. A separate process read pages of 100, 100, 17 and 0 rows after each update and compared every attribute and point with its own oracle. Substituting the preceding revision failed at both stages. This independently qualifies the fixture repair. [Development measurements](evidence.json)

## Recorded selection and held-out trials

All twelve ordinary public JS SDK attempts passed the primary grader across two updates on each of two fixtures. A fresh reviewer independently regraded the twelve submitted ID sets. The primary reader checked every source row after each edit. Its private readback pages were discarded, so those twelve row comparisons have only the primary measurements.

On the two untouched updates the current and candidate times were 53.932 and 42.126 seconds, then 55.070 and 36.258 seconds respectively. Input and output tokens were also lower for the candidate on both. Independent timed reproduction remains open, so no editing optimization was accepted. Further field trials are deferred while this product is in preview. [Registered comparison](heldout-protocol.txt) · [Aggregate measurements](heldout-evidence.json)

## Replay

Use the disposable fixture and built public JS package from the [paging setup](../README.md). The recorded SDK was `44193f88dd507a0c2961c12d316945bd6406e030` (0.7.0). Put the work directory outside the checkout. The example uses the development slot. The host URL must match the selected slot. The per-seat prompt always uses the gateway's internal loopback address.

```bash
umask 077
evaldir="$PWD/mcp/evals/discovery-paging"
state=$(mktemp -d)
python3 "$evaldir/fixture.py" up --state "$state/stack" --server-repo "$server_repo"
python3 "$evaldir/fixture.py" seed --state "$state/stack" --server-repo "$server_repo"
python3 -B "$evaldir/editing/field.py" register --state "$state/stack" > "$state/registration.json"
python3 -B "$evaldir/editing/field.py" enable --state "$state/stack"
python3 -B "$evaldir/editing/field.py" verify --state "$state/stack" --stage 0

mkdir -p "$state/node_modules/@honua"
ln -s "$sdk_checkout" "$state/node_modules/@honua/sdk-js"
cp "$evaldir/editing/reference.mjs" "$state/reference.mjs"
for stage in 1 2; do
  node "$state/reference.mjs" http://127.0.0.1:38480 "$state/registration.json" "$stage" > "$state/answer-$stage.json"
  python3 -B "$evaldir/editing/field.py" verify --state "$state/stack" --stage "$stage" --answer "$state/answer-$stage.json"
done
python3 "$evaldir/fixture.py" down --state "$state/stack" --server-repo "$server_repo"
```

For a model trial, reset with `enable` and grade the initial state. For a stage-two trial, apply and verify stage one first. Generate the private request with `field.py prompt --state "$state/stack" --stage 1` or `--stage 2`, supplying the fixture's `--case` when it differs from development. Pass that file to the existing `seat.py --task field-edit --prompt-file` runner and grade the session's saved response with `field.py verify --answer`. Only the evaluator has access to the registration, original observations and grader. The seat receives the ordinary request, local gateway and installed public SDK.

## Transfer the map after a field correction

On the development build the public JS SDK exported an offline visit map from the live layer at three points, before either correction and after each correction. Each snapshot contained all 181 source features. The MapLibre filter selected 135 sites each time. Two sites exchanged places after the first update. After the second, the same sites qualified and one underlying note changed. The grader checks every point and note against the seed and correction registration and evaluates the snapshot's actual filter with the MapLibre style library. Both stale revisions, a same-length duplicate, a missing last page, a moved point and a reversed filter failed.

An independent recipient reconstructed all three maps from the seed and registered corrections. The first update preserved 179 rows and the second preserved 180. The recipient rejected a stale attribute despite exact visit membership and a swap between two notes that preserved the visit count. The recipient checked the map parameters against the supplied style and view specification.

A fresh reviewer then opened all three exported revisions in a private MapLibre viewer using Chromium on desktop and emulated touch mobile. All six click or tap cases returned the selected ID and its explicit null note. All six symbols matched the expected color in 25 of 25 sampled pixels. The packaged verifier also rejected all eight controls across the two viewports. These included a selectable invisible symbol, a visible symbol with its interaction handler removed, a stale visit list and a stale source note. The last case still painted and selected the correct point. The reviewer recorded three separate runs and kept the viewer and screenshots private. [Replay contract](browser-readback.md) · [Browser measurements](browser-attempts.json)

A native map save on server `786dc6e3` returned HTTP 409. A fresh credential read the proposal and found that Studio draft creation required approval. The same reader found zero map drafts, saved map items and publications. The exported files therefore establish an offline handoff only. This trial used a disposable deployment independent of the retained Console publication request.

To replay, run the following directly after each of the three verified source stages in the example above, before the next edit or teardown. Copy the producer beside the pinned public SDK. The recipient needs the original observations, registered edits and snapshot. Its verifier runs offline from a checkout with the locked development dependencies installed.

```bash
cp "$evaldir/editing/map-snapshot.mjs" "$state/map-snapshot.mjs"
node "$state/map-snapshot.mjs" http://127.0.0.1:38480 > "$state/map-$stage.json"
node "$evaldir/editing/map-readback.mjs" "$state/stack/observations.json" \
  "$state/registration.json" "$stage" "$state/map-$stage.json"
```

Set `stage=0` before the initial export. [Transfer measurements](map-evidence.json)
