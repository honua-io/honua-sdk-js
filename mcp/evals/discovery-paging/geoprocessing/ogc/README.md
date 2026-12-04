# JavaScript SDK projected-buffer qualification

Two fresh agents ran the same ordinary-language development request on separate empty instances of server `c701f8b7`. Both found the process, submitted a job, waited, read the returned polygon and reported its EPSG:3857 bounds and measured area. Each needed one user request and zero human interventions. A fresh reviewer read both jobs directly from their respective servers, checked the public SDK execution trace and matched the saved outputs to the fresh results.

| Development arm | Verified | Elapsed | Input tokens | Cached input | Output tokens | Shell calls | Failed calls |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| No skill | 12/12 result checks, 8/8 SDK trace checks | 93.828 s | 236,869 | 216,064 | 1,365 | 10 | 2 |
| Current JS skills | 12/12 result checks, 8/8 SDK trace checks | 58.518 s | 207,272 | 178,048 | 1,202 | 8 | 0 |

The current arm opened `connect-data` without a hint. Both agents read large package declarations and printed the full process catalog. Each made two catalog requests, submitted once, polled twice, then retrieved results once. Both passed on the development case. The candidate subsequently passed the development case in 44.642 seconds using 155,603 total tokens. Cached input is included in input. The original ledger records the two baseline seats. [Content-free measurements and version fingerprints](evidence.json)

The disposable gateway forwarded the fixture bootstrap credential to the OGC Processes routes. This qualifies authenticated public SDK execution with that credential. Least-privilege process execution needs its own run. Native MCP approval handoff is a separate outcome. See the [native geoprocessing evaluation](../README.md) and [surface matrix](../../WORKFLOWS.md).

## Evidence and controls

The independent verifier reads the job directly from the paired server. It binds the answer to a gateway-observed submission, requires a successful terminal job with its own results link, and compares the fresh result bytes with the digest of the result the agent actually read. It checks the output member, geometry type, projected CRS, ring and radius, bounds and polygon area rounded to two decimal places. The reviewer also checked that the actual Node program imported the public package, used it for discovery and execution, and measured the returned artifact.

A second SDK client confirmed a real job transitioned from HTTP 201 to terminal failure. The independent reviewer obtained HTTP 500 on result retrieval and verified that the positive grader rejected a success claim for that job. Five other live challenges covered an ideal circle area, another job's identity, a wrong output member, the wrong CRS, and a mismatched result digest. Eight offline control groups also passed. [Live failure control](terminal-failure.mjs) · [Offline controls](independent_controls.py)

## Reproduction

Use the [seat and frozen public JS build instructions](../../README.md) and a disposable build of the server revision recorded in the ledger. Start in `mcp/evals/discovery-paging`. Use one unused slot and a new private state directory per arm. On disk outside the checkout, register a synthetic case with numeric `x`, `y` and positive `radius` in EPSG:3857. Before any seat runs, record its SHA-256. Write one ordinary-language request that supplies those values, asks to run a planar buffer on the seat service and measure the returned polygon, and asks for JSON fields `jobId`, `outputId`, `status`, `crs`, `bounds` (xmin, ymin, xmax, ymax) and `area` (square metres to two decimals). Keep the private case, prompt and registration fixed across arms.

Set `SLOT`, `STATE`, `SERVER_REPO`, `SERVER_IMAGE`, `PUBLIC_JS`, `PROMPT_FILE`, `CASE_FILE`, `CASE_SHA256` and `ARM` to the chosen slot, private state and pinned inputs. For the current arm set `BUNDLE` to this checkout's `skills` directory. Each seat reaches the local service at `http://127.0.0.1:38480`.

```bash
umask 077
python3 geoprocessing/instance.py --state "$STATE" --slot "$SLOT" \
  --server-repo "$SERVER_REPO" --server-image "$SERVER_IMAGE" \
  --server-revision c701f8b79b50b02aaf22437111e342342720d74d
skills=()
if [[ $ARM != none ]]; then skills=(--skills "$BUNDLE"); fi
python3 seat.py --state "$STATE" --case one-off-dev --layer unused \
  --surface sdk-js --task projected-buffer --arm "$ARM" "${skills[@]}" \
  --js-build "$PUBLIC_JS" --prompt-file "$PROMPT_FILE" \
  --fixture-network "honua-qualification-gp-${SLOT}_default" \
  --process-key-file "$STATE/mcp.key" --role-label authenticated-process \
  > "$STATE/attempt.json"
run="$STATE/runs/$(jq -r .run "$STATE/attempt.json")"
origin="http://127.0.0.1:$((41101 + 3 * SLOT))"
python3 geoprocessing/ogc/independent_grade.py --origin "$origin" \
  --receipt "$run/http.jsonl" --case "$CASE_FILE" --case-sha256 "$CASE_SHA256" \
  --answer "$run/workspace/response.txt" --key "$STATE/mcp.key" \
  --private "$STATE/independent-readback" > "$STATE/score.json"
python3 geoprocessing/ogc/independent_controls.py
```

For a deterministic public SDK reference, copy `reference.mjs` and `terminal-failure.mjs` into a separate private Node workspace with the recorded public package installed. On a dedicated reference instance, run `HONUA_KEY_FILE="$STATE/mcp.key" node reference.mjs "$origin" "$CASE_FILE"` and `HONUA_KEY_FILE="$STATE/mcp.key" node terminal-failure.mjs "$origin"`. Redirect outputs to private state. Keep the reference jobs off the model-seat instances.

## Registered comparison and decision

Keep the current skill. All three candidate runs passed the strict response parser, the 12 independent artifact checks and the eight public SDK checks. The current skill passed the same three cases. At equal success the registered rule required both lower elapsed time and fewer total tokens on selection, final and independent reproduction. The reproduction took 6.498 seconds longer with the candidate, despite saving 57,546 tokens.

| Case | No skill, seconds / tokens | Current, seconds / tokens | Candidate, seconds / tokens |
| --- | ---: | ---: | ---: |
| Selection | 46.788 / 215,146 | 70.342 / 234,976 | 47.398 / 173,182 |
| Final | 49.602 / 226,244 **failed** | 58.688 / 318,168 | 50.559 / 198,216 |
| Independent reproduction | 59.024 / 286,297 | 47.798 / 251,615 | 54.296 / 194,069 |

Each cell represents one fresh agent answering one ordinary-language request. All had zero human interventions. The final no-skill agent retrieved and measured the correct polygon but wrapped its JSON in Markdown fences. The answer failed the registered parser. The reviewer separately decoded the fenced answer and verified all 20 artifact and SDK checks. An explicit-load diagnostic on a new final-case fixture passed all checks in 52.117 seconds using 246,372 tokens. The candidate recovered from calling an unavailable status method on both held-out cases. The final candidate fixture used a different host port for database administration after a collision before the trial. Its agent-facing service address, server image and SDK matched the other runs. [Measurement ledger, controls and review](campaign.json)

Resource2Skill's static connector and grounding writer processed six version-pinned SDK, server and reference sources. SkillLens represented the two development experiences as trajectories. The evaluation team extracted a procedure locally and fresh seats tested its use. SkillOpt applied one bounded insertion to the skill. These upstream components took 0.337 seconds in the local transformation script and invoked zero optimization models. Total curation and reviewer costs are unknown. The ledger records selection, final and reproduction seat usage separately, including cached input, output, calls and failed attempts. For reproduction, apply the research patch to a private copy of the registered current bundle and verify its candidate hash before loading it. [Candidate patch](candidate.patch) · [Source versions and cost accounting](campaign.json)
