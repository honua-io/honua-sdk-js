# Run a projected buffer with the public .NET SDK

The example discovers `geometry.buffer`, checks its declared inputs, submits a projected point, polls the acknowledged job and saves the returned GeoJSON Feature. A second invocation supplies conflicting embedded and declared coordinate systems. It requires the SDK to report the failed job and checks its terminal status.

Use the .NET SDK 6.4.0 checkout at `5060d82321fa7a6e5cb96403b681bb6c47805e78`, a Linux .NET 11 runtime, Node.js, Python 3 and a disposable local server with OGC Processes enabled. The [paging build instructions](../../../dotnet/README.md#compiled-reference-program) describe the remote shim. Set `sdk_checkout`, `origin`, `key_file` and `state` to the pinned checkout, the loopback server root, the private credential file and a private directory outside the repository.

```bash
set -euo pipefail
umask 077
example=$(realpath mcp/evals/discovery-paging/geoprocessing/ogc/dotnet)
run=$(mktemp -d "$(realpath "$state")/projected-buffer-XXXXXXXX")
mkdir "$run/source" "$run/publish"
cp "$example"/{ProjectedBuffer.csproj,Program.cs} "$run/source/"
(
  cd "$sdk_checkout"
  "${HONUA_REMOTE_RUN:-remote-run}" bash -c 'set -euo pipefail
    cp global.json "$1/global.json"
    dotnet publish "$1/ProjectedBuffer.csproj" -c Release -p:HonuaSdkRoot="$PWD" -o "$1/bin/publish" -m:4
    tar -C "$1/bin/publish" -czf "$2" .' bash "$run/source" "$run/publish.tar.gz"
)
tar -C "$run/publish" -xzf "$run/publish.tar.gz"
printf '%s\n' '{"x":210,"y":-130,"radius":19}' > "$run/case.json"
digest=$(sha256sum "$run/case.json" | cut -d' ' -f1)
python3 -B "$example/replay.py" --program "$run/publish/ProjectedBuffer" \
  --origin "$origin" --key "$key_file" --case "$run/case.json" \
  --case-sha256 "$digest" --state "$run/readback"
```

A loopback proxy counts the SDK's requests and ties each reported job ID to the server's acknowledgement of that client's submission. The grader then uses a fresh HTTP client to read each job and its results. It compares the successful results response with the bytes retrieved by the SDK and checks the saved polygon against the registered center, radius, vertices, area and CRS. It moves both the saved and returned feature by the same distance and requires rejection. For the failing job it checks the server's terminal failure document and the absence of a saved feature. The two invocations must return different job IDs. Output contains aggregate measurements. Raw receipts, geometry and stderr stay in the private run directory.

## Compiled reference results

The same compiled program passed on server revisions `786dc6e3` and `c701f8b7`. Each job was accepted. With a consistent projected CRS the job completed and returned the expected polygon. With an embedded SRID of 4326 and declared SRID of 3857, the job failed and identified the conflict. Its results endpoint returned HTTP 500 and the example wrote no feature.

A fresh reviewer repeated both invocations on both builds using a separately registered point and radius. The four job IDs were distinct. Both successful polygons had 32 vertices, had their centroid at the registered point and enclosed 99.3587% of the analytic circle area. The geometries matched across builds after parsing the GeoJSON. The servers differed in how they printed numeric values. The reviewer rejected a translated polygon with the correct area and a valid polygon attributed to the failed job. Build, replay and review measurements are separate from the ordinary-language sessions. [Aggregate ledger](evidence.json)

## Ordinary-language baseline

Two fresh agents received one request each on matching disposable deployments. The no-skill arm had an empty skill catalog. The current arm had the pinned two-skill bundle used for the .NET paging baseline. Both used PowerShell to call the public .NET assemblies and recovered from an initial error resolving a NetTopologySuite type. Neither opened a skill or received evaluator hints. Each submitted once, waited for that job and read its results.

| Development arm | First-pass checks | Elapsed | Input (cached subset) | Output | Command calls (failed) | Product HTTP calls |
| --- | --- | --- | --- | --- | --- | --- |
| No skill | 12/12 | 50.157 s | 199,235 (181,248) | 1,396 | 8 (1) | 4 |
| Current | 12/12 | 58.236 s | 255,915 (229,504) | 1,435 | 9 (1) | 7 |

A fresh reviewer read both jobs and fetched both results again. Each of the six reported fields agreed with independent remeasurement. For each run the reviewer rejected a shifted polygon with the same area and consistently shifted bounds, an incorrect area, an acknowledgement without terminal results, and a forged job ID. The current arm read its result three times before it returned the answer.

These are single development observations on one server build. The fixture was previously used in JS development. The ledger distinguishes the hash of the registered prompt file from the hash of the prompt after the runner strips its trailing newline. It records setup cost separately and uses JSON null for unknown costs. [Aggregate ledger](evidence.json)

To replay an ordinary-language seat, build the [.NET seat image](../../../dotnet/README.md#fresh-model-trials) and follow the [projected-buffer fixture and grading instructions](../README.md#reproduction). Use the same registered case, prompt and role for each arm. In the seat invocation, use `--surface sdk-dotnet` and omit the JS build argument. The .NET image exposes the public SDK assemblies and their XML documentation. The grader reads the finished job over a separate connection.

Diagnosing a previously accepted job is a separate developer request. Four matched cases verified that agents could identify its terminal failure with the public SDK and report the exact cause. [Diagnosis results and skill](DIAGNOSIS.md)

## Submitting a new job with the expanded catalog

The current bundle now includes the six server skills, two JS skills and the .NET skill for inspecting an existing job. A fresh three-way comparison tested whether an agent asked to *create* a buffer could find the procedure for submitting a job and measuring its returned polygon. Every session started with a fresh local server, the same public SDK assemblies and one ordinary request. All three arms used the same case and prompt within each comparison.

All six sessions submitted exactly one job and passed all 12 result checks. The candidate opened `run-process-job` unprompted on both cases. On development, current opened `inspect-process-job`. On selection, current completed the request without opening a skill.

| Case | Arm | Elapsed | Input (cached subset) | Output | Command calls (failed) |
| --- | --- | ---: | ---: | ---: | ---: |
| Development | No skill | 69.709 s | 331,786 (283,648) | 1,860 | 10 (1) |
| Development | Current | 59.476 s | 263,793 (239,232) | 1,689 | 10 (1) |
| Development | Candidate | 59.685 s | 196,381 (149,248) | 1,845 | 9 (0) |
| Selection | No skill | 57.829 s | 258,248 (222,720) | 1,505 | 10 (1) |
| Selection | Current | 50.267 s | 167,316 (148,992) | 1,428 | 7 (1) |
| Selection | Candidate | 162.337 s | 237,860 (205,568) | 1,829 | 11 (3) |

**Decision.** Reject the candidate. Compared with current it saved 67,256 input plus output tokens in development and took 0.209 s longer. On selection it used 70,945 more tokens and took 112.070 s longer. PowerShell could not choose a JSON serialization overload. Two attempted script edits relied on unavailable Python executables before the agent fixed the script and submitted the job. The registered rule stopped the comparison before the final and independent reproduction cases. Both remain unused.

A fresh reviewer audited the executed SDK calls and independently remeasured each retained polygon from the grader’s direct server readback. On all six seats the verifier rejected an acknowledgement without a result and a polygon shifted away from the requested point, even with matching area, shifted bounds and a matching result digest.

Resource2Skill acquired the pinned public .NET interface, its SDK tests and the compiled example. SkillLens represented the two original development experiences. Local extraction focused on resolving the geometry assembly and using the returned output. SkillOpt applied one bounded edit. Fresh sessions measured whether agents discovered and followed the procedure. The local transformation took 0.1264 s and made zero model calls. Total curation cost is unknown. [Method versions](../../../OPTIMIZATION.md)

To reproduce the candidate, build the nine-skill bundle using the revisions in the [diagnosis results](DIAGNOSIS.md#reproduce-a-case), then apply the research patch in a private checkout with that bundle under `skills/`. Check the SHA-256 of `skills/run-process-job/SKILL.md` against the registration. Use a new case and follow the ordinary-language replay instructions above. [Candidate patch](submit-candidate.patch) · [Registration and per-session measurements](submit-campaign.json)
