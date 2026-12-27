# Maui Coastal Rise Studio (`maui-sea-level-rise`)

Interactive coastal sea-level-rise exposure studio backed live by `demo.honua.io`.

## What it demonstrates

- **Live dual-protocol verification**: reads `maui-sea-level-rise` (`1,537` coastal MultiPolygon zones for the `3.2 ft / 0.98 m` Hawaiʻi Sea Level Rise Exposure Area) in parallel over **OGC API Features** (`/ogc/features/collections/5`) and **GeoServices REST** (`/rest/services/maui-sea-level-rise/FeatureServer/5`) via `createHonua().open()`, with paged reads (`nextPage()`), `source.count()`, receipt timings, explicit OGC-503 fallback toast, and dual-503 error recovery overlay.
- **Browser geodesic coastal analytics**: uses `geodesicAreaSqMeters()`, `computeGeometryCentroid()`, and `haversineDistanceMeters()` from `@honua/sdk/geometry` to classify exposure zones into five hydrological footprint tiers (*Pocket Cove* through *Major Embayment*) and compute exposed acreage and shoreline perimeter in real time.
- **Live 20 m coastal orthoimagery underlay**: drapes pixel-aligned `EPSG:3857` satellite imagery from `maui-imagery/ImageServer/exportImage` (with `/ogc/maps/collections/9/map` fallback) directly beneath the exposure polygons via `<honua-map>.registerCustomLayers()`.
- **Live DEM elevation & freeboard probe**: selecting an exposure zone or clicking anywhere along the coast queries `maui-terrain/ImageServer/identify` to compute real ground elevation and hydrostatic margin relative to the `3.2 ft` SLR datum.
- **In-flight cancellation**: rapid sector switching, viewport queries, and imagery refreshes cancel prior requests via `AbortController`.

## Run locally

```bash
npm run dev:examples
```

Then open `/maui-sea-level-rise/index.html`. Override the live server host with `?server=https://…`.
