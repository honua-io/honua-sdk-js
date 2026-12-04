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

The replay exercises process exit after acknowledgement. The ordinary-language receiving-agent trial, loss of the acknowledgement before the sender saves the ID, and least-privilege authorization remain open.
