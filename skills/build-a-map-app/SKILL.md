---
name: build-a-map-app
description: Build a browser map app with @honua/sdk and @honua/ui using honua.mount(), live visualization switching, <honua-map> overlays/events, and local or remote sources.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Build a Map App with @honua/sdk

Use `createHonua()` + `honua.mount()` (or `<honua-map>`) instead of `new maplibregl.Map(...)`.
MapLibre GL v6 worker URLs are resolved automatically by `@honua/sdk` and `@honua/ui`.

## 1. Install & bootstrap (`npm install @honua/sdk @honua/ui maplibre-gl`)

Import `maplibre-gl/dist/maplibre-gl.css` once in your app entry, then call `defineHonuaElements()` and `ensureHonuaTheme()`. Override theme tokens via `[data-honua-theme="dark"]` or `--honua-*` CSS variables.

## 2. Mount a map & switch presets live (`honua.mount`)

```ts
import { createHonua } from "@honua/sdk";

export async function mountIncidentMap(el: HTMLElement): Promise<void> {
  const honua = createHonua({ baseUrl: "https://demo.honua.io" });
  const mounted = await honua.mount(el, {
    source: honua.layer("maui-parcels", 0),
    center: [-156.34, 20.8],
    zoom: 10,
    basemap: "light", // or inline offline style: `{ version: 8, sources: {}, layers: [] }`
    visualization: { kind: "choropleth", field: "assessed_value", breaks: [500_000, 1_000_000, 2_500_000] },
    popup: { title: "Parcel {tmk}", fields: ["zone", "assessed_value"] },
    tooltip: "{tmk} ({zone})",
    viewportQuery: { limit: 2_000, debounceMs: 180 },
  });

  // Switch between choropleth / cluster / heatmap in-place (preserves camera):
  mounted.setVisualization({ kind: "cluster", radius: 48, color: "#0284c7" });
  const sub = mounted.on("feature.selected", ({ data }) => {
    console.log("Selected:", data.feature?.properties?.tmk, mounted.map.getZoom?.());
  });
  sub();
  await mounted.dispose();
  await honua.dispose();
}
```

## 3. Declarative `<honua-map>` + local sources, overlays & click events

| Capability | `<honua-map>` (inside `<honua-exploration>`) | `honua.mount()` |
| --- | --- | --- |
| Offline basemap + SVG fallback | Built-in (`theme="light" \| "dark"` repaints live) | Pass inline `style` object |
| Multi-layer overlays & clicks | `ctx.registerLayer({ kind: "context" \| "overlay" \| "zone", interactive })` | `mounted.addLayer(source, { visualization })` |
| Data-driven presets | Category `color-field` + `inRestrictedZone` alert halo | `choropleth`, `cluster`, `heatmap` + `setVisualization()` |

```html
<honua-exploration source="maui-local" layout="split" theme="light" color-field="zone">
  <honua-map center="-156.34,20.80" zoom="10" popup-title="Parcel {tmk}" popup-fields="zone,assessed_value" tooltip="{tmk}"></honua-map>
  <honua-layer-list label="Layers"></honua-layer-list>
  <honua-legend title="Legend"></honua-legend>
  <honua-feature-inspection title="Parcel {tmk}" fields="zone,assessed_value"></honua-feature-inspection>
</honua-exploration>
```

```ts
import { defineHonuaElements, ensureHonuaTheme, registerHonuaSource, unregisterHonuaSource } from "@honua/ui";
import type { HonuaExplorationElement, HonuaMapElement } from "@honua/ui";
import type { Feature, Point } from "geojson";

export function bindLocalMap(exp: HonuaExplorationElement, mapEl: HonuaMapElement, pins: Feature<Point>[]): () => void {
  defineHonuaElements();
  ensureHonuaTheme();
  registerHonuaSource("maui-local", { features: pins, colorField: "zone" });

  exp.context.registerLayer({
    id: "incidents", label: "Incidents", visible: true, kind: "overlay", color: "#f59e0b", interactive: true, features: pins,
  });
  const onMapClick = (ev: Event) => console.log((ev as CustomEvent<{ lngLat: [number, number] }>).detail.lngLat);
  const onLayerClick = (ev: Event) => console.log((ev as CustomEvent<{ layerId: string; feature: Feature }>).detail.feature);
  mapEl.addEventListener("honua:map-click", onMapClick);
  mapEl.addEventListener("honua:layer-click", onLayerClick);
  return () => {
    mapEl.removeEventListener("honua:map-click", onMapClick);
    mapEl.removeEventListener("honua:layer-click", onLayerClick);
    unregisterHonuaSource("maui-local");
  };
}
```

## 4. Safety, disposal, and error checklist

- **Dispose resources:** Use `await using` or `try/finally` calling `mounted.dispose()` / `honua.dispose()`; custom elements auto-dispose in `disconnectedCallback()`.
- **XSS-safe popups:** Use declarative `popup: { title, fields }` and `tooltip: "{field}"` (auto-escaped via `escapeHtml`).
- **Typed receipts:** Catch `HonuaError` (`isHonuaError(err)`) and surface `err.kind`, `err.retryable`, and `err.receipt` (credentials auto-redacted).
