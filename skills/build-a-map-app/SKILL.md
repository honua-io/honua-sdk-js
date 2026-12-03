---
name: build-a-map-app
description: Use when building a browser map app with @honua/sdk-js, @honua/app-platform/web-components, and MapLibre from zero, including one-call honua.mount(), cartographic visualization presets, declarative <honua-map> and SDK controls, and linked multi-view <honua-exploration> apps.
release: "2026.1"
stages: []
---

# Build a map app with @honua/sdk-js

Start with the highest-level Honua primitive that fits the app instead of
hand-wiring `new maplibregl.Map(...)`, `map.addSource(...)`, `map.addLayer(...)`,
or `map.setLayoutProperty(...)`:

1. **Single map + layer(s):** `honua.mount("map", { source, renderer, visualization, popup, tooltip, viewportQuery })`
2. **Map + UI chrome (layer toggles, legend, table, search, overview, inspection):** `<honua-map>` + `@honua/app-platform/web-components` controls
3. **Linked map + table + charts + filters + time slider:** `<honua-exploration>` shared state context

Never hand-write `fetch` calls against geospatial services; route all discovery,
queries, styling, and rendering through `@honua/sdk-js` and
`@honua/app-platform/web-components`.

## 1. Project setup

```bash
npm create vite@latest . -- --template vanilla-ts
npm install --save-exact @honua/sdk-js @honua/app-platform
npm install maplibre-gl@^6.4.1
```

Import only public package entry points:
- `@honua/sdk-js` (`createHonua`, `queryFilter`, `spatialIntersects`)
- `@honua/sdk-js/map` (`buildVisualizationPreset`)
- `@honua/sdk-js/runtime` (`maplibreRenderer`)
- `@honua/app-platform/web-components` (`defineHonuaWebComponents`, `createHonuaWebComponentController`, `<honua-map>`, `<honua-exploration>`, UI controls)

Configure the MapLibre worker URL once in Vite browser apps:

```ts doc-test=skip reason="agent recipe with <placeholder> values; needs a browser map and a live server"
import "maplibre-gl/dist/maplibre-gl.css";
import * as maplibregl from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";

maplibregl.setWorkerUrl(maplibreWorkerUrl);
```

## 2. Zero-to-map in one call: `honua.mount()`

`honua.mount()` connects to the data source, creates and owns the MapLibre map,
projects GeoServices/gRPC coordinates to WGS84 automatically, applies styling or
presets, and wires declarative popups and tooltips:

```ts doc-test=skip reason="agent recipe with <placeholder> values; needs a browser map and a live server"
import { createHonua } from "@honua/sdk-js";
import { buildVisualizationPreset } from "@honua/sdk-js/map";
import { maplibreRenderer } from "@honua/sdk-js/runtime";

const honua = createHonua({ baseUrl: "https://demo.honua.io" });
const renderer = maplibreRenderer(maplibregl);

const mounted = await honua.mount("map", {
  source: honua.layer("maui-parcels", 0),
  renderer,
  center: [-156.33, 20.8],
  zoom: 10,
  visualization: buildVisualizationPreset({
    kind: "choropleth",
    field: "assessed_value",
    breaks: [100_000, 350_000, 750_000, 1_500_000],
  }),
  popup: { title: "Parcel {tmk}", fields: ["zone", "assessed_value", "acres"] },
  tooltip: "{tmk} ({zone})",
  viewportQuery: { maxRecordCount: 2_000, debounceMs: 180 },
});
await mounted.ready;
```

- **Large layers:** Never write manual `offset` loops that convert Esri rings
  into a giant in-memory GeoJSON `FeatureCollection`. Use `honua.pmtiles(url)`
  when a tile archive exists, or pass `viewportQuery: { maxRecordCount: 2_000 }`
  on `honua.mount()` so the SDK re-queries the active map extent with
  cancellation and debouncing as the user pans and zooms.
- **Additional layers on the same map:** Connect additional sources and mount
  them onto `mounted.map` with `ownership: "borrowed"`:

```ts doc-test=skip reason="agent recipe with <placeholder> values; needs a browser map and a live server"
const zoning = await honua.connect("https://demo.honua.io/rest/services/maui-zoning/FeatureServer/2");
const zoningHandle = await zoning.mount(mounted.map, {
  renderer,
  ownership: "borrowed",
  rendererOptions: {
    sourceId: "zoning",
    layerId: "zoning-fill",
    geometry: "polygon",
    paint: { "fill-color": "#f4a261", "fill-opacity": 0.35 },
  },
});
await zoningHandle.ready;
```

## 3. One-line cartographic presets

