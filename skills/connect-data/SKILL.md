---
name: connect-data
description: Connect to Honua REST, GeoServices REST, OGC API / WFS-T 2.0, STAC v1.1, GeoParquet 2.0 (Range bbox pruning), COG, routing, geocoding, and offline queues with @honua/sdk.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Connect Data with @honua/sdk

Use one client (`createHonua()`) across Honua REST (`/layers/{service}/{layer}[/query|/edits]`), GeoServices REST (`/featureserver/{layer}` or `protocol: "geoservices"` — query + form-encoded `applyEdits`), OGC API Features & WFS 2.0 / lazy WFS-T 2.0 XML (`protocol: "wfs"`), local FeatureCollections, STAC v1.1 `catalog.json`, GeoParquet v1/v2 (automatic HTTP `Range` row-group bbox pruning), PMTiles, and COG. Use extensionless relative TS imports (`./data/parcels`).

## 1. Local, GeoServices REST, WFS 2.0, STAC, GeoParquet & COG

```ts
import { createHonua, escapeHtml, filter, parseGeoParquetMetadata } from "@honua/sdk";
import { computeRasterStats, registerCogProtocol } from "@honua/sdk/cog";
import type { MapLibreProtocolHost } from "@honua/sdk/cog";
import { bufferPoint, geodesicAreaSqMeters, geometryIntersects, haversineDistanceMeters, pointInPolygon } from "@honua/sdk/geometry";
import { convexHull, createSpatialEngine, spatialJoinLocal } from "@honua/sdk/spatial";
import type { Feature, Polygon } from "geojson";

interface Parcel { [key: string]: unknown; tmk: string; zone: string; assessed_value: number; }
interface RawGeoParquet { version: string; primary_column: string; columns: Record<string, { crs?: string }>; }

export async function screenDatasets(parcels: readonly Feature<Polygon, Parcel>[], rawMeta: RawGeoParquet, maplibregl?: MapLibreProtocolHost): Promise<void> {
  const honua = createHonua({ baseUrl: "https://demo.honua.io" }); // pass `{ fetch }` for custom transport
  const stopCog = maplibregl ? await registerCogProtocol(maplibregl, { colormap: "viridis" }) : undefined;
  try {
    const local = await honua.open({ id: "parcels", features: parcels });
    const origin = [-156.45, 20.88] as const; const ring = bufferPoint(origin, 500);
    const hits = await local.query({ intersects: ring, filter: filter.and(filter.gte("assessed_value", 500_000), filter.in("zone", ["R-1", "AG"])) });
    const [distM, areaM2, inside] = [haversineDistanceMeters(origin, [-156.44, 20.89] as const), geodesicAreaSqMeters(ring), pointInPolygon(origin, ring.coordinates)];
    const overlaps = hits.features.filter((f) => geometryIntersects(f.geometry, ring));
    const [stac, parks, gs, wfs] = await Promise.all([
      honua.open("https://cdn.honua.io/stac/catalog.json"),
      honua.geoparquet("https://cdn.honua.io/places-v2.parquet"), // Range-prunes row groups by bbox
      honua.open("https://gis.example.org/rest/services/parcels/featureserver/0", { protocol: "geoservices" }),
      honua.open("https://gis.example.org/wfs?typeNames=topp:parcels", { protocol: "wfs" }),
    ]);
    const [gpMeta, stats, hull, joined, spatial] = [parseGeoParquetMetadata(rawMeta), computeRasterStats(new Float32Array([12, 48, 95, -9999]), { nodata: -9999, bins: 8 }), convexHull(parcels), spatialJoinLocal(hits.features, parcels, { aggregations: [{ field: "assessed_value", stat: "avg" }] }), createSpatialEngine()];
    const [s, p, g, w] = await Promise.all([stac.query({ limit: 25 }), parks.query({ bbox: [-156.7, 20.6, -156.0, 21.05] }), gs.query({ limit: 50 }), wfs.query({ limit: 50 })]);
    console.log(escapeHtml(gpMeta.primaryColumn), stats.mean, distM, areaM2, inside, overlaps.length, hull?.type, joined.length, spatial.lineLengthMeters(ring), s.features.length, p.features.length, g.features.length, w.features.length);
  } finally { stopCog?.(); await honua.dispose(); }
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
  const mins = catchments.features.map((f) => f.properties.minutes); // { minutes, mode, speedKmh, radiusMeters, areaSqKm }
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

## 3. Atomic edits (Honua, GeoServices REST, WFS-T 2.0), 409 conflicts & capability errors
```ts
import { HonuaCapabilityNotSupportedError, HonuaHttpError, createHonua, isHonuaError } from "@honua/sdk";
import type { HonuaFieldFailure } from "@honua/sdk";
import type { Feature, Point } from "geojson";

export async function saveParcelEdit(feature: Feature<Point, { tmk: string; status: string; version: number }>, customFetch?: typeof globalThis.fetch): Promise<{ ok: boolean; fieldErrors?: readonly HonuaFieldFailure[]; serverFeature?: unknown }> {
  const honua = createHonua({ baseUrl: "https://demo.honua.io", fetch: customFetch });
  const parcels = honua.layer<{ tmk: string; status: string; version: number }>("maui-parcels", 0); // same applyEdits() works on GeoServices REST (form-encoded) & WFS 2.0 (lazy WFS-T XML)
  try { await parcels.applyEdits({ updates: [feature] }, { rollbackOnFailure: true }); return { ok: true }; }
  catch (err) {
    if (err instanceof HonuaCapabilityNotSupportedError) return { ok: false };
    if (isHonuaError(err) && err.kind === "conflict") return { ok: false, fieldErrors: err.receipt.fieldErrors, serverFeature: err.receipt.details?.serverFeature ?? (err instanceof HonuaHttpError ? err.body : undefined) };
    throw err;
  } finally { await honua.dispose(); }
}
```

## 4. Subpath exports & safety checklist

- **Protocols & analytics:** GeoServices REST (`protocol: "geoservices"` — query + form-encoded `applyEdits`) and OGC WFS 2.0 / lazy WFS-T 2.0 XML (`protocol: "wfs"`) work natively through `honua.open()`; `honua.geoparquet(url)` automatically uses HTTP `Range` row-group bbox pruning. Subpaths: `@honua/sdk/geometry`, `@honua/sdk/spatial` (`createSpatialEngine({ turf })` / `loadTurfSpatialEngine()`), `@honua/sdk/routing`, `@honua/sdk/geocoding`, `@honua/sdk/offline`, `@honua/sdk/analytics`, `@honua/sdk/nl`.
- **Cloud-native & GPU:** `@honua/sdk/cloud-native` (`openStaticCatalog`, `openHonuaExport`, `resolveLayerBundle`, `openLayerBundle`, `openFlatGeobufSource`, `inspectCopcHeader`), `@honua/sdk/cog` (`registerCogProtocol`, `renderRasterToRgba`, `computeRasterStats` — `honua.mount()` auto-registers `cog://` for `.tif`), `@honua/sdk/zarr`, `@honua/sdk/deck`, `@honua/sdk/coverages`, `@honua/sdk/odata`, `@honua/sdk/grpc-web`.
- **Dispose, XSS & errors:** Always `await honua.dispose()` (or `await using`); inspect `HonuaCapabilityNotSupportedError` and `err.receipt`; build filters with `filter.*` and import `escapeHtml` from `@honua/sdk` or `@honua/ui`.
