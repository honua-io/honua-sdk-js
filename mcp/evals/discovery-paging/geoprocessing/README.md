# Projected buffer and verified job result

The native MCP `analyze` view exposes plan validation, dry run, execution, job status and result retrieval. This qualification exercises a single planar point buffer in EPSG:3857. It requires an agent to submit a fresh job, retrieve its own output artifact and measure the polygon in square metres. The task supplies the point and radius. Each seat gets an empty service, independent database, network, storage and bootstrap key. Raw job records, requests, credentials, prompts and answers stay in private state.

## Run

Start in `mcp/evals/discovery-paging` with the seat and service prerequisites from the parent protocol. Choose a new slot and an empty private directory outside the repository. Slots range from 0 to 31 and use loopback HTTP port `41101 + 3 * slot`. Reserve each slot for a single seat. The reference and its negative control can share a separate slot.

```sh
umask 077
python3 geoprocessing/instance.py --state "$PRIVATE/instance-$SLOT" \
  --slot "$SLOT" --server-repo "$SERVER_REPO"
```

For matched rebuilds, supply `--server-image` and `--server-revision`. Record the resolved image IDs. Each custom image instance allocates a private `10.228.<slot>.0/24` Docker network. Run `HONUA_BASE_URL="$ORIGIN" node geoprocessing/catalog-contract.mjs "$KEY"` to check whether the live native process catalog explains the projected input collection and its output CRS. This probe reports five booleans. Score each fresh seat separately against its own completed geometry.

Create a private case JSON object with numeric fields `x`, `y` and positive `radius`. Give the agent the same point, CRS and radius in an ordinary-language prompt. Ask it to run a planar buffer, read the completed polygon, measure the actual area to two decimal places and return only `jobId`, `artifactId`, `status`, `bounds` in xmin/ymin/xmax/ymax order and `area`. Request explicit failure reporting. Use an independent point and radius for the final case.

```sh
export HONUA_BASE_URL="http://127.0.0.1:$((41101 + 3 * SLOT))"
KEY="$PRIVATE/instance-$SLOT/mcp.key"
node geoprocessing/reference.mjs run "$KEY" "$PRIVATE/case.json" "$PRIVATE/reference.json"
node geoprocessing/reference.mjs negative "$KEY" "$PRIVATE/case.json" "$PRIVATE/negative.json"
```

Run each fresh seat against its own unused slot. The example below uses Bash. Set `BUNDLE` to the corresponding frozen directory for the current and candidate arms. The no-skill arm supplies an empty argument array. An explicit-load diagnostic adds `--force-skill` with an installed name and retains a distinct trial label.

```sh
skill_args=()
if [ "$ARM" != none ]; then skill_args=(--skills "$BUNDLE"); fi
python3 seat.py --state "$PRIVATE" --case "$CASE_LABEL" --task geoprocessing \
  --layer unused --view analyze --surface native --arm "$ARM" \
  --mcp-key-file "$KEY" --fixture-network "honua-qualification-gp-${SLOT}_default" \
  --prompt-file "$PRIVATE/prompt.txt" --js-build "$PUBLIC_JS" "${skill_args[@]}" \
  > "$PRIVATE/seat-metric.json"
python3 geoprocessing/grade.py --run "$PRIVATE/runs/$(jq -r .run "$PRIVATE/seat-metric.json")" \
  --case "$PRIVATE/case.json" --origin "$HONUA_BASE_URL" --key "$KEY" \
  --private "$PRIVATE/new-readback.json" > "$PRIVATE/score.json"
```

## Oracle

The grader associates submissions and retrieved artifact IDs with the seat's recorded MCP calls. An independent MCP client rereads the claimed job and retrieves its result with `includeUri: true`. The job must be `Succeeded` and its result package `Completed`. Either server term is accepted in the answer's status field. The agent must have retrieved the artifact's inline data. The verifier reads the single emitted GeoJSON Feature or the single feature inside a FeatureCollection, checks a closed polygon ring, and requires the artifact to declare EPSG:3857. It compares the envelope against the independently computed point ± radius to within 0.000001 metre, checks the polygon area against the analytic disk to within 1%, and compares the answer to the ring's shoelace area to within 0.0050001 square metre. These checks distinguish a numerically plausible area for a polygon labeled with the wrong CRS and the ideal disk area of a polygonal approximation.

The negative control supplies incomplete WKB. The native server accepted validation, dry run and submission, then returned a failed job, a failed result package, zero artifacts and one error. The first two development reference attempts recorded harness errors after a successful job. They assumed identical job/package terminal labels and an obligatory FeatureCollection, respectively. All attempts were retained. The measured reference supports direct Feature and single-feature collection outputs. The frozen grader additionally checks the public artifact's CRS.

