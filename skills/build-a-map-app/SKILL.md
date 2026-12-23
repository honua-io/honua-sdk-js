---
name: build-a-map-app
description: Build full-bleed 2D & 3D terrain/globe browser map apps with @honua/sdk and @honua/ui using honua.mount(), basemap="paper", terrain/sky, registerCustomLayers(), projection="globe|mercator", layout="canvas", draw/measure, and <honua-swipe>.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Build a Map App with @honua/sdk

Use `createHonua()` + `honua.mount()` (or `<honua-map>`) instead of `new maplibregl.Map(...)`. MapLibre GL v6 worker URLs resolve automatically. Import `maplibre-gl/dist/maplibre-gl.css`, use extensionless relative TS imports (`./data/sites`), and call `ensureHonuaTheme()` + `registerHonuaSource()` **before** `defineHonuaElements()`.

## 1. Cartographic Craft & Layout Heuristic

- **Figure-ground discipline:** Use `basemap="paper"` (quiet warm parchment, zero commercial POIs) or `basemap="dark"` for dense thematic data so data owns visual contrast; fills sandwich above basemap buildings and below labels.
- **Palette & chrome restraint:** Match editorial palettes to domain (`ink-vermilion`, `parchment-ochre`, `marine-phosphor`, `alpine-slate`, `plasma`, `cyan-glow`, `blue-neutral-rust`), keep UI chrome neutral + 1 accent so the map carries the color.
- **Canvas-first framing:** Prefer `layout="canvas"` (`surface="glass"` or `surface="editorial"`, `100vh` map, `slot="top|left|right|bottom"` docks, `[data-honua-toggle]` / `Ctrl+.`, plus opt-in `drawer-toggle` hamburger, `visibility-toggle` eye, `share-toggle` link/embed, and `widget-controls` / per-widget `visibility-toggle` + `menu` headers) with compact corner HUD (`<honua-basemap-switcher compact>`, `<honua-scale-bar unit="metric">` or `scale-unit="metric|imperial|nautical"`, `projection="globe|mercator"`). `<honua-map>` automatically places popups clear of floating docks and frames `fitBounds` with safe overlay padding; on `<= 900px` mobile it stays visible (`52vh`, `min-height: 360px`).
- **Cartographic contrast across tabs:** When offering multiple thematic views over the same polygon layer, pair flat 2D choropleths with distinct geometry or dimensionality (e.g., `extrusion` for elevation/volume, `proportional-symbol` for point totals) rather than two visually near-identical flat fills. `<honua-map>` automatically tilts into 3D perspective (`pitch: 50`) on `extrusion` presets and flattens back (`pitch: 0`) when returning to 2D presets.

## 2. Mount a map & switch all 6 cartographic presets (`honua.mount`)

```ts
import { createHonua } from "@honua/sdk";
import type { VisualizationPreset } from "@honua/sdk";

export async function mountCartographyMap(el: HTMLElement): Promise<void> {
  const honua = createHonua({ baseUrl: "https://demo.honua.io" });
  const mounted = await honua.mount(el, {
    source: honua.layer("maui-parcels", 0),
    center: [-156.34, 20.8],
    zoom: 10,
    basemap: "paper", // daylight | paper | dark | terrain | satellite | none | style URL
    visualization: { kind: "choropleth", field: "delta_pct", palette: "ink-vermilion", unit: "%", nullColor: "#475569" },
    popup: { title: "Parcel {tmk}", fields: ["zone", "assessed_value"] },
    tooltip: "{tmk} ({zone})",
    load: "viewport", // page | viewport | all; without it, up to 10,000 rows load whole and larger Layers by visible area
  });
  const presets: VisualizationPreset[] = [
    { kind: "categorical", field: "zone", maxCategories: 9, categories: { "R-1": "#0072b2", AG: "#009e73" } },
    { kind: "proportional-symbol", field: "assessed_value", minValue: 100_000, maxValue: 3_000_000, minRadius: 5, maxRadius: 22, palette: "parchment-ochre", unit: "USD" },
    { kind: "extrusion", heightField: "height_m", heightScale: 1.5, baseField: "base_m", colorField: "zone", palette: "marine-phosphor", opacity: 0.85 },
    { kind: "heatmap", field: "assessed_value", radius: 28, intensity: 1.2, palette: "plasma" },
    { kind: "cluster", radius: 48, palette: "alpine-slate" },
  ];
  for (const preset of presets) mounted.setVisualization(preset);
  mounted.on("feature.selected", ({ data }) => console.log(data.feature?.properties?.tmk))();
  await mounted.dispose(); await honua.dispose();
}
```

## 3. Full-bleed `layout="canvas"`, globe, scale bar, PNG snapshot & time slider

Direct children with `slot="top|left|right|bottom"` float over `<honua-map>`. `<honua-time-slider>` defaults to `mode="cumulative"` (`<= cursor`); set `mode="window"` for exact single-step slices.

