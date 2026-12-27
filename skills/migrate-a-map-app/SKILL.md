---
name: migrate-a-map-app
description: Rebuild an older imperative web map app on @honua/sdk and @honua/ui. Starts from what its users need, reads the same Layers by their address, and proves that the new app shows the same rows and totals.
---

# Move an older map app to Honua

Do not translate the old calls line by line and do not add a compatibility layer. Write down what the app does for its users, then build that with the elements.

## 1. List what the app does

Read the old code and note, with the exact names it uses:

1. **Data:** the address of every Layer, how it signs in, and how often it refreshes.
2. **Style:** the field, the classes and the colours of each Layer.
3. **Filters:** fields, operators and default values, and whether they follow the visible area.
4. **Interaction:** click, hover, popups, search, drawing, measuring, editing.
5. **Layout and output:** panels, legend, charts, exports, links that restore a view.

Ask about anything that nobody seems to use before you rebuild it.

## 2. Install, open the same Layers and inspect

```bash
npm install @honua/sdk @honua/ui maplibre-gl
```

Create one client with `createHonua({ baseUrl, apiKey })`. `apiKey`, `token` and `headers` go only to the origin of `baseUrl`; pass `headers` for another host. `<server>/rest/services/<service>/FeatureServer?f=json` lists the Layers of a service with their numbers. Take field names from `fields`, not from the old code: a name that is gone is an error, not an empty map.

```ts
import type { HonuaClient, HonuaSource } from "@honua/sdk";
import { sampleFields } from "@honua/sdk/query";

/** Open a feature layer or an OGC API collection by its address, and check the fields that the old app used. */
export async function openByAddress(client: HonuaClient, url: string, usedFields: readonly string[], headers?: Readonly<Record<string, string>>): Promise<HonuaSource> {
  const layer = await client.open(url, { headers });
  const listed = (await layer.inspect()).fields;
  const fields = listed.length ? listed : await sampleFields(layer);
  const names = fields.map(({ name }) => name);
  if (!names.length) throw new Error(`${url} exposed no fields to check ${usedFields.join(", ")}`);
  const missing = usedFields.filter((name) => !names.includes(name));
  if (missing.length) throw new Error(`${url} has no field ${missing.join(", ")}. It has ${names.join(", ")}`);
  return layer;
}
```

## 3. Replace the parts

| Old code | Now |
| --- | --- |
| Map constructor and basemap | `<honua-map basemap="paper">` or `client.mount()` |
| Renderer or class breaks | `preset`, `field`, `breaks`, `palette` on `<honua-map>` |
| Popup template | `popup-title="{NAME_FIELD}"`, `popup-fields` |
| Handlers that refresh lists and charts on a move | `follow-extent` on `<honua-indicator>`, `<honua-chart>`, `<honua-feature-table>` |
| Filter state and query strings | `<honua-filter-builder>`, or `context.setFilter(owner, filter.eq(field, value))` |
| Legend, layer list, export, search | `<honua-legend>`, `<honua-layer-list>`, `<honua-export>`, `<honua-search>` |
| View in the address of the page | `sync-url` on `<honua-exploration>` |
| Feature editing | `@honua/ui/editor`, see the skill `interactive-gis-apps` |

Replace every word in capitals. For a client that signs in, leave out `endpoint` and `source` and call `exploration.context.attachSource(layer)`.

```html
<honua-exploration endpoint="HONUA_URL" source="SERVICE/LAYER_ID" layout="canvas" surface="glass" sync-url>
  <honua-map basemap="paper" preset="choropleth" field="NUMBER_FIELD" palette="ink-vermilion" popup-title="{NAME_FIELD}" popup-fields="CATEGORY_FIELD,NUMBER_FIELD"></honua-map>
  <div slot="left"><honua-filter-builder fields="CATEGORY_FIELD,NUMBER_FIELD"></honua-filter-builder><honua-legend interactive></honua-legend></div>
  <div slot="right"><honua-indicator stat="count" follow-extent label="Rows in view"></honua-indicator></div>
</honua-exploration>
```

## 4. Prove that nothing was lost

Compare the old address with the new Layer before you switch. `query()` returns one page, so use counts and totals for the comparison, and `queryAll` from `@honua/sdk/query` when you need every row. `createSourceAggregationProvider` asks the server for GeoServices totals and reads up to `maxSampleRows` rows on other protocols.

```ts
import type { HonuaSource } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";

async function describeRows(layer: HonuaSource, numberField: string) {
  const [count, total] = await Promise.all([layer.count(), createSourceAggregationProvider(layer).aggregate({ kind: "sum", field: numberField })]);
  if (typeof total?.value !== "number") throw new Error(`${layer.id} gave no total for ${numberField}`);
  return { count, total: total.value };
}

export async function compareLayers(before: HonuaSource, after: HonuaSource, numberField: string) {
  const [old, current] = await Promise.all([describeRows(before, numberField), describeRows(after, numberField)]);
  return { old, current, isSame: old.count === current.count && Math.abs(old.total - current.total) < 1e-6 * Math.max(1, Math.abs(old.total)) };
}
```

Then walk through the list from section 1 in the new app. Call `await client.dispose()` when it closes, show each `HonuaError` with its `kind` and `receipt`, and use `escapeHtml` in your own HTML (XSS).
