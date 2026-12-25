import type { Feature, Geometry } from "geojson";
import { expect, it, vi } from "vitest";
import { createHonua, filter } from "../src/index.js";

const GS_URL = "https://services.example.org/rest/services/Maui/FeatureServer/0";

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function captureUrls(payload: unknown = { type: "FeatureCollection", features: [] }) {
  const urls: URL[] = [];
  const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
    urls.push(new URL(String(input)));
    return jsonResponse(payload);
  });
  return { urls, mockFetch };
}

it("emits default FeatureServer query params for empty queries", async () => {
  const { urls, mockFetch } = captureUrls();
  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const layer = await honua.open(GS_URL);

  const defRes = await layer.query();
  expect(defRes.receipt.pushdown).toEqual([]);
  expect(urls[0].pathname).toBe("/rest/services/Maui/FeatureServer/0/query");
  expect(urls[0].searchParams.get("where")).toBe("1=1");
  expect(urls[0].searchParams.get("outFields")).toBe("*");
  expect(urls[0].searchParams.get("outSR")).toBe("4326");
  expect(urls[0].searchParams.get("f")).toBe("geojson");
  expect(urls[0].searchParams.get("geometry")).toBeNull();
});

it("emits standard FeatureServer query params for filters, bbox, time, orderBy, and pagination", async () => {
  const { urls, mockFetch } = captureUrls();
  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const layer = await honua.open(GS_URL);
  const t0 = new Date("2025-01-01T00:00:00.000Z");
  const t1 = "2025-02-01T00:00:00.000Z";

  const fullRes = await layer.query({
    filter: filter.eq("zone", "R-1"),
    fields: ["OBJECTID", "tmk"],
    bbox: [-156.7, 20.6, -156.2, 21.0],
    time: [t0, t1],
    orderBy: [{ field: "assessed_value", dir: "desc" }, { field: "tmk" }],
    limit: 25,
    offset: 50,
    includeGeometry: false,
  });

  expect(fullRes.receipt.pushdown).toEqual(
    expect.arrayContaining(["filter", "fields", "bbox", "time", "orderBy", "limit", "offset"]),
  );
  const sp = urls[0].searchParams;
  expect(sp.get("where")).toBe(`"zone" = 'R-1'`);
  expect(sp.get("outFields")).toBe("OBJECTID,tmk");
  expect(sp.get("resultRecordCount")).toBe("25");
  expect(sp.get("resultOffset")).toBe("50");
  expect(JSON.parse(sp.get("geometry") ?? "{}")).toEqual({ xmin: -156.7, ymin: 20.6, xmax: -156.2, ymax: 21.0 });
  expect(sp.get("geometryType")).toBe("esriGeometryEnvelope");
  expect(sp.get("inSR")).toBe("4326");
  expect(sp.get("outSR")).toBe("4326");
  expect(sp.get("spatialRel")).toBe("esriSpatialRelIntersects");
  expect(sp.get("returnGeometry")).toBe("false");
  expect(sp.get("time")).toBe(`${t0.getTime()},${Date.parse(t1)}`);
  expect(sp.get("orderByFields")).toBe("assessed_value DESC,tmk ASC");
  expect(sp.get("f")).toBe("geojson");
});

const INTERSECT_CASES: ReadonlyArray<{ geom: Geometry; expectedType: string; expectedShape: Record<string, unknown> }> =
  [
    {
      geom: { type: "Point", coordinates: [-156.4, 20.8] },
      expectedType: "esriGeometryPoint",
      expectedShape: { x: -156.4, y: 20.8, spatialReference: { wkid: 4326 } },
    },
    {
      geom: {
        type: "LineString",
        coordinates: [
          [-156.5, 20.8],
          [-156.4, 20.9],
        ],
      },
      expectedType: "esriGeometryPolyline",
      expectedShape: {
        paths: [
          [
            [-156.5, 20.8],
            [-156.4, 20.9],
          ],
        ],
        spatialReference: { wkid: 4326 },
      },
    },
    {
      geom: {
        type: "Polygon",
        coordinates: [
          [
            [-156.5, 20.7],
            [-156.3, 20.7],
            [-156.3, 20.9],
            [-156.5, 20.9],
            [-156.5, 20.7],
          ],
        ],
      },
      expectedType: "esriGeometryPolygon",
      expectedShape: {
        rings: [
          [
            [-156.5, 20.7],
            [-156.3, 20.7],
            [-156.3, 20.9],
            [-156.5, 20.9],
            [-156.5, 20.7],
          ],
        ],
        spatialReference: { wkid: 4326 },
      },
    },
  ];

it("serializes Point, LineString, and Polygon intersects geometries to FeatureServer geometryType", async () => {
  const { urls, mockFetch } = captureUrls();
  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const layer = await honua.open(GS_URL);

  for (const [idx, item] of INTERSECT_CASES.entries()) {
    await layer.query({ intersects: item.geom });
    const sp = urls[idx].searchParams;
    expect(sp.get("geometryType")).toBe(item.expectedType);
    expect(JSON.parse(sp.get("geometry") ?? "{}")).toEqual(item.expectedShape);
    expect(sp.get("inSR")).toBe("4326");
    expect(sp.get("spatialRel")).toBe("esriSpatialRelIntersects");
  }
});

