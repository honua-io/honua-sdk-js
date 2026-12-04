# Recover a JavaScript buffer job in Python

This development reference checks a handoff between two processes. JavaScript submits an asynchronous planar buffer and exits after saving its acknowledgement. Python receives only a service origin and the job ID. It uses the public `job` and `job_results` methods and measures the polygon it reads. A separate verifier checks the inputs on the wire, the ordering of the processes, the number of submissions, the job and result identities, the returned bytes, and the geometry against a registered case.

## Replay

Use a dedicated loopback service from the [projected-buffer fixture](../README.md#reproduction). The recorded build is `c701f8b7`. Use Node 22, a private Node workspace with the frozen public `@honua/sdk-js` 0.7.0 package installed in its `node_modules`, and a fresh Python environment installed from the pinned `honua-sdk` 0.5.1 wheel. The wheel SHA-256 is `a8a070345c795edf090600e2b958e2b81b54a2587590aeb245524c9b6421783d`. The reviewer found differences in 74 of 191 source modules in an existing environment bearing the same version. A fresh offline install matched all 191 modules.

In private state outside the checkout, register two synthetic case files. Each contains numeric `x`, `y`, and positive `radius` in EPSG:3857. Use different centers and the same radius to make an area-only verification insufficient. Record the two SHA-256 digests before executing. From `mcp/evals/discovery-paging`, run the following with an unused private evidence directory.

```bash
umask 077
python3 -B replay.py handoff --origin "$ORIGIN" --key "$FIXTURE/mcp.key" \
  --js-modules "$NODE_WORKSPACE/node_modules" --python "$PYTHON_CLIENT" \
  --older-case "$OLDER_CASE" --older-sha256 "$REGISTERED_OLDER_SHA256" \
  --case "$CURRENT_CASE" --case-sha256 "$REGISTERED_CURRENT_SHA256" \
  --state "$PRIVATE_EVIDENCE"
```

The runner records traffic separately for each client and injects the fixture credential on its local OGC Processes relay. Both jobs must pass the independent live grader. The old job must still serve its successful status and original polygon after the new job finishes. The verifier must reject the old ID paired with the new geometry and the new ID paired with the old geometry. The command exits nonzero on failure and writes its aggregate to `report.json` under the private directory. Keep the private directory, client logs, job IDs and polygons out of source.

On the frozen build, an independent reviewer recovered both jobs in 3.596 seconds. JavaScript submitted each job once and Python made four successful reads in total. All 24 artifact checks passed. The reviewer then fetched both jobs and polygons directly. Swapping job IDs failed the identity check. Swapping equally sized polygons failed the bounds check. During development, a missing JavaScript installation silently selected an ancestor package with the same version. The runner now checks the physical package location before import. The repeated empty-installation trial generated zero HTTP requests. [Aggregate observations](evidence.json)

## Next-shift receiver trial

A reviewer registered an unseen pair of synthetic buffers and calculated both polygons before the JavaScript sender submitted either job. After both sender processes exited, two fresh agents received the same shift request. Each had to recover the replacement job, report its projected bounds and area, and save the returned Feature for a colleague. The older job was still readable and had the same area. Both sessions used the public Python SDK through a read-only relay. [Matched conditions and measurements](receiver-evidence.json)

| Installed skills | Verified on first request | Elapsed | Input tokens (cached portion) | Output tokens | Shell calls (failed) |
| --- | --- | ---: | ---: | ---: | ---: |
| None | Yes | 43.138 s | 99,658 (89,344) | 1,156 | 5 (1) |
| Current eight | Yes | 48.490 s | 126,883 (114,688) | 1,431 | 6 (3) |

Each receiver read the replacement's status twice and results twice, saved the exact returned Feature and made zero submissions. Each recovered from its own failed commands without human intervention. Neither opened a skill. This pair establishes a baseline on one task. No candidate edit was evaluated.

The reviewer fetched both results directly, checked the agents' answers and saved polygons against the registered geometry, and reconciled observed SDK requests with relay receipts. Substituting the complete older answer failed. Pairing the current ID with the older polygon also failed, even though the reported area matched. To recheck the saved file alone, supply a fresh direct results response for the replacement and the case digest recorded before submission.

```bash
python3 -B geoprocessing/ogc/handoff/saved_footprint.py \
  --case "$CURRENT_CASE" --case-sha256 "$REGISTERED_CURRENT_SHA256" \
  --results "$PRIVATE_CURRENT_RESULTS" --artifact "$PRIVATE_SAVED_FOOTPRINT"
```

This check compares the saved Feature with the returned Feature and with the registered 32-vertex planar buffer on the tested build. The reviewer also ran it with the older Feature against each results response. Both substitutions exited nonzero.

## Lost acknowledgement

On server `c701f8b7`, a fresh JavaScript SDK process recovered the original buffer job by reusing the operation key saved before submission. The relay received a successful upstream response and closed the socket before sending any response bytes to the first process. That process exited with an error and left no job ID. The retry returned the same ID. A third process used the same inputs with a new key. It created a distinct successful job with the same polygon. The verifier rejected both the duplicate job's receipt and a claim that only one job existed after the duplicate was created.

Use the dedicated loopback fixture and frozen public JS SDK 0.7.0 described above. Record the digest of a synthetic case before execution. The command generates private operation keys and compares the job registry before submission, after the lost response, after retry, and after the duplicate control. It also checks the returned polygons against the registered center, radius and projected CRS.

```bash
python3 -B replay.py lost-ack --origin "$ORIGIN" --key "$FIXTURE/mcp.key" \
  --js-modules "$NODE_WORKSPACE/node_modules" \
  --case "$CURRENT_CASE" --case-sha256 "$REGISTERED_CURRENT_SHA256" \
  --state "$PRIVATE_EVIDENCE"
```

| Development run | Elapsed | SDK submissions | Verifier reads | New jobs after loss / retry / control | Result |
| --- | ---: | ---: | ---: | --- | --- |
| Initial reference | 2.494 s | 3 | Unknown | 1 / 1 / 2 | Passed |
| Reference with request-body comparison and read counts | 2.373 s | 3 | 9 | 1 / 1 / 2 | Passed |
| Independent implementation on a fresh deployment | 1.802 s | 3 | 8 | 1 / 1 / 2 | Passed |

The independent reviewer used three fresh JS processes with automatic retries disabled and a separately implemented relay. The three requests had identical bodies. Four registry reads, two status reads and two result reads established both job identities and both projected polygons. Each run included one recovery attempt, one deliberate duplicate, and zero human interventions. The saved-acknowledgement JS-to-Python regression replay passed all 24 independent artifact checks and both stale substitutions in 4.031 seconds.

These are scripted development runs with the fixture bootstrap credential. Agent first-pass success, actual model token usage and optimization cost for this recovery workflow are unknown. The next qualification needs fresh matched agents. Scoped service authorization and a second server build also remain open.
