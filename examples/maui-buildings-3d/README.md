# Maui Skyline Studio

A 3D architectural skyline and building footprint studio over the live public
`maui-buildings` dataset for Maui County (42,674 building footprints across Maui
and Lānaʻi), served directly from one Honua server over **OGC API Features** and
**GeoServices REST**.

Unlike sidebar-driven dashboard shells, this app gives the entire viewport to an
oblique 3D WebGL extrusion canvas with a floating command pill, a compact
collapsible height-tier lens HUD, and an expandable bottom architectural
registry table (`<honua-feature-table>`).

## Run

```bash
npm ci
npx vite --config examples/vite.config.ts
```

Open `http://localhost:4173/maui-buildings-3d/`. Add
`?server=https://your-honua` to point the app at another Honua server that
publishes `maui-buildings`.

## What it demonstrates

- **Native 3D building extrusion & 2D plan toggle**: renders live
  `render_height` polygons via `@honua/sdk`'s `extrusion` visualization preset
  with oblique camera pitch/bearing, switching smoothly to translucent 2D plan
  footprints (`0.48` opacity in dark mode).
- **Natural-order height tiers**: cross-filters the 3D skyline by ascending
  elevation tiers (`≤ 4 m` through `30 m+`) or architectural typology,
  flattening unmatched buildings to ground level while matching structures stand
  out in 3D.
- **Collapsible bottom registry table**: expands `<honua-feature-table>` sorted
  by height with click-to-fly inspection and browser-computed
  `geodesicAreaSqMeters()` footprint areas.
- **Live dual-protocol verification**: reads `/ogc/features/collections/13` and
  `/rest/services/maui-buildings/FeatureServer/13` in parallel with
  `AbortController` cancellation, collapsed Data Provenance popover, county-wide
  `createSourceAggregationProvider()` height-source stats, OGC 503 fallback to
  GeoServices REST, and dual-endpoint error recovery.

## Data attribution

Live public `maui-buildings` layer served by `demo.honua.io`.