```html
<honua-exploration source="maui-local" layout="canvas" surface="glass" theme="dark" color-field="zone">
  <honua-map center="-156.34,20.80" zoom="10" basemap="dark" projection="globe" terrain terrain-exaggeration="1.2" sky preset="choropleth" field="solar" normalize-by="households" palette="marine-phosphor" scale-unit="metric" draw-mode="both" filter-mode="dim" publish="camera,extent,selection,filters" follow="camera,filters,visualization,basemap" popup-title="Site {name}" popup-fields="zone,risk" tooltip="{name}">
    <honua-basemap-switcher position="top-left" compact presets="paper,dark,daylight,terrain,satellite"></honua-basemap-switcher>
    <honua-scale-bar unit="metric"></honua-scale-bar>
  </honua-map>
  <div slot="top" class="honua-panel"><button type="button" data-honua-toggle="left">Layers</button><button type="button" data-honua-toggle="right">Legend</button><honua-export formats="csv,geojson,png" title="Maui Solar"></honua-export><button type="button" data-honua-toggle="presentation">Present (Ctrl+.)</button></div>
  <div slot="left"><honua-layer-list label="Layers" searchable></honua-layer-list><honua-swipe before="reef-2015" after="reef-2025" left-layer="reef-2015" right-layer="reef-2025" before-label="2015" after-label="2025" position="50" active="true" label="Reef Change"></honua-swipe></div>
  <div slot="right"><honua-legend title="Legend" interactive follow-extent></honua-legend></div>
  <div slot="bottom"><honua-time-slider field="year" speeds="1,4,10" label="Timeline"></honua-time-slider></div>
  <honua-feature-inspection title="Site {name}" fields="zone,risk"></honua-feature-inspection>
</honua-exploration>
```

```ts
import type { VisualizationPreset } from "@honua/sdk";
import { defineHonuaElements, ensureHonuaTheme, escapeHtml, registerHonuaSource, unregisterHonuaSource } from "@honua/ui";
import type { HonuaExplorationElement, HonuaMapElement, HonuaSwipeElement } from "@honua/ui";
import type { Feature, Point } from "geojson";

export function bindMapStudio(exp: HonuaExplorationElement, mapEl: HonuaMapElement, compareMapEl: HonuaMapElement, swipeEl: HonuaSwipeElement, sites: readonly Feature<Point>[]): () => void {
  ensureHonuaTheme();
  registerHonuaSource("maui-local", {
    features: sites, colorField: "zone",
    layers: [
      { id: "reef-2015", label: "Reef 2015", visible: true, kind: "overlay", group: "Reef Survey", opacity: 0.9, color: "#009e73", features: sites.slice(0, 1) },
      { id: "reef-2025", label: "Reef 2025", visible: true, kind: "overlay", group: "Reef Survey", opacity: 0.9, color: "#d55e00", features: sites.slice(1, 2) },
    ],
  });
  defineHonuaElements(); mapEl.setProjection("globe"); exp.context.setBasemap("paper"); exp.context.setLayerOpacity("reef-2015", 0.85);
  swipeEl.attachMaps(mapEl.map, compareMapEl.map); // dual-map camera sync + curtain clipping for raster/vector tiles
  const stopCustom = mapEl.registerCustomLayers((map) => { void map; return () => {}; }); // re-runs after every basemap switch
  const preset: VisualizationPreset = { kind: "proportional-symbol", field: "risk", minRadius: 6, maxRadius: 22, palette: "ink-vermilion", unit: "pts" };
  exp.context.setVisualization(preset); exp.context.selectFeature(null);
  const onStyle = () => console.log("style ready");
  const onClick = (ev: Event) => console.log(escapeHtml(String((ev as CustomEvent<{ lngLat: [number, number] }>).detail.lngLat)));
  mapEl.addEventListener("honua-style-ready", onStyle); mapEl.addEventListener("honua:map-click", onClick);
  return () => { stopCustom(); mapEl.removeEventListener("honua-style-ready", onStyle); mapEl.removeEventListener("honua:map-click", onClick); unregisterHonuaSource("maui-local"); };
}
```
## 4. Cartographic defaults, deck.gl GPU layers & safety checklist

- **3D terrain, sky, swipe & deck.gl:** Add `terrain`, `terrain-exaggeration`, `sky` on `<honua-map>` (`basemap="terrain"` auto-adds hillshade); use `mapEl.registerCustomLayers(fn)` for style-switch-safe imperative layers; call `swipeEl.attachMaps(left, right)` for raster/vector-tile curtain clipping. Any named palette works on presets and `@honua/sdk/deck` (`paletteToRgba`, `arcLayer`, `tripsLayer`, `h3Layer`, `quadbinLayer`, `hexbinLayer`, `createTripsAnimator`, `bindDeckToContext`).
- **Honest encoding & publication exports:** `proportional-symbol` uses zoom-adaptive `Math.sqrt` area scaling; null values render in `nullColor` with a `"No data"` swatch; `<honua-map>` defaults to `filter-mode="dim"` (ghost opacity `0.16`); `<honua-export formats="png">` composites the active legend card and cartouche bar.
- **Motion, XSS & receipts:** `prefers-reduced-motion: reduce` switches `flyTo` to `jumpTo` and pauses `createTripsAnimator`; dispose via `mounted.dispose()` / `honua.dispose()`; `escapeHtml` is exported from both `@honua/sdk` and `@honua/ui`; catch `HonuaError` (`isHonuaError(err)` -> `err.kind`, `err.receipt`).
- **Scope, failures & partial data:** `query.filter` of `mount()` is the scope of the map: `setFilter(expr)` narrows it and `setFilter(null)` returns to it. `mount()` rejects when the basemap does not load within `basemapTimeoutMs` or the source id is already on the map. A failed refresh keeps the rows and emits `layer.error` (`honua.on("layer.error", …)`). `mounted.loadedRows()` gives `{ rowsLoaded, rowsTotal, partialReason }`; tell the user when `partialReason` is set.
