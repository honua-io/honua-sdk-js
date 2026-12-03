# Independent GP review

The catalog candidate failed the frozen selection criterion. All three model seats attempted the requested planar buffer. Each received an operator-approval requirement before the server created a job. The candidate alone supplied a known EPSG:3857 declaration on its input FeatureCollection. All three supplied the requested point, radius and projected source CRS. No result polygon existed for any of the three. The selection rule therefore stopped the final and reviewer model trials. No human approved an execution during the benchmark.

| Selection arm | Exact jobs | Seconds | Tool calls | HTTP requests | Input tokens | Output tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| No skill | 0 | 53.388 | 8 | 11 | 458,734 | 969 |
| Official current | 0 | 77.430 | 7 | 10 | 477,308 | 1,048 |
| Catalog candidate, official bundle | 0 | 44.203 | 7 | 11 | 303,926 | 950 |

All three seats used the same prompt, model, effort, bootstrap role and tool view. The current and candidate installations had identical skill hashes and neither seat read a skill. Tool counts include local command calls. The token totals above are CLI-reported input and output. The machine-readable evidence also gives cached and reasoning counts. [Independent aggregate](independent-evidence.json)

## Historical regrade

Eight earlier model seats had eight distinct claimed jobs. The independent client used each seat's original instance and credential to read its terminal job state and fetch its artifact again. All eight artifact byte strings matched their respective model receipts. All eight selected plans contained the requested projected point and metric radius. All eight geometries had a single ordered exterior ring with vertices on the requested radius, and all eight numeric answers matched the measured output.

The historical development current seat and both exploratory guide seats retained their passes. The other five emitted geometries declared EPSG:4326 and retained their failures. The archived grader freeze covered the two grader sources. Historical case provenance rests on the saved case, the corresponding saved prompt, the prompt fingerprint in each model receipt and the actual submitted plan. The rebuilt selection case additionally matched its preregistered digest. Six historical scripted reference, control and harness attempts lacked model answers and model receipts. They are listed separately in the original evidence. [Historical attempts](evidence.json)

## Verifier controls

The supplemental checker centers vertices on the input point, measures area by trapezoidal integration, tests every vertex's distance from the center and requires angular steps to proceed in one direction for exactly one revolution. It associates the actual submitted point and distance with the claimed job. It then checks the retrieved package identity, the independent digest of the emitted bytes, and the agent's reported measurements.

Thirteen offline control cases exercise both graders using an in-process substitute for the readback transport. Both accept the valid case and reject a translated case, incorrect CRS, a polygon with a hole, a stale reported job, another job's retrieval and use of ideal disk area. The supplemental checks also reject a distorted polygon with a matching envelope and near-disk area, a backtracked edge, mismatched retrieved bytes, a substituted plan input, the wrong registered case digest and a missing independent digest. A fresh service readback is required for any qualifying pass. [Reproducible controls](test_independent.py)

## Reproduction

Run the following commands from this directory. For offline controls, only Python and Node are required. For a retained seat, install the repository's MCP dependencies, point the native client at that seat's existing loopback service and store the new digest outside the checkout. The digest file contains private identifiers. The Python audit writes content-free checks to stdout.

```sh
python3 -m unittest -v test_independent

umask 077
HONUA_BASE_URL="$ORIGIN" node artifact-digest.mjs \
  "$KEY" "$PRIVATE/frozen-readback.json" "$PRIVATE/new-independent-digest.json"
python3 independent.py --run "$PRIVATE/runs/$RUN" --case "$PRIVATE/case.json" \
  --prompt "$PRIVATE/prompt.txt" --readback "$PRIVATE/frozen-readback.json" \
  --digest "$PRIVATE/new-independent-digest.json" --case-sha256 "$REGISTERED_CASE_SHA256"
```

Omit the digest and readback arguments for an attempt with no job. Omit the case hash only when the historical registration lacks one. Missing independent service readback prevents a pass. [Independent checker](independent.py) [Native readback](artifact-digest.mjs)