const GS_FALLBACK_PAYLOAD = {
  objectIdFieldName: "OBJECTID",
  exceededTransferLimit: true,
  features: [
    { attributes: { OBJECTID: 10, name: "Point A" }, geometry: { x: -156.4, y: 20.8 } },
    {
      attributes: { OBJECTID: 11, name: "Line B" },
      geometry: {
        paths: [
          [
            [-156.5, 20.8],
            [-156.4, 20.9],
          ],
        ],
      },
    },
    {
      attributes: { OBJECTID: 12, name: "Poly C" },
      geometry: {
        rings: [
          [
            [-156.5, 20.7],
            [-156.3, 20.7],
            [-156.3, 20.9],
            [-156.5, 20.7],
          ],
        ],
      },
    },
  ],
};

it("falls back to parsing FeatureServer JSON responses when server ignores f=geojson", async () => {
  const mockFetch = vi.fn(async () => jsonResponse(GS_FALLBACK_PAYLOAD));
  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const layer = await honua.open(GS_URL);
  const res = await layer.query();

  expect(res.truncated).toBe(true);
  expect(res.features).toHaveLength(3);
  expect(res.features[0]).toEqual({
    type: "Feature",
    id: 10,
    geometry: { type: "Point", coordinates: [-156.4, 20.8] },
    properties: { OBJECTID: 10, name: "Point A" },
  });
  expect(res.features[1].geometry).toEqual({
    type: "LineString",
    coordinates: [
      [-156.5, 20.8],
      [-156.4, 20.9],
    ],
  });
  expect(res.features[2].geometry).toEqual({
    type: "Polygon",
    coordinates: [
      [
        [-156.5, 20.7],
        [-156.3, 20.7],
        [-156.3, 20.9],
        [-156.5, 20.7],
      ],
    ],
  });
});

function createGsEditMocks() {
  const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
  let idx = 0;
  const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== "POST") return jsonResponse({ objectIdField: "OBJECTID" });
    calls.push({
      url: String(input),
      headers: (init?.headers as Record<string, string>) ?? {},
      body: String(init?.body ?? ""),
    });
    idx += 1;
    return idx === 1
      ? jsonResponse({
          addResults: [{ objectId: 101, success: true }],
          updateResults: [{ objectId: 5, success: true }],
          deleteResults: [
            { objectId: 9, success: false, error: { code: 1019, description: "Row locked" } },
            { objectId: 10, success: true },
          ],
        })
      : jsonResponse({ committed: true, adds: [{ id: 201, success: true }], updates: [], deletes: [] });
  });
  return { calls, mockFetch };
}

const GS_EDIT_RING = [
  [-156.5, 20.7],
  [-156.3, 20.7],
  [-156.3, 20.9],
  [-156.5, 20.7],
];
const GS_ADD_FEAT: Feature = {
  type: "Feature",
  geometry: { type: "Point", coordinates: [-156.4, 20.8] },
  properties: { name: "New Parcel" },
};
const GS_UPDATE_FEAT: Feature = {
  type: "Feature",
  id: 5,
  geometry: { type: "Polygon", coordinates: [GS_EDIT_RING] },
  properties: { name: "Updated Parcel" },
};

