<!-- GENERATED FILE — do not edit by hand. -->
<!-- Regenerate with: npm run report:bundle-sizes -->

# Bundle sizes

Per-entrypoint bundle sizes for `@honua/sdk-js`, measured the way a real consumer builds them:
esbuild `--bundle --minify`, target `es2020`, runtime peers (`maplibre-gl`, `cesium`, `@bufbuild/*`,
`@connectrpc/*`) kept external. Ceilings are enforced in CI via `npm run verify:bundle-budgets`
(budgets live in [`bundle-budgets.json`](../bundle-budgets.json), set to actual + ~10% headroom).

_Generated 2026-11-30 at commit `c43bcdd0d`._

| Entrypoint | Min | Min budget | Gzip | Gzip budget |
| --- | ---: | ---: | ---: | ---: |
| `.` (root) | 856.2 KiB | 912.7 KiB | 210.6 KiB | 211.8 KiB |
| `/honua` | 997.0 KiB | 1033.4 KiB | 273.8 KiB | 278.1 KiB |
| `/contract` | 409.2 KiB | 448.1 KiB | 113.8 KiB | 118.8 KiB |
| `/source-schema` (focused schema + pinned PROJJSON validator) | 499.4 KiB | 550.8 KiB | 94.5 KiB | 103.2 KiB |
| `/source-capabilities` (static evidence ingestion + lightweight evaluator) | 188.5 KiB | 257.5 KiB | 26.3 KiB | 33.2 KiB |
| `/source-capability-discovery` (GeoServices/OData/WMS/WMTS schema-bound evaluation) | 914.9 KiB | 961.8 KiB | 224.5 KiB | 237.6 KiB |
| `/plugin` (registry + certification, no heavy peers) | 67.2 KiB | 69.2 KiB | 21.3 KiB | 21.9 KiB |
| `/agent-tools` | 49.5 KiB | 54.4 KiB | 14.8 KiB | 16.3 KiB |
| `/agent-safety` | 68.0 KiB | 73.2 KiB | 19.8 KiB | 20.5 KiB |
| `/nl-map-control` | 91.7 KiB | 94.2 KiB | 28.1 KiB | 30.9 KiB |
| `/exploration` | 28.8 KiB | 33.3 KiB | 9.3 KiB | 9.5 KiB |
| `/interactions` | 26.0 KiB | 28.6 KiB | 8.7 KiB | 9.5 KiB |
| `/interactions/declarative` (ADR-0030 compiler over the existing binding primitives) | 14.4 KiB | 15.8 KiB | 5.2 KiB | 5.5 KiB |
| `/filter-registry` | 41.0 KiB | 46.7 KiB | 12.7 KiB | 13.3 KiB |
| `/studio-agent` (SSE + MCP transports and the turn loop; bundles its agent-tools dependency) | 89.4 KiB | 94.6 KiB | 28.6 KiB | 30.1 KiB |
| `/runtime` | 586.6 KiB | 752.5 KiB | 153.9 KiB | 198.6 KiB |
| `/realtime` | 81.1 KiB | 86.2 KiB | 24.3 KiB | 25.0 KiB |
| `/offline` | 179.7 KiB | 186.2 KiB | 49.1 KiB | 49.7 KiB |
| `/query-planner` (worker runtime injected) | 706.8 KiB | 778.7 KiB | 171.9 KiB | 182.9 KiB |
| `/scene-workspace` (MapLibre/Cesium external — optional peers) | 238.4 KiB | 250.9 KiB | 75.0 KiB | 76.3 KiB |
| `/client-compat` | 1109.4 KiB | 1139.7 KiB | 283.9 KiB | 309.5 KiB |
| `/portal` (lightweight Portal client + Source handoff, decoupled from /client-compat widgets) | 337.9 KiB | 369.0 KiB | 91.4 KiB | 98.3 KiB |
| `/expr` | 7.7 KiB | 8.4 KiB | 2.4 KiB | 2.7 KiB |
| `/webmap` | 35.0 KiB | 38.6 KiB | 10.7 KiB | 11.8 KiB |
| `/geocoding` | 33.2 KiB | 35.9 KiB | 10.5 KiB | 11.6 KiB |
| `/routing` | 36.3 KiB | 41.3 KiB | 11.9 KiB | 12.3 KiB |
| `/auth` | 28.2 KiB | 30.6 KiB | 8.8 KiB | 9.6 KiB |
| `/style` | 66.8 KiB | 69.0 KiB | 17.8 KiB | 18.9 KiB |
| `/map` | 199.2 KiB | 218.2 KiB | 57.9 KiB | 62.1 KiB |
| `/geoparquet` (duckdb-wasm external — lazy peer) | 148.5 KiB | 154.9 KiB | 45.5 KiB | 46.6 KiB |
| `/cog` (caller-injected decoder; no raster peer in the static graph) | 76.9 KiB | 84.6 KiB | 22.7 KiB | 24.9 KiB |
| `/pmtiles` (bounded direct inspection + managed lifecycle; renderer runtime excluded) | 352.3 KiB | 364.2 KiB | 96.2 KiB | 98.7 KiB |
| `/admin` (lean Admin REST client + 456 OpenAPI ops + Zarr store admin; zero UI/renderer peers) | 141.6 KiB | 157.2 KiB | 25.1 KiB | 26.8 KiB |
| `/scenes` (zero-UI 3D scene discovery + protected asset sessions; zero Cesium/MapLibre/UI) | 41.9 KiB | 47.5 KiB | 13.2 KiB | 14.0 KiB |
| `/deckgl` (deck.gl external — lazy peer) | 88.8 KiB | 97.6 KiB | 25.2 KiB | 27.7 KiB |
| `/controls` (framework-free control kit; includes the lazy web-components registration chunk) | 1356.1 KiB | 1566.1 KiB | 374.6 KiB | 425.2 KiB |
| `/web-components` (custom-element kit; maplibre-gl external, export adapters injected) | 1469.9 KiB | 1704.6 KiB | 409.1 KiB | 431.9 KiB |
| `/kepler` (kepler.gl/react/redux absent — dynamic optional peer) | 76.9 KiB | 84.5 KiB | 22.6 KiB | 24.8 KiB |
| `/analytics` (contract + accessible default presentation; no chart adapter, no chart peer) | 80.3 KiB | 88.2 KiB | 25.0 KiB | 27.5 KiB |
| `/analytics/uplot` (µPlot external — dynamically imported optional peer) | 29.8 KiB | 32.7 KiB | 10.1 KiB | 11.1 KiB |
| `/react` (react/react-dom external) | 441.9 KiB | 619.8 KiB | 125.4 KiB | 165.2 KiB |
| `/geometry` (turf/proj4 bundled — real consumer cost) | 526.4 KiB | 568.0 KiB | 147.5 KiB | 157.0 KiB |
| browser IIFE (`./browser` unpkg/jsdelivr) | 819.3 KiB | 832.8 KiB | 224.6 KiB | 246.3 KiB |
| browser ESM (`./browser`) | 818.9 KiB | 828.5 KiB | 224.5 KiB | 246.1 KiB |
| tree-shake guard (`{ HonuaClient }` only) | 259.6 KiB | 280.2 KiB | 68.6 KiB | 74.3 KiB |
| tree-shake guard (`{ connect }` from root, source-schema runtime excluded) | 170.4 KiB | 188.9 KiB | 49.8 KiB | 53.9 KiB |
| tree-shake guard (`{ evaluateCapabilityProfile }` only, CRS/PROJJSON validator excluded) | 16.3 KiB | 17.9 KiB | 5.7 KiB | 6.2 KiB |
| tree-shake guard (`{ HonuaTimeoutError }` only, descriptive code registry excluded) | 15.5 KiB | 18.9 KiB | 5.2 KiB | 5.6 KiB |
| explicit registry import (`{ HONUA_ERROR_CODE_REGISTRY }`, full descriptive summaries) | 23.9 KiB | 26.0 KiB | 5.3 KiB | 5.7 KiB |
| tree-shake guard (`{ createHonua }` managed discovery + accepted-plan facade) | 399.7 KiB | 441.0 KiB | 107.0 KiB | 116.7 KiB |
| tree-shake guard (`{ FeatureLayerCompat }` from `/client-compat`) | 281.9 KiB | 296.3 KiB | 74.5 KiB | 77.7 KiB |
| tree-shake guard (`{ buffer }` from `/geometry`, turf bundled) | 286.0 KiB | 316.3 KiB | 65.2 KiB | 72.2 KiB |
| tree-shake guard (`{ mountSourceToMapLibre }` from `/map`) | 48.8 KiB | 54.4 KiB | 16.0 KiB | 16.4 KiB |
| tree-shake guard (`{ createHonuaPmtilesLifecycle }` from `/pmtiles`, generic discovery excluded) | 33.6 KiB | 38.8 KiB | 10.3 KiB | 11.4 KiB |
| tree-shake guard (`{ bindTerraDrawSketch }` from `/runtime`, terra-draw external) | 3.4 KiB | 3.8 KiB | 1.5 KiB | 1.7 KiB |
| tree-shake guard (`/analytics` contract + default presentation, chart adapters/peers excluded) | 48.3 KiB | 53.0 KiB | 15.3 KiB | 16.8 KiB |
