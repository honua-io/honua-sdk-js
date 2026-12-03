# Installing the Honua JavaScript SDK

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](docs/native-data-paths.md). Start there for browser gRPC-Web setup, signed private URLs and regeneration after changes. OGC API and GeoServices REST examples below are compatibility workflows.

The Honua JavaScript SDK ships as a single npm package — **`@honua/sdk-js`** — with multiple
subpath entrypoints. The core client, the client compatibility layer, the migration helpers,
and the protocol-neutral contract are all reachable from this one install.

<!-- support-manifest:install-status:start -->
## Generated support status

The versioned source of truth is [`config/support-manifest.v1.json`](./config/support-manifest.v1.json).
It projects 16 supported (documented below as stable), 5 experimental,
and 0 deprecated package entrypoints. Protocol status is independent
of package lifecycle: raw endpoint support, facade requirements, execution mode, and
evidence are listed in the generated
[backend-agnostic capability matrix](./docs/standalone-capability-matrix.md). The generic
[support projection](./support/projections/sdk-support.v1.json) carries explicit contracts
for both honua.io and the canonical `samples/catalog.v2.json` inventory.

The reviewed package-root ceilings are 48 runtime
exports and 185 declaration exports. The exact inventory
and generated migration table come from
[`config/root-surface.json`](./config/root-surface.json). This guide tracks the
current development branch; its package baseline can match the latest release
while the branch contains unreleased work. Use the
[tagged release documentation](./docs/documentation-versions.md) for the
published artifact.
<!-- support-manifest:install-status:end -->

## Which import

A new 2D map imports `createHonua` from `@honua/sdk-js` (or `@honua/sdk`) and `maplibreRenderer` from `@honua/sdk-js/runtime`. Server attach uses `HonuaClient` from `@honua/sdk-js/honua` (or `@honua/sdk/honua`). An ArcGIS app uses `@honua/sdk-client-compat` and `@honua/honua-migrate`. Widget paint registers `@honua/app-platform/web-components`.

## Stable subpath entrypoints

While the SDK is on `0.x`, a minor may still change a stable symbol, only as a
reviewed, called-out change. Symbols marked `@experimental` may change in any
minor. At 1.0 the stable tier freezes. See
[`docs/decisions/scope-split-and-1.0.md`](./docs/decisions/scope-split-and-1.0.md).

| Subpath | What it gives you |
|---------|-------------------|
| `@honua/sdk-js` | Reviewed common `connect → query → explain → mount` surface ([exact inventory](./config/root-surface.json)) |
| `@honua/sdk-js/browser` | Prebuilt browser ESM build of the default barrel (same API as `@honua/sdk-js`) |
| `@honua/sdk-js/grpc-web` | Browser-bundleable native gRPC-Web runtime registration (`registerGrpcWebRuntime`); install the optional Buf/Connect peers before importing ([native conversion guide](./docs/native-app-conversion.md)). |
| `@honua/sdk-js/honua` | `HonuaClient` (native gRPC-Web, OGC API, GeoServices REST, WFS, WMS/WMTS, STAC, OData) |
| `@honua/sdk-js/auth` | OAuth2/PKCE, client credentials, static providers, and credential stores |
| `@honua/sdk-js/contract` | Protocol-neutral `Dataset` / `Source` / `Query` / `Result`, source schemas, capability discovery, query planner, plugin manifests, and diagnostics |
| `@honua/sdk-js/client-compat` | Drop-in ArcGIS / GeoServices compatibility classes (`FeatureLayerCompat`, `MapViewCompat`, `HonuaPortalClient`, legacy MapLibre layer helpers) |
| `@honua/sdk-js/runtime` | MapLibre map document runtime, linked exploration state, interactions, filter registry, linked analytics, deck.gl / Kepler.gl bridges, and lean 3D scenes |
| `@honua/sdk-js/geocoding` | Provider-pluggable geocoding adapters |
| `@honua/sdk-js/style` | Honua style spec, renderers, expression builder, and WebMap JSON helpers |
| `@honua/sdk-js/map` | `HonuaMap`, canonical `mountSource`, `explainDataToMapStrategy`, WebMap → MapLibre projection, temporal playback, and realtime reconciliation |
| `@honua/sdk-js/realtime` | Resumable realtime transport adapters (SSE/WS) |
| `@honua/sdk-js/react` | React `<HonuaProvider>`, hooks, and map components (optional `react` / `react-dom` peers; published standalone as `@honua/react`) |
| `@honua/sdk-js/geometry` | Curated turf/proj4 client-side geometry ops (buffer/area/simplify/reproject) |
| `@honua/sdk-js/cli` | Node-only CLI `run()` entrypoint, ArcGIS migration helpers, and local Docker installer |
| `@honua/sdk-js/agent-tools` | Agent-facing JSON Schema tool definitions, safety/approval envelopes, natural-language map control, and Studio agent sessions ([threat model](./docs/agent-safety-threat-model.md)). |

