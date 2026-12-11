---
name: connect-data
description: Connect to Honua layers, local datasets, OGC APIs, GeoParquet 2.0, PMTiles, and COG with @honua/sdk using typed filters, exact geometry helper signatures, and atomic edits.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Connect Data with @honua/sdk

Use one client (`createHonua()`) across Honua REST layers (`/layers/{service}/{layer}[/query|/edits]`),
local in-memory FeatureCollections, OGC API Features, GeoParquet v1/v2, PMTiles, and COG. Use extensionless relative TS imports (`./data/parcels`).

## 1. Local datasets, custom `fetch`, & protocol-neutral queries

```ts
import { createHonua, filter } from "@honua/sdk";
import { bufferPoint, geodesicAreaSqMeters, geometryIntersects, haversineDistanceMeters, pointInPolygon } from "@honua/sdk/geometry";
import type { Feature, Polygon } from "geojson";

interface Parcel { [key: string]: unknown; tmk: string; zone: string; assessed_value: number; }

export async function screenLocalAndRemote(parcels: readonly Feature<Polygon, Parcel>[]): Promise<void> {
  const honua = createHonua({ baseUrl: "https://demo.honua.io" }); // pass `{ fetch }` for mock/custom transport
  try {
    // 1. Local in-memory source infers Parcel automatically from typed features:
    const local = await honua.open({ id: "parcels", features: parcels });
    const origin = [-156.45, 20.88] as const;
    const zoneRing = bufferPoint(origin, 500);
    const hits = await local.query({ intersects: zoneRing, filter: filter.gte("assessed_value", 500_000) });

    // 2. Subpath @honua/sdk/geometry helpers (exact signatures):
    const distM = haversineDistanceMeters(origin, [-156.44, 20.89] as const);
    const areaM2 = geodesicAreaSqMeters(zoneRing);
    const inside = pointInPolygon(origin, zoneRing.coordinates); // (point: readonly number[], rings: Position[][])
    const overlaps = hits.features.filter((f) => geometryIntersects(f.geometry, zoneRing));

    // 3. Remote Honua layer & cloud-native GeoParquet v2:
    const remote = honua.layer<Parcel>("maui-parcels", 0);
    const parks = await honua.geoparquet("https://cdn.honua.io/places-v2.parquet");
    const [r, p] = await Promise.all([remote.query({ limit: 50 }), parks.query({ bbox: [-156.7, 20.6, -156.0, 21.05] })]);
    console.log(distM, areaM2, inside, overlaps.length, r.features.length, p.features.length);
  } finally {
    await honua.dispose();
  }
}
```

## 2. Atomic edits & structured 409 conflict receipts

```ts
import { HonuaHttpError, createHonua, isHonuaError } from "@honua/sdk";
import type { HonuaFieldFailure } from "@honua/sdk";
import type { Feature, Point } from "geojson";

export async function saveParcelEdit(
  feature: Feature<Point, { tmk: string; status: string; version: number }>,
  customFetch?: typeof globalThis.fetch,
): Promise<{ ok: boolean; fieldErrors?: readonly HonuaFieldFailure[]; serverFeature?: unknown }> {
  const honua = createHonua({ baseUrl: "https://demo.honua.io", fetch: customFetch });
  const parcels = honua.layer<{ tmk: string; status: string; version: number }>("maui-parcels", 0);
  try {
    await parcels.applyEdits({ updates: [feature] }, { rollbackOnFailure: true });
    return { ok: true };
  } catch (err) {
    if (isHonuaError(err)) {
      // `err.receipt` is always defined; HTTP 409 JSON `{ code, requestId, fieldErrors, serverFeature }` is parsed automatically:
      if (err.kind === "conflict") {
        console.warn("Conflict", err.code, err.receipt.requestId, err.receipt.correlationId);
        return {
          ok: false,
          fieldErrors: err.receipt.fieldErrors,
          serverFeature: err.receipt.details?.serverFeature ?? (err instanceof HonuaHttpError ? err.body : undefined),
        };
      }
      if (err.kind === "capability") return { ok: false };
    }
    throw err;
  } finally {
    await honua.dispose();
  }
}
```

## 3. Subpath exports & safety checklist

- **Subpaths:** `@honua/sdk/geometry` (`bufferPoint(lngLat, radiusM)`, `buffer(geom, radiusM)`, `geometryIntersects(a, b)`, `pointInPolygon(lngLat, polygon.coordinates)`, `haversineDistanceMeters(a, b)`, `geodesicAreaSqMeters(geom)`, `computeGeometryBBox(geom)`, `reprojectPoint(lngLat, fromCrs, toCrs)`), `@honua/sdk/routing` (`createRouter`), `@honua/sdk/offline` (`createOfflineEditQueue`).
- **Dispose clients:** Use `try/finally` with `await honua.dispose()` (works everywhere) or `await using` when ESNext explicit resource management is enabled.
- **Keep every spatial match:** Collect `matches.features.map(...)` instead of only `features[0]`.
- **XSS & receipt safety:** Escape rendered properties with `escapeHtml()`; build filters with `filter.*` (never raw SQL); log `err.receipt` (credentials auto-redacted).
