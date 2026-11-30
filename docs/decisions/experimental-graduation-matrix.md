# Proposal — graduation matrix for experimental entrypoints (issue #385)

- **Status:** proposed. The owner's graduation review accepts, changes or
  rejects each row; nothing below changes a tier until then.
- **Date:** 2026-11-29
- **Owners:** SDK maintainers
- **Inventory:** [`config/public-surface.json`](../../config/public-surface.json),
  generated from [`config/support-manifest.v1.json`](../../config/support-manifest.v1.json).
  The package has 22 stable entrypoints, 29 experimental and none deprecated.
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

"Unit files" counts test files that import the entrypoint's source. Every
experimental entrypoint also passes the runtime and type import smoke from the
packed tarball (`npm run verify:packed-sdk`), so that check is not repeated per
row. A ceiling is a per-entrypoint row in [`bundle-budgets.json`](../../bundle-budgets.json).

No row proposes **Remove**. Every experimental entrypoint has tests and either
a first-party consumer or a documentation entry, so none is dead surface. The removal work that
does exist is symbol-level and is listed in
[Deprecated symbols](#deprecated-symbols).

## `@honua/sdk-js` experimental entrypoints (29)

| Entrypoint | Proposal | Evidence | What graduation still needs |
| --- | --- | --- | --- |
| `./grpc-web` | Graduate | gRPC claims are `supported` (`grpc-connect-discovery` and the gRPC query, edit, related and attachment operation claims, with contract, conformance and fixture evidence); [native data paths](../native-data-paths.md) and [gRPC discovery](../grpc-discovery.md) document it as the native application path | A `/grpc-web` ceiling (none today); a test of the entrypoint itself beyond `test/transport-selection.test.ts`; a sample that imports it (none in `examples/`) |
| `./cog` | Keep experimental | 7 unit files; `cog-default-fetch` and packed `imagery-cog-quickstart` browser specs; samples `imagery-cog-quickstart` and `stac-imagery-browser`; [cog.md](../cog.md); ceiling | Its claim `unified-raster-direct-cog-client-only` is `experimental`: the structural decoder is caller-injected. Graduate when that claim is `supported` |
| `./pmtiles` | Keep experimental | 5 unit files; `stac-imagery-browser` spec and sample; [pmtiles-lifecycle.md](../pmtiles-lifecycle.md); ceiling | The managed lifecycle claim is `experimental` with contract-only evidence and no managed live canary. Direct archive discovery is already `supported` through `connect({ protocol: "pmtiles" })`, so direct use is not held back |
| `./export` | Keep experimental | 12 unit files; `publication-lookup` browser spec; [geoparquet.md](../geoparquet.md) | No ceiling, no sample, and no support claim names it |
| `./stac` | Keep experimental | 3 unit files; `stac-imagery-browser` spec and sample; two walkthroughs | Its claim `dynamic-stac-workflow-client-only` is `experimental`; `connect()` STAC discovery is already `supported` |
| `./raster` | Keep experimental | 3 unit files; `stac-imagery-browser` spec and sample; [raster-capability-matrix.md](../raster-capability-matrix.md) | Composes `./cog`, `./coverages` and `./zarr`, all experimental; no ceiling |
| `./coverages` | Keep experimental | 2 unit files; `coverages-wcs-basic` spec and sample; [coverages-wcs.md](../features/coverages-wcs.md) | Both claims are `experimental` because no anonymous live canary exists; no ceiling |
| `./zarr` | Keep experimental | 2 unit files; `zarr-direct-reader` browser spec; [zarr.md](../zarr.md) | No sample; no ceiling; [format maturity](../multidimensional-format-maturity.md) marks it early |
| `./geoparquet` | Keep experimental | 18 unit files; samples `nl-map-control` and `overture-geoparquet`; [geoparquet.md](../geoparquet.md); ceiling | Its claims are `experimental`; #385 REQ-004 keeps columnar surfaces experimental until their evidence issues close |
| `./geoparquet/node` | Keep experimental | 3 unit files including an installed Node consumer | Moves with `./geoparquet`; Node-only, so no browser ceiling applies |
| `./columnar-workflow` | Keep experimental | 5 unit files; samples `columnar-query-quickstart` and `stac-imagery-browser`; [capability matrix](../columnar-workflow-capability-matrix.md) | Its claims are `experimental`, including the governed warehouse slice (#1306, server attach, fixture-only); REQ-004; no ceiling |
| `./query-planner` | Keep experimental | 41 unit files; samples `ai-spatial-app-builder`, `nl-map-control`, `spatial-analytics-workbench`; the MCP server imports it; packed WFS protocol runtime and type smoke; ceiling; [query-planner.md](../query-planner.md); the stable `./contract`, `./map`, `./realtime` and `./cli` import it internally | [query-planner.md](../query-planner.md) keeps the full subpath experimental until the remaining compiler and columnar slices land. Then an API review table. This is the next graduation to aim for: `./nl-map-control` waits on it |
| `./source-schema` | Keep experimental | 11 unit files; sample `nl-map-control`; [source-schema-v2-migration.md](../source-schema-v2-migration.md); ceiling | The [v2 source contract](./vendor-neutral-source-contract-v2.md) is still proposed for acceptance |
| `./source-capabilities` | Keep experimental | 5 unit files; [source-capabilities.md](../source-capabilities.md); ceiling | Same contract as `./source-schema`; no sample |
| `./source-capability-discovery` | Keep experimental | 2 unit files; [source-capabilities.md](../source-capabilities.md); ceiling | Same contract as `./source-schema`; no sample |
| `./cloud-native-discovery` | Keep experimental | 1 unit file; [guide](../cloud-native-source-discovery.md); used by `./pmtiles` and `./stac` | One test file; no ceiling; no sample |
| `./plugin` | Keep experimental | 13 unit files; packed plugin registry smoke; [plugin certification](../plugin-manifest-certification.md); ceiling | REQ-004 keeps plugin surfaces experimental |
| `./pmtiles-protocol-plugin.js` | Keep experimental | `test/plugin-pmtiles-protocol-seam.test.ts` and the plugin fixtures; INSTALL.md row | Moves with `./plugin`; it is the module a plugin manifest names |
| `./deckgl` | Keep experimental | 11 unit files; `deckgl-hexbin` browser spec; [deckgl-adapter.md](../deckgl-adapter.md); ceiling; hexbins by share, sum or mean (#2817) | REQ-004 keeps deck.gl experimental; optional third-party peer; no sample in `examples/` |
| `./kepler` | Keep experimental | 8 unit files; sample `spatial-analytics-workbench`; [bridge guide](../kepler-workspace-bridge.md); ceiling | Optional third-party peer; no browser spec |
| `./analytics` | Keep experimental | 16 unit files; `analytics-uplot` browser spec; [linked-analytics.md](../linked-analytics.md); ceiling; backs `<honua-indicator>` and the statistics panel | The statistics contract changed in the week of 23 November 2026 (#2803, #2816). Graduate after one release with no breaking change |
| `./analytics/uplot` | Keep experimental | 3 unit files; `analytics-uplot` browser spec; ceiling | Moves with `./analytics`; optional third-party peer |
| `./offline` | Keep experimental | 16 unit files; `offline-indexeddb` browser spec; [offline-regions.md](../offline-regions.md); ceiling; used by the offline feature editor | REQ-004; offline editing waits on server cursor and conflict contracts ([execution plan](./sdk-1.0-execution-plan.md)) |
| `./diagnostics` | Keep experimental | 2 unit files; [diagnostic-bundles.md](../diagnostic-bundles.md); used by `honua doctor` in the stable `./cli` | Two test files; no ceiling |
| `./nl-map-control` | Keep experimental | 4 unit files; `nl-map-control` browser spec and sample; ceiling | Every row of [its promotion criteria](../nl-map-control.md#promotion-criteria), also recorded in the `nl-map-control-client-only` claim (#1459) |
| `./routing` | Keep experimental | 6 unit files; [providers guide](../geocoding-routing-providers.md); ceiling; backs `<honua-nearby>`; closest facilities (#2818) | Results depend on a third-party routing provider; the contract changed in the week of 23 November 2026 (#2818) |
| `./interactions/declarative` | Keep experimental | 1 unit file; INSTALL.md row; ceiling; used by the exploration host components | One test file and no guide page; it compiles an external interaction standard that may still move |
| `./studio-agent` | Keep experimental | 6 unit files; ceiling | Every row of [its promotion criteria](../studio-ai-wire.md#promotion-criteria), also recorded in the `studio-agent-honua-facade` claim (#1459) |
| `./local-install` | Keep experimental | 6 unit files; used by the stable `./cli` and the MCP server | No guide page; Node-only, so no browser ceiling; the generated MCP pin it writes follows the release lineage (`npm run verify:mcp-pin`) |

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

## Stable entrypoints (22)

#385 also asks that every stable entrypoint has an owner, a compatibility
policy, a bundle ceiling and a test lane. All 22 share the same owner (the
repository default in [`.github/CODEOWNERS`](../../.github/CODEOWNERS)), the
same policy (the semver policy in [the scope decision](./scope-split-and-1.0.md#semver-policy)),
and the same lane: unit tests, the stable API report and the packed-tarball
import smoke. Every stable entrypoint has unit test files. Bundle ceilings are
the gap:

| Stable entrypoints | Ceiling |
| --- | --- |
| `.`, `./honua`, `./auth`, `./contract`, `./client-compat`, `./runtime`, `./expr`, `./webmap`, `./geocoding`, `./style`, `./map`, `./realtime`, `./react`, `./geometry`, `./agent-tools`, `./agent-safety` | Per-entrypoint row in `bundle-budgets.json` |
| `./browser` | `browser-iife` and `browser-esm` rows |
| `./exploration`, `./interactions`, `./filter-registry` | None |
| `./migration`, `./cli` | None; Node-only, bounded by the runtime tarball ceiling |

Adding the three browser ceilings means adding measurement targets to
`scripts/report-bundle-sizes.mjs`, which regenerates the derived
`docs/bundle-sizes.md`. That belongs in a trunk-regenerated change, not in this
proposal.

## Deprecated symbols

No deprecated entrypoint remains: #2317 removed the eighteen app-platform
forwarders. Handwritten source still carries 27 `@deprecated` symbols:

| Where | Count | Proposal |
| --- | :-: | --- |
| `src/client-compat/deprecated-aliases.ts` | 4 | Remove once `@honua/honua-migrate` releases on the new names. Its pinned `0.3.0-beta.0` still imports these aliases ([split packages](../split-packages.md#renamed-exports-in-030)). Their JSDoc says "Removed in 0.4.0" although they are present at 0.5.x |
| `src/studio/lifecycle-types.ts` | 12 | Remove: the fields are not in the canonical Studio OpenAPI contract |
| `src/studio-agent/mcp-protocol.ts`, `src/studio-agent/session.ts` | 4 | Remove as part of the `./studio-agent` promotion criteria |
| `src/contract/types.ts`, `src/query-planner/semantic-compat.ts` | 4 | Keep for now: two carry raw source-native `where` text for application conversion, which stays a release priority, and two are the related-record and attachment filter escape hatches until semantic filtering covers them |
| `src/source-capability-types.ts` | 1 | Remove: only tests use the alias |
| `src/operate/client.ts` | 1 | Remove: the server has no persisted-rule test route |
| `src/core/types.ts` | 1 | Keep: it tolerates a server response field, not an SDK name |

## Open questions for the review

1. `./realtime` is already stable ([decision 3](./scope-split-and-1.0.md#decisions)),
   while the current ruling keeps realtime feature streams experimental. This
   proposal does not move it either way. Confirm that the stable promise covers
   the shipped transport adapters only.
2. Each graduation raises the reviewed `stableEntrypoints` ceiling from 22.
   The scope decision targeted at most 20.
