<!-- GENERATED FILE — do not edit by hand. -->
<!-- Regenerate with: npm run report:bundle-sizes -->

# Bundle sizes

Per-entrypoint bundle sizes for `@honua/sdk-js`, measured the way a real consumer builds them:
esbuild `--bundle --minify`, target `es2020`, runtime peers (`maplibre-gl`, `cesium`, `@bufbuild/*`,
`@connectrpc/*`) kept external. Ceilings are enforced in CI via `npm run verify:bundle-budgets`
(budgets live in [`bundle-budgets.json`](../bundle-budgets.json), set to actual + ~10% headroom).

_Generated 2026-12-03 at commit `da81ae9fb`._

| Entrypoint | Min | Min budget | Gzip | Gzip budget |
| --- | ---: | ---: | ---: | ---: |
| `.` (root) | 904.6 KiB | 912.7 KiB | 222.6 KiB | 246.3 KiB |
| `/honua` | 1092.6 KiB | 1138.6 KiB | 304.3 KiB | 308.6 KiB |
| `/contract` | 1587.8 KiB | 1738.7 KiB | 351.7 KiB | 390.0 KiB |
| `/agent-tools` | 205.7 KiB | 210.8 KiB | 63.1 KiB | 64.5 KiB |
| `/runtime` | 942.0 KiB | 956.9 KiB | 258.4 KiB | 261.0 KiB |
| `/realtime` | 81.6 KiB | 86.2 KiB | 24.4 KiB | 25.0 KiB |
| `/offline` | 182.9 KiB | 186.2 KiB | 50.2 KiB | 54.9 KiB |
| `/scene-workspace` (MapLibre/Cesium external — optional peers) | 242.4 KiB | 250.9 KiB | 75.9 KiB | 76.3 KiB |
| `/client-compat` | 1241.3 KiB | 1288.3 KiB | 325.2 KiB | 356.6 KiB |
| `/geocoding` | 36.0 KiB | 39.6 KiB | 11.3 KiB | 11.6 KiB |
| `/routing` | 37.2 KiB | 41.3 KiB | 12.2 KiB | 12.3 KiB |
| `/auth` | 29.0 KiB | 30.6 KiB | 9.0 KiB | 9.6 KiB |
| `/style` | 103.8 KiB | 112.6 KiB | 29.1 KiB | 30.9 KiB |
| `/map` | 206.8 KiB | 218.2 KiB | 61.6 KiB | 62.1 KiB |
| `/cloud-native` (PMTiles, GeoParquet, COG, STAC, Coverages, Raster, Zarr; optional peers external) | 878.8 KiB | 964.5 KiB | 248.5 KiB | 272.7 KiB |
| `/admin` (lean Admin REST client + Export reader; zero UI/renderer peers) | 617.2 KiB | 658.5 KiB | 160.6 KiB | 171.9 KiB |
| `/controls` (framework-free control kit; includes the lazy web-components registration chunk) | 1380.7 KiB | 1566.1 KiB | 380.1 KiB | 425.2 KiB |
| `/web-components` (custom-element kit; maplibre-gl external, export adapters injected) | 1518.3 KiB | 1704.6 KiB | 421.2 KiB | 431.9 KiB |
| `/react` (react/react-dom external) | 484.9 KiB | 619.8 KiB | 138.8 KiB | 165.2 KiB |
| `/geometry` (turf/proj4 bundled — real consumer cost) | 526.4 KiB | 568.0 KiB | 147.5 KiB | 157.0 KiB |
| browser IIFE (`./browser` unpkg/jsdelivr) | 899.3 KiB | 925.0 KiB | 248.5 KiB | 273.0 KiB |
| browser ESM (`./browser`) | 898.9 KiB | 913.5 KiB | 248.4 KiB | 272.9 KiB |
| tree-shake guard (`{ HonuaClient }` only) | 341.7 KiB | 372.6 KiB | 93.0 KiB | 101.0 KiB |
| tree-shake guard (`{ connect }` from root, source-schema runtime excluded) | 150.1 KiB | 170.9 KiB | 42.6 KiB | 51.8 KiB |
| tree-shake guard (`{ evaluateCapabilityProfile }` only, CRS/PROJJSON validator excluded) | 16.4 KiB | 17.9 KiB | 5.7 KiB | 6.2 KiB |
| tree-shake guard (`{ HonuaTimeoutError }` only, descriptive code registry excluded) | 15.8 KiB | 18.9 KiB | 5.2 KiB | 5.6 KiB |
| explicit registry import (`{ HONUA_ERROR_CODE_REGISTRY }`, full descriptive summaries) | 24.7 KiB | 26.0 KiB | 5.4 KiB | 5.7 KiB |
| tree-shake guard (`{ createHonua }` managed discovery + accepted-plan facade) | 205.3 KiB | 231.4 KiB | 56.7 KiB | 67.4 KiB |
| tree-shake guard (`{ FeatureLayerCompat }` from `/client-compat`) | 97.7 KiB | 100.6 KiB | 29.0 KiB | 29.3 KiB |
| tree-shake guard (`{ buffer }` from `/geometry`, turf bundled) | 286.0 KiB | 316.3 KiB | 65.2 KiB | 72.2 KiB |
| tree-shake guard (`{ mountSource }` from `/map`) | 70.5 KiB | 72.3 KiB | 22.5 KiB | 23.5 KiB |
| tree-shake guard (`{ createHonuaPmtilesLifecycle }` from `/pmtiles`, generic discovery excluded) | 34.0 KiB | 38.8 KiB | 10.5 KiB | 11.4 KiB |
| tree-shake guard (`{ bindTerraDrawSketch }` from `/runtime`, terra-draw external) | 3.4 KiB | 3.8 KiB | 1.5 KiB | 1.7 KiB |
| tree-shake guard (`/analytics` contract + default presentation, chart adapters/peers excluded) | 48.6 KiB | 53.0 KiB | 15.4 KiB | 16.8 KiB |
| tree-shake guard (`{ createProtocolTransport, wms }` from `/honua`, `HonuaClient` excluded) | 84.9 KiB | 92.6 KiB | 26.3 KiB | 28.7 KiB |
| tree-shake guard (`{ createHonuaPmtilesLifecycle }` from `/cloud-native`, COG/Zarr/GeoParquet excluded) | 34.0 KiB | 37.5 KiB | 10.5 KiB | 11.6 KiB |
| tree-shake guard (`{ createDataset }` from `/contract`, PROJJSON/gRPC/renderers excluded) | 322.5 KiB | 353.9 KiB | 90.0 KiB | 98.5 KiB |