## Experimental subpath entrypoints

Subpaths marked `@experimental` in JSDoc. Useful today; the shape may change in
any minor release prior to `1.0.0`. Every experimental subpath is subpath-only and is
not re-exported from `@honua/sdk-js` or `@honua/sdk-js/honua`. The stable root promotes a
reviewed query-planner subset (`explainQuery`, `executeQueryPlan`, `hashQueryPlan`, and
the plan types required for the common explain/mount workflow), while the full planner
surface lives on `@honua/sdk-js/contract`.

| Subpath | What it gives you |
|---------|-------------------|
| `@honua/sdk-js/cloud-native` | Unified cloud-native geospatial formats: PMTiles, GeoParquet (browser/WASM), Columnar Workflows, COG, STAC, Coverages/WCS, Raster sessions, and Zarr |
| `@honua/sdk-js/geoparquet/node` | Native Node DuckDB factory for local and HTTP GeoParquet; requires the optional `@duckdb/node-api` peer ([guide](./docs/geoparquet.md#node-quickstart)). |
| `@honua/sdk-js/offline` | [Versioned downloadable-region manifests](./docs/offline-regions.md) plus storage-neutral quota, integrity, cancellation, and atomic commit contracts. |
| `@honua/sdk-js/routing` | Provider-pluggable routing: typed `RoutingProvider` contract, OSRM and Valhalla adapters, the Honua facade bridge, and per-provider attribution/usage-policy metadata ([provider cookbook](./docs/geocoding-routing-providers.md)). |
| `@honua/sdk-js/admin` | Lean, zero-UI Honua Server Admin REST client (`HonuaAdminClient`, `createAdminClient`, typed `raw` OpenAPI escape hatch, Zarr store registration) and Portolan/Honua Export reader ([guide](./docs/admin.md)). |

## Deprecated compatibility entrypoints

None. `0.4.0` removed the eighteen `@honua/sdk-js` application-platform
forwarders (`/app`, `/app-workspace`, `/control-plane`, `/web-components` and
the rest); import each surface from `@honua/app-platform/<subpath>`, listed below.

## Application-platform entrypoints (`@honua/app-platform`)

App-shell, app-builder, and hosted-product surfaces have moved out of the client
SDK into the separate **`@honua/app-platform`** package, which versions at its
own pre-1.0 cadence so `@honua/sdk-js` can reach a frozen 1.0 without waiting on
them (see [`docs/decisions/scope-split-and-1.0.md`](./docs/decisions/scope-split-and-1.0.md)).

| `@honua/app-platform` subpath | What it gives you |
|-------------------------------|-------------------|
| `@honua/app-platform/app` | App bootstrap helper for browser shells |
| `@honua/app-platform/app-controller` | `HonuaController` — renderer-neutral app controller |
| `@honua/app-platform/app-workspace` | Framework-neutral workspace state orchestration |
| `@honua/app-platform/scene-workspace` | 3D scene workspace + MapLibre/Cesium adapters (optional `cesium` peer) — **`beta`**; see the [surface tiers table](./docs/standalone-capability-matrix.md#surface-tiers) for the exports it covers and the ones still experimental |
| `@honua/app-platform/collaboration` | Saved-map collaboration client |
| `@honua/app-platform/control-plane` | Hosted-product / admin client |
| `@honua/app-platform/replica-sync` | Offline-replica sync client |
| `@honua/app-platform/share` | Embed-token + DCAT sharing helpers |
| `@honua/app-platform/operate` | Operations/observability client |
| `@honua/app-platform/generated-app` | Manifest projection + preview runtime for generated apps |
| `@honua/app-platform/studio` | Studio package-family projections, validation/preview envelopes, capability manifest, publish/share/embed contracts (MCP/QGIS-safe) |
| `@honua/app-platform/controls` | Native UI control kit (`<honua-basemap-switcher>`) for MapLibre maps |
| `@honua/app-platform/web-components` | Framework-neutral custom elements |
| `@honua/app-platform/operator` | Operator-native chat/plan-review/approval controllers |
| `@honua/app-platform/operator/controllers` | Framework-neutral controllers behind `/operator` |
| `@honua/app-platform/operator/workspace` | Operator workspace state container |
| `@honua/app-platform/operator/theming` | Operator design-system theme provider + tokens |
| `@honua/app-platform/operator/i18n` | Operator message catalog + resolution |

`@honua/sdk-js` does not re-export these surfaces. The `@honua/sdk-js/console`
entrypoint was removed earlier (its projection helpers are owned by the
`@honua/console` application).

### Pass an `@honua/sdk-js` source to `@honua/app-platform`

Each package ships its own copy of the contract types, so TypeScript rejects a
source from `@honua/sdk-js` (or `@honua/sdk`) where an app-platform component
expects a `Source`: the typed `protocol()` and `adapter()` results come from two
separate adapter maps. Pass the source through `adoptHonuaSdkSource`. It returns
the same object, and the compiler still checks every other member:

```ts doc-test=skip reason="needs a live endpoint; the packed SDK verifier compiles the same binding"
import { adoptHonuaSdkSource, createHonuaApplicationContext } from "@honua/app-platform/web-components";
import { connect } from "@honua/sdk-js/honua";

const connection = await connect({ endpoint, protocol: "geoservices-feature-service", authorizationScopeFingerprint });
const source = adoptHonuaSdkSource(connection.source());
createHonuaApplicationContext({ status: "ready", binding: { source, sourceIdentity: source.descriptor.id } });
```

`createHonuaFeatureTable` takes only the query surface and accepts an SDK
source directly. Use the helper instead of an `as unknown as` cast. The
objects `protocol()` and `adapter()` return are still `@honua/sdk-js` adapter
instances, so do not test them with `instanceof` against app-platform classes.

## Prerequisites

- Node.js 22.12 or later
- A Honua Server instance only for capabilities marked `facade-required`; standalone protocol clients do not require one

## Install

```bash
npm install @honua/sdk-js
```

### Optional peer dependencies

A few integration paths are gated behind **optional peer dependencies** so a
Node-only or REST-only consumer never pays the install cost:

| Integration | Peer to install |
|-------------|-----------------|
| MapLibre map document runtime (`@honua/sdk-js/runtime`) | **6.4.1 or newer within major 6** (`^6.4.1`). Every SDK release since `0.1.12` declares this range and refuses affected 5.x and early 6.x peers; older published SDK metadata is unchanged. Requires WebGL2; see [runtime support](./docs/maplibre-runtime.md). |
| deck.gl binary projection (`@honua/sdk-js/runtime`) | `npm install @deck.gl/layers` |
| Kepler.gl workspace bridge (`@honua/sdk-js/runtime`) | `npm install @kepler.gl/actions` (plus the Kepler UI packages your app renders) |
| Cesium 3D adapters (`@honua/app-platform/scene-workspace`) | `npm install cesium` |
| gRPC-Web transport (`new HonuaClient({ transport: "grpc-web" })`) | `npm install @connectrpc/connect @connectrpc/connect-web @bufbuild/protobuf` |
| Geometry ops (`@honua/sdk-js/geometry`) | `npm install proj4 @turf/buffer @turf/area …` (only the ops you import) — or use the `@honua/geometry` split package |
| Migration CLI & codemod (`@honua/honua-migrate`) | `npm install typescript` |

If you stay on the default REST transport with no MapLibre/Cesium scene work,
no extra installs are required.

## Quick Start

```typescript doc-test=compile
import { HonuaClient } from "@honua/sdk-js/honua";

const client = new HonuaClient({
  baseUrl: "https://your-honua-server.com",
});

const compatibility = await client.checkCompatibility();
if (!compatibility.supported) {
  throw new Error(
    `Unsupported Honua server. Minimum supported version: ${HonuaClient.minimumSupportedServerVersion}. ` +
      `Reasons: ${compatibility.reasons.join("; ")}`,
  );
}

const result = await client.queryFeatures({
  serviceId: "natural-earth",
  layerId: 0,
  where: "1=1",
  returnGeometry: true,
  outFields: ["*"],
  outSr: 4326,
  resultRecordCount: 25,
});

const featureCount = result.features?.length ?? 0;
console.log(`Found ${featureCount} feature(s)`);
```

This quick start uses the raw GeoServices `queryFeatures()` request. Its `where`
member is GeoServices SQL and is not the deprecated, source-native
protocol-neutral `Query.where` compatibility member.

Use focused stable subpaths for advanced APIs. The generated
[`root import migration table`](./docs/root-surface-migration.md) maps every
symbol removed from the transition-era root to its supported replacement; the
machine-readable source is [`config/root-surface.json`](./config/root-surface.json).

`checkCompatibility()` reads the parsed `data.compatibility` contract from
`GET /api/v1/admin/capabilities`. For a runnable browser example from this repo,
including the renderable-geometry checks used by the committed MapLibre quickstart,
see [`examples/maplibre-quickstart/README.md`](./examples/maplibre-quickstart/README.md).

## Canonical Contract And Exploration

The SDK exposes a protocol-neutral client contract and exploration state module that
wrap the existing `HonuaFeatureLayer` / `HonuaMapService` / `HonuaOgcFeatureCollection`
classes. These are reachable via the `@honua/sdk-js/contract` and
`@honua/sdk-js/runtime` subpaths:

- [`docs/shared-client-contract.md`](./docs/shared-client-contract.md) — `Dataset`, `Source`, `Capabilities`,
  `Query`, `Result`, `MapBinding`, and `createDataset(...)`.
- [`docs/exploration-context.md`](./docs/exploration-context.md) — `createExplorationContext(...)` with
  linked-view presets (`globalLinked`, `mapDriven`, `gridDriven`, `chartDriven`, `decoupled`).
- [`docs/protocol-capability-matrix.md`](./docs/protocol-capability-matrix.md) — capability coverage per
  protocol (`geoservices-feature-service`, `geoservices-map-service`, `geoservices-image-service`,
  `geoservices-geometry-service`, `geoservices-gp-service`, `ogc-features`, `ogc-tiles`, `ogc-maps`,
  `stac`, `wfs`, `wms`, `odata`).
- [`docs/wfs.md`](./docs/wfs.md) — first-party WFS 2.0 adapter, FES filter translation,
  content-type negotiation, transactions, stored queries, and the `Source.protocol("wfs")`
  escape hatch.
- [`docs/source-binding-alignment.md`](./docs/source-binding-alignment.md) — round-trip mapping between
  `SourceDescriptor` and the server `SourceBinding` document.
- [`docs/maplibre-runtime.md`](./docs/maplibre-runtime.md) — `loadMapDocument(...)` and `HonuaMapRuntime`
  for the MapLibre GL JS-first map document runtime.

## Migration Tooling

The standalone migration CLI and programmatic codemod are published as `@honua/honua-migrate` (`npx honua-js-migrate`), and CLI migration commands are also available via `@honua/sdk-js/cli`;
`src/migration/codemod.ts` is the in-repo suite, not the npm program.

```typescript doc-test=skip reason="requires the optional @honua/honua-migrate package installed separately"
import * as migration from "@honua/honua-migrate";

// Install @honua/honua-migrate separately to invoke the programmatic migration helpers.
```

## Version Policy

- **Documentation version:** Hosted guides and API entrypoints identify their
  exact SDK release. Use the generated
  [documentation version selector](./docs/documentation-versions.md) for tagged
  archived guides, compatibility ranges, and migration links.
- **Pre-release** (`-alpha.*`, `-beta.*`): Published to npm with `@alpha` / `@beta` dist-tags.
- **Stable** (`1.0.0+`): Published to npm as `@latest`.
- **Semver:** Releases follow [Semantic Versioning](https://semver.org/). While the SDK is on `0.x`, a minor may still change a stable symbol, only as a reviewed, called-out change. At 1.0, breaking or removing a stable symbol requires a major. Symbols marked `@experimental` in JSDoc may change in any minor release.
- **Cross-language alignment:** Major versions are coordinated across the Honua SDK family
  (JavaScript, Python, .NET) so a single semver line tells you what the contract is on every
  platform.

> **Advanced packaging.** Downstream packagers can also produce the split
> packages, including `@honua/sdk` (lean `.` root with `createHonua` plus `./honua`) and
> `@honua/sdk-client-compat`, via `npm run build:split-packages`.
> `@honua/honua-migrate` is not one of those generated packages.
> This is an opt-in build target, not the default consumer install. See
> [`docs/split-packages.md`](./docs/split-packages.md) if you are integrating
> with a downstream registry that needs the smaller surfaces.

Maintainers can verify the artifact consumers actually install with
`npm run verify:packed-sdk` after the library and browser builds. The gate packs
the root package, installs it offline into an isolated ESM project, imports every
stable and experimental subpath, typechecks every shipped declaration target,
and runs the packaged `honua --help` command. Temporary package and consumer
directories are removed after both successful and failed runs.