it("sends form-urlencoded applyEdits with GeoServices JSON features and parses FeatureServer and Honua responses", async () => {
  const { calls, mockFetch } = createGsEditMocks();
  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const layer = await honua.open(GS_URL, { objectIdField: "OBJECTID" });

  const res1 = await layer.applyEdits({ adds: [GS_ADD_FEAT], updates: [GS_UPDATE_FEAT], deletes: [9, 10] });
  expect(calls[0].url).toBe(`${GS_URL}/applyEdits`);
  expect(calls[0].headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
  const form = new URLSearchParams(calls[0].body);
  expect(form.get("f")).toBe("json");
  expect(form.get("rollbackOnFailure")).toBe("true");
  expect(form.get("deletes")).toBe("9,10");
  expect(JSON.parse(form.get("adds") ?? "[]")).toEqual([
    { attributes: { name: "New Parcel" }, geometry: { x: -156.4, y: 20.8, spatialReference: { wkid: 4326 } } },
  ]);
  expect(JSON.parse(form.get("updates") ?? "[]")).toEqual([
    {
      attributes: { OBJECTID: 5, name: "Updated Parcel" },
      geometry: { rings: [GS_EDIT_RING], spatialReference: { wkid: 4326 } },
    },
  ]);
  expect(res1).toMatchObject({
    committed: false,
    adds: [{ id: 101, success: true }],
    updates: [{ id: 5, success: true }],
    deletes: [
      { id: 9, success: false, error: "Row locked" },
      { id: 10, success: true },
    ],
  });

  const res2 = await layer.applyEdits({ adds: [GS_ADD_FEAT] }, { rollbackOnFailure: false });
  expect(res2).toMatchObject({ committed: true, rollbackOnFailure: false, adds: [{ id: 201, success: true }] });
});

const GS_INSPECT_PAYLOAD = {
  name: "Maui Parcels",
  extent: { xmin: -156.7, ymin: 20.6, xmax: -156.2, ymax: 21.0 },
  fields: [
    { name: "OBJECTID", type: "esriFieldTypeOID", nullable: false },
    { name: "floors", type: "esriFieldTypeSmallInteger" },
    { name: "units", type: "esriFieldTypeInteger" },
    { name: "ratio", type: "esriFieldTypeSingle" },
    { name: "area", type: "esriFieldTypeDouble" },
    { name: "tmk", type: "esriFieldTypeString", alias: "Tax Map Key" },
    { name: "guid", type: "esriFieldTypeGUID" },
    { name: "globalid", type: "esriFieldTypeGlobalID" },
    { name: "updated_at", type: "esriFieldTypeDate" },
    { name: "thumb", type: "esriFieldTypeBlob" },
  ],
};

it("inspect() appends f=json preserving query params, maps GeoServices field types, and extracts extent bbox", async () => {
  const { urls, mockFetch } = captureUrls(GS_INSPECT_PAYLOAD);
  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const layer = await honua.open(`${GS_URL}?token=sec-123`);
  const meta = await layer.inspect();

  expect(urls[0].searchParams.get("f")).toBe("json");
  expect(urls[0].searchParams.get("token")).toBe("sec-123");
  expect(meta.name).toBe("Maui Parcels");
  expect(meta.bbox).toEqual([-156.7, 20.6, -156.2, 21.0]);
  expect(meta.fields.map((f) => [f.name, f.type])).toEqual([
    ["OBJECTID", "number"],
    ["floors", "number"],
    ["units", "number"],
    ["ratio", "number"],
    ["area", "number"],
    ["tmk", "string"],
    ["guid", "guid"],
    ["globalid", "guid"],
    ["updated_at", "date"],
    ["thumb", "unknown"],
  ]);
});

it("count() sends returnCountOnly=true&f=json and falls back cleanly to FeatureCollection when count is absent", async () => {
  const urls: URL[] = [];
  let call = 0;
  const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
    urls.push(new URL(String(input)));
    call += 1;
    if (call === 1) return jsonResponse({ count: 314 });
    return jsonResponse({
      type: "FeatureCollection",
      features: [
        { type: "Feature", id: 1, geometry: null, properties: {} },
        { type: "Feature", id: 2, geometry: null, properties: {} },
      ],
    });
  });

  await using honua = createHonua({ fetch: mockFetch as typeof fetch });
  const layer = await honua.open(GS_URL);

  expect(await layer.count({ where: "zone = 'R-1'" })).toBe(314);
  expect(urls[0].pathname).toBe("/rest/services/Maui/FeatureServer/0/query");
  expect(urls[0].searchParams.get("returnCountOnly")).toBe("true");
  expect(urls[0].searchParams.get("f")).toBe("json");
  expect(urls[0].searchParams.get("where")).toBe("(zone = 'R-1')");

  expect(await layer.count()).toBe(2);
  expect(urls[1].searchParams.get("returnCountOnly")).toBe("true");
  expect(urls[1].searchParams.get("f")).toBe("json");
});

it("inspect() converts Web Mercator GeoServices extents to WGS84 and preserves projected WKID CRS", async () => {
  const mercExtent = {
    xmin: -10018754.171394622,
    ymin: 0,
    xmax: 10018754.171394622,
    ymax: 5621521.486192066,
    spatialReference: { wkid: 102100, latestWkid: 3857 },
  };
  const { mockFetch: mercFetch } = captureUrls({ name: "Mercator Layer", extent: mercExtent, fields: [] });
  await using honuaMerc = createHonua({ fetch: mercFetch as typeof fetch });
  const mercMeta = await (await honuaMerc.open(GS_URL)).inspect();
  expect(mercMeta.crs).toBe("OGC:CRS84");
  expect(mercMeta.bbox?.[0]).toBeCloseTo(-90, 5);
  expect(mercMeta.bbox?.[1]).toBeCloseTo(0, 5);
  expect(mercMeta.bbox?.[2]).toBeCloseTo(90, 5);
  expect(mercMeta.bbox?.[3]).toBeCloseTo(45, 4);

  const utmExtent = {
    xmin: 740000,
    ymin: 2280000,
    xmax: 810000,
    ymax: 2330000,
    spatialReference: { wkid: 26904 },
  };
  const { mockFetch: utmFetch } = captureUrls({ name: "UTM Layer", extent: utmExtent, fields: [] });
  await using honuaUtm = createHonua({ fetch: utmFetch as typeof fetch });
  const utmMeta = await (await honuaUtm.open(GS_URL)).inspect();
  expect(utmMeta.crs).toBe("EPSG:26904");
  expect(utmMeta.bbox).toEqual([740000, 2280000, 810000, 2330000]);
});
