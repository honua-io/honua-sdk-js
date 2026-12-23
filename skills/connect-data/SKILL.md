---
name: connect-data
description: Connect to GeoServices REST, OGC API / WFS-T 2.0, STAC v1.1, GeoParquet 2.0 (Range bbox pruning), DuckDB-WASM virtual tables, server aggregation pushdown, COG, travel areas, geocoding, and offline queues with @honua/sdk.
status: verified-offline
sdk: "@honua/sdk@1.0.0-alpha.0"
---

# Connect Data with @honua/sdk

Use one client (`createHonua()`) across GeoServices REST (`/featureserver/{layer}` or `protocol: "geoservices"` — query + form-encoded `applyEdits`), OGC API Features & WFS 2.0 / lazy WFS-T 2.0 XML (`protocol: "wfs"`), local FeatureCollections, STAC v1.1 `catalog.json`, GeoParquet v1/v2 (HTTP `Range` row-group bbox pruning), DuckDB-WASM virtual tables (`@honua/sdk/duckdb`), PMTiles, and COG. Use extensionless relative TS imports (`./data/parcels`).

## 1. Local, GeoServices REST, WFS 2.0, STAC, GeoParquet & COG
```ts
import { createHonua, escapeHtml, filter, parseGeoParquetMetadata } from "@honua/sdk";
import { computeRasterStats, registerCogProtocol, type MapLibreProtocolHost } from "@honua/sdk/cog";
import { bufferPoint, geodesicAreaSqMeters, geometryIntersects, hasGeometry, haversineDistanceMeters, pointInPolygon } from "@honua/sdk/geometry";
import { convexHull, createSpatialEngine, spatialJoinLocal } from "@honua/sdk/spatial";
import type { Feature, Polygon } from "geojson";
interface Parcel { [key: string]: unknown; tmk: string; zone: string; assessed_value: number; }
interface RawGeoParquet { version: string; primary_column: string; columns: Record<string, { crs?: string }>; }
export async function screenDatasets(parcels: readonly Feature<Polygon, Parcel>[], rawMeta: RawGeoParquet, maplibregl?: MapLibreProtocolHost): Promise<void> {
  const honua = createHonua({ baseUrl: "https://demo.honua.io" }); // `apiKey`, `token` and `headers` go only to the `baseUrl` origin; for another host pass `headers` to `open()`
  const stopCog = maplibregl ? await registerCogProtocol(honua, maplibregl, { colormap: "viridis" }) : undefined;
  try {
    const local = await honua.open({ id: "parcels", features: parcels });
    const origin = [-156.45, 20.88] as const; const ring = bufferPoint(origin, 500);
    const hits = await local.query({ intersects: ring, filter: filter.and(filter.gte("assessed_value", 500_000), filter.in("zone", ["R-1", "AG"])) });
    const [distM, areaM2, inside] = [haversineDistanceMeters(origin, [-156.44, 20.89] as const), geodesicAreaSqMeters(ring), pointInPolygon(origin, ring.coordinates)];
    const overlaps = hits.features.filter((f) => geometryIntersects(f.geometry, ring));
    const [stac, parks, gs, wfs] = await Promise.all([honua.open("https://cdn.honua.io/stac/catalog.json"), honua.geoparquet("https://cdn.honua.io/places-v2.parquet"), honua.open("https://gis.example.org/rest/services/parcels/featureserver/0", { protocol: "geoservices" }), honua.open("https://gis.example.org/wfs?typeNames=topp:parcels", { protocol: "wfs" })]);
    const [gpMeta, stats, hull, joined, spatial] = [parseGeoParquetMetadata(rawMeta), computeRasterStats(new Float32Array([12, 48, 95, -9999]), { nodata: -9999, bins: 8 }), convexHull(parcels), spatialJoinLocal(hits.features.filter(hasGeometry), parcels, { aggregations: [{ field: "assessed_value", stat: "avg" }] }), createSpatialEngine()];
    const [s, p, g, w] = await Promise.all([stac.query({ limit: 25 }), parks.query({ bbox: [-156.7, 20.6, -156.0, 21.05] }), gs.query({ limit: 50 }), wfs.query({ limit: 50 })]);
    console.log(escapeHtml(gpMeta.primaryColumn), stats.mean, distM, areaM2, inside, overlaps.length, hull?.type, joined.length, spatial.lineLengthMeters(ring), s.features.length, p.features.length, g.features.length, w.features.length);
  } finally { stopCog?.(); await honua.dispose(); }
}
```

## 2. Scale pushdown: `createSourceAggregationProvider` & DuckDB-WASM virtual tables
```ts
import { createHonua, filter } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { createDuckDbAggregationProvider, createDuckDbVirtualTable, type DuckDbConnectionLike } from "@honua/sdk/duckdb";
export async function runScalePushdown(conn: DuckDbConnectionLike): Promise<void> {
  const honua = createHonua({ baseUrl: "https://demo.honua.io" }); const gs = await honua.open("https://gis.example.org/rest/services/parcels/featureserver/0", { protocol: "geoservices" });
  const serverAgg = createSourceAggregationProvider(gs); // turnkey server count, GeoServices outStatistics & queryPage pushdown
  const duckView = createDuckDbVirtualTable({ connection: conn, tableName: "parcels", url: "https://cdn.honua.io/parcels.parquet", lngField: "lng", latField: "lat" });
  const existingAgg = createDuckDbAggregationProvider({ connection: conn, tableName: "parcels_existing" });
  try {
    await duckView.register(); // virtual view over GeoParquet/CSV/GeoJSON with safe SQL pushdown for all widgets + queryPage
    const [groups, page, total, existingPage] = await Promise.all([serverAgg.aggregate({ kind: "groupBy", field: "zone", stat: "avg", valueField: "assessed_value" }), serverAgg.queryPage({ offset: 0, limit: 50, sortBy: "assessed_value", sortDir: "desc" }), duckView.provider.aggregate({ kind: "sum", field: "assessed_value", filter: filter.eq("zone", "R-1") }), existingAgg.queryPage({ offset: 0, limit: 50, sortBy: "assessed_value", sortDir: "desc" })]);
    console.log(groups?.groups?.length, page.totalCount, total?.value, existingPage.totalCount);
  } finally { await duckView.dispose(); await honua.dispose(); }
}
```

