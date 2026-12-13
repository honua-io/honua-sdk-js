---
name: migrate-a-map-app
description: Requirements-first modernization of legacy imperative web-mapping apps into declarative @honua/sdk and @honua/ui with cloud-native bundles, deck.gl GPU layers, and zero compatibility shims.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Modernize a Legacy Map App to Native Honua v1

Do **not** translate imperative third-party SDK calls line-by-line or introduce compatibility shims. Extract the application's real user requirements first, then rebuild cleanly on native `@honua/sdk` + `@honua/ui`.

## 1. Requirements-First Audit (Before Writing Code)

Capture these six concrete requirements from the legacy app:
1. **Data sources:** Service URLs, collections, static STAC catalogs, PMTiles/COG/GeoParquet bundles, refresh cadence, and auth headers.
2. **Symbology & palettes:** Thematic encoding (choropleth, categorical, proportional symbol, 3D extrusion, heatmap, cluster, or GPU arcs/hexagons) and domain palette (`ink-vermilion`, `parchment-ochre`, `marine-phosphor`, `alpine-slate`, `blue-neutral-rust`).
3. **Filters & queries:** Attribute filters (`filter.and`, `filter.in`, `filter.gte`/`lte`), numeric range brushes, spatial intersections, and viewport scoping (`follow-extent`).
4. **Interactions:** Feature click/hover inspection, popups, tooltips, draw/measure tools, time slicing, or layer swipe comparisons.
5. **Layout & widgets:** Full-bleed `layout="canvas"` with floating `slot="top|left|right|bottom"` docks or `layout="workbench"`, plus opt-in `widget-controls`, `drawer-toggle`, `visibility-toggle`, and `share-toggle`.
6. **Export & sharing:** CSV/GeoJSON/PNG snapshot exports (`<honua-export formats="csv,geojson,png">`) and deep-link state persistence (`sync-url`).

## 2. Connect Data Natively (Server, Cloud-Native Bundles & GPU Layers)

```ts
import { createHonua, escapeHtml, filter, isHonuaError } from "@honua/sdk";
import { openHonuaExport, openStaticCatalog } from "@honua/sdk/cloud-native";
import { arcLayer, bindDeckToContext } from "@honua/sdk/deck";
import type { ExplorationContext } from "@honua/ui";
import type { HonuaMapElement } from "@honua/ui";

export async function connectModernizedData(
  mapEl: HonuaMapElement,
  context: ExplorationContext,
  flows: readonly { from: [number, number]; to: [number, number]; volume: number }[],
): Promise<() => Promise<void>> {
  const honua = createHonua({ baseUrl: "https://demo.honua.io" });
  try {
    const bundle = await openHonuaExport(honua, "parcels-2026");
    const result = await bundle.query({ filter: filter.gte("assessed_value", 250_000), limit: 500 });
    context.setFeatures(result.features, { sourceId: bundle.id });
    const catalog = await openStaticCatalog("https://cdn.honua.io/stac/catalog.json");
    console.log(escapeHtml(catalog.title ?? catalog.id), bundle.mode, bundle.renderProtocol);
    const deck = await bindDeckToContext(mapEl, context, () => [
      arcLayer({ data: flows, getSourcePosition: (d) => d.from, getTargetPosition: (d) => d.to, valueField: "volume", palette: "ink-vermilion" }),
    ]);
    return async () => {
      deck.dispose();
      await honua.dispose();
    };
  } catch (err) {
    if (isHonuaError(err)) console.error(err.kind, err.receipt.code);
    await honua.dispose();
    throw err;
  }
}
```

## 3. Replace Imperative Wiring with Declarative `<honua-exploration>`

Replace manual event buses, legend DOM builders, and viewport `moveend` sync listeners with ONE `<honua-exploration>` container:

```html
<honua-exploration source="parcels-2026" layout="canvas" surface="editorial" sync-url drawer-toggle visibility-toggle share-toggle widget-controls>
  <honua-map center="-156.34,20.80" zoom="10" basemap="paper" preset="choropleth" field="assessed_value" palette="ink-vermilion" scale-unit="metric" popup-fields="tmk,zone,assessed_value">
    <honua-basemap-switcher position="top-left" compact presets="paper,dark,daylight,terrain,satellite"></honua-basemap-switcher>
    <honua-scale-bar unit="metric"></honua-scale-bar>
  </honua-map>
  <div slot="top" class="honua-panel"><honua-search placeholder="Search parcels"></honua-search><honua-export formats="csv,geojson,png" title="Parcel Modernization"></honua-export></div>
  <div slot="left"><honua-legend title="Assessed Value" interactive follow-extent></honua-legend><honua-chart type="range" field="assessed_value" bins="10" follow-extent label="Value Range"></honua-chart></div>
  <div slot="right"><honua-indicator stat="count" follow-extent label="In View"></honua-indicator><honua-chart type="scatter" x-field="acres" y-field="assessed_value" follow-extent label="Value vs Acres"></honua-chart></div>
  <honua-feature-inspection title="Parcel {tmk}" fields="zone,assessed_value,acres"></honua-feature-inspection>
</honua-exploration>
```

## 4. Verification & Safety Checklist

- **Compile-verified & concise:** Keep the replacement focused on extracted requirements; import `escapeHtml` from **`@honua/sdk`** for any custom HTML (built-in components auto-escape).
- **Clean disposal:** Always call `deck.dispose()`, `mounted.dispose()`, and `await honua.dispose()` (or `await using`); `<honua-exploration>` disposes its own store on disconnect.
- **Structured errors:** Catch `HonuaError` (`isHonuaError(err)`) and surface `err.kind` / `err.receipt` instead of swallowing failures.
