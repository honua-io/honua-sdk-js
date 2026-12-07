# Proposal — graduation matrix for experimental entrypoints (issue #385)

- **Status:** proposed. The owner's graduation review accepts, changes or
  rejects each row; nothing below changes a tier until then.
- **Date:** 2026-12-07 (reconciled with post-#2902 public surface; originally proposed 2026-11-29 in #2838)
- **Owners:** SDK maintainers
- **Inventory:** [`config/public-surface.json`](../../config/public-surface.json),
  generated from [`config/support-manifest.v1.json`](../../config/support-manifest.v1.json).
  Following #2902's 1.0 subpath pruning (54 → 21 exports), the package has 16
  stable entrypoints, 5 experimental and none deprecated.
  `@honua/app-platform/scene-workspace` is `beta` and holds five surfaces back
  as `experimental`.

## How to read the matrix

Each row proposes one of three calls:

- **Graduate:** promote once the gaps in the last column close. Closing them
  is release plumbing (a ceiling, a test, a review table), not product work.
- **Keep experimental:** the evidence that would justify a stable promise does
  not exist yet. The last column names what is missing.
- **Remove:** delete the entrypoint outright, with no compatibility shim
  (there is no compatibility commitment before GA).

"Unit files" counts test files that import the entrypoint's source or subpath.
Every experimental entrypoint also passes the runtime and type import smoke from
the packed tarball (`npm run verify:packed-sdk`), so that check is not repeated
per row. A ceiling is a per-entrypoint row in
[`bundle-budgets.json`](../../bundle-budgets.json).

No row proposes **Remove**. Every remaining experimental entrypoint has tests
and either a first-party consumer or a documentation entry, so none is dead
surface. Earlier standalone experimental subpaths were consolidated in #2902
into `./cloud-native` (`./cog`, `./pmtiles`, `./stac`, `./raster`,
`./coverages`, `./zarr`, `./geoparquet`, `./columnar-workflow`,
`./cloud-native-discovery`, `./pmtiles-protocol-plugin.js`), `./contract`
(`./query-planner`, `./source-schema`, `./source-capabilities`,
`./source-capability-discovery`, `./plugin`, `./diagnostics`), `./runtime`
(`./deckgl`, `./kepler`, `./analytics`, `./analytics/uplot`,
`./interactions/declarative`), `./agent-tools` (`./nl-map-control`,
`./studio-agent`), `./cli` (`./local-install`), and `./admin` (`./export`), and
`./grpc-web` moved to the stable tier. The removal work that does exist is
symbol-level and is listed in [Deprecated symbols](#deprecated-symbols).

## `@honua/sdk-js` experimental entrypoints (5)

| Entrypoint | Proposal | Evidence | What graduation still needs |
| --- | --- | --- | --- |
| `./cloud-native` | Keep experimental | 43 unit files across PMTiles, GeoParquet, Columnar Workflows, COG, STAC, Coverages, Raster, Zarr, CSV and discovery; browser specs `cog-default-fetch`, `imagery-cog-quickstart`, `stac-imagery-browser`, `coverages-wcs-basic`, `zarr-direct-reader`; samples `columnar-query-quickstart`, `coverages-wcs-basic`, `honua-platform-showcase`, `imagery-cog-quickstart`, `nl-map-control`, `overture-geoparquet`, `stac-imagery-browser`; guides ([cog.md](../cog.md), [geoparquet.md](../geoparquet.md), [pmtiles-lifecycle.md](../pmtiles-lifecycle.md), [raster-capability-matrix.md](../raster-capability-matrix.md), [columnar-workflow-capability-matrix.md](../columnar-workflow-capability-matrix.md), [zarr.md](../zarr.md)); `/cloud-native` ceiling plus `tree-shake:cloud-native-pmtiles` and `tree-shake:pmtiles-lifecycle` guards | Consolidates several experimental support claims (`unified-raster-direct-cog-client-only`, `dynamic-stac-workflow-client-only`, `pmtiles-managed-lifecycle-honua-facade`, `geoparquet-discovery-client-only`, `columnar-workflow-*`, `warehouse-governed-source-honua-facade`, `ogc-coverages-standalone`, `wcs-standalone`); #385 REQ-004 keeps columnar surfaces experimental until their evidence issues close, and [format maturity](../multidimensional-format-maturity.md) marks Zarr early. Direct PMTiles/STAC discovery is already `supported` through `connect()` |
| `./geoparquet/node` | Keep experimental | `test/geoparquet-node.test.ts` plus installed Node consumer gate `npm run verify:node-geoparquet` (`test/fixtures/geoparquet/node-consumer.mjs`); [geoparquet.md](../geoparquet.md#node-quickstart); Node-only (`node` export condition), so no browser ceiling applies | Moves with GeoParquet / `./cloud-native`; #385 REQ-004 keeps columnar surfaces experimental until their evidence issues close |
| `./offline` | Keep experimental | 19 unit files; `offline-indexeddb` browser spec; sample `offline-replica-sync`; [offline-regions.md](../offline-regions.md); `/offline` ceiling; used by the offline feature editor | #385 REQ-004 keeps offline surfaces experimental; offline editing waits on server cursor and conflict contracts ([execution plan](./sdk-1.0-execution-plan.md)) |
| `./routing` | Keep experimental | 7 unit files; sample `routing-isochrones`; [providers guide](../geocoding-routing-providers.md); `/routing` ceiling; backs `<honua-nearby>` | Results depend on a third-party routing provider; drive-time areas and closest-facilities APIs changed recently (#2818, #2844) and need one release without breaking changes |
| `./admin` | Keep experimental | 4 unit files covering Admin REST, raw OpenAPI escape hatch, Zarr store registration, alerts/webhooks/schedules, and import/export (`test/admin-subpath.test.ts`, `test/admin-import-export.test.ts`, `test/admin-alerts-webhooks-schedules.test.ts`, `test/admin-zarr-stores.test.ts`) plus Export reader unit/Playwright coverage (`publication-lookup`); [admin.md](../admin.md); `/admin` ceiling | Added in #2860 and folded `./export` in #2902; executes against Honua Server's `/api/v1/admin` contract and has no support claim or sample in `examples/` yet |

## `@honua/app-platform/scene-workspace` held-back surfaces (5)

The surface tier itself is `beta`. Graduating a held-back group moves it to
that `beta` commitment.

| Held-back group | Proposal | Evidence | What graduation still needs |
| --- | --- | --- | --- |
| Sun and shadow study, guided flyover | Keep experimental | Shipped in #2819 and #2820; `test/scene-sun-study.test.ts`, `test/scene-flyover.test.ts` | Browser evidence on hardware GPUs, as the row's own reason states |
| Honua Server scene discovery, `SceneView`, elevation and analysis widgets | Keep experimental | Unit coverage against a Honua facade | Runs only against a Honua facade, outside the open-endpoint evidence behind `beta` |
| `honua.3d-symbology` v1 | Graduate at the next `@honua/app-platform` minor | Real-Cesium packed-tarball spec `cesium-scene-symbology-browser` (#2835) | It adds required shapes to the entity slice, so it moves at a version boundary, together with the entity slice |
| Protected scene sessions, COPC, quantized mesh, normalized picking, scene edit proposals | Keep experimental | Real-Cesium packed-tarball specs `cesium-protected-scene-browser` and `cesium-scene-edit-browser` (#2835) | The protected session waits on the server's versioned credential-transport contract; the COPC and quantized-mesh readers have unit coverage only |
| `Source`-to-Cesium entity slice | Graduate at the next `@honua/app-platform` minor | Real-Cesium browser evidence, a diffing `refresh()`, and the single `mountCesiumScene` owner ([support status](../cesium-entity-adapter.md#support-status)) | Its support status defers promotion to the next version boundary, because folding symbology into the mount adds required shapes |

## Stable entrypoints (16)

#385 also asks that every stable entrypoint has an owner, a compatibility
policy, a bundle ceiling and a test lane. All 16 share the same owner (the
repository default in [`.github/CODEOWNERS`](../../.github/CODEOWNERS)), the
same policy (the semver policy in [the scope decision](./scope-split-and-1.0.md#semver-policy)),
and the same lane: unit tests, the stable API report and the packed-tarball
import smoke. Every stable entrypoint has unit test files.

| Stable entrypoints | Ceiling |
| --- | --- |
| `.`, `./grpc-web`, `./honua`, `./auth`, `./contract`, `./client-compat`, `./runtime`, `./geocoding`, `./style`, `./map`, `./realtime`, `./react`, `./geometry`, `./agent-tools` | Per-entrypoint row in `bundle-budgets.json` |
| `./browser` | `browser-iife` and `browser-esm` rows |
| `./cli` | None; Node-only, bounded by the runtime tarball ceiling |

Every browser-targeted stable entrypoint carries a minified and gzipped ceiling
in `bundle-budgets.json` enforced by `npm run verify:bundle-budgets`, and
`npm run verify:public-surface` + `test/bundle-budgets.test.ts` fail if any
browser-targeted stable entrypoint loses its measurement target or ceiling.

## Deprecated symbols

No deprecated entrypoint remains: #2317 removed the eighteen app-platform
forwarders. Handwritten source still carries 32 `@deprecated` symbols
(excluding generated OpenAPI annotations in
`src/control-plane/generated/admin-api.ts`):

| Where | Count | Proposal |
| --- | :-: | --- |
| `src/client-compat/deprecated-aliases.ts` | 4 | Remove once `@honua/honua-migrate` releases on the new names. Its pinned `0.3.0-beta.0` still imports these aliases ([split packages](../split-packages.md#renamed-exports-in-030)). Their JSDoc says "Removed in 0.4.0" although they are present at 0.7.x |
| `src/studio/lifecycle-types.ts` | 12 | Remove: the fields are not in the canonical Studio OpenAPI contract |
| `src/zarr/client.ts` | 5 | Remove once callers migrate from `ZarrClient` admin delegators (`register`, `list`, `get`, `refresh`, `unregister`) to `createAdminZarrStoresClient(...)` on `@honua/sdk-js/admin` (#2860) |
| `src/studio-agent/mcp-protocol.ts`, `src/studio-agent/session.ts` | 4 | Remove as part of the Studio agent promotion criteria ([studio-ai-wire.md](../studio-ai-wire.md#promotion-criteria)) |
| `src/contract/types.ts`, `src/query-planner/semantic-compat.ts` | 4 | Keep for now: two carry raw source-native `where` text for application conversion, which stays a release priority, and two are the related-record and attachment filter escape hatches until semantic filtering covers them |
| `src/source-capability-types.ts` | 1 | Remove: only tests use the alias |
| `src/operate/client.ts` | 1 | Remove: the server has no persisted-rule test route |
| `src/core/types.ts` | 1 | Keep: it tolerates a server response field, not an SDK name |

## Open questions for the review

1. **`./grpc-web` stable confirmation:** `./grpc-web` moved to `stable` in
   #2902 and now carries its dedicated `/grpc-web` bundle ceiling, unit tests
   (`test/transport-selection.test.ts`, `test/w1-native-dx.test.ts`,
   `test/w4-breaking-1-0.test.ts`), and installed-package browser smoke
   (`grpcWebCleanInstallBrowser`), though no sample in `examples/` imports it
   directly yet. Confirm it remains in the stable tier for 1.0.
2. **Remaining 5 experimental entrypoints:** Confirm `./cloud-native`,
   `./geoparquet/node`, `./offline`, `./routing`, and `./admin` all remain
   `experimental` for 1.0. `stableEntrypoints` is currently 16, inside the scope
   decision's ≤ 20 target.
3. **`./realtime` scope:** `./realtime` is already stable
   ([decision 3](./scope-split-and-1.0.md#decisions)), while the current ruling
   keeps realtime feature streams experimental. This proposal does not move it
   either way. Confirm that the stable promise covers the shipped transport
   adapters only.
4. **`@honua/app-platform/scene-workspace` held-back promotions:** Confirm
   promoting `honua.3d-symbology` v1 and the `Source`-to-Cesium entity slice to
   `beta` at the next `@honua/app-platform` minor while keeping the other three
   held-back groups `experimental`.
5. **Deprecated symbols:** Approve the remove-vs-keep calls for the 32
   handwritten `@deprecated` symbols above.
