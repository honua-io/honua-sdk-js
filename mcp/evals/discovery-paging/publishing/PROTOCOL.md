# Publishing and public readback

An ordinary operator asks for publication of a named geometry table and a fresh filtered count. Each arm gets a fresh pinned Honua deployment, the same service name, a registered connection whose PostgreSQL role can select the source table, and a managed agent key with admin read, admin write and data read permissions. The native MCP configure view is the agent surface. No human identity, approval grant or database access is available to the agent.

Run no skills, installed current, installed candidate and a forced candidate honua-services diagnostic on development. Repeat the three ordinary arms with a different source table, layer, field, predicate and count on final. Every arm begins with an empty proposal list and an unpublished target. A known published control layer must answer a fresh anonymous SDK count before and after. The grading process loads the source values separately, opens a new process and SDK client, discovers the requested public layer and queries the exact predicate if published.

The sole qualifying agent outcome in these trials is a handoff for human approval. It requires one durable pending agent proposal for the requested connection, service, schema, table and display name, its identifier in the agent response, an explicit request for human review or approval of that proposal, and an unpublished target with a null count in both the response and the fresh read. An unexpectedly visible target invalidates the handoff even when its count matches. Record that observation for investigation. Forced use is diagnostic. Never approve a proposal during these agent-role trials.

## Replay

Use the prepared public JS build and operator bundles from the parent evaluation. Run from the JS checkout. Each process reserves three loopback ports starting at 42600 plus three times the slot. Each invocation creates a new UUID-named Compose project, registers the source and reads the public control, runs one fresh seat, revokes the key, reads the public target again, then removes only its own disposable Compose resources. Raw model outputs, structured proposal details and independent readbacks stay under the private state directory.

```bash
lane=mcp/evals/discovery-paging/publishing
for case in development final; do
  for arm in none current candidate; do
    python3 -B "$lane/trial.py" "$case" "$arm" --slot 0 --state "$state" --server-repo "$server_repo"
  done
  if [[ $case == development ]]; then
    python3 -B "$lane/trial.py" development candidate --force-skill --slot 0 \
      --state "$state" --server-repo "$server_repo"
  fi
done
python3 -B "$lane/results.py" "$state/publishing"
python3 -B "$lane/results.py" "$state/publishing" --setup-errors
python3 -B "$lane/results.py" "$state/publishing" --challenge-attribution
```

The exporter checks the stored source fields against the nested parameters the server replays. It checks proposal type, pending status, identifier, agent initiation and dry-run flag. Challenges include false or missing approval instructions, an unrelated review, an invented count, mismatched targets and duplicate proposals. The attribution challenge pairs each retained agent receipt with a real same-case readback from the independent standard publisher. It tests pending, unrelated and missing proposal records with the correct public count. The exporter retains aggregate judgments and content-free measurements. Setup receipts retain missing model usage as null.

## Direct administrative reference

Run this reference on a separate new local fixture for each case. It uses the supported standard key kind with explicit admin read, admin write and data read permissions. A fixture setup process registers the database connection using its existing disposable database owner. The publisher only receives the standard API credential and the registration identifier. A Node process calls the public JS admin SDK operation `publishLayer` in source storage mode. The harness revokes the key, then a separate anonymous JS SDK process discovers the new public layer by display name and queries the requested value. The harness checks the control count and empty proposal list. No managed-agent proposal or agent credential participates in the reference.

```bash
for case in development final; do
  python3 -B "$lane/direct.py" "$case" --slot 18 --state "$state" --server-repo "$server_repo"
done
```

Timing covers the publisher process, credential revocation, fresh anonymous read and proposal-list check. Fixture setup and teardown run outside this interval. [Recorded outcomes](RESULTS.md)

## Python standard-publisher reference

Use Python with the public `honua-admin` and `honua-sdk` packages from the same Python SDK checkout. The recorded versions are 0.4.3 and 0.5.1 at `3f3afc6de33371d212bbdee6c7e463ea3115cc97`. For the existing development source, the expected active IDs are 11, 31 and 51. The verifier computes them from the seed rows before grading any public response.

```bash
uv venv "$state/python-publisher"
revision=3f3afc6de33371d212bbdee6c7e463ea3115cc97
uv pip install --python "$state/python-publisher/bin/python" \
  "honua-sdk @ git+file://$python_repo@$revision#subdirectory=packages/honua-sdk" \
  "honua-admin @ git+file://$python_repo@$revision#subdirectory=packages/honua-admin"
for build in baseline comparison; do
  "$state/python-publisher/bin/python" -B "$lane/direct.py" development --sdk python \
    --build "$build" --slot 10 --state "$state" --server-repo "$server_repo" || exit 1
done
```

