---
name: connect-data
description: Use when connecting TypeScript or Node code to geospatial data with @honua/sdk-js and feeding connected sources into Honua SDK controls and <honua-exploration>, including OGC API Features, GeoServices FeatureServer, PMTiles/GeoParquet/COG cloud-native archives, attribute and spatial filters, and widget statistics.
release: "2026.1"
stages: []
---

# Connect to data with @honua/sdk-js

One client pattern across every protocol: `createHonua()` -> `connect(locator)` ->
`inspect()` / `query()`, then bind the connected source directly into
`<honua-exploration>` and Honua SDK controls (`<honua-feature-table>`,
`<honua-chart>`, `<honua-indicator>`, `<honua-map>`) instead of hand-writing
`fetch` calls or imperative UI synchronization.

## Find a named GeoServices layer and return all matching IDs

For a catalog URL and layer title, use the public `HonuaClient` from `@honua/sdk-js`. Start with the server root as `baseUrl`. List the FeatureServer services once and match the layer title in their summaries. Fetch the selected layer's schema once to resolve the field name, object ID and page limit. This Node example accepts a layer title and the name or alias of a field whose value must be null.

```js doc-test=skip reason="requires a running GeoServices server and caller-supplied arguments"
import { HonuaClient } from "@honua/sdk-js";

const [baseUrl, title, label] = process.argv.slice(2);
const client = new HonuaClient({ baseUrl });
const matches = [];
for (const service of (await client.listServices()).services) {
  if (service.type !== "FeatureServer") continue;
  const metadata = await client.getFeatureServiceMetadata(service.name);
  for (const layer of metadata.layers ?? []) {
    if (layer.name === title) matches.push(client.featureLayer(service.name, layer.id));
  }
}
if (matches.length !== 1) throw Error("Expected one layer with that title");
const [layer] = matches;
const schema = await layer.metadata();
const oid = schema.objectIdField ?? schema.fields.find(f => f.type === "esriFieldTypeOID")?.name;
const normalize = s => s?.toLowerCase().replace(/[_ ]/g, "");
const fields = schema.fields.filter(f => [f.name, f.alias].some(s => normalize(s) === normalize(label)));
if (!oid || fields.length !== 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(fields[0].name)) throw Error("Unresolved fields");
const ids = [];
for await (const page of layer.queryFeaturesStream({
  where: `${fields[0].name} IS NULL`, outFields: [oid], returnGeometry: false,
  pageSize: schema.maxRecordCount, orderByFields: `${oid} ASC`,
})) {
  ids.push(...page.map(row => row.attributes[oid]));
}
if (!ids.every(Number.isSafeInteger) || new Set(ids).size !== ids.length) throw Error("Invalid or repeated ID");
console.log(JSON.stringify({ ids }));
```

For a different predicate, adapt the filter to the discovered field and requested comparison. SQL `IS NULL` preserves the distinction between an absent note and a recorded empty string.

## 1. Setup

```bash
npm init -y && npm pkg set type=module
npm install --save-exact @honua/sdk-js @honua/app-platform
```

Import from canonical public entry points:
- `@honua/sdk-js` (`createHonua`, `connect`, `queryFilter`, `spatialIntersects`, `envelope`, `point`, `polygon`)
- `@honua/sdk-js/honua` (`createExplorationContext`, `createWidgetSource`)
- `@honua/app-platform/web-components` (`defineHonuaWebComponents`, `<honua-exploration>`, `<honua-feature-table>`, `<honua-chart>`, `<honua-indicator>`)

Dispose the kernel in `finally` in Node scripts:

```ts doc-test=skip reason="agent recipe with <placeholder> values; needs a live server"
import { createHonua, queryFilter } from "@honua/sdk-js";

const honua = createHonua();
try {
  const layer = await honua.connect("<server>/rest/services/<service>/FeatureServer/0");
  const openRows = await layer.query({
    filter: queryFilter.eq("status", "open"),
    fields: ["OBJECTID", "name", "status"],
  });
  console.log(openRows.features.length);
} finally {
  await honua.dispose();
}
```

## 2. Locators and cloud-native shorthands

| Source | Connection call |
| --- | --- |
| GeoServices layer | `honua.connect("<server>/rest/services/<service>/FeatureServer/<layer id>")` or `honua.layer("<service>", 0)` |
| OGC API Features collection | `honua.connect({ url: "<server>/ogc/features", protocol: "ogc-features", collectionId: "<id>" })` |
| OGC API Tiles | `honua.connect({ url: "<server>/ogc/tiles", protocol: "ogc-tiles", sourceId: "<collection id>" })` |
| PMTiles archive | `honua.pmtiles("https://.../archive.pmtiles")` |
| GeoParquet dataset | `honua.geoparquet("https://.../dataset.parquet")` |
| Cloud-Optimized GeoTIFF | `honua.cog("https://.../imagery.tif")` |

