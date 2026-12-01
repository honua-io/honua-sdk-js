---
type: guide
title: "H3 Spatial Aggregation"
description: "Aggregate geospatial layers into H3 hexagonal grids via OGC API Features /h3 and FeatureServer querySpatialAggregation."
resource: "https://www.npmjs.com/package/@honua/sdk-js"
---
# H3 Spatial Aggregation

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](native-data-paths.md). Use server-side H3 hexagonal aggregation to summarize large point or polygon datasets without transferring raw features to the browser.

Honua exposes two typed H3 aggregation entrypoints from `@honua/sdk-js/honua`:

1. **OGC API Features `/h3`** — `ogc.queryH3()` and `collection.queryH3()` call `GET /ogc/features/collections/{collectionId}/h3` and return a GeoJSON `FeatureCollection` of H3 hex polygons.
2. **FeatureServer `/queryH3`** — `layer.querySpatialAggregation()` calls `/rest/services/{serviceId}/FeatureServer/{layerId}/queryH3` with validated `SpatialAggregationRequest` summary definitions and optional `kRingDistance` smoothing.

## Query H3 hexes over OGC API Features

Pass an integer H3 `resolution` (`0` through `15`). The response is standard GeoJSON ready to mount onto a MapLibre source or chart.

```ts doc-test=compile
import { HonuaClient } from "@honua/sdk-js/honua";

const client = new HonuaClient({ baseUrl: "https://honua.example.com" });
const ogc = client.ogcFeatures();

const incidents = ogc.collection("incidents");
const hexes = await incidents.queryH3({ resolution: 7 });

console.log(hexes.features.length);
```

You can also call `ogc.queryH3({ collectionId: "incidents", resolution: 7 })` directly when iterating across multiple collections.

## Query H3 summary metrics on a FeatureLayer

`HonuaFeatureLayer.querySpatialAggregation()` validates the request with `assertFeatureServerH3SpatialAggregationRequest` before sending the query and normalizes the response into typed cells, summaries, and widget projections (`spatialAggregationWidgets`).

```ts doc-test=compile
import { HonuaClient } from "@honua/sdk-js/honua";
import { spatialAggregationWidgets } from "@honua/sdk-js/contract";

const client = new HonuaClient({ baseUrl: "https://honua.example.com" });
const layer = client.service("operations").featureLayer(0);

const aggregation = await layer.querySpatialAggregation({
  index: { modelId: "h3" },
  resolution: {
    indexResolution: 8,
  },
  summaries: [
    { id: "incident_count", kind: "count", field: "objectid" },
    { id: "avg_severity", kind: "avg", field: "severity" },
  ],
  kRingDistance: 1,
});

const widgets = spatialAggregationWidgets(aggregation.metadata);
console.log(aggregation.cells.length, widgets);
```

## Choosing a resolution

| Map zoom range | Typical H3 resolution | Approximate hex edge length |
| --- | ---: | --- |
| `0–4` (continental) | `2–3` | ~60–160 km |
| `5–8` (regional) | `4–6` | ~3.2–22 km |
| `9–12` (metro) | `7–8` | ~460 m–1.2 km |
| `13+` (neighborhood) | `9–10` | ~65–175 m |

Keep `resolution` bounded to the active viewport zoom so responses stay fast and within server transfer limits. When `aggregation.metadata.progressive?.status === "partial"`, lower the resolution or narrow the filter/extent.
