---
name: build-a-map-app
description: Build a browser map app with @honua/sdk and @honua/ui using honua.mount(), cartographic presets, escaped popups, and declarative <honua-map> controls.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Build a Map App with @honua/sdk

Use `createHonua()` and `honua.mount()` (or `<honua-map>`) instead of hand-wiring
`new maplibregl.Map(...)`, manual `fetch` loops, or ad-hoc popup HTML strings.

## 1. Install

```bash
npm install @honua/sdk @honua/ui maplibre-gl
```

## 2. Mount a map in one call (`honua.mount`)

```ts
import { createHonua } from "@honua/sdk";

export async function mountParcelMap(): Promise<void> {
  await using honua = createHonua({ baseUrl: "https://demo.honua.io" });

  await using mounted = await honua.mount("#map", {
    source: honua.layer("maui-parcels", 0),
    center: [-156.34, 20.8],
    zoom: 10,
    basemap: "light",
    visualization: {
      kind: "choropleth",
      field: "assessed_value",
      breaks: [500_000, 1_000_000, 2_500_000, 5_000_000],
    },
    popup: { title: "Parcel {tmk}", fields: ["zone", "assessed_value", "acres"] },
    tooltip: "{tmk} ({zone})",
    viewportQuery: { limit: 2_000, debounceMs: 180 },
  });

  const sub = mounted.on("feature.selected", ({ data }) => {
    console.log("Selected feature:", data.feature?.properties?.tmk);
  });
  sub();
}
```

- Access the underlying MapLibre instance via `mounted.map` (never `.raw("maplibre")`).
- Add secondary layers with `await mounted.addLayer(source, { visualization })`.
- Large datasets: prefer `honua.pmtiles(url)` or `viewportQuery: { limit: 2_000 }`.

## 3. Declarative `<honua-map>` with linked controls

```html
<honua-exploration endpoint="https://demo.honua.io" source="maui-parcels/0" layout="split" color-field="zone">
  <honua-map center="-156.34,20.80" zoom="10" basemap="light" color-field="zone" popup-title="Parcel {tmk}" popup-fields="zone,assessed_value,acres" tooltip="{tmk} ({zone})"></honua-map>
  <honua-layer-list label="Layers"></honua-layer-list>
  <honua-legend title="Legend"></honua-legend>
  <honua-feature-inspection title="Parcel {tmk}" fields="zone,assessed_value,acres"></honua-feature-inspection>
</honua-exploration>
```

## 4. Safety, disposal, and error checklist

- **Dispose resources:** Always use `await using` or call `mounted.dispose()` and `honua.dispose()` on teardown; custom elements auto-dispose in `disconnectedCallback()`.
- **XSS-safe popups:** Prefer declarative `popup: { title, fields }` and `tooltip: "{field}"` templates (auto-escaped with `escapeHtml`). Never interpolate untrusted properties into raw HTML.
- **Typed error receipts:** Catch `HonuaError` (`isHonuaError(err)`) and inspect `err.kind`, `err.retryable`, and `err.receipt` (credentials automatically redacted).
