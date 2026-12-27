# Maui Roads Studio

A map-first transportation network explorer over the live public `maui-roads`
dataset for Maui County (Maui, Molokai, and Lanai), served directly from one
Honua server over **OGC API Features** and **GeoServices REST**.

Unlike both Wave 1 three-column workbenches and the right-sheet Zoning Atlas,
this app eliminates sidebars completely: floating corner pills keep the canvas
unobstructed, a collapsible 3-column bottom dock combines corridor controls,
interactive jurisdiction mileage bars, and ranked longest segments, and
protocol telemetry lives behind the compact **Live / Verified** provenance
popover.

## Run

```bash
npm ci
npx vite --config examples/vite.config.ts
```

Open `http://localhost:4173/maui-roads-network/`. Add
`?server=https://your-honua` to point the app at another Honua server that
publishes `maui-roads`.

## What it demonstrates

- **Live dual-protocol verification**: `createHonua().open()` reads `maui-roads`
  in parallel from `/ogc/features/collections/3` and
  `/rest/services/maui-roads/FeatureServer/3`, paging with `nextPage()` and
  checking `source.count()` across both doors.
- **Collapsible provenance popover**: receipt timings, page counts, raw endpoint
  links, and county-wide `createSourceAggregationProvider()` ownership stats
  stay tucked away until inspected.
- **In-flight cancellation & safe disposal**: switching corridors, querying the
  visible extent, or retrying aborts any active `AbortController` and awaits
  county-wide stats before calling `honua.dispose()`.
- **Geodesic segment lengths**: `haversineDistanceMeters()` from
  `@honua/sdk/geometry` computes miles directly in the browser for KPIs,
  jurisdiction bars, and the ranked longest-segments picker.
- **Direct cross-filtering**: clickable color-coded bars filter the map without
  duplicate filter chips or redundant legend rows.

## Data attribution

Live public `maui-roads` layer served by `demo.honua.io`.
