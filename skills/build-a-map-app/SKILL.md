---
name: build-a-map-app
description: Build full-bleed 2D & 3D globe browser map apps with @honua/sdk and @honua/ui using honua.mount(), all 6 presets, projection="globe|mercator", mobile-first layout="canvas", draw/measure, and <honua-swipe>.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Build a Map App with @honua/sdk

Use `createHonua()` + `honua.mount()` (or `<honua-map>`) instead of `new maplibregl.Map(...)`. MapLibre GL v6 worker URLs resolve automatically. Import `maplibre-gl/dist/maplibre-gl.css`, use extensionless relative TS imports (`./data/sites`), and call `ensureHonuaTheme()` + `registerHonuaSource()` **before** `defineHonuaElements()`.

## 1. Visual Diversity, 3D Globe & Mobile-First Layout Guide

Pick a layout, surface, theme, and palette matching the app's personality — **never default every app to a boxed gray `layout="grid"` page**:
- **Full-bleed spatial apps:** `layout="canvas" surface="glass"` (`100vh` map with horizontal floating `slot="top|bottom"` command pills and `slot="left|right"` docks capped at `calc(100vh - 112px)`; wire `[data-honua-toggle="left|right|presentation"]` and `Ctrl+.` / `Cmd+.`).
- **Mobile-first bottom sheets (`<= 900px`):** `layout="canvas"` keeps `<honua-map>` visible (`52vh`, `min-height: 360px`) with zoom HUD anchored top-right (zero overlap with `position="top-left"` basemap switcher).
- **3D Planetary Globe:** Set `projection="globe"` on `<honua-map>` or toggle at runtime via `mapEl.setProjection("globe" | "mercator")`.
- **Dark telemetry, editorial & workbench:** Combine `theme="dark"` + `basemap="dark"` + `plasma`/`cyan-glow`; use `surface="editorial"` for story atlases, or `layout="workbench"` for flush 70/30 rails.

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
    basemap: "dark", // daylight | dark | terrain | satellite | none | style URL
    visualization: { kind: "choropleth", field: "delta_pct", palette: "blue-neutral-rust", unit: "%", nullColor: "#475569" },
    popup: { title: "Parcel {tmk}", fields: ["zone", "assessed_value"] },
    tooltip: "{tmk} ({zone})",
    viewportQuery: { limit: 2_000, debounceMs: 180 },
  });
  const presets: VisualizationPreset[] = [
    { kind: "categorical", field: "zone", palette: "okabe-ito", categories: { "R-1": "#0072b2", AG: "#009e73" } },
    { kind: "proportional-symbol", field: "assessed_value", minValue: 100_000, maxValue: 3_000_000, minRadius: 5, maxRadius: 22, palette: "plasma", unit: "USD" },
    { kind: "extrusion", heightField: "height_m", heightScale: 1.5, baseField: "base_m", colorField: "zone", palette: "cyan-glow", opacity: 0.85 },
    { kind: "heatmap", field: "assessed_value", radius: 28, intensity: 1.2, palette: "plasma" },
    { kind: "cluster", radius: 48, palette: "cyan-glow" },
  ];
  for (const preset of presets) mounted.setVisualization(preset);
  mounted.on("feature.selected", ({ data }) => console.log(data.feature?.properties?.tmk))();
  await mounted.dispose(); await honua.dispose();
}
```

## 3. Full-bleed `layout="canvas"`, globe projection, draw, swipe & time slider

Direct children with `slot="top|left|right|bottom"` float over `<honua-map>`. Use `projection="globe|mercator"`, `draw-mode="both"`, `<honua-time-slider speeds="1,4,10">`, and `publish`/`follow` for dual-map sync.

```html
<honua-exploration source="maui-local" layout="canvas" surface="glass" theme="dark" color-field="zone">
  <honua-map center="-156.34,20.80" zoom="10" basemap="dark" projection="globe" preset="choropleth" field="solar" normalize-by="households" palette="cyan-glow" scale-unit="metric" draw-mode="both" filter-mode="dim" publish="camera,extent,selection,filters" follow="camera,filters,visualization,basemap" popup-title="Site {name}" popup-fields="zone,risk" tooltip="{name}">
    <honua-basemap-switcher position="top-left" presets="dark,daylight,terrain,satellite"></honua-basemap-switcher>
  </honua-map>
  <div slot="top" class="honua-panel"><button type="button" data-honua-toggle="left">Layers</button><button type="button" data-honua-toggle="right">Legend</button><button type="button" data-honua-toggle="presentation">Present (Ctrl+.)</button></div>
  <div slot="left"><honua-layer-list label="Layers"></honua-layer-list><honua-swipe before="reef-2015" after="reef-2025" before-label="2015" after-label="2025" position="50" active="true" label="Reef Change"></honua-swipe></div>
  <div slot="right"><honua-legend title="Legend" interactive follow-extent></honua-legend></div>
  <div slot="bottom"><honua-time-slider field="year" speeds="1,4,10" label="Timeline"></honua-time-slider></div>
  <honua-feature-inspection title="Site {name}" fields="zone,risk"></honua-feature-inspection>