Use `buildVisualizationPreset()` from `@honua/sdk-js/map` instead of hand-authoring
MapLibre step/interpolate expressions:

```ts doc-test=skip reason="agent recipe with <placeholder> values; needs a browser map and a live server"
import { buildVisualizationPreset } from "@honua/sdk-js/map";

const clusters = buildVisualizationPreset({
  kind: "cluster",
  radius: 48,
  maxZoom: 14,
});

const density = buildVisualizationPreset({
  kind: "heatmap",
  weightField: "severity",
  radius: 24,
  intensity: 1.2,
});

const choropleth = buildVisualizationPreset({
  kind: "choropleth",
  field: "rate",
  breaks: [10, 25, 50, 100],
});
```

Pass any preset directly as `visualization` in `honua.mount(target, { source, renderer, visualization })`.

## 4. Declarative `<honua-map>` and SDK controls

For layer toggles, legends, search, zoom, overview maps, box selection, feature
tables, and click inspection, register Honua Web Components instead of mutating
MapLibre style layers by hand:

```html
<main class="workspace">
  <honua-map id="main-map"></honua-map>
  <honua-layer-list map="main-map"></honua-layer-list>
  <honua-legend map="main-map"></honua-legend>
  <honua-search map="main-map"></honua-search>
  <honua-basemap-control map="main-map"></honua-basemap-control>
  <honua-zoom-slider map="main-map"></honua-zoom-slider>
  <honua-overview-map map="main-map"></honua-overview-map>
  <honua-box-select map="main-map"></honua-box-select>
  <honua-feature-inspection map="main-map"></honua-feature-inspection>
  <honua-feature-table map="main-map"></honua-feature-table>
</main>
```

```ts doc-test=skip reason="agent recipe with <placeholder> values; needs a browser map and a live server"
import {
  createHonuaWebComponentController,
  defineHonuaWebComponents,
} from "@honua/app-platform/web-components";

defineHonuaWebComponents();

const controller = createHonuaWebComponentController({
  mapPackage,
  featuresBySource: { parcels: parcelFeatures },
});

document.querySelector("honua-map")!.controller = controller;
```

## 5. Linked multi-view apps with `<honua-exploration>`

When a map, feature table, chart, filter bar, and time slider share selection,
hover, extent, or attribute/temporal filters, bind them to one
`<honua-exploration>` element by `id` instead of writing imperative event glue
between components:

```html
<honua-exploration id="ops-view" dataset="incidents" sources="incidents">
  <script type="application/json">
    [
      { "on": "select", "from": "map", "target": "table", "action": "highlight" },
      { "on": "select", "from": "severity-chart", "target": "map", "action": "filter" }
    ]
  </script>
</honua-exploration>

<honua-map id="map" exploration="ops-view" exploration-layers="incidents-points"></honua-map>
<honua-chart id="severity-chart" exploration="ops-view" filter-field="severity"></honua-chart>
<honua-time-slider id="window" exploration="ops-view" time-field="reported_at"></honua-time-slider>
<honua-feature-table id="table" exploration="ops-view"></honua-feature-table>
```

Every control with `exploration="ops-view"` automatically publishes and reacts
to shared filters, selection, and time windows, and releases its subscriptions
on disconnect.

## 6. Cross-layer spatial enrichment

When clicking or inspecting a feature requires attributes from intersecting
overlay layers, combine `queryFilter` and `spatialIntersects`:

```ts doc-test=skip reason="agent recipe with <placeholder> values; needs a browser map and a live server"
import { queryFilter, spatialIntersects } from "@honua/sdk-js";

const parcel = (
  await parcels.query({
    filter: queryFilter.eq("tmk", selectedKey),
    fields: ["tmk", "zone", "assessed_value"],
    crs: 4326,
  })
).features[0];

if (parcel?.geometry) {
  const overlays = await zoning.query({
    spatialFilter: spatialIntersects({ ...parcel.geometry }),
    fields: ["zone_code"],
    includeGeometry: false,
  });
  const zones = overlays.features.map((feature) => feature.attributes["zone_code"]);
}
```

A polygon can intersect multiple overlay features; always surface every matching
overlay value rather than only `features[0]`.

## 7. Verify before finishing

1. Run `npm run typecheck` and `npm run build`, then preview with `npx vite preview`.
2. Confirm layers render cleanly at both regional zoom and street zoom with zero
   console or worker errors.
3. Exercise `<honua-layer-list>`, popups/tooltips, and any `<honua-exploration>`
   filter/selection bindings to verify synchronized updates.
4. Keep client requests bounded (`viewportQuery` debounce + single mount) so
   public/demo endpoints stay well inside rate limits.