Collection ids are not display titles. Call `await (await honua.connect({ url, protocol })).inspect()`
to enumerate available `sources` and read archive metadata (for PMTiles, inspect
`sources[0].metadata.pmtiles` for `minZoom`, `maxZoom`, `bounds`, `vectorLayers`).

## 3. Protocol-portable queries and spatial joins

Build attribute predicates with `queryFilter` (`eq`, `like`, `isIn`, `between`,
`and`, `or`) so the SDK compiles them safely to CQL2 (OGC API) or SQL `where`
clauses (GeoServices) without string interpolation:

```ts doc-test=skip reason="agent recipe with <placeholder> values; needs a live server"
import { createHonua, queryFilter, spatialIntersects } from "@honua/sdk-js";

const honua = createHonua();
const parcels = await honua.connect("<server>/rest/services/parcels/FeatureServer/0");
const floodZones = await honua.connect("<server>/rest/services/flood/FeatureServer/0");

const subject = (
  await parcels.query({
    filter: queryFilter.eq("tmk", "<parcel key>"),
    crs: 4326,
  })
).features[0];

if (!subject?.geometry) throw new Error("subject feature not found");

const matches = await floodZones.query({
  spatialFilter: spatialIntersects({ ...subject.geometry }),
  fields: ["zone_code"],
  includeGeometry: false,
});
const allZones = matches.features.map((row) => row.attributes["zone_code"]);
```

- Keep every intersecting overlay feature (`matches.features.map(...)`), never
  only `features[0]`.
- Canonical `Query` properties are `filter`, `fields`, `includeGeometry`,
  `crs`, `spatialFilter`, `temporalFilter`, `orderBy`, and `pagination`.
- Every protocol returns `{ attributes, geometry }` rows; read field values from
  `feature.attributes`.

## 4. Feeding connected data into `<honua-exploration>` and SDK controls

In browser apps, connect your contract `Source` to `<honua-exploration>`,
`<honua-chart>`, `<honua-indicator>`, and `<honua-feature-table>` via
`createWidgetSource` and `createExplorationContext` rather than wiring manual
filter callbacks or MapLibre event listeners:

```html
<honua-exploration id="incidents-explore" dataset="incidents" sources="incidents"></honua-exploration>
<honua-map id="map" exploration="incidents-explore" exploration-layers="incidents-layer"></honua-map>
<honua-chart id="by-status" exploration="incidents-explore" filter-field="status"></honua-chart>
<honua-indicator id="open-count" exploration="incidents-explore"></honua-indicator>
<honua-feature-table id="table" exploration="incidents-explore"></honua-feature-table>
```

```ts doc-test=skip reason="agent recipe with <placeholder> values; needs a browser DOM and a live server"
import { connect } from "@honua/sdk-js";
import { createWidgetSource } from "@honua/sdk-js/honua";
import { defineHonuaWebComponents } from "@honua/app-platform/web-components";

defineHonuaWebComponents();

const connection = await connect({
  endpoint: "<server>/rest/services/<service>/FeatureServer/0",
  protocol: "auto",
  authorizationScopeFingerprint: "anonymous",
});
const widgets = createWidgetSource(connection.source());

const chart = document.querySelector("honua-chart") as any;
chart.statisticSource = {
  widgets,
  figure: { kind: "grouped-count", field: "status" },
  figureId: "byStatus",
  mode: "in-view",
};

const indicator = document.querySelector("honua-indicator") as any;
indicator.statisticSource = {
  widgets,
  figure: { kind: "count" },
  figureId: "totalIncidents",
  mode: "in-view",
};
```

For headless TypeScript logic or tests, construct `createExplorationContext({ datasetId, sourceIds, preset: "globalLinked" })`
from `@honua/sdk-js/honua` to dispatch filter, selection, and extent intents across
bound views.

## 5. Error handling and verification

SDK errors expose `sdkCode` and `category`:
- `category === "capability"` means the source protocol does not support the
  requested predicate or option; adjust the query instead of retrying.
- `core.http.transient` (including HTTP 408 and 429) is retryable.
- Verify results against a direct service `/query` or `/items` check and confirm
  multi-polygon spatial joins preserve all matching values.
