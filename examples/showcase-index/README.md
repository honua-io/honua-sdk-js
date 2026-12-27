# Maui Nui Live Atlas — Showcase Launcher

An interactive cartographic showcase launcher for Honua's seven live Maui County
geospatial applications on `demo.honua.io`.

Instead of a static grid of links, the gallery pairs an editorial curatorial
directory on the left with a live `<honua-map>` stage on the right. Selecting
any entry smoothly flies the map to that demo's signature Maui study area,
streams real live geometry from `demo.honua.io` through `@honua/sdk` (including
pitched 3D building extrusions along Kāʻanapali and jurisdiction-colored road
centerlines), and verifies dual-protocol feature count parity across **OGC API
Features** and **GeoServices REST**.

## Run

```bash
npm ci
npx vite --config examples/vite.config.ts
```

Open `http://localhost:4173/showcase-index/`. Add `?server=https://your-honua`
to target another Honua server (the server override is automatically forwarded
when launching any demo from the gallery).

## Included live demos

1. **Maui Skyline 3D** (`maui-buildings-3d`) — 3D coastal footprints & registry
2. **Maui Nui Gazetteer** (`maui-place-names-atlas`) — topographic place names & live DEM elevation
3. **Maui Zoning Atlas** (`maui-zoning-explorer`) — municipal land-use polygons
4. **Maui Roads Studio** (`maui-roads-network`) — jurisdiction centerlines & geodesic lengths
5. **Maui Parcel Viewer** (`county-parcel-viewer-v1`) — Tax Map Key parcels & qPublic lookup
6. **Maui Field Inspections** (`maui-311-live`) — live civic triage queue
7. **Maui Flood Exposure** (`maui-flood-exposure`) — FEMA coastal wave & 100-year flood zones

## What it demonstrates

- **Live multi-dataset preview over `@honua/sdk` + `@honua/ui`**: switches
  between 3D extrusions, categorized polygons, jurisdiction-colored lines, and
  point layers inside one `<honua-exploration>` stage with `AbortController`
  cancellation and client-side preview caching.
- **Dual-protocol verification ledger**: probes `source.count()` across OGC API
  Features and GeoServices REST for all seven datasets and surfaces full latency
  and match receipts inside an on-demand popover.
- **Graceful resilience**: automatically falls back to GeoServices REST if an
  OGC preview read fails, provides explicit retry actions, supports light and
  dark atlas themes, keyboard navigation (`↑`/`↓`), and `prefers-reduced-motion`.
