# Bundle Sizes (Honua JS SDK v1)

Bundle budgets are enforced in CI via `npm run verify:bundles` (`scripts/measure-bundles.mjs`) using `esbuild --bundle --minify --splitting --format=esm --platform=browser` with level-9 gzip compression and optional runtime peers kept external. Initial entry chunks (including any static chunk imports) are gated against the budgets below, while lazy dynamic `import()` chunks (such as COG and GeoParquet readers) are printed transparently on every run.

## Enforced Budgets

| Target | External Peers | Gzip Budget | Notes |
| --- | --- | ---: | --- |
| `@honua/sdk` (root) | Runtime peers (`maplibre-gl`, format peers, `react`) | `<= 25.00 KB gz` | 50 explicit named exports, zero star-barrels, zero runtime dependencies |
| `@honua/ui` (root) | Runtime peers + `@honua/sdk` | `<= 45.00 KB gz` | All 18 `<honua-*>` Web Components + `ExplorationContext` |
| `@honua/sdk + @honua/ui` (combined own code) | Runtime peers only | `<= 88.00 KB gz` | True combined own-code footprint including shared `@honua/sdk/geometry` & `@honua/sdk/cartography` helpers (~83 KB gz baseline) |
| `@honua/ui/editor` (opt-in subpath) | Runtime peers + `@honua/sdk` + `@honua/ui` | `<= 15.00 KB gz` | Opt-in spatial editor; tree-shaken completely out of `@honua/ui` root |

## Renderer & Optional Peer Footprint

Honua delegates WebGL map rendering and specialized binary file parsing to optional peers so apps only pay for what they import:

- **`maplibre-gl` (`^5.0.0 || ^6.0.0`)**: Interactive map apps install `maplibre-gl` as a peer dependency — installed `maplibre-gl@6.22.0` is `~309 KB gz` (main + CSS) and `~457 KB gz` including its web worker, putting the real WebGL Honua floor at `~399.5 KB gz` initial / `~547.7 KB gz` with worker. WebGL `<honua-map>` lazy-loads the `map-gl` adapter (`~5.2 KB gz` async chunk); data-only scripts, Node services, and headless queries do not load `maplibre-gl`.
- **Format & analytics peers**: `pmtiles`, `hyparquet`, `geotiff`, `flatgeobuf`, `@turf/turf`, `proj4`, and `@deck.gl/*` are optional peers loaded only when the corresponding subpath or format is used.
- **Native `fetch` gRPC-Web**: `@honua/sdk/grpc-web` uses built-in `fetch` and `Uint8Array` with zero external RPC peer packages.

## Measuring Locally

```bash
npm run build
npm run verify:bundles
```
