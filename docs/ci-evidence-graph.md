# SDK CI: the verification graph

How SDK verification in `.github/workflows/ci.yml` is arranged, how its jobs
reuse one build, and how to rerun one slice of it.

## The graph

```
admission ──┬─ quickstart-budget          (clean install; deliberately no reuse)
            └─ build ──┬─ verify-core
                       ├─ unit-coverage × 4 ── coverage-gate
                       ├─ verify-package
                       ├─ verify-examples
                       ├─ mcp
                       └─ browser × {offline, realtime, map, examples}
                                    │
                                  verified   (aggregate gate: `SDK verified`)
```

`pr-fast`, `review-prevention`, `first-map-webkit` and `benchmark-lab` run
beside the graph in the same workflow.

- **admission** is cheap and runs first: the build-evidence and shard-policy
  fixtures and the unit and browser shard partition checks. It also pins the
  exact head every later job checks out.
- **build** is the only job that compiles the SDK. It runs `npm run build`,
  checks the offline-shell pins against the dist it just emitted, writes the
  build evidence manifest, and uploads `dist/`, the prepared-artifact manifest,
  and the evidence as one artifact named for its own fingerprint.
- **consumers** download that exact artifact, admit it, and run their gates
  against it. None of them rebuilds.
- **verified** is the one aggregate result a reviewer reads.

## Unit coverage shards

Vitest unit specs are assigned deterministically across four workers by
`scripts/unit-test-shards.mjs`, using the reviewed shard count in
`config/unit-test-shards.v1.json`. Admission enumerates the repository and
fails if a spec is absent, multiply owned, or a configured shard is empty.
Each worker downloads and admits the same immutable SDK build used by the other
consumers, then uploads a Vitest blob report. Workers do not apply partial
coverage thresholds.

`coverage-gate` downloads all four raw reports, merges them, and invokes Vitest
with coverage enabled once. The existing global line, function, branch, and
statement thresholds therefore remain one verdict over the complete suite.
Both the shard matrix and merge gate are explicit dependencies of `verified`,
so a missing shard, failed spec, failed threshold, skipped job, or cancelled job
cannot produce a green aggregate.

Exercise the partition locally with:

```bash
npm run unit:shards:check
npm run unit:shards:test
```

### Why the quickstart budget does not reuse the build

`quickstart-budget` enforces a five-minute clean-install-to-first-map promise.
The clock covers `npm ci`, browser provisioning, the fixture build, and the
first usable map. Handing that job a prebuilt SDK would measure a different
thing, so it installs and builds from scratch the way a new user does.

## Build identity: what makes two builds the same build

`scripts/lib/sdk-build-evidence.mjs`. The fingerprint is a SHA-256 over
length-framed, fixed-order values:

| Field | Why it is in the identity |
| --- | --- |
| `contract` | A graph revision that moves a gate between jobs can make a byte-identical build the wrong build to trust. |
| `sourceSha256` | The prepared-artifact digest of every source input `tsc` can reach. |
| `lockfileSha256` | A different dependency tree is a different build. |
| `tsconfigSha256` | Compiler configuration changes the emit. |
| `scriptsSha256` | Consumers execute npm scripts by name against the reused dist. |
| `nodeVersion`, `npmVersion` | Toolchain. |
| `platform`, `arch` | A build produced on another architecture is not evidence about this one. |

The manifest additionally records the dist digest, file count and byte length,
the runner image, the producing repository/run/attempt/head/workflow ref/event,
and `createdAt`/`expiresAt` (24 hours by default).

### Admission is fail-closed

Every consumer recomputes the fingerprint from its own checkout and the dist
digest from the downloaded tree, then calls the verifier. Rejection reasons:

| Reason | Meaning |
| --- | --- |
| `missing` | No manifest was produced or downloaded. |
| `malformed` | Wrong format, bad digest, artifact name that does not name its own fingerprint, expiry at or before creation. |
| `incompatible-contract` | Produced for a different graph shape. |
| `expired` | Past `expiresAt`. |
| `fingerprint-mismatch` | Produced for different inputs than this checkout. |
| `digest-mismatch` | The dist was mutated in transit or in the consumer. |
| `untrusted-producer` | Produced by another repository. |

There is no prefix match, no "closest" artifact, and no cross-head fallback.
The artifact name carries the full 64-character fingerprint, and consumers name
it exactly; a rejected build's only recourse is a fresh one. Artifacts are
scoped to their producing run, so cross-run reuse is not merely disallowed, it
is not reachable.