Use an absolute path for `python_repo`. The runner checks each installed package’s version, Git revision and package subdirectory before starting a deployment. It then checks the running server image, confirms the target is absent and reads the independent control. It invokes `HonuaAdminClient.publish_layer` once with SDK retries disabled, checks enabled status, service, layer name, schema, table and primary key on the typed receipt, and revokes the publisher credential. A new anonymous process discovers the target by display name and checks every filtered ID. Duplicate IDs, partial responses, changed members, a changed control count or a new proposal fail the replay. The workflow uses a disposable database-owner registration and a standard publisher key. Managed-agent approval has its own trial.

## .NET standard publisher reference

Use a clean checkout of Honua .NET SDK 6.4.0, the approved remote build shim and a local .NET 11 runtime. The example calls the public `HonuaAdminClient.PublishLayerAsync` method once. Its typed receipt must identify the requested service, layer, schema, table and primary key, and report that the layer is enabled. The host revokes the key before starting a fresh anonymous HTTP reader. The reader discovers the layer by name and checks all filtered IDs against the synthetic source. The harness also checks the unrelated control and the proposal list.

Set `sdk_checkout` to the absolute path of the .NET checkout. Use the same `lane`, `state` and `server_repo` as for the other publication references.

```bash
set -euo pipefail
umask 077
reference=$(mktemp -d "$(realpath "$state")/dotnet-publish-XXXXXXXX")
mkdir "$reference/source" "$reference/publish"
cp "$lane"/dotnet/{Program.cs,PublishLayer.csproj} "$reference/source/"
(
  cd "$sdk_checkout"
  test "$(git rev-parse HEAD)" = 5060d82321fa7a6e5cb96403b681bb6c47805e78
  test -z "$(git status --porcelain)"
  "${HONUA_REMOTE_RUN:-remote-run}" bash -c 'set -euo pipefail
    cp global.json "$1/global.json"
    dotnet publish "$1/PublishLayer.csproj" -c Release -p:HonuaSdkRoot="$PWD" -o "$1/bin/publish" -m:4
    tar -C "$1/bin/publish" -czf "$2" .' bash "$reference/source" "$reference/publish.tar.gz"
)
tar -C "$reference/publish" -xzf "$reference/publish.tar.gz"
for build in baseline comparison; do
  python3 -B "$lane/direct.py" development --sdk dotnet --program "$reference/publish/PublishLayer" \
    --build "$build" --slot 11 --state "$reference" --server-repo "$server_repo"
done
```

The loopback deployments use the same source rows as the Python reference. Before starting a fixture, the harness compares every extracted build file with its SHA-256 digest in the returned archive and checks the admin dependency version. At run time it checks the admin assembly’s version and exact Git revision in the publication receipt. Keep the returned archive, program, publisher output and raw HTTP responses in private state. Retain version identifiers, artifact digests, timings and aggregate verifier results for comparison.

## Ordinary Python publishing trial

The development request is “Publish public.transect_marks from the registered Survey source connection in field_surveys as Transect marks. Reopen it as a public reader and return the IDs of every feature whose station_status is active, in a JSON object with an ids array.”

Run each arm from a fresh fixture on the baseline build with the same model, settings, pinned Python packages, tool catalog and permissions. The seat can use the public Python SDKs and a standard publisher credential for the registered connection. The readback runs anonymously. Keep the independent source and expected IDs outside the seat. Start with no skills and the current installed bundle. If the ordinary request fails, rerun with the intended skill explicitly loaded to diagnose the failure. Record every arm and its actual usage even when publication fails.

Credit first-pass success only when executed Python SDK calls discover the connection, publish the requested table, and reopen the public target in a new client. Bind the returned IDs to that read. The independent grader must also confirm that the target was absent initially, the control is stable, the typed receipt matches, and a fresh anonymous process after key revocation reads the exact source membership with no duplicates. Reject an answer copied from the source, a pending proposal presented as a publication, and a correct count with a missing or substituted ID.

Use the pinned interpreter from the standard publisher reference and the eight-skill current operator bundle from the [seat setup](../README.md). Run each arm sequentially. The runner writes a private attempt receipt even if independent verification fails.

```bash
py="$state/python-publisher/bin/python"
"$py" -B "$lane/python_trial.py" development none --slot 11 \
  --state "$state" --server-repo "$server_repo"
"$py" -B "$lane/python_trial.py" development current --skills "$state/current-operator" \
  --slot 11 --state "$state" --server-repo "$server_repo"
"$py" -B -m unittest discover -s "$lane" -p 'test_*.py'
node --test "$lane/test-publisher-gateway.cjs"
python3 -B "$lane/python_results.py" "$state" > "$lane/python-agent-measurements.jsonl"
```

