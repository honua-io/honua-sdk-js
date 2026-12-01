---
type: guide
title: "Fluent Spatial Analytics and Raster Geoprocessing"
description: "Run the top-12 server-side spatial analytics and raster/surface processes and chain multi-step workflows on HonuaOgcProcesses."
resource: "https://www.npmjs.com/package/@honua/sdk-js"
---
# Fluent Spatial Analytics and Raster Geoprocessing

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](native-data-paths.md). See [Geoprocessing with OGC API Processes](geoprocessing.md) for low-level `IJobRun` execution, discovery, and cancellation semantics.

`client.ogcProcesses()` exposes typed fluent helpers for Honua Server's 12 built-in spatial analytics and raster/surface processes, plus an immutable `chain()` builder for multi-step pipelines with optional persistence into a managed layer.

## Built-in top-12 catalog

| Method | Process ID | Category |
| --- | --- | --- |
| `spatialJoin(input, join, options?)` | `analytics.spatial-join-managed` | Vector analytics |
| `summarize(input, options?)` | `statistics.summarize` | Vector analytics |
| `near(input, near, options?)` | `proximity.near` | Vector analytics |
| `cluster(input, options?)` | `analytics.cluster-managed` | Vector analytics |
| `density(input, options)` | `analytics.density-managed` | Vector analytics |
| `hotspot(input, options)` | `analytics.hotspot-managed` | Vector analytics |
| `zonalStatistics(source, zones, options?)` | `raster.zonal-statistics` | Raster analytics |
| `mapAlgebra(sources, expression, options?)` | `raster.map-algebra` | Raster analytics |
| `spectralIndex(index, bands, options?)` | `raster.spectral-index` | Raster analytics |
| `viewshed(source, observer, options?)` | `surface.viewshed` | Surface analysis |
| `slope(source, options?)` | `surface.slope` | Surface analysis |
| `contour(source, interval, options?)` | `surface.contour` | Surface analysis |

## Run vector spatial analytics

Pass either a `LayerReference` (server-side managed layer) or an inline GeoJSON `FeatureCollection`.

```ts doc-test=compile
import { HonuaClient, LayerReference } from "@honua/sdk-js/honua";

const client = new HonuaClient({ baseUrl: "https://honua.example.com" });
const processes = client.ogcProcesses({ pollBudget: { deadlineMs: 60_000 } });

const parcels = LayerReference.fromCatalogLayer(1);
const zones = LayerReference.fromCatalogLayer(2);

const joined = await processes.spatialJoin(parcels, zones, {
  predicate: "intersects",
  statistics: "sum:assessed_value",
});

const clusters = await processes.cluster(parcels, {
  algorithm: "dbscan",
  eps: 250,
  minPoints: 5,
});

const hotspots = await processes.hotspot(parcels, {
  field: "assessed_value",
  distanceBand: 500,
});

console.log(joined, clusters, hotspots);
```

## Run raster and surface processes

Raster and surface tools accept a raster source name, `{ source }`, `{ layerId }`, or `{ rasterId }`.

```ts doc-test=compile
import { HonuaClient } from "@honua/sdk-js/honua";

const client = new HonuaClient({ baseUrl: "https://honua.example.com" });
const processes = client.ogcProcesses({ pollBudget: { deadlineMs: 120_000 } });

const ndvi = await processes.spectralIndex("NDVI", {
  red: "sentinel2_b04",
  nir: "sentinel2_b08",
});

const slopeResult = await processes.slope("dem_oahu_10m", {
  units: "degrees",
  zFactor: 1,
});

const contours = await processes.contour("dem_oahu_10m", 25, { base: 0 });

const viewshed = await processes.viewshed("dem_oahu_10m", {
  observerX: -157.82,
  observerY: 21.31,
  observerHeight: 15,
  maxDistance: 5_000,
});

console.log(ndvi, slopeResult, contours, viewshed);
```

## Chain multi-step pipelines

Use `processes.chain()` to compose immutable vector pipelines (`buffer`, `clip`, `dissolve`, `spatialJoin`, `summarize`, `near`, `cluster`, `density`, `hotspot`) and optionally commit the final output to a destination layer with `persist()`.

```ts doc-test=compile
import { HonuaClient, LayerDestination, LayerReference } from "@honua/sdk-js/honua";

const client = new HonuaClient({ baseUrl: "https://honua.example.com" });
const processes = client.ogcProcesses({ pollBudget: { deadlineMs: 120_000 } });

const pipeline = processes
  .chain(LayerReference.fromCatalogLayer(3))
  .buffer(150)
  .density({ cellSize: 100, mode: "hex" })
  .persist(
    new LayerDestination({
      layer: "hydrant_coverage_hex",
      targetSrid: 4326,
      loadMode: "replace",
    }),
  );

const outcome = await pipeline.run();
console.log(outcome.jobIds, outcome.sinkReceipt);
```
