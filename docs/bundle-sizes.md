<!-- GENERATED FILE — do not edit by hand. -->
<!-- Regenerate with: npm run report:bundle-sizes -->

# Bundle sizes

Per-entrypoint bundle sizes for `@honua/sdk-js`, measured the way a real consumer builds them:
esbuild `--bundle --minify`, target `es2020`, runtime peers (`maplibre-gl`, `cesium`, `@bufbuild/*`,
`@connectrpc/*`) kept external. Ceilings are enforced in CI via `npm run verify:bundle-budgets`
(budgets live in [`bundle-budgets.json`](../bundle-budgets.json), set to actual + ~10% headroom).

_Generated 2026-11-30 at commit `90287dd97`._

| Entrypoint | Min | Min budget | Gzip | Gzip budget |
| --- | ---: | ---: | ---: | ---: |
| `.` (root) | 831.3 KiB | 912.7 KiB | 203.2 KiB | 211.8 KiB |
| `/honua` | 974.0 KiB | 1033.4 KiB | 266.0 KiB | 278.1 KiB |
| `/contract` | 409.6 KiB | 448.1 KiB | 112.9 KiB | 118.8 KiB |
| `/source-schema` (focused schema + pinned PROJJSON validator) | 501.3 KiB | 550.8 KiB | 93.9 KiB | 103.2 KiB |
| `/source-capabilities` (static evidence ingestion + lightweight evaluator) | 188.5 KiB | 257.5 KiB | 26.3 KiB | 33.2 KiB |
| `/source-capability-discovery` (GeoServices/OData/WMS/WMTS schema-bound evaluation) | 900.4 KiB | 961.8 KiB | 219.0 KiB | 237.6 KiB |
| `/plugin` (registry + certification, no heavy peers) | 69.0 KiB | 69.2 KiB | 20.8 KiB | 21.9 KiB |
| `/agent-tools` | 47.0 KiB | 48.1 KiB | 12.9 KiB | 13.3 KiB |
| `/agent-safety` | 69.8 KiB | 73.2 KiB | 19.3 KiB | 20.5 KiB |
| `/nl-map-control` | 93.3 KiB | 94.2 KiB | 27.5 KiB | 27.9 KiB |
| `/exploration` | 30.5 KiB | 33.3 KiB | 8.7 KiB | 9.5 KiB |
| `/interactions` | 26.0 KiB | 28.6 KiB | 8.7 KiB | 9.5 KiB |
| `/interactions/declarative` (ADR-0030 compiler over the existing binding primitives) | 14.4 KiB | 15.8 KiB | 5.2 KiB | 5.5 KiB |
| `/filter-registry` | 42.7 KiB | 46.7 KiB | 12.2 KiB | 13.3 KiB |
| `/studio-agent` (SSE + MCP transports and the turn loop; bundles its agent-tools dependency) | 59.3 KiB | 64.1 KiB | 19.4 KiB | 20.8 KiB |
| `/runtime` | 587.0 KiB | 752.5 KiB | 152.9 KiB | 198.6 KiB |
| `/realtime` | 82.9 KiB | 86.2 KiB | 23.7 KiB | 25.0 KiB |
| `/offline` | 181.4 KiB | 186.2 KiB | 48.5 KiB | 49.7 KiB |
| `/query-planner` (worker runtime injected) | 708.3 KiB | 778.7 KiB | 171.1 KiB | 182.9 KiB |
| `/scene-workspace` (MapLibre/Cesium external — optional peers) | 239.8 KiB | 250.9 KiB | 74.3 KiB | 76.3 KiB |
| `/client-compat` | 1096.3 KiB | 1139.7 KiB | 278.7 KiB | 309.5 KiB |
| `/expr` | 7.7 KiB | 8.4 KiB | 2.4 KiB | 2.7 KiB |
| `/webmap` | 35.0 KiB | 38.6 KiB | 10.7 KiB | 11.8 KiB |
| `/geocoding` | 35.0 KiB | 35.9 KiB | 10.0 KiB | 10.1 KiB |
| `/routing` | 38.1 KiB | 41.3 KiB | 11.4 KiB | 12.3 KiB |
| `/auth` | 30.0 KiB | 30.6 KiB | 8.2 KiB | 8.7 KiB |
| `/style` | 68.5 KiB | 69.0 KiB | 17.3 KiB | 18.9 KiB |
| `/map` | 200.9 KiB | 218.2 KiB | 57.3 KiB | 62.1 KiB |
| `/geoparquet` (duckdb-wasm external — lazy peer) | 149.8 KiB | 154.9 KiB | 44.8 KiB | 46.6 KiB |
| `/cog` (caller-injected decoder; no raster peer in the static graph) | 51.7 KiB | 56.1 KiB | 14.9 KiB | 16.1 KiB |
| `/pmtiles` (bounded direct inspection + managed lifecycle; renderer runtime excluded) | 339.2 KiB | 364.2 KiB | 91.0 KiB | 98.7 KiB |
| `/admin` (lean Admin REST client + 456 OpenAPI ops + Zarr store admin; zero UI/renderer peers) | 143.2 KiB | 157.2 KiB | 24.4 KiB | 26.8 KiB |
| `/scenes` (zero-UI 3D scene discovery + protected asset sessions; zero Cesium/MapLibre/UI) | 43.5 KiB | 47.5 KiB | 12.8 KiB | 14.0 KiB |
| `/deckgl` (deck.gl external — lazy peer) | 73.4 KiB | 77.7 KiB | 20.5 KiB | 21.3 KiB |
| `/controls` (framework-free control kit; includes the lazy web-components registration chunk) | 1310.7 KiB | 1566.1 KiB | 359.0 KiB | 425.2 KiB |
| `/web-components` (custom-element kit; maplibre-gl external, export adapters injected) | 1411.9 KiB | 1704.6 KiB | 389.6 KiB | 431.9 KiB |
| `/kepler` (kepler.gl/react/redux absent — dynamic optional peer) | 61.7 KiB | 67.5 KiB | 18.0 KiB | 18.1 KiB |
| `/analytics` (contract + accessible default presentation; no chart adapter, no chart peer) | 65.0 KiB | 70.9 KiB | 20.3 KiB | 22.1 KiB |
| `/analytics/uplot` (µPlot external — dynamically imported optional peer) | 14.6 KiB | 16.0 KiB | 5.4 KiB | 5.7 KiB |
| `/react` (react/react-dom external) | 431.1 KiB | 619.8 KiB | 120.1 KiB | 165.2 KiB |
| `/geometry` (turf/proj4 bundled — real consumer cost) | 526.4 KiB | 568.0 KiB | 147.5 KiB | 157.0 KiB |
| browser IIFE (`./browser` unpkg/jsdelivr) | 799.1 KiB | 832.8 KiB | 217.6 KiB | 222.1 KiB |
| browser ESM (`./browser`) | 798.6 KiB | 828.5 KiB | 217.4 KiB | 221.7 KiB |
| tree-shake guard (`{ HonuaClient }` only) | 246.4 KiB | 280.2 KiB | 63.4 KiB | 74.3 KiB |
| tree-shake guard (`{ connect }` from root, source-schema runtime excluded) | 172.3 KiB | 188.9 KiB | 49.2 KiB | 53.9 KiB |
| tree-shake guard (`{ evaluateCapabilityProfile }` only, CRS/PROJJSON validator excluded) | 16.3 KiB | 17.9 KiB | 5.7 KiB | 6.2 KiB |
| tree-shake guard (`{ HonuaTimeoutError }` only, descriptive code registry excluded) | 17.3 KiB | 18.9 KiB | 4.6 KiB | 5.0 KiB |
| explicit registry import (`{ HONUA_ERROR_CODE_REGISTRY }`, full descriptive summaries) | 18.2 KiB | 18.5 KiB | 3.9 KiB | 3.9 KiB |
| tree-shake guard (`{ createHonua }` managed discovery + accepted-plan facade) | 401.5 KiB | 441.0 KiB | 106.3 KiB | 116.7 KiB |
| tree-shake guard (`{ FeatureLayerCompat }` from `/client-compat`) | 268.8 KiB | 296.3 KiB | 69.2 KiB | 77.7 KiB |
| tree-shake guard (`{ buffer }` from `/geometry`, turf bundled) | 286.0 KiB | 316.3 KiB | 65.2 KiB | 72.2 KiB |
| tree-shake guard (`{ mountSourceToMapLibre }` from `/map`) | 50.6 KiB | 54.4 KiB | 15.4 KiB | 16.4 KiB |
| tree-shake guard (`{ createHonuaPmtilesLifecycle }` from `/pmtiles`, generic discovery excluded) | 35.4 KiB | 38.8 KiB | 9.8 KiB | 10.0 KiB |
| tree-shake guard (`{ bindTerraDrawSketch }` from `/runtime`, terra-draw external) | 3.4 KiB | 3.8 KiB | 1.5 KiB | 1.7 KiB |
| tree-shake guard (`/analytics` contract + default presentation, chart adapters/peers excluded) | 33.0 KiB | 35.9 KiB | 10.6 KiB | 11.3 KiB |
