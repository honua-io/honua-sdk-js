# Maui Field Inspections

A full-screen civic field-inspection explorer over the live public
`maui-inspections` dataset for Maui County, read directly from one Honua server
through two open protocols: **OGC API Features** and **GeoServices REST**.

Every query reports its in-browser execution receipt timing, page count, and
cross-protocol record count match — with zero static snapshots or silent fake
fallbacks.

## Run

```bash
npm ci
npx vite --config examples/vite.config.ts
```

Open `http://localhost:4173/maui-311-live/`. Add `?server=https://your-honua` to
point the same app at another Honua server that publishes `maui-inspections`.

## What it demonstrates

- **Live dual-protocol verification**: `createHonua().open()` reads
  `maui-inspections` in parallel from
  `/ogc/features/collections/maui-inspections` and
  `/rest/services/maui-inspections/FeatureServer/12`, paging with `nextPage()`
  and verifying `source.count()` across both doors.
- **Explicit fallback and error states**: if OGC API Features is unreachable
  while GeoServices REST responds, the app visibly reports the fallback banner
  and offers a retry action. If both fail, it shows the exact errors without
  substituting synthetic data.
- **Declarative `@honua/ui` exploration**:
  `<honua-exploration layout="canvas" surface="glass">` wires the full-screen
  map, search, CSV/GeoJSON/PNG export, viewport-scoped KPIs, cross-filtering
  status and site-type charts, interactive legend, and feature inspection drawer
  with `ensureHonuaTheme()` and `defineHonuaElements()`.
- **Priority inspection queue**: a compact live queue mirrors the current
  search, cross-filter, and map extent, sorted by severity (`Urgent`,
  `Needs attention`, `OK`) and newest report date. Clicking any row flies to the
  site and opens the inspection drawer.

## Data attribution

Live public `maui-inspections` layer served by `demo.honua.io`. Individual
record notes on the server explicitly state they are synthetic demo inspection
reports.
