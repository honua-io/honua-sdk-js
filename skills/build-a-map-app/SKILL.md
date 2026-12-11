---
name: build-a-map-app
description: Build a browser map app with @honua/sdk and @honua/ui using honua.mount(), all 5 cartographic presets, <honua-map>, <honua-swipe>, <honua-basemap-switcher>, and colorblind-safe cartographic defaults.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Build a Map App with @honua/sdk

Use `createHonua()` + `honua.mount()` (or `<honua-map>`) instead of `new maplibregl.Map(...)`.
MapLibre GL v6 worker URLs resolve automatically. Import `maplibre-gl/dist/maplibre-gl.css`, call `ensureHonuaTheme()`, `registerHonuaSource()` **before** `defineHonuaElements()` for synchronous first-paint hydration.

## 1. Mount a map & switch all 5 cartographic presets (`honua.mount`)

```ts
import { createHonua } from "@honua/sdk";
import type { VisualizationPreset } from "@honua/sdk";

export async function mountCartographyMap(el: HTMLElement): Promise<void> {
  const honua = createHonua({ baseUrl: "https://demo.honua.io" });
  const mounted = await honua.mount(el, {
    source: honua.layer("maui-parcels", 0),
    center: [-156.34, 20.8],
    zoom: 10,
    basemap: "daylight", // daylight | dark | terrain | satellite | none | style URL
    visualization: { kind: "choropleth", field: "assessed_value", classification: "jenks", palette: "blues", unit: "USD", nullColor: "#cbd5e1" },
    popup: { title: "Parcel {tmk}", fields: ["zone", "assessed_value"] },
    tooltip: "{tmk} ({zone})",
    viewportQuery: { limit: 2_000, debounceMs: 180 },
  });
  const presets: VisualizationPreset[] = [
    { kind: "categorical", field: "zone", palette: "okabe-ito", categories: { "R-1": "#0072b2", AG: "#009e73" } },
    { kind: "proportional-symbol", field: "assessed_value", minValue: 100_000, maxValue: 3_000_000, minRadius: 5, maxRadius: 22, unit: "USD" },
    { kind: "heatmap", field: "assessed_value", radius: 28, intensity: 1.2, palette: "viridis" },
    { kind: "cluster", radius: 48, palette: "blues" },
  ];
  for (const preset of presets) mounted.setVisualization(preset);
  const sub = mounted.on("feature.selected", ({ data }) => console.log(data.feature?.properties?.tmk));
  sub();
  await mounted.dispose();
  await honua.dispose();
}
```

## 2. Declarative `<honua-map>`, `<honua-swipe>`, `<honua-basemap-switcher>` & presets

`<honua-map>` publishes debounced viewport `extent` on pan/zoom and reacts automatically to `ctx.setVisualization()`, `ctx.setCamera()`, `ctx.setBasemap()`, and `ctx.setSwipe()`.

```html
<honua-exploration source="maui-local" layout="split" theme="light" color-field="zone">
  <honua-swipe before="reef-2015" after="reef-2025" before-label="2015" after-label="2025" position="50" active="true" label="Reef Change"></honua-swipe>
  <honua-map center="-156.34,20.80" zoom="10" preset="categorical" field="zone" filter-mode="dim" popup-title="Site {name}" popup-fields="zone,risk" tooltip="{name}">
    <honua-basemap-switcher position="top-left" presets="daylight,dark,terrain,satellite"></honua-basemap-switcher>
  </honua-map>
  <honua-layer-list label="Layers"></honua-layer-list>
  <honua-legend title="Legend" interactive follow-extent></honua-legend>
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
  const preset: VisualizationPreset = { kind: "proportional-symbol", field: "risk", minRadius: 6, maxRadius: 22, unit: "pts" };
  exp.context.setVisualization(preset);
  const onClick = (ev: Event) => console.log((ev as CustomEvent<{ lngLat: [number, number] }>).detail.lngLat);
  mapEl.addEventListener("honua:map-click", onClick);
  return () => { mapEl.removeEventListener("honua:map-click", onClick); unregisterHonuaSource("maui-local"); };
}
```

## 3. Cartographic defaults (built-in)

- **Colorblind-safe palettes & auto-breaks:** Built-in `blues`, `teal-gold`, `viridis`, diverging `blue-neutral-rust`, and Okabe-Ito `okabe-ito` (<=7 hues + neutral `"Other"` overflow); omit `breaks` to auto-classify via `quantile` | `equal-interval` | `jenks`.
- **Honest encoding:** `proportional-symbol` scales circle area (`Math.sqrt`), and missing/null values render in neutral `nullColor` with an explicit `"No data"` legend swatch (never hidden in the lowest class).
- **Ghost context & scope honesty:** `<honua-map>` defaults to `filter-mode="dim"` (ghost context at 0.16 opacity; opt out via `filter-mode="hide"`); `follow-extent` controls auto-render `"In view"` scope pills.
- **Basemaps, craft & motion:** Muted `daylight`/`dark` basemaps keep place labels above thematic fills; `tabular-nums` is universal; `prefers-reduced-motion: reduce` switches animated `flyTo` to instant `jumpTo`.

## 4. Safety, disposal, and error checklist

- **Dispose resources:** Call `mounted.dispose()` / `honua.dispose()` (or `await using`); custom elements auto-dispose in `disconnectedCallback()`.
- **XSS-safe popups:** Use declarative `popup: { title, fields }` and `tooltip: "{field}"` (auto-escaped via `escapeHtml`).
- **Typed receipts:** Catch `HonuaError` (`isHonuaError(err)`) and surface `err.kind`, `err.retryable`, and `err.receipt`.
