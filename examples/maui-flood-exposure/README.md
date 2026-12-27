# Maui Flood Exposure

A full-screen flood exposure explorer over live FEMA flood hazard zones for Maui
County, read directly from one Honua server through two open protocols:
**OGC API Features** and **GeoServices REST**.

Every query reports its in-browser execution receipt timing, page count, and
cross-protocol record count match — with zero static snapshots or silent fake
data.

## Run

```bash
npm ci
npx vite --config examples/vite.config.ts
```

Open `http://localhost:4173/maui-flood-exposure/`. Add `?server=https://your-honua`
to point the same app at another Honua server that publishes `maui-flood-hazard`.

## What it demonstrates

- **Live dual-protocol verification**: `createHonua().open()` reads
  `maui-flood-hazard` in parallel from
  `/ogc/features/collections/maui-flood-hazard` and
  `/rest/services/maui-flood-hazard/FeatureServer/4`, paging with `nextPage()`
  and verifying `source.count()` across both doors.
- **Explicit fallback and error states**: if OGC API Features is unreachable
  while GeoServices REST responds, the app visibly reports the fallback banner
  and offers a retry action. If both fail, it shows the exact errors without
  substituting synthetic data.
- **Declarative `@honua/ui` exploration**: `<honua-exploration layout="canvas" surface="glass">`
  wires the full-screen map, search, CSV/GeoJSON/PNG export, viewport-scoped
  KPIs, interactive cross-filtering charts, legend, and feature inspection
  drawer with `ensureHonuaTheme()` and `defineHonuaElements()`.
- **Geodesic exposure metrics**: acres are computed in-browser with
  `geodesicAreaSqMeters`. FEMA zone codes starting with `A` or `V` are classified
  as high risk (1% annual chance Special Flood Hazard Area), `X`/`B`/`C` as
  moderate or low, and `D` or unmapped codes as other/undetermined. Records that
  lack geometry are flagged honestly and contribute `0 ac`.

## Data attribution

Flood hazard zones: FEMA Flood Insurance Rate Map data for Maui County (public
domain), served live by Honua.
