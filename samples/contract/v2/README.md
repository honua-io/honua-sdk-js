# Sample publication contract v2

Catalog v2 is the canonical inventory for runnable SDK samples. It separates a
sample's product track, support tier, lifecycle state, validation profile, and
execution evidence so none of those meanings has to be inferred from another.

- `samples/catalog.v2.json` inventories every runnable application under
  `examples/` and `docs/examples/`. A runnable root application has an
  `index.html`, `package.json`, or `src/server.ts` marker; reserved `_`-prefixed
  infrastructure directories are excluded. A runnable docs application has
  both `index.html` and an `app.js`, `app.mjs`, or `app.ts` entry file. The
  catalog is hand-reviewed source: edit it directly.
- `sample-catalog.schema.json` defines the four tracks (`golden`, `recipe`,
  `lab`, and `fixture`), the seven reserved golden journey IDs, lifecycle
  targets, evidence declarations, and named validation profiles.
- `sample-ci-selection.schema.json` describes the command-safe CI selection.
  `scripts/sample-runner.mjs` derives it from the catalog on every run and
  validates it before it executes any command. `npm run samples:generate`
  writes the same selection to `.artifacts/sample-ci-selection.v2.json` for
  inspection; nothing reads that copy.
- `site-projection.v3.schema.json` and `site-projection.v4.schema.json` describe
  the committed presentation-safe projections under `samples/dist/`. Commands,
  configuration names, credential material, and executable source are not
  copied to the site. Neither projection carries a `sampleBundles.publication`
  GitHub Release pointer; consumers take built bundles from the `sample-bundles`
  CI workflow artifact instead.
- `capability-sample-matrix.schema.json`,
  `golden-journey-visual-evidence.schema.json`, and
  `site-consumer-handoff.v2.schema.json` describe the committed
  `samples/dist/capability-sample-matrix.v*.json`,
  `golden-journey-visual-evidence.v1.json`, and
  `honua-site-consumer-handoff.v*.json` artifacts. They are committed consumer
  inputs; no command in this repository regenerates them.
- `sample-bundles.schema.json` defines the static browser bundles built for the
  samples gallery to embed. The manifest is not committed: CI builds it into
  `.artifacts/sample-bundles/sample-bundles.v2.json` and uploads it as the
  `sample-bundles` workflow artifact on trunk pushes. Alongside per-file
  SHA-256/SRI integrity and the build commit, every entry carries support tier,
  lifecycle, the browser-public config surface, and whether the bundle runs
  `standalone` or only where the host serves its declared `hostFixtureRoutes`.
  See [`docs/sample-bundles.md`](../../../docs/sample-bundles.md).
- `migrations/catalog.v1-to-v2.json` holds the `playground` entries that
  `npm run samples:playgrounds:generate` writes. Copy each generated entry into
  `samples/catalog.v2.json`; `npm run samples:playgrounds:check` fails when the
  catalog's `playground` entry drifts from the generator.
- Every entry also carries `capabilityKeys`: the canonical honua-server
  `capability-keys.v1.json` keys its `capabilities` slugs crosswalk to, via
  `config/capability-crosswalk.v1.json`. See
  [`docs/capability-keys.md`](../../../docs/capability-keys.md) for the
  crosswalk, validation, and the companion `sdk-coverage.v1.json` snapshot.

## What `samples:verify` checks

`npm run samples:verify` runs `scripts/sample-contract.mjs check`. It fails when:

- the catalog does not validate against `sample-catalog.schema.json`, or its
  golden journeys are not the seven reserved IDs in canonical order;
- a sample ID is duplicated;
- a sample's `capabilityKeys` are unknown or differ from what the capability
  crosswalk derives from its `capabilities`;
- a `sourcePath` or `docsPath` does not exist;
- a `validation` command names an npm script that `package.json` does not
  define;
- the derived CI selection does not validate against its schema.

The schema also requires every non-`active` lifecycle state to name a
`targetRelease`, and `merge`, `replace`, and `retire` to name a replacement.

## Command plans

CI commands preserve execution semantics. Bounded validation actions are
`automatic`; fixture services and setup are `orchestrated`; live-evidence
producers are `scheduled-only`. Consumers must never flatten those groups or
run `*:mock`/live producers as unconditional pull-request steps. Profile gates
remain the selection contract for the shared runner.

Every command must be exactly one of `npm run <repository-script>`,
`npx playwright test <one-file>`, or `npx vitest run <one-file>`
(`scripts/lib/sample-command.mjs`). Shell metacharacters, extra arguments,
arbitrary `npx` packages, and unsafe paths are rejected. Every runner command,
including `samples:list`, refuses a catalog whose validation, fixture-evidence or
live-evidence commands name an npm script `package.json` does not define or a
`test/` file that does not exist.

## Run

```bash
npm run samples:verify     # validate the catalog and its derived CI selection
npm run samples:generate   # write .artifacts/sample-ci-selection.v2.json for inspection
npm run samples:list -- --kit # inspect kit-managed samples
npm run samples:run -- verify --kit --sdk-mode source
npm run samples:run -- verify --kit --sdk-mode packed
```

See [`examples/_kit/README.md`](../../../examples/_kit/README.md) for runner
usage.
