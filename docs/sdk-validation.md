# Checking an SDK change

Start from a clean checkout with the Node version in the CI workflow.

```sh
npm ci
npm run verify
node scripts/check-api.mjs
node scripts/test-installed.mjs
```

The API check follows the export maps of both packages into the built TypeScript
declarations. It checks public names against the server's retired terms, checks
the SDK coverage entry points and records a hash per exported declaration.
For an intentional change, inspect the declaration diff, run
`node scripts/check-api.mjs --write` and commit the reviewed snapshot with the
implementation and consumer tests. TypeScript or bundler upgrades can also
change the generated declaration text. Keep the isolated install check even
when the snapshot stays the same. A declaration can reference an unavailable
dependency without changing its text.

## Interpreting evidence

- Copy `config/retired-terms.v1.json` from the server's `scripts/ci` directory
  when the vocabulary changes.
- `config/sdk-coverage.v1.json` records partial support by canonical Honua key.
  Each claim points to a public export and test file. Read its note before
  depending on an operation. Unlisted capabilities have no claim.
- `config/protocol-certification.v1.json` identifies operations offered for
  release testing. Keep the client version and package names synchronized with
  the package manifests. Historical evidence for a different client cannot
  certify this package.
- The live tests and the conformance scenarios below say which operations work
  against a real server. Licensed realtime scenarios and UI interactions
  require their own evidence.

## Testing in a real browser and with real files

**Real browser** builds the packages, bundles a page for production and opens it in
Chromium with the real map library. `packages/ui/test/browser/` checks what the map
draws, holds and tells the page, from its start to its removal. Every console error and
every unhandled rejection fails the test.

**Real format files** reads small files with the real drivers over HTTP range requests:
GeoParquet, FlatGeobuf, PMTiles and COG, and GeoParquet with the in-browser SQL engine.
`packages/sdk/test/fixtures/formats/generate.py` writes the files with Arrow and GDAL.
It also installs the packed SDK in a small application, with and without the format
libraries, bundles it with Vite and with esbuild and opens the files in Chromium.

```sh
npx playwright install --only-shell chromium
npm run test:browser
npm run test:formats
```

**SDK verified** has to pass before a merge. It waits for these two jobs, for **Real
server** and for the workspace checks, and fails when one of them fails or does not run.
A suite fails when a test is skipped or when it has no tests. A case that the SDK still
gets wrong is an expected failure (`it.fails`), which fails the suite once it passes.

## Testing against a real server

Every pull request starts the server image, the database and the fault proxy that
the conformance suite in honua-server pins. The CI jobs **Real server** and
**SDK conformance** use them.

**Real server** runs `packages/sdk/test/live/*.server.test.ts` on the workspace
sources. The files read each protocol, compile filters and edit the writable layer
while the proxy drops replies, answers 503 or refuses connections. A case that the
SDK still gets wrong is listed as an expected failure. When it starts to pass, the
job fails until the case leaves that list. A failed job uploads the server log.

**SDK conformance** packs both packages, installs them in an empty project, bundles
the runner for production and plays every scenario that the suite lists for this
SDK. The dashboard, map and edit form scenarios run in Chromium. The suite decides
from the observations what passed. Known gaps are listed in honua-server only.

The suite has three tiers:

| Tier | When `conformance.yml` runs it | What it tests |
|---|---|---|
| `pr` | On every pull request, from `ci.yml` | The packed packages of the commit, without the slowest scenarios |
| `nightly` | Every night on the default branch, or when dispatched | The packed packages of the commit, with every scenario |
| `candidate` | When dispatched on a release tag with a server image and a package version | The published packages against a candidate server image |

**Last nightly conformance** fails a pull request while the last nightly run is red,
missing or older than three days. A pull request that repairs it can dispatch
`conformance.yml` on its own branch. The gate opens when that run succeeds
on the head commit.

To run them, start the environment from a honua-server checkout as its
`tests/sdk-conformance/README.md` describes, then use the `environment.json` in its
state directory:

```sh
npm run build
SDK_CONFORMANCE_ENVIRONMENT=/path/to/environment.json npm run test:live
node scripts/run-conformance.mjs /path/to/environment.json results.json
node scripts/run-conformance.mjs /path/to/environment.json results.json R04,W01
```

`--published <version>` installs both packages from the registry instead of packing
them. The tier `candidate` requires it, and the results name the installed version.
