<!-- GENERATED FILE — do not edit by hand. -->
<!-- Regenerate with: npm run report:bundle-sizes -->

# Bundle sizes

Per-entrypoint bundle sizes for `@honua/sdk-js`, measured the way a real consumer builds them:
esbuild `--bundle --minify`, target `es2020`, runtime peers (`maplibre-gl`, `cesium`, `@bufbuild/*`,
`@connectrpc/*`) kept external. Ceilings are enforced in CI via `npm run verify:bundle-budgets`
(budgets live in [`bundle-budgets.json`](../bundle-budgets.json), set to actual + ~10% headroom).

_Generated 2026-12-01 at commit `d27314339`._

| Entrypoint | Min | Min budget | Gzip | Gzip budget |
| --- | ---: | ---: | ---: | ---: |
| `.` (root) | 803.5 KiB | 912.7 KiB | 205.6 KiB | 211.8 KiB |
| `/honua` | 1027.5 KiB | 1138.6 KiB | 284.6 KiB | 308.6 KiB |
| `/contract` | 1580.7 KiB | 1738.7 KiB | 354.6 KiB | 390.0 KiB |
| `/agent-tools` | 191.7 KiB | 210.8 KiB | 58.6 KiB | 64.5 KiB |
| `/runtime` | 869.9 KiB | 956.9 KiB | 237.3 KiB | 261.0 KiB |
| `/realtime` | 81.3 KiB | 86.2 KiB | 24.4 KiB | 25.0 KiB |
| `/offline` | 179.7 KiB | 186.2 KiB | 49.1 KiB | 49.7 KiB |
| `/scene-workspace` (MapLibre/Cesium external — optional peers) | 242.1 KiB | 250.9 KiB | 75.8 KiB | 76.3 KiB |
| `/client-compat` | 1171.2 KiB | 1288.3 KiB | 303.8 KiB | 309.5 KiB |
| `/geocoding` | 35.8 KiB | 35.9 KiB | 11.2 KiB | 11.6 KiB |
| `/routing` | 36.9 KiB | 41.3 KiB | 12.1 KiB | 12.3 KiB |
| `/auth` | 28.7 KiB | 30.6 KiB | 8.9 KiB | 9.6 KiB |
| `/style` | 102.4 KiB | 112.6 KiB | 28.1 KiB | 30.9 KiB |
| `/map` | 180.7 KiB | 218.2 KiB | 52.7 KiB | 62.1 KiB |
| `/cloud-native` (PMTiles, GeoParquet, COG, STAC, Coverages, Raster, Zarr; optional peers external) | 776.6 KiB | 850.8 KiB | 218.4 KiB | 239.1 KiB |
| `/admin` (lean Admin REST client + Export reader; zero UI/renderer peers) | 598.6 KiB | 658.5 KiB | 156.3 KiB | 171.9 KiB |
| `/controls` (framework-free control kit; includes the lazy web-components registration chunk) | 1255.7 KiB | 1566.1 KiB | 345.6 KiB | 425.2 KiB |
| `/web-components` (custom-element kit; maplibre-gl external, export adapters injected) | 1381.6 KiB | 1704.6 KiB | 384.4 KiB | 431.9 KiB |
| `/react` (react/react-dom external) | 452.1 KiB | 619.8 KiB | 128.7 KiB | 165.2 KiB |
| `/geometry` (turf/proj4 bundled — real consumer cost) | 526.4 KiB | 568.0 KiB | 147.5 KiB | 157.0 KiB |
| browser IIFE (`./browser` unpkg/jsdelivr) | 826.8 KiB | 925.0 KiB | 226.6 KiB | 246.3 KiB |
| browser ESM (`./browser`) | 826.3 KiB | 913.5 KiB | 226.5 KiB | 246.1 KiB |
| tree-shake guard (`{ HonuaClient }` only) | 269.1 KiB | 280.2 KiB | 71.1 KiB | 74.3 KiB |
| tree-shake guard (`{ connect }` from root, source-schema runtime excluded) | 171.7 KiB | 188.9 KiB | 50.7 KiB | 53.9 KiB |
| tree-shake guard (`{ evaluateCapabilityProfile }` only, CRS/PROJJSON validator excluded) | 16.4 KiB | 17.9 KiB | 5.7 KiB | 6.2 KiB |
| tree-shake guard (`{ HonuaTimeoutError }` only, descriptive code registry excluded) | 15.5 KiB | 18.9 KiB | 5.2 KiB | 5.6 KiB |
| explicit registry import (`{ HONUA_ERROR_CODE_REGISTRY }`, full descriptive summaries) | 24.1 KiB | 26.0 KiB | 5.3 KiB | 5.7 KiB |
| tree-shake guard (`{ createHonua }` managed discovery + accepted-plan facade) | 227.0 KiB | 248.9 KiB | 64.8 KiB | 71.1 KiB |
| tree-shake guard (`{ FeatureLayerCompat }` from `/client-compat`) | 292.3 KiB | 296.3 KiB | 77.4 KiB | 77.7 KiB |
| tree-shake guard (`{ buffer }` from `/geometry`, turf bundled) | 286.0 KiB | 316.3 KiB | 65.2 KiB | 72.2 KiB |
| tree-shake guard (`{ mountSource }` from `/map`) | 51.2 KiB | 54.4 KiB | 16.2 KiB | 16.4 KiB |
| tree-shake guard (`{ createHonuaPmtilesLifecycle }` from `/pmtiles`, generic discovery excluded) | 34.0 KiB | 38.8 KiB | 10.5 KiB | 11.4 KiB |
| tree-shake guard (`{ bindTerraDrawSketch }` from `/runtime`, terra-draw external) | 3.4 KiB | 3.8 KiB | 1.5 KiB | 1.7 KiB |
| tree-shake guard (`/analytics` contract + default presentation, chart adapters/peers excluded) | 48.3 KiB | 53.0 KiB | 15.3 KiB | 16.8 KiB |
