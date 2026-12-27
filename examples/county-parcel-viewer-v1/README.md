# Maui County Parcel Viewer

A full-screen county-scale cadastre explorer over the live public
`maui-parcels` dataset (**51,245 Tax Map Key parcels**), read directly from one
Honua server through two open protocols: **OGC API Features** and
**GeoServices REST**.

Instead of pulling all 51,245 polygons into the browser at once, the app pairs
a **county-wide server aggregation** (`createSourceAggregationProvider`) with
**live bounding-box dual-protocol reads** and explicit pagination (`nextPage()`
+ `source.count()`).

## Run

```bash
npm ci
npx vite --config examples/vite.config.ts
```

Open `http://localhost:4173/county-parcel-viewer-v1/`. Add
`?server=https://your-honua` to point the same app at another Honua server that
publishes `maui-parcels`.

## What it demonstrates

- **County-scale live reads**: queries the active study area (default:
  Kahului Core, >1,600 parcels across 2 pages of 1,000) in parallel from
  `/ogc/features/collections/maui-parcels` and
  `/rest/services/maui-parcels/FeatureServer/1` with `bbox`, `nextPage()`, and
  `source.count({ bbox })`.
- **Server-side county totals**: uses `createSourceAggregationProvider` from
  `@honua/sdk/analytics` to display the live county-wide parcel count and Tax
  Map Key zone distribution (`Zone 1`–`Zone 6`) without downloading all 51,245
  geometries.
- **Explicit fallback, cap, and error states**: reports GeoServices fallback if
  OGC API Features fails, warns transparently if the current map area exceeds
  the safe 3,000-parcel browser cap, and surfaces exact errors without synthetic
  data if both doors fail.
- **Interactive cadastre analytics**: `<honua-exploration layout="canvas" surface="glass">`
  wires TMK search, acreage-tier cross-filtering charts, interactive legend,
  CSV/GeoJSON/PNG export, geodesic vs county GIS vs tax acreage comparison,
  feature inspection drawer, and official county parcel record link.

## Data attribution

Maui County Tax Map Key parcels served live by `demo.honua.io`. Official
parcel record links point to Maui County's public tax parcel portal when
present on the live record.