</honua-exploration>
```

```ts
import { defineHonuaElements, ensureHonuaTheme, registerHonuaSource, unregisterHonuaSource } from "@honua/ui";
import type { HonuaExplorationElement, HonuaMapElement } from "@honua/ui";
import type { VisualizationPreset } from "@honua/sdk";
import type { Feature, Point } from "geojson";

export function bindCartoStudio(exp: HonuaExplorationElement, mapEl: HonuaMapElement, sites: readonly Feature<Point>[]): () => void {
  ensureHonuaTheme();
  registerHonuaSource("maui-local", {
    features: sites,
    colorField: "zone",
    layers: [
      { id: "reef-2015", label: "Reef 2015", visible: true, kind: "overlay", color: "#009e73", features: sites.slice(0, 1) },
      { id: "reef-2025", label: "Reef 2025", visible: true, kind: "overlay", color: "#d55e00", features: sites.slice(1, 2) },
    ],
  });
  defineHonuaElements();
  mapEl.setProjection("globe");
  const preset: VisualizationPreset = { kind: "proportional-symbol", field: "risk", minRadius: 6, maxRadius: 22, palette: "cyan-glow", unit: "pts" };
  exp.context.setVisualization(preset);
  const onClick = (ev: Event) => console.log((ev as CustomEvent<{ lngLat: [number, number] }>).detail.lngLat);
  mapEl.addEventListener("honua:map-click", onClick);
  return () => { mapEl.removeEventListener("honua:map-click", onClick); unregisterHonuaSource("maui-local"); };
}
```

## 4. Cartographic defaults & safety checklist

- **Palettes & auto-breaks:** Named `blues`, `yl-or-rd`, `teal-gold`, `viridis`, `plasma`, `cyan-glow`, `blue-neutral-rust` (auto-centered around `0` for signed values), `okabe-ito`, or custom hex ramps; `proportional-symbol` accepts optional `palette` or single `color`.
- **Honest encoding:** `proportional-symbol` uses `Math.sqrt` area scaling; null values render in `nullColor` with an explicit `"No data"` swatch; `<honua-map>` defaults to `filter-mode="dim"` (ghost opacity `0.16`).
- **Basemaps, motion & disposal:** Place labels stay above thematic fills; `prefers-reduced-motion: reduce` switches `flyTo` to `jumpTo`; dispose via `mounted.dispose()` / `honua.dispose()`.
- **XSS & typed receipts:** Use declarative `popup`/`tooltip` (auto-escaped via `escapeHtml`) and catch `HonuaError` (`isHonuaError(err)` -> `err.kind`, `err.retryable`, `err.receipt`).
