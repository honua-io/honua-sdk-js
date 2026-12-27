# Maui Zoning Atlas

A map-first civic land-use atlas over the live public `maui-zoning` dataset for
Maui County (Maui, Molokai, and Lanai), served directly from one Honua server
over **OGC API Features** and **GeoServices REST**.

Unlike the Wave 1 three-column workbench, this app keeps the full left canvas
open for zoning polygons, places inline region tabs in a single top command bar,
consolidates land-use analytics into one right atlas sheet, and tucks protocol
receipt telemetry inside a collapsible **Live / Verified** provenance popover.

## Run

```bash
npm ci
npx vite --config examples/vite.config.ts
```

Open `http://localhost:4173/maui-zoning-explorer/`. Add
`?server=https://your-honua` to point the app at another Honua server that
publishes `maui-zoning`.

## What it demonstrates

- **Live dual-protocol verification**: `createHonua().open()` reads
  `maui-zoning` in parallel from `/ogc/features/collections/2` and
  `/rest/services/maui-zoning/FeatureServer/2`, paging with `nextPage()` and
  checking `source.count()` across both doors.
- **Collapsible provenance popover**: receipt timings, page counts, raw endpoint
  links, and county-wide `createSourceAggregationProvider()` community-plan
  statistics stay one click away instead of crowding initial load.
- **In-flight cancellation & safe disposal**: region switches, extent queries,
  and retries abort any active `AbortController` and await county-wide stats
  before calling `honua.dispose()`.
- **Geodesic polygon areas**: `geodesicAreaSqMeters()` from
  `@honua/sdk/geometry` computes acre and square-mile totals directly in the
  browser.
- **Direct cross-filtering**: clickable color-coded bars filter the map without
  duplicate filter chips or redundant legend rows.

## Data attribution

Live public `maui-zoning` layer served by `demo.honua.io`.
