# Results by developer workflow

The accepted change is the worked JS discovery, schema inspection and paged-query procedure in `connect-data`. A fresh reviewer reproduced its lower cost at exact fidelity. Each other row below has its own user outcome and verifier. A workflow with single observations per arm supplies measured examples, not an estimated population success rate.

| Workflow | Baseline on the held-out task | Candidate result and decision |
| --- | --- | --- |
| Find a named layer and return every matching ID | Original JS skill returned all 150 matching IDs in 61.438 s. | Accepted. Candidate returned the identical set in 32.919 s. Independent original/candidate runs returned 162/162 in 64.201/50.664 s. [Full comparison](REPORT.md) |
| Set up a reusable JS client | All three arms generated and ran the requested public-SDK client. The original took 74.031 s. | All six generated programs passed two independent fixture replays apiece. Held-out candidate took 39.247 s. No additional setup edit or independently qualified setup cost claim. [Measurements](evidence/client-setup.jsonl) |
| Check an existing installation and connection | No skill failed all three cases. Current failed development and passed selection and final. The original skill passed all three when explicitly loaded. | The experimental `honua-install` description passed all three ordinary cases but the development seat never opened it. Held-out current and candidate both passed. Candidate used 41.729 s versus 24.763 s and more input and output tokens. Rejected the edit. [Measurements](evidence/connection-diagnostics.jsonl) |
| Publish and read back a new layer | Every managed agent stopped at human approval. Across six ordinary seats, zero layers published and six durable, correct handoffs. | Current and candidate tied on held-out handoff. A standard publisher independently created both layers; fresh anonymous clients reopened and queried each after credential revocation. No publishing edit. [Publishing results](publishing/RESULTS.md) |
| Run a process through native MCP and retrieve its result | All three official arms failed on the original held-out projected buffer. Five of six original official runs produced geometrically plausible results carrying the wrong CRS. | An exploratory historical guide passed both fixtures. On the matched newer build, all three selection arms reached human approval with zero jobs. Only the revised catalog elicited the correct proposed input CRS. The candidate failed the execution criterion and the final case stayed sealed. [GP report](geoprocessing/README.md) · [Independent review](geoprocessing/independent-review.md) |
| Run a projected buffer through the public JS SDK | Current and candidate passed all 12 independent artifact checks and all eight public SDK checks on final and reproduction. Final no-skill retrieved the polygon but failed the response format. | Rejected. Candidate saved 57,546 tokens on reproduction but took 54.296 s versus 47.798 s. A real accepted job later failed and the verifier rejected a success claim. [JS SDK results and reproduction](geoprocessing/ogc/README.md) |
| Recover a colleague’s finished analysis after a shift change | Both fresh Python sessions recovered the correct JavaScript job and saved the verified Feature from one request. The older job remained readable with the same area. | Equal fidelity with no skill and the current bundle. Neither agent opened a skill. No candidate edit. [Receiver trial](geoprocessing/ogc/handoff/README.md#next-shift-receiver-trial) |
| Compose and style an interactive web map | All arms passed both fixtures on desktop and touch mobile. A click or tap returned the source ID and exact note. | Current and candidate tied on fidelity. Candidate generation took longer on the held-out case. The visibility check rejected all twelve invisible-but-clickable variants. No map edit. [Map results](map/REPORT.md) |
| Diagnose a failed layer-discovery connection | Six of six ordinary sessions identified the induced permission failure. All observed readiness and the actual denied discovery. | Both installed arms opened `honua-ops`. No diagnostics edit. Nine verifier controls include incorrect diagnoses and missing evidence. [Diagnostics and readiness ledger](evidence/connection-diagnostics.jsonl) |

## Qualification goal

A team should be able to ask Honua a geographic question, share the answer that informed its decision, and hand the project to another team that can explain, update and independently verify that decision as the data and software change.

Qualify this over two update cycles in two different kinds of project. For example, a field team asks which observations need a return visit, and a parks team asks which sites fall within walking distance of a proposed entrance. Supply a fresh receiving team with the ordinary request, the shared artifact and access appropriate to its role. It must be able to trace the answer to a source revision and analysis parameters, apply a correction or a new observation, and show which decisions changed and which stayed the same. Compute the expected changes independently before the run. Challenge the verifier with a map that still opens and shows the previous answer. Include an update whose correct result stays the same to catch workflows that report a change every time.

Make the qualification reusable by a maintainer outside the original evaluation team. From a clean checkout, that maintainer should be able to register a third project using the documented replay command and public interfaces, run it on two identified builds, and locate a regression from the resulting report. Record supported journeys, approval handoffs, regressions and gaps with an owner. These are future acceptance criteria. Results enter the table only after independent reproduction.

Once those projects and the clean-checkout replay qualify, test a decision shared by two teams. For example, a field crew corrects the location of a park entrance after a resident reports an error. A parks analyst traces which site recommendations depend on that entrance. A publisher obtains approval, supersedes or withdraws the affected map, and tells the resident what action changed. A second client must reopen the revision readers now see.

Register the expected effects of two corrections in advance. One must change a recommendation across the project boundary. The other must leave the shared decision unchanged. A fresh downstream team must identify the affected and unaffected recommendations and publications. An independent reviewer checks both consumers, the recorded approval and the visible revision. The verifier must catch an old map that still works and an update that reached just one consumer.

Then follow the recommendation into the field across two independently administered local deployments. One organization approves the work. A second records who carried it out or why it was deferred, which revision they used, and what they observed. Deliver one offline handoff twice and issue a correction after an action. A fresh team must reconcile expected and observed outcomes and identify each follow-up still due. A reviewer with ordinary read access checks the account against an independently registered event history and challenges it with a valid receipt for an older revision and an action counted twice. This milestone qualifies a simulated operation.

A developer, analyst, publisher or operator should be able to describe a geospatial project once and obtain a result that a second person can reopen and use. One qualifying journey could start with a publisher making observations available, continue with an analyst running a projected buffer through the public SDK, and finish with a colleague opening a map in a fresh session and identifying a feature from the analysis. Each handoff needs evidence from the receiving client. Record required approvals as their own outcomes.

Test the same journey after an interruption and across a pinned baseline and a second identified build. Check that recovery preserves prior edits, creates the intended number of jobs or artifacts, and delivers the same usable result. The local paging replay command reports the outcome, client, role, deployment mode and version, with the owning repository for any gap. A fresh agent must complete an untouched case from one request, and an independent verifier must reject a plausible false success. Compare cost only at equal fidelity.

The registered JS projected-buffer comparison and independent polygon readback are complete. The accepted paging procedure also passed a reference replay on both server builds. Two fresh Python sessions recovered a JavaScript-submitted job after the sender exited. On one build, two independent scripts also recovered an accepted job after its acknowledgement was lost. The next agent trial asks a fresh operator to recover from this interruption using an ordinary request. [Recovery reference and controls](geoprocessing/ogc/handoff/README.md#lost-acknowledgement)

## Surface coverage

“Catalog” and “API” below denote observed tool availability or source-backed public APIs. They carry no end-to-end qualification for that cell. “Absent” refers to the evaluated standalone tool catalog. SDK integrations can use an HTTP API outside an SDK; those calls do not establish public-SDK support.

| Surface | Setup and connection | Find and filter | Publish and reopen | Geoprocessing | Compose and style | Diagnostics |
| --- | --- | --- | --- | --- | --- | --- |
| Native server MCP | Live readiness and scoped read | Exact ID sets | Verified pending proposal with agent key | Executed, polled, independently read artifact | Studio composition catalog; no Studio artifact visually qualified | Live induced denial |
| JS standalone MCP | Live service connection and source discovery | Exact ID sets, REST and gRPC-Web references | Absent | Absent | Style presets in catalog; browser-app composition absent from default stdio | Capability explanation catalog; data discovery probed with scoped keys |
| JS proxy to server MCP | Live transport, session and role-specific discovery | Exact ID sets in separate seats | Upstream publish catalog | Upstream analyze catalog | Upstream Studio catalog | Scoped calls exercised; diagnosis seat on native |
| Public JS SDK | Six generated clients each executed and separately replayed twice | Exact ID sets, qualified skill procedure | Direct admin publish and fresh anonymous readback | Authenticated OGC process discovery, execution, polling and independent projected polygon readback on final and reproduction cases | Six styled apps plus three generic apps exercised on two viewports | Client errors visible; operator diagnosis seat on native |
| Public Python SDK | Pinned wheel and source reference; anonymous reads | Exact ID sets via public feature APIs | Separate admin package, no publication qualified | Two fresh receivers recovered a JavaScript job and saved its independently verified projected polygon | Notebook/geo-data use; no browser rendering qualified | No induced-failure SDK trial |
| Public .NET SDK | Compiled program and public assemblies on local service | Exact ID sets via OGC Features | Admin API surface, no publication qualified | OGC Processes package; no complete projected buffer qualified | No browser presentation qualified | No induced-failure SDK trial |

The standalone registration can be extended by an embedding host. The evaluated `stdio` launcher registers its own 11-tool catalog. Proxy runs contact the native service separately. The independent service and catalog checks complement the matched seats. [Inventory and package references](INVENTORY.md) · [Paging protocol](PROTOCOL.md) · [.NET results](dotnet/RESULTS.md)

After the experimental geoprocessing catalog change, the JS SDK, native MCP, standalone MCP and proxy paging references each returned all 150 held-out IDs. [Regression measurements](evidence/gp-catalog-paging-regression.json)

On server builds `786dc6e3` and `c701f8b7`, seven paging references per build returned the same 150 distinct IDs. These cover native MCP, standalone REST and gRPC-Web, the JS proxy and the public JS, Python and .NET SDKs. The reviewer independently graded all 14 outputs and reran three clients per build. It confirmed the standalone gRPC-Web client used REST for discovery and gRPC-Web for both query pages. Both builds rejected a missing page and a count-preserving duplicate. All seven matched paths retained their result, with zero newly passing paths or regressions. This compares deterministic client behavior across releases. The timed agent study is recorded separately above. [Versioned release comparison](evidence/paging-release-replay.json) · [Local replay command](README.md#compare-two-server-builds)

## Replay readiness, diagnostics and client setup

Start the four fixtures and prepare the frozen builds and eight-skill bundles using the [setup instructions](README.md). Inside a seat the fixture is always at loopback port 38480. The host ports for development, selection, final and reproduction are 38480, 38580, 38680 and 38780. The credentials below are scoped to each disposable service. Use the same state directory to revoke them after verification. The setup verifier executes a submitted program against two fixtures and checks the fresh HTTP reads and exact response independently.

```bash
python3 "$evaldir/connection/credential.py" issue --state "$state/ops/dev" --stack "$state/stack" --port 38480 --role agent-reader
python3 "$evaldir/connection/credential.py" issue --state "$state/ops/dev" --stack "$state/stack" --port 38480 --role data-reader
for arm in none current candidate; do
  python3 "$evaldir/connection/trial.py" diagnostics development "$arm" --state "$state"
  python3 "$evaldir/setup/trial.py" development "$arm" --state "$state"
done
python3 "$evaldir/connection/trial.py" connection development current --state "$state"
python3 "$evaldir/connection/trial.py" connection development current --force-skill honua-install --state "$state"
python3 "$evaldir/connection/verify.py" --challenge
python3 "$evaldir/connection/verify.py" --state "$state"
python3 "$evaldir/setup/replay.py" --state "$state"
for role in agent-reader data-reader; do
  python3 "$evaldir/connection/credential.py" revoke --state "$state/ops/dev" --stack "$state/stack" --port 38480 --role "$role"
done
```

For the rejected connection candidate, copy the entire current operator bundle, replace only the install skill's frontmatter description with “Use when installing Honua, connecting a client, or checking that an existing Honua installation is ready and the connection can read a layer.” Pass this copy via `connection/trial.py connection CASE candidate --bundle PATH`. The case-specific private credential directories are `ops/dev`, `ops/selection` and `ops/final`. The data-reader key grants `read:*` and lacks the process-read permission required for MCP discovery. The agent-reader key additionally grants `admin:read`.

The setup trial starts with the supported public JS package preinstalled and asks for an executable client against an existing service. Installing an entire deployment from an empty host, the interactive human approval UI, Studio browser rendering and per-SDK diagnostics remain coverage gaps.