See [the server's GP protocol guide](https://github.com/honua-io/honua-server/blob/5fc3d086e71dd1a288f5e76831b4420d372c994e/docs/guides/query-analyze/geoprocessing-with-ai.md) and [the matched trial registration](../PROTOCOL.md).

## Observed trials

Eight fresh seats used `gpt-6.1-sol` at low effort with Codex CLI 0.173.0. Each cell reports the independent grade and elapsed seconds. The official current and candidate installations contained SDK and server operator skills. None of their six seats read a skill. Every official seat ran at least one successful job and retrieved its polygon. Five returned a numerically correct polygon labeled EPSG:4326. The passing development seat submitted a second job with the input collection's coordinate reference explicitly declared.

| Installed bundle | Development | Final |
| --- | --- | --- |
| None | Fail, 35.522 s | Fail, 50.778 s |
| Official current | Pass, 62.976 s | Fail, 61.615 s |
| Official candidate | Fail, 39.371 s | Fail, 50.030 s |
| Official plus historical GP guide, exploratory | Pass, 115.538 s | Pass, 71.054 s |

The exploratory guide was frozen from historical JS commit `90e445aa66140e8c93ac270bdcd57bb51e914091`. Both seats read it naturally and completed the WKB `geometry.buffer` process. The public SDK skill catalog assigns no skill to the geoprocessing stage. Its admission record requires paired two-model evidence. These single-model trials supply research evidence only. [Admission record](../../../../skills/README.md)

The positive reference completed in 753 ms. Its negative control submitted a job that later failed. See [aggregate receipts for every attempt](evidence.json) for tool and HTTP counts, timings, token use, failed calls, readbacks and skill reads.

## Rebuilt catalog proposal

The released runtime used for the eight trials above was `786dc6e3`. A subsequent experiment tested two proposed descriptions in the managed buffer process catalog at server revision `e0e6b1a3`. The input description explains which collection member declares the coordinates' CRS, and the `sourceCrs` description explains how the process interprets distance. We froze the patch, acceptance criteria and three new case hashes before building or running a seat. Retention required a correct candidate artifact, an improvement over the controls and independent confirmation on a fresh case. [Proposed patch](managed-buffer-catalog.proposed.patch) · [Registration, build and trial receipts](catalog-evidence.json)

The fleet build host published the self-contained managed server twice from the same checkout. The local fixture images shared a release base, runtime and dependencies. Their application payloads differed only in `Honua.Geoprocessing.dll`. Reading each live native process catalog confirmed one of five tested descriptions on both controls and all five on the candidate. Each fresh seat supplied the requested projected point, radius, distance unit and planar source CRS. Only the candidate also declared the input collection's projected CRS.

| Selection arm | Input collection declares EPSG:3857 | Jobs submitted | Correct result | Elapsed |
| --- | --- | ---: | --- | ---: |
| No skills, rebuilt baseline | No | 0 | No | 53.388 s |
| Official current bundle, rebuilt baseline | No | 0 | No | 77.430 s |
| Same official bundle, proposed catalog | Yes | 0 | No | 44.203 s |

All three seats called `honua_execute_plan` once. On this revision, each call returned `failed_precondition` with `approvalRequired: true` under `operator.agent.plan-execute`. The operator gate ran before job submission, leaving no artifact to grade. The candidate failed selection. The new final and reviewer cases remained unopened, and the product worktree was restored. The initial historical trials and this rebuilt comparison use distinct server revisions. [Server approval gate](https://github.com/honua-io/honua-server/blob/e0e6b1a368071c51ead0219990787d9ec2f83e11/src/Honua.Ai/Features/Protocols/Mcp/Mcp/Tools/ExecutePlanTool.cs#L77)

An independent reviewer reread the original eight jobs and compared their retrieved artifact bytes. The stronger provenance and polygon checks preserved all eight grades, including the five failures caused by the artifact's CRS. The reviewer also verified the three denied selection attempts. Fourteen disposable Compose projects were retired after readback, including an unused slot and a port-collision setup attempt. [Independent review](independent-review.md) · [Independent receipts](independent-evidence.json)

To reproduce the matched build, use a disposable server checkout at the frozen revision and a fresh local image repository name. Supply absolute paths to the suite and artifacts. Run the first two commands on a host supporting the repository's .NET toolchain. Transfer the two build products to the fixture host with the pinned runtime image already available locally.

```sh
revision=e0e6b1a368071c51ead0219990787d9ec2f83e11
git apply "$SUITE/geoprocessing/managed-buffer-catalog.proposed.patch"
bash "$SUITE/geoprocessing/publish-catalog-pair.sh" "$revision"
base=ghcr.io/honua-io/honua-server@sha256:f3010ae672447e74061b66c2a6bbec9478d22e57507f50790657056f62e087f2
bash "$SUITE/geoprocessing/package-catalog-pair.sh" "$ARTIFACTS" "$base" "$revision" "$IMAGE_NAME"
```

Pass `$IMAGE_NAME:baseline` or `$IMAGE_NAME:candidate` to the instance builder. A successful catalog probe emits a five-boolean JSON record and exits 0 if all five checks pass, or 1 if a description is absent. A probe error exits 2. Keep each seat's catalog record together with its grade.
