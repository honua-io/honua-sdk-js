---
name: connect-data
description: Connect to Honua layers, local datasets, STAC v1.1 catalogs, OGC APIs, GeoParquet 2.0, routing/isochrones, geocoding, and offline edit queues with @honua/sdk.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Connect Data with @honua/sdk

Use one client (`createHonua()`) across Honua REST layers (`/layers/{service}/{layer}[/query|/edits]`), local FeatureCollections, STAC v1.1 `catalog.json`, OGC API Features, GeoParquet v1/v2, PMTiles, and COG. Use extensionless relative TS imports (`./data/parcels`).

## 1. Local datasets, STAC v1.1 discovery, GeoParquet & geometry

```ts
import { createHonua, escapeHtml, filter, parseGeoParquetMetadata } from "@honua/sdk";
import { bufferPoint, geodesicAreaSqMeters, geometryIntersects, haversineDistanceMeters, pointInPolygon } from "@honua/sdk/geometry";
import { convexHull, createSpatialEngine, spatialJoinLocal } from "@honua/sdk/spatial";
import type { Feature, Polygon } from "geojson";

interface Parcel { [key: string]: unknown; tmk: string; zone: string; assessed_value: number; }
interface RawGeoParquet { version: string; primary_column: string; columns: Record<string, { crs?: string }>; }

export async function screenDatasets(parcels: readonly Feature<Polygon, Parcel>[], rawMeta: RawGeoParquet): Promise<void> {
  const honua = createHonua({ baseUrl: "https://demo.honua.io" }); // pass `{ fetch }` for custom transport
  try {
    const local = await honua.open({ id: "parcels", features: parcels });
    const origin = [-156.45, 20.88] as const;
    const ring = bufferPoint(origin, 500);
    const hits = await local.query({ intersects: ring, filter: filter.and(filter.gte("assessed_value", 500_000), filter.in("zone", ["R-1", "AG"])) });
    const [distM, areaM2, inside] = [haversineDistanceMeters(origin, [-156.44, 20.89] as const), geodesicAreaSqMeters(ring), pointInPolygon(origin, ring.coordinates)];
    const overlaps = hits.features.filter((f) => geometryIntersects(f.geometry, ring));
    const [stac, parks, gpMeta] = [await honua.open("https://cdn.honua.io/stac/catalog.json"), await honua.geoparquet("https://cdn.honua.io/places-v2.parquet"), parseGeoParquetMetadata(rawMeta)];
    const [hull, joined, spatial] = [convexHull(parcels), spatialJoinLocal(hits.features, parcels, { aggregations: [{ field: "assessed_value", stat: "avg" }] }), createSpatialEngine()]; // pass `{ turf }` or `await loadTurfSpatialEngine()` for union/difference/voronoi
    const [s, p] = await Promise.all([stac.query({ limit: 25 }), parks.query({ bbox: [-156.7, 20.6, -156.0, 21.05] })]);
    console.log(escapeHtml(gpMeta.primaryColumn), distM, areaM2, inside, overlaps.length, hull?.type, joined.length, spatial.lineLengthMeters(ring), s.features.length, p.features.length);
  } finally { await honua.dispose(); }
}
```

## 2. Routing, isochrones, geocoding & offline edit queue

```ts
import { createHonua } from "@honua/sdk";
import { createGeocoder } from "@honua/sdk/geocoding";
import { createOfflineQueue } from "@honua/sdk/offline";
import { isochrone, route } from "@honua/sdk/routing";
import type { Feature, Point } from "geojson";

export async function planFieldWork(draft: Feature<Point, { siteId: string; notes: string }>): Promise<void> {
  const origin = [-156.45, 20.88] as const;
  const catchments = isochrone({ origin, minutes: [5, 10, 15], mode: "drive" });
  const mins = catchments.features.map((f) => f.properties.minutes); // props: { minutes, mode, speedKmh, radiusMeters, areaSqKm }
  const { geometry, distanceMeters, durationSeconds } = await route([origin, [-156.42, 20.91]], { mode: "drive" });
  const places = await createGeocoder({ baseUrl: "https://demo.honua.io" }).forward("Wailuku", { limit: 3 });
  const honua = createHonua({ baseUrl: "https://demo.honua.io" });
  const queue = createOfflineQueue({ storageKey: "honua:field-queue" }); // localStorage + in-memory fallback
  queue.enqueue("inspections", { adds: [draft] });
  const pending = queue.pending(); // readonly QueuedEditBatch[]: { id, sourceId, edits, createdAt }
  try {
    if (pending.length > 0) await queue.flush(() => honua.layer("field", 0));
    console.log(mins, geometry.type, distanceMeters, durationSeconds, pending[0]?.id, places.length);
  } finally { await honua.dispose(); }
}
```

## 3. Atomic edits, 409 conflicts & capability errors

```ts
import { HonuaCapabilityNotSupportedError, HonuaHttpError, createHonua, isHonuaError } from "@honua/sdk";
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
    if (err instanceof HonuaCapabilityNotSupportedError) return { ok: false };
    if (isHonuaError(err) && err.kind === "conflict") {
      return { ok: false, fieldErrors: err.receipt.fieldErrors, serverFeature: err.receipt.details?.serverFeature ?? (err instanceof HonuaHttpError ? err.body : undefined) };
    }
    throw err;
  } finally { await honua.dispose(); }
}
```

## 4. Subpath exports & safety checklist

- **Core & analytics subpaths:** `@honua/sdk/geometry`, `@honua/sdk/spatial` (zero-dep `lineLengthMeters`, `convexHull`, `simplifyGeometry`, `nearestPoint`, `pointsWithinPolygon`, `spatialJoinLocal` + pluggable `createSpatialEngine({ turf })` / `loadTurfSpatialEngine()` with optional `@turf/turf` or modular `@turf/*` kits), `@honua/sdk/routing` (`route`, `isochrone`), `@honua/sdk/geocoding`, `@honua/sdk/offline` (`createOfflineQueue`, `createReplica`, `syncReplica`, `unregisterReplica`, `createReplicaStore`), `@honua/sdk/analytics` (`clusterCollection`, `spatialJoin`, `bufferCollection`, `aggregateCollection`), `@honua/sdk/cog` (`computeRasterStats`), `@honua/sdk/nl` (`translateNaturalLanguageQuery`, `applyNaturalLanguageResult`).
- **Cloud-native & GPU layers:** `@honua/sdk/cloud-native` (`openStaticCatalog(url, { includeDocs: true })`, `openHonuaExport(client, exportId)`, `resolveLayerBundle(assets)`, `openLayerBundle(itemOrBundle, client?)`, `openFlatGeobufSource(url)`, `inspectCopcHeader(url)`), `@honua/sdk/cog` (`computeRasterStats(values, { nodata, bins })`), `@honua/sdk/zarr` (`openZarrStore(url)`, `readZarrChunk`), `@honua/sdk/deck` (pass `{ Overlay: MapboxOverlay, layers: { ArcLayer, TripsLayer, H3HexagonLayer, PolygonLayer } }` into `createDeckOverlay` / `bindDeckToContext` so Vite resolves app-local peers cleanly), `@honua/sdk/coverages`, `@honua/sdk/odata`, `@honua/sdk/grpc-web`.
- **Dispose, XSS & errors:** Always `await honua.dispose()` (or `await using`); inspect `HonuaCapabilityNotSupportedError` and `err.receipt`; build filters with `filter.*` and import `escapeHtml` from **`@honua/sdk`** (NOT `@honua/ui`).