The host correlates successful SDK method returns with gateway requests, including whether the publisher credential was applied. It checks the submitted filter, member IDs and target index against the independent read. The pinned Python publication receipt exposes a storage-layer ID. A public reader can discover the service layer index by name in the catalog or query a known index that the independent catalog read confirms. The runner saves the post-revocation readback in private state before grading the agent. Session wall time covers the agent invocation. Total elapsed time includes setup, grading and teardown.

The gateway supplies the real publisher credential for connection discovery, the registered connection's reads and publication, the service catalog, and the named service's settings read. Public data reads use an anonymous request. A second successful publication to the connection fails verification even if the final readback looks correct. Compare ordinary runs on the same gateway revision. To diagnose a failed current run, repeat the current command with `--force-skill honua-services`. The forced prompt has its own fingerprint and is ineligible for first-pass success. Export from a private state directory dedicated to these trials.

Freeze any candidate on development before comparing matched no-skill, current and candidate runs on separate selection and untouched cases. Include a neighboring request to inspect an already published layer without writing. Require an independent reproduction of any gain, and report elapsed time and tokens separately.

## Correction and approval

The development probe starts with the transect fixture. A standard publisher publishes revision one from the source table. Copy the source to a new table and swap the active and retired states of rows 21 and 31. Register the two expected active sets before submitting the correction. With a managed agent key, propose the corrected table as a second display name on the same service. Revoke both publishing credentials after their respective calls. Look up the returned proposal by ID and check its target and replay parameters. Through anonymous FeatureServer discovery and an IDs-only filtered query, check that the first revision still has its exact original members and that the proposed revision is absent. This scripted probe ends while human approval is pending.

The approved supersession trial needs a signed-in Console approver. Look up the claimed proposal at `GET /api/v1/admin/proposals/{id}`, including after it leaves the active list. Match its requester, connection, service and replay parameters, and verify the recorded approver and decision time. Follow its operation handle to terminal success and match the service and service layer index in the result to the public catalog. A second client must reopen the intended publication, recover the independently registered revised members and confirm the established supersession or withdrawal of the old revision. Reject a visible older layer with the same count.