## 3. Travel areas, geocoding & offline edit queue
```ts
import { createHonua } from "@honua/sdk";
import { createGeocoder } from "@honua/sdk/geocoding";
import { createOfflineQueue } from "@honua/sdk/offline";
import { createRouter } from "@honua/sdk/routing";
import type { Feature, Point } from "geojson";
export async function planFieldWork(draft: Feature<Point, { siteId: string; notes: string }>): Promise<void> {
  const honua = createHonua({ baseUrl: "https://demo.honua.io" }); // every helper takes this client and shares its sign-in, timeout and errors
  // Travel areas come from the server; without a road network the call rejects with HonuaCapabilityNotSupportedError. Never draw a substitute. There is no point-to-point routing.
  const { areas } = await createRouter(honua).travelAreas({ origin: [-156.45, 20.88], minutes: [5, 10] });
  const geocoder = createGeocoder(honua); // also suggest() while typing and batch() for a list
  const places = await geocoder.forward("Wailuku", { limit: 3 }); const here = await geocoder.reverse([-156.45, 20.88]);
  const queue = createOfflineQueue({ storageKey: "honua:field-queue" }); // localStorage; full or blocked storage throws HonuaOfflineStorageError; { storage: null } = memory only
  queue.enqueue("inspections", { adds: [draft] }); const pending = queue.pending();
  try { if (pending.length > 0) await queue.flush(() => honua.layer("field", 0)); console.log(areas[0]?.geometry?.type, pending[0]?.id, places.length, here?.label); }
  finally { await honua.dispose(); }
}
```

## 4. Atomic edits (GeoServices REST, WFS-T 2.0), 409 conflicts & capability errors
```ts
import { HonuaCapabilityNotSupportedError, HonuaHttpError, createHonua, isHonuaError, type HonuaFieldFailure } from "@honua/sdk";
import type { Feature, Point } from "geojson";
export async function saveParcelEdit(feature: Feature<Point, { tmk: string; status: string; version: number }>, customFetch?: typeof globalThis.fetch): Promise<{ ok: boolean; fieldErrors?: readonly HonuaFieldFailure[]; serverFeature?: unknown }> {
  const honua = createHonua({ baseUrl: "https://demo.honua.io", fetch: customFetch });
  const parcels = honua.layer<{ tmk: string; status: string; version: number }>("maui-parcels", 0); // same applyEdits() works on GeoServices REST & WFS 2.0 (WFS-T XML)
  try { await parcels.applyEdits({ updates: [feature] }, { rollbackOnFailure: true }); return { ok: true }; }
  catch (err) {
    if (err instanceof HonuaCapabilityNotSupportedError) return { ok: false };
    if (isHonuaError(err) && err.kind === "conflict") return { ok: false, fieldErrors: err.receipt.fieldErrors, serverFeature: err.receipt.details?.serverFeature ?? (err instanceof HonuaHttpError ? err.body : undefined) };
    throw err;
  } finally { await honua.dispose(); }
}
```

## 5. Subpath exports & safety checklist

- **Protocols, scale & analytics:** GeoServices REST (`protocol: "geoservices"`) and WFS 2.0 / WFS-T (`protocol: "wfs"`) work via `honua.open()`; `honua.geoparquet(url)` Range-prunes row groups by bbox. Attach `createSourceAggregationProvider(source)` (`@honua/sdk/analytics`) or `createDuckDbVirtualTable()` / `createDuckDbAggregationProvider()` (`@honua/sdk/duckdb`) to `ExplorationContext.setAggregationProvider()` with `<honua-feature-table virtual row-height="34">` for 100k+ row scroll windowing + `queryPage()` pushdown. Subpaths: `@honua/sdk/geometry`, `@honua/sdk/spatial`, `@honua/sdk/routing`, `@honua/sdk/geocoding`, `@honua/sdk/offline`, `@honua/sdk/analytics`, `@honua/sdk/duckdb`, `@honua/sdk/nl`.
- **Cloud-native & GPU:** `@honua/sdk/cloud-native` (`openStaticCatalog`, `openHonuaExport`, `resolveLayerBundle`, `openLayerBundle`, `openFlatGeobufSource`, `inspectCopcHeader`), `@honua/sdk/cog` (`registerCogProtocol`, `renderRasterToRgba`, `computeRasterStats`), `@honua/sdk/zarr`, `@honua/sdk/deck`, `@honua/sdk/coverages`, `@honua/sdk/odata`, `@honua/sdk/grpc-web`.
- **Dispose, XSS & errors:** Always `await honua.dispose()` and `await duckView.dispose()` (or `await using`); inspect `HonuaCapabilityNotSupportedError` and `err.receipt`; build filters with `filter.*` and import `escapeHtml` from `@honua/sdk` or `@honua/ui`.
