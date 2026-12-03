<!-- GENERATED FILE — do not edit by hand. -->
<!-- Regenerate with: npm run report:bundle-sizes -->

# Bundle sizes

Per-entrypoint bundle sizes for `@honua/sdk-js`, measured the way a real consumer builds them:
esbuild `--bundle --minify`, target `es2020`, runtime peers (`maplibre-gl`, `cesium`, `@bufbuild/*`,
`@connectrpc/*`) kept external. Ceilings are enforced in CI via `npm run verify:bundle-budgets`
(budgets live in [`bundle-budgets.json`](../bundle-budgets.json), set to actual + ~10% headroom).

_Generated 2026-12-03 at commit `084761a93`._

| Entrypoint | Min | Min budget | Gzip | Gzip budget |
| --- | ---: | ---: | ---: | ---: |
| `.` (root) | 807.0 KiB | 912.7 KiB | 203.6 KiB | 211.8 KiB |
| `/honua` | 1049.0 KiB | 1138.6 KiB | 291.2 KiB | 308.6 KiB |
| `/contract` | 1571.5 KiB | 1738.7 KiB | 350.1 KiB | 390.0 KiB |
| `/agent-tools` | 205.4 KiB | 210.8 KiB | 62.9 KiB | 64.5 KiB |
| `/runtime` | 939.0 KiB | 956.9 KiB | 257.5 KiB | 261.0 KiB |
| `/realtime` | 81.3 KiB | 86.2 KiB | 24.4 KiB | 25.0 KiB |
| `/offline` | 182.7 KiB | 186.2 KiB | 50.2 KiB | 54.9 KiB |
| `/scene-workspace` (MapLibre/Cesium external — optional peers) | 242.1 KiB | 250.9 KiB | 75.8 KiB | 76.3 KiB |
| `/client-compat` | 1173.1 KiB | 1288.3 KiB | 305.6 KiB | 309.5 KiB |
| `/geocoding` | 35.8 KiB | 35.9 KiB | 11.2 KiB | 11.6 KiB |
| `/routing` | 37.0 KiB | 41.3 KiB | 12.1 KiB | 12.3 KiB |
| `/auth` | 28.7 KiB | 30.6 KiB | 8.9 KiB | 9.6 KiB |
| `/style` | 103.5 KiB | 112.6 KiB | 29.1 KiB | 30.9 KiB |
| `/map` | 206.5 KiB | 218.2 KiB | 61.5 KiB | 62.1 KiB |
| `/cloud-native` (PMTiles, GeoParquet, COG, STAC, Coverages, Raster, Zarr; optional peers external) | 811.3 KiB | 850.8 KiB | 229.3 KiB | 239.1 KiB |
| `/admin` (lean Admin REST client + Export reader; zero UI/renderer peers) | 615.9 KiB | 658.5 KiB | 160.2 KiB | 171.9 KiB |
| `/controls` (framework-free control kit; includes the lazy web-components registration chunk) | 1304.4 KiB | 1566.1 KiB | 359.4 KiB | 425.2 KiB |
| `/web-components` (custom-element kit; maplibre-gl external, export adapters injected) | 1430.0 KiB | 1704.6 KiB | 398.2 KiB | 431.9 KiB |
| `/react` (react/react-dom external) | 482.1 KiB | 619.8 KiB | 138.0 KiB | 165.2 KiB |
| `/geometry` (turf/proj4 bundled — real consumer cost) | 526.4 KiB | 568.0 KiB | 147.5 KiB | 157.0 KiB |
| browser IIFE (`./browser` unpkg/jsdelivr) | 832.0 KiB | 925.0 KiB | 228.9 KiB | 246.3 KiB |
| browser ESM (`./browser`) | 831.6 KiB | 913.5 KiB | 228.8 KiB | 246.1 KiB |
| tree-shake guard (`{ HonuaClient }` only) | 272.2 KiB | 280.2 KiB | 72.9 KiB | 74.3 KiB |
| tree-shake guard (`{ connect }` from root, source-schema runtime excluded) | 149.2 KiB | 170.9 KiB | 44.3 KiB | 51.8 KiB |
| tree-shake guard (`{ evaluateCapabilityProfile }` only, CRS/PROJJSON validator excluded) | 16.4 KiB | 17.9 KiB | 5.7 KiB | 6.2 KiB |
| tree-shake guard (`{ HonuaTimeoutError }` only, descriptive code registry excluded) | 15.5 KiB | 18.9 KiB | 5.2 KiB | 5.6 KiB |
| explicit registry import (`{ HONUA_ERROR_CODE_REGISTRY }`, full descriptive summaries) | 24.1 KiB | 26.0 KiB | 5.3 KiB | 5.7 KiB |
| tree-shake guard (`{ createHonua }` managed discovery + accepted-plan facade) | 204.4 KiB | 231.4 KiB | 58.4 KiB | 67.4 KiB |
| tree-shake guard (`{ FeatureLayerCompat }` from `/client-compat`) | 92.1 KiB | 100.6 KiB | 27.1 KiB | 29.3 KiB |
| tree-shake guard (`{ buffer }` from `/geometry`, turf bundled) | 286.0 KiB | 316.3 KiB | 65.2 KiB | 72.2 KiB |
| tree-shake guard (`{ mountSource }` from `/map`) | 70.2 KiB | 72.3 KiB | 22.4 KiB | 23.5 KiB |
| tree-shake guard (`{ createHonuaPmtilesLifecycle }` from `/pmtiles`, generic discovery excluded) | 34.0 KiB | 38.8 KiB | 10.5 KiB | 11.4 KiB |
| tree-shake guard (`{ bindTerraDrawSketch }` from `/runtime`, terra-draw external) | 3.4 KiB | 3.8 KiB | 1.5 KiB | 1.7 KiB |
| tree-shake guard (`/analytics` contract + default presentation, chart adapters/peers excluded) | 48.3 KiB | 53.0 KiB | 15.3 KiB | 16.8 KiB |
| tree-shake guard (`{ createProtocolTransport, wms }` from `/honua`, `HonuaClient` excluded) | 78.5 KiB | 84.1 KiB | 24.2 KiB | 26.0 KiB |
| tree-shake guard (`{ createHonuaPmtilesLifecycle }` from `/cloud-native`, COG/Zarr/GeoParquet excluded) | 34.0 KiB | 37.5 KiB | 10.5 KiB | 11.6 KiB |
| tree-shake guard (`{ createDataset }` from `/contract`, PROJJSON/gRPC/renderers excluded) | 321.8 KiB | 353.9 KiB | 89.7 KiB | 98.5 KiB |