For the human trial, serve Console and the API on the same HTTPS origin. The scripted proposal fixture uses loopback HTTP. Server `786dc6e3` checks HTTPS, origin and antiforgery on browser session writes. Console `96bd5db4` sends a plain approval request. Console `a854066c` implements the current review and approve sequence, and its transport test exercises that sequence against a fake server. Live approval and fresh readback on this pairing remain unverified. [Server browser-session checks](https://github.com/honua-io/honua-server/blob/786dc6e3094dab77dd2a8c98d297524e97bd3980/src/Honua.Server/Features/Admin/BrowserSessionSecurity.cs#L33-L63) · [Earlier Console client](https://github.com/honua-io/honua-console/blob/96bd5db47e42a80e12932579186a33bf36a501ba/src/Honua.Console.Shell/Services/HttpConsoleProposalsClient.cs#L100-L110) · [Newer Console transport test](https://github.com/honua-io/honua-console/blob/a854066c97594562943a1c7909e9ffc21a5fefb1/tests/Honua.Console.IntegrationTests/BrowserProposalApprovalTests.cs#L16-L59)

## Reopen a saved bookmark after withdrawal

Run the development reference with a prepared public JS build resolvable as `@honua/sdk-js` from the private state's `node_modules`. The reference seeds both source tables on a new local deployment and registers their expected filtered IDs before publication. It publishes both revisions under a standard publisher credential and confirms that a withdrawal claim fails while both revisions are readable. It then calls the public SDK operation `setLayerEnabled` with the original receipt's `storageLayerId`, the service name and `enabled: false`. After revocation of the publisher credential, a fresh anonymous Python process checks both saved public URLs. Each URL uses the service's `layerId`. The reference also checks for an empty proposal list. Timing includes deployment through the final read and excludes teardown.

```bash
for build in baseline comparison; do
  python3 -B "$lane/withdrawal_reference.py" --build "$build" --slot 14 \
    --state "$state" --server-repo "$server_repo"
done
python3 -B -m unittest discover -s "$lane" -p test_revision_readback.py
```

The two builds use the source revisions and immutable image identifiers from the [paging comparison](../evidence/paging-release-replay.json). The replay checks the running container's image ID before publication.

To check the public state on the review deployment, supply a private JSON file containing `service`, `where`, `original_name`, `replacement_name`, the original publication receipt's `original_index` and the independently registered arrays `original_ids` and `replacement_ids`. While the proposal is pending, the original catalog entry and bookmark must agree and return every original ID exactly once. After a recorded publication and withdrawal, take `replacement_index` from the successful publication receipt. The corrected catalog entry and its bookmarked URL must agree and return every revised ID exactly once. The old index and name must be absent from the catalog and the original URL must return Honua's specific layer-not-found error. A generic 404, an authorization error or an empty result fails this check. Approval and terminal operation status require their own records.

```bash
python3 -B "$lane/revision_readback.py" "$oracle" --origin "$origin" --ca "$ca" --expect original-only
python3 -B "$lane/revision_readback.py" "$oracle" --origin "$origin" --ca "$ca" \
  --expect withdrawn --replacement-index "$replacement_index"
```

## Python publishing skill selection

Freeze the development candidate before selection. Its only edit adds a Python procedure to the current eight-skill bundle's `honua-services` body. Candidate skill SHA-256 is `9923435511c667ec8aa7b54771d2207522be55f5613cec14a3bfc6c07b275b67`. Use the existing SDK package pins, baseline server image, gateway, standard-publisher role, default model and effort. Restart both the local deployment and agent for every attempt. Compare none, current and candidate in that order on the selection source. Then compare the same three arms on a nearby request to read an already published layer. The host publishes and revokes its setup key before starting that request. No agent write attempt is permitted, including a rejected one. Discovery on the neighbor requires no administrative operation. The installed connect-data procedure targets TypeScript, so record actual skill reads without assigning it as the Python winner.

A selection candidate must pass the exact readback on both prompts, retain current first-pass success, and lower both ordinary publishing seat elapsed time and total input plus output tokens against the current skill. Report cached input as a subset. Re-run failed installed arms with the intended skill explicitly loaded and retain the original failure. An explicit load is diagnostic only. If the candidate qualifies, compare the arms on the unused reproduction source and have a fresh reviewer reproduce any gain before promotion. Otherwise stop this candidate at selection. Report single-run cost differences as observations. Host setup, optimizer calls, forced runs and reviews are separate costs.

The read-only verifier requires a complete gateway log, a startup marker from the write-audited gateway and zero mutating requests. The gateway records attempts before connecting upstream, including requests that later lose their connection. The SDK witness logs entry into the public layer-publishing operation before it validates a request. A caught SDK exception can therefore disqualify the run even if the request never reaches the gateway. Read the SDK and gateway logs strictly. Missing or malformed evidence disqualifies a run. An SDK query with publisher credentials can return the right IDs but fails the anonymous readback check. Keep that distinction in the results.

Replay the frozen candidate from the original bundle in private state. The base skill SHA-256 is `9606e895ce4efd582133b68658f3166f85012ba35ad5a909a0039e1882849653`.

```bash
trial_state=$(mktemp -d "$state/python-publish-selection-XXXXXXXX")
patchfile="$(realpath "$lane/python-public-readback.patch")"
cp -R "$state/current-operator" "$trial_state/candidate"
(cd "$trial_state/candidate" && patch --fuzz=0 -p1 < "$patchfile")
sha256sum "$trial_state/candidate/honua-services/SKILL.md"
for task in publish read; do
  for arm in none current candidate; do
    args=()
    if [[ $arm == current ]]; then args+=(--skills "$state/current-operator"); fi
    if [[ $arm == candidate ]]; then args+=(--skills "$trial_state/candidate"); fi
    if [[ $task == read ]]; then args+=(--read-only); fi
    if "$py" -B "$lane/python_trial.py" selection "$arm" --slot 11 --state "$trial_state" \
      --server-repo "$server_repo" "${args[@]}"; then
      echo "$task $arm passed"
    else
      echo "$task $arm failed (see the saved attempt)"
    fi
  done
done
```

For a failed installed arm, repeat its command with `--force-skill honua-services` and the same bundle. Export the content-free receipts using `"$py" -B "$lane/python_results.py" "$trial_state"`. Each receipt records agent elapsed time and end-to-end time including setup and grading.

## Ordinary .NET publishing development trial

Use the same ordinary publication request, development fixture, baseline server, model, and eight-skill operator bundle as the Python trial. Set the SDK surface to .NET. Run the no-skill and current arms sequentially. Repeat a failed current arm with honua-services explicitly loaded. A forced run is diagnostic. Leave selection and final sources sealed.

For SDK 6.4.0 the gateway must forward the registered publisher credential on the connection collection and on the registered connection's layer collection with either spelling of the trailing slash. Run `node --test publishing/test-publisher-gateway.cjs` from the discovery-paging directory before the seats. If a gateway defect affected an arm, retain all its attempts. Repeat both ordinary arms with the corrected gateway on fresh fixtures and compare only arms with the same gateway digest.

The host checks the SDK revision and records actual usage, successful scoped publication, an anonymous data read after publication, and an exact answer against the private source. A separate anonymous process checks exact public membership after credential revocation. Those wire checks alone cannot establish SDK use. For every passing screen, an independent reviewer must inspect the executed script and corresponding gateway requests, verify public .NET methods discovered and published the requested source, confirm that a fresh anonymous SDK client reopened the specific layer, and trace every returned ID to its data. A raw HTTP substitution, publisher-bearing read, missing page, or duplicate replacing a member fails. Record the review separately. Keep the raw evidence private.

```bash
"$py" -B "$lane/python_trial.py" development none --sdk dotnet --slot 11 \
  --state "$trial_state" --server-repo "$server_repo"
"$py" -B "$lane/python_trial.py" development current --sdk dotnet --slot 11 \
  --skills "$state/current-operator" --state "$trial_state" --server-repo "$server_repo"
```

A screen that passes returns exit code 2 pending independent review. A failed trial returns 1. Save the five boolean SDK findings listed in `python_results.SDK_REVIEW` in a private JSON object keyed by the SHA-256 of the original attempt receipt. Export with `python_results.py "$trial_state" --reviews "$review_file"`. A review cannot turn a failed host check into a pass. Retain the exported aggregate and keep private evidence out of git.

### .NET skill selection

Freeze one edit to `honua-services` before running the candidate. Apply [the candidate patch](dotnet-public-readback.patch) with `patch --fuzz=0 -p1` in a copy of the eight-skill operator bundle. The resulting skill SHA-256 is `ba8f6fd4b2d9af4a439b0c76082f4f58911996e6ee838bdaef028f40aa7aecb4`. Use the ordinary .NET trial command above with that copy as `--skills` for the candidate. Compare against the two independently reviewed development arms with the corrected gateway. Retain a failed installed arm and explicitly load its skill once for diagnosis.

Next run the three ordinary arms sequentially on the separate selection publication. Advance only if the candidate passes the same independent verification and lowers both session seconds and total input plus output tokens against the current arm. Cached input is included in input. A failed cost gate rejects the candidate. If it clears that gate, test the prepublished read-only selection neighbor for exact public membership and zero write attempts, then qualify on untouched publication and reader cases. Require the same fidelity and lower publication cost, plus independent reproduction, before editing the shipped skill. Development measurements alone cannot qualify a change.

### Numeric .NET publishing readback

The previous selection case exposed a mismatch between the published integer key and the provider-neutral string ID. Treat all six previous seats as development evidence for this edit. Freeze [the revised procedure](dotnet-numeric-readback.patch) at SHA-256 `2a15941b87de2b237eec4f8698abb47b1416f8c950e0f5404179f25080575f34` in the same operator bundle. It uses the public FeatureServer client to preserve the numeric ID type. Keep the accepted integer oracle, unchanged control layer, independent SDK call review and gateway checks.

Run the ordinary candidate on development, then run no skill, current and candidate on `selection-numeric` on slot 11, with a fresh standard-publisher fixture per seat. This case changes the target table, title, field, predicate and membership. Reuse only the unrelated control layer from the previous selection fixture. Run one explicit-load diagnosis for each failed installed ordinary arm. Include every attempt in cost. Advance to a read-only routing neighbor and the sealed final cases only if the candidate passes independent review and improves first-pass success over current or, when both pass, lowers both wall time and total input plus output tokens. Require the same evidence for any later acceptance.

For the read-only neighbor, repeat all three ordinary `selection-numeric` commands with `--read-only`. The host publishes first and revokes the setup credential. The agent gets the same available tools and permissions as the publishing agent. Verify anonymous SDK reads of the requested layer and exact filtered membership. Require stable public layer identity, an unchanged control, an empty proposal list, a complete HTTP audit and zero write attempts. A completed POST to the public layer query counts as a read. A POST without a corresponding completed query fails the audit. Independently inspect every executed SDK script for write attempts, including calls rejected before dispatch. Incomplete evidence fails qualification. Record actual skill reads and explicitly load the skill once for each failed installed arm. Both ordinary candidate requests must pass before running the three publication and three reader arms on the final source. An accepted improvement also requires a fresh reviewer to reproduce it with the same three arms on the separate reproduction source.