Exercise it locally:

```bash
npm run build
node scripts/sdk-build-evidence.mjs emit --output .artifacts/sdk-build/evidence.v1.json
node scripts/sdk-build-evidence.mjs verify --evidence .artifacts/sdk-build/evidence.v1.json
```

## Browser shards

`config/browser-shards.v1.json` partitions every Playwright spec into four
owned failure domains:

| Shard | Owns |
| --- | --- |
| `offline` | The offline region reference, its service-worker shell generation, IndexedDB persistence, static/on-disk asset serving. |
| `realtime` | Realtime subscriptions, checkpointing, collaborative and permitted editing, the authenticated session around them. |
| `map` | Kepler, Cesium, terrain and imagery rasters, large-payload formats, and the rendering benchmark. |
| `examples` | Quickstarts, scaffolded apps, migration browser surfaces, web components, general smoke, and the MapLibre 5.x/6.x peer-major matrix. |

The partition is a **reviewed list, not a glob**. A glob-defined shard silently
absorbs new specs, and — worse — a spec matching no glob silently never runs.
`honua-server` learned that the expensive way: 218 tests matched no CI shard
filter and had never executed
([honua-server#3259](https://github.com/honua-io/honua-server/issues/3259)).

```bash
npm run browser:shards:check          # every spec belongs to exactly one shard
node scripts/browser-shards.mjs files map
HONUA_BROWSER_SHARD=offline npx playwright test --list
```

Adding a spec without claiming it fails `browser:shards:check` in `admission`,
before any expensive job starts. Nothing about the browser contract changes:
one chromium project, one worker, CI retries, same specs.

### What a browser shard needs besides the SDK build

`coverages-wcs-basic.spec.mjs` serves its example through `vite preview`, so an
unbuilt example 404s its own assets and the spec fails as a console-error gate.
`demo:examples:build:prepared` does **not** build that example, so the `map`
shard runs `npm run demo:coverages-wcs:build` before its suite. If you add a
spec that previews a built example, check that some step in its shard builds it;
the partition check cannot infer this from the spec.

## Generated offline evidence normalizes before browser execution

`npm run offline:shell-manifest:check` recomputes every pinned byte length and
SHA-256 from the real file on disk. It runs in **build**, immediately after
`npm run build`, and again in each browser shard before its suite. A stale pin
therefore fails in the producer, before a single browser is provisioned, and
names the drifted asset:

```
Application shell manifest pins are stale: 2 drifted values.
  /dist/src/core/error-classifications.js (dist/src/core/error-classifications.js)
    byteLength: 15363 -> 15374
    integrity: sha256:3c85167a… -> sha256:d378f3a1…
```

Refresh with `npm run offline:shell-manifest:generate`. Never hand-edit the
manifest: it is generated evidence tied to exact compiled assets, and editing it
by hand is how a pin gets "fixed" to bytes that do not exist.

## Rerunning one slice

`gh run rerun --failed` reruns only the failed jobs. Because the graph's jobs
are independent and the build is content-addressed, the failed shard downloads
the same immutable build the green shards used, and the green jobs keep their
original timestamps.

```bash
gh run rerun <run-id> --failed
gh run view <run-id> --json jobs \
  --jq '.jobs[] | {name, conclusion, startedAt, completedAt}'
```

A rerun after the build's 24-hour expiry fails admission with `expired` rather
than reusing stale bytes. That is intended: rebuild by rerunning the whole run.

## What the graph deliberately does not touch

- **npm trusted publishing (OIDC)** is unchanged. The verification graph holds a
  read-only token, reads no secret, and never publishes; the fixture asserts all
  three.
- **Forks.** The graph is `pull_request`, never `pull_request_target`, so
  untrusted code never runs with a write token and can never publish evidence
  anything downstream trusts.
- **Manual dispatch.** The graph has no `workflow_dispatch` trigger. Every job
  checks out `needs.admission.outputs.head_sha` and `actions/setup-node` writes
  the npm cache; on `push` and `pull_request` that head is fixed by the event,
  but a manual dispatch lets the actor choose the ref, so a run in the default
  branch's cache scope could check out arbitrary code and populate a cache later
  runs restore. CodeQL's `actions/cache-poisoning/poisonable-step` query flagged
  that combination on every checkout in the workflow. Re-add dispatch only with
  a ref allow-list, or with caching disabled in the dispatched path.
