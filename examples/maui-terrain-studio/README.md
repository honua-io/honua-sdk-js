# Maui Nui Terrain & Relief Studio (`maui-terrain-studio`)

Interactive volcanic elevation, shaded relief, satellite split-curtain comparison, and live line-of-sight cross-section observatory backed live by `demo.honua.io`.

## What it demonstrates

- **Three live Maui Nui raster/elevation services**:
  - `maui-hillshade` (`20 m` shaded relief over **OGC API Maps** `/ogc/maps/collections/7/map` & **GeoServices ImageServer**).
  - `maui-terrain` (`80 m` Float32 DEM `-0.31 m – 3,047.22 m` with server-side `Colormap`, interactive sun-angle `Hillshade`, and `Aspect` `renderingRule`, `/histograms`, and `/identify`).
  - `maui-imagery` (`20 m` 3-band RGB coastal & volcanic orthoimagery over **OGC API Maps** `/ogc/maps/collections/9/map` & **GeoServices ImageServer**).
- **60 fps Split-Screen Curtain Compare**: composite live geo-referenced `20 m Relief` or `Hypsometric DEM` against `20 m Satellite` directly on the WebGL canvas with a draggable vertical divider handle.
- **Interactive Elevation Cross-Section & Line-of-Sight Profiler**: samples 16 parallel live `maui-terrain/ImageServer/identify` elevations along six iconic Maui Nui volcanic transects—or any custom 2-point line clicked on the map—computing geodesic length via `haversineDistanceMeters()`, slope grade, total ascent, and geometric observer sightline occlusion.
- **Multi-raster click probe**: clicking anywhere on the map queries Float32 elevation, relief intensity, and true-color RGB reflectance simultaneously.
- **Protocol resilience & cancellation**: verifies OGC API Maps and GeoServices ImageServer in parallel inside a collapsed Data Provenance popover, cancels superseded requests via `AbortController`, falls back seamlessly on OGC `503`, and renders an honest dual-`503` recovery overlay with zero synthetic data.

## Run locally

```bash
npm run dev:examples
```

Then open `/maui-terrain-studio/index.html`. Override the live server host with `?server=https://…`.
