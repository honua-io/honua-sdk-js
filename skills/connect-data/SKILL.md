---
name: connect-data
description: Connect to Honua layers, OGC APIs, GeoParquet 2.0, PMTiles, and COG datasets with @honua/sdk using protocol-neutral filters, spatial queries, and atomic edits.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Connect Data with @honua/sdk

Use one client (`createHonua()`) and one protocol-neutral query shape (`HonuaQuery`)
across Honua services, OGC API Features, GeoParquet v1/v2, PMTiles, and COG.

## 1. Open any source (`open`, `layer`, `geoparquet`, `pmtiles`, `cog`)

```ts
import { createHonua, filter, isHonuaError } from "@honua/sdk";

export async function queryParcelsAndCloudNative(): Promise<void> {
  await using honua = createHonua({ baseUrl: "https://demo.honua.io" });

  // 1. Honua server layer with typed filter (compiled safely to SQL/CQL2)
  const parcels = honua.layer<{ tmk: string; zone: string; assessed_value: number }>("maui-parcels", 0);
  const result = await parcels.query({
    filter: filter.and(filter.eq("zone", "Residential"), filter.gte("assessed_value", 750_000)),
    fields: ["tmk", "zone", "assessed_value"],
    limit: 100,
  });

  // 2. Cloud-native GeoParquet v2.0 with bbox pushdown
  const parks = await honua.geoparquet("https://cdn.honua.io/places-v2.parquet");
  const nearby = await parks.query({
    bbox: [-156.7, 20.6, -156.0, 21.05],
    limit: 50,
  });

  // 3. Spatial intersection using GeoJSON geometry (never legacy wire envelopes)
  const subject = result.features[0];
  if (subject?.geometry) {
    const floodZones = honua.layer<{ zone_code: string }>("flood-zones", 0);
    const matches = await floodZones.query({
      intersects: subject.geometry,
      fields: ["zone_code"],
      includeGeometry: false,
    });
    const allZones = matches.features.map((f) => f.properties.zone_code);
    console.log(nearby.features.length, allZones);
  }
}
```

## 2. Atomic edits and 409 conflict receipt handling

```ts
import { createHonua, isHonuaError } from "@honua/sdk";
import type { Feature, Point } from "geojson";

export async function updateParcelStatus(feature: Feature<Point, { tmk: string; status: string }>): Promise<void> {
  await using honua = createHonua({ baseUrl: "https://demo.honua.io" });
  const parcels = honua.layer<{ tmk: string; status: string }>("maui-parcels", 0);

  try {
    // rollbackOnFailure defaults to true for atomic commits
    await parcels.applyEdits({ updates: [feature] }, { rollbackOnFailure: true });
  } catch (err) {
    if (isHonuaError(err)) {
      if (err.kind === "conflict") {
        console.warn("Edit conflict — reload latest version:", err.receipt);
        return;
      }
      if (err.kind === "capability") {
        console.warn("Source is read-only:", err.code);
        return;
      }
    }
    throw err;
  }
}
```

## 3. Safety, disposal, and error checklist

- **Dispose clients:** Always bind `createHonua()` with `await using` or call `await honua.dispose()` in `finally`.
- **Keep every spatial match:** Collect `matches.features.map(...)` rather than only `features[0]`.
- **Sanitize and inspect receipts:** Never build SQL strings with raw user input — use `filter.*` builders; log `err.receipt` (sensitive headers/tokens are auto-redacted) and handle `err.kind === "conflict"` / `"capability"` explicitly.
- **XSS safety:** Escape any rendered feature property with `escapeHtml()` from `@honua/sdk`.
