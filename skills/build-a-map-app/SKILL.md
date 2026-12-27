---
name: build-a-map-app
description: Put a Layer on a browser map with @honua/sdk mount() or the <honua-map> element of @honua/ui. Covers field names, thematic styles, popups, click events, filters, partial data and clean-up.
---

# Build a map app with @honua/sdk

Use `client.mount()` for one map that your code controls, and `<honua-exploration>` with `<honua-map>` when controls, a legend or charts share the map. Do not create the map library's map yourself.

## 1. Install, sign in and inspect

```bash
npm install @honua/sdk @honua/ui maplibre-gl
```

Import `maplibre-gl/dist/maplibre-gl.css` once and give the map element a height. Create the client with `createHonua({ baseUrl, apiKey })`; in a web page prefer a `token` callback, because everyone can read a key in it. Read service names and Layer numbers from `<server>/rest/services?f=json` and `<server>/rest/services/<service>/FeatureServer?f=json`, and field names from `inspect()`. Never guess them.

## 2. Mount a Layer and react to clicks

`mounted.on()` returns a function that removes the handler. Do not call it while the map is shown. Call `dispose()` when the user leaves the page, not right after mounting.

```ts
import type { HonuaClient, MountedMap } from "@honua/sdk";
import type { Feature } from "geojson";

interface LayerMap {
  readonly service: string;
  readonly layerId: number;
  readonly nameField: string;
  readonly numberField: string;
  readonly onSelect: (feature: Feature | null) => void;
}

export async function showLayer(client: HonuaClient, element: HTMLElement, { service, layerId, nameField, numberField, onSelect }: LayerMap): Promise<MountedMap> {
  const layer = client.layer(service, layerId);
  const names = (await layer.inspect()).fields.map(({ name }) => name);
  const missing = [nameField, numberField].filter((name) => !names.includes(name));
  if (missing.length) throw new Error(`No field ${missing.join(", ")}. The Layer has ${names.join(", ")}`);
  const mounted = await client.mount(element, {
    source: layer,
    basemap: "paper", // daylight | paper | dark | terrain | satellite | none | the address of a style
    visualization: { kind: "choropleth", field: numberField, palette: "ink-vermilion" },
    popup: { title: `{${nameField}}`, fields: [numberField] },
  });
  mounted.on("feature.selected", ({ data }) => onSelect(data.feature));
  return mounted;
}
```

## 3. Say how much is shown, filter and restyle

A Layer of up to 10,000 rows loads whole. A larger one loads the rows in the visible area, up to a limit. Show the notice below next to the map, update it on `layer.loaded`, and never present the drawn rows as the whole Layer: `layer.count()` and `queryAll` from `@honua/sdk/query` give complete answers.

```ts
import type { MountedMap, VisualizationPreset } from "@honua/sdk";
import { filter } from "@honua/sdk";

export function partialNotice(mounted: MountedMap): string | null {
  const rows = mounted.loadedRows();
  return rows?.partialReason ? `Showing ${rows.rowsLoaded} of ${rows.rowsTotal ?? "an unknown number of"} rows` : null;
}

/** `null` shows the rows of the mount options again. */
export const showCategory = (mounted: MountedMap, categoryField: string, category: string | number | boolean | null) =>
  mounted.setFilter(category === null ? null : filter.eq(categoryField, category));

export const presetsFor = (categoryField: string, numberField: string): readonly VisualizationPreset[] => [
  { kind: "categorical", field: categoryField, maxCategories: 9 },
  { kind: "proportional-symbol", field: numberField, minRadius: 4, maxRadius: 20 },
  { kind: "heatmap", field: numberField, palette: "plasma" },
  { kind: "cluster", radius: 48 },
];
```

Change the style with `mounted.setVisualization(preset)`. `extrusion` (`heightField`) raises polygons.

## 4. The same map with elements

Replace every word in capitals: `HONUA_URL`, `SERVICE/LAYER_ID` and the field names. `endpoint` loads public data. For a client that signs in, leave out `endpoint` and `source` and call `exploration.context.attachSource(client.layer(service, layerId))`.

```html
<honua-exploration endpoint="HONUA_URL" source="SERVICE/LAYER_ID" layout="canvas" surface="glass">
  <honua-map basemap="paper" preset="choropleth" field="NUMBER_FIELD" palette="ink-vermilion" scale-unit="metric" popup-title="{NAME_FIELD}" popup-fields="CATEGORY_FIELD,NUMBER_FIELD"></honua-map>
  <div slot="left"><honua-filter-builder fields="CATEGORY_FIELD,NUMBER_FIELD"></honua-filter-builder></div>
  <div slot="right"><honua-legend interactive></honua-legend><honua-indicator stat="count" label="Rows"></honua-indicator></div>
</honua-exploration>
```

Importing `@honua/ui` in the browser defines the elements. `registerHonuaSource(name, { features })` feeds your own rows to `<honua-exploration source="name">`, before or after the element is on the page.

## 5. Before you finish

- Check it: `mounted.loadedRows()?.rowsTotal` equals `await layer.count()` (`rowsLoaded` is smaller while `partialReason` is `"page"`, `"viewport"`, or `"limit"`), a click selects a feature, and a wrong address shows an error.
- `mount()` rejects when the basemap or the first rows cannot be loaded. A later failed load keeps the rows and emits `layer.error` (and `setFilter()` also rejects — catch it). Errors are `HonuaError`s with `kind`, `message` and `receipt`.
- `await mounted.dispose()` on unmount, `await client.dispose()` when the app ends. Popups escape values; use `escapeHtml` in your own HTML (XSS).
