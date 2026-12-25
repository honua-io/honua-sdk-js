import { HonuaCapabilityNotSupportedError, HonuaValidationError, createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import type { Geometry } from "geojson";
import { describe, expect, it, vi } from "vitest";

const LINE = [
  [1, 2, 30],
  [3, 4, 50],
];
const RING = [
  [0, 0, 5],
  [1, 0, 6],
  [1, 1, 7],
  [0, 0, 5],
];
const SHAPES: readonly Geometry[] = [
  { type: "Point", coordinates: LINE[0] },
  { type: "MultiPoint", coordinates: LINE },
  { type: "LineString", coordinates: LINE },
  { type: "MultiLineString", coordinates: [LINE] },
  { type: "Polygon", coordinates: [RING] },
  { type: "MultiPolygon", coordinates: [[RING]] },
];
const PIPE: Geometry = { type: "LineString", coordinates: LINE.map((position) => [...position, 9]) };
const MIXED: Geometry = {
  type: "LineString",
  coordinates: [
    [1, 2, 30],
    [3, 4],
  ],
};
const edited = (geometry: Geometry) => ({ type: "Feature" as const, id: 1, geometry, properties: {} });

async function openRemote(protocol: "wfs" | "geoservices") {
  const sent: string[] = [];
  const client = createHonua({
    fetch: async (_input, init) => {
      if (init?.method !== "POST") return Response.json({ objectIdField: "OBJECTID" });
      sent.push(String(init?.body));
      return Response.json({ updateResults: [{ objectId: 1, success: true }] });
    },
  });
  const url =
    protocol === "wfs" ? "https://gis.example.org/wfs" : "https://gis.example.org/rest/services/a/FeatureServer/0";
  return { sent, source: await client.open(url, { protocol, typeName: "pipes", objectIdField: "OBJECTID" }) };
}

/** The heights in the order of the shape's positions. */
const heightsOf = (geometry: Geometry) =>
  JSON.stringify(geometry)
    .match(/\[[-\d.]+,[-\d.]+,[-\d.]+/g)!
    .map((position) => Number(position.split(",")[2]));

describe("WFS transactions", () => {
  async function save(geometry: Geometry): Promise<string> {
    const { sent, source } = await openRemote("wfs");
    await source.applyEdits({ updates: [edited(geometry)] }).catch((error) => {
      if (!sent.length) throw error;
    });
    return sent[0];
  }

  it.each(SHAPES)("write the heights of a $type", async (geometry) => {
    const lists = [...(await save(geometry)).matchAll(/<gml:pos(?:List)? srsDimension="3">([^<]+)</g)];
    const values = lists.flatMap(([, list]) => list.split(" ").map(Number));
    expect(values.filter((_, i) => i % 3 === 2)).toEqual(heightsOf(geometry));
  });

  it("write a height after the latitude and the longitude", async () => {
    expect(await save(SHAPES[2])).toContain('<gml:posList srsDimension="3">2 1 30 4 3 50</gml:posList>');
  });

  it("say nothing of dimensions for a flat shape", async () => {
    expect(await save({ type: "Point", coordinates: [1, 2] })).toContain("<gml:pos>2 1</gml:pos>");
  });

  it("refuse a shape with measures, which the format cannot carry", async () => {
    await expect(save(PIPE)).rejects.toThrow(HonuaCapabilityNotSupportedError);
  });
});

describe("GeoServices edits", () => {
  async function save(geometry: Geometry) {
    const { sent, source } = await openRemote("geoservices");
    await source.applyEdits({ updates: [edited(geometry)] });
    return JSON.parse(new URLSearchParams(sent[0]).get("updates")!)[0].geometry;
  }

  it.each(SHAPES)("declare and write the heights of a $type", async (geometry) => {
    const saved = await save(geometry);
    expect(saved.hasZ).toBe(true);
    expect(saved).not.toHaveProperty("hasM");
    expect(geometry.type === "Point" ? [saved.z] : heightsOf(saved)).toEqual(heightsOf(geometry));
  });

  it("declare and write measures", async () => {
    expect(await save(PIPE)).toMatchObject({
      hasZ: true,
      hasM: true,
      paths: [
        [
          [1, 2, 30, 9],
          [3, 4, 50, 9],
        ],
      ],
    });
    expect(await save({ type: "Point", coordinates: [1, 2, 3, 4] })).toMatchObject({ x: 1, y: 2, z: 3, m: 4 });
  });

  it("keep the message of a flat shape as it was", async () => {
    const spatialReference = { wkid: 4326 };
    expect(await save({ type: "Point", coordinates: [1, 2] })).toEqual({ x: 1, y: 2, spatialReference });
  });
});

it("asks a GeoServices layer for the heights that an edit would write back", async () => {
  const addresses: URL[] = [];
  const client = createHonua({
    fetch: async (input) => {
      addresses.push(new URL(String(input)));
      return Response.json({ type: "FeatureCollection", features: [] });
    },
  });
  const source = await client.open("https://gis.example.org/rest/services/a/FeatureServer/0");
  await source.query({});
  await source.query({ includeGeometry: false });
  expect(addresses.map(({ searchParams }) => searchParams.get("returnZ"))).toEqual(["true", null]);
});

it.each(["wfs", "geoservices"] as const)(
  "refuses positions with and without a height in one shape: %s",
  async (protocol) => {
    const { sent, source } = await openRemote(protocol);
    await expect(source.applyEdits({ updates: [edited(MIXED)] })).rejects.toThrow(HonuaValidationError);
    expect(sent).toEqual([]);
  },
);

it("keeps heights and measures in memory and in the offline queue", async () => {
  const client = createHonua();
  const source = await client.open({ id: "pipes", features: [edited({ type: "Point", coordinates: [0, 0] })] });
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  queue.enqueue("pipes", { updates: [edited(PIPE)] });
  await queue.replay(source);
  expect((await source.query()).features[0].geometry).toEqual(PIPE);
});

const RIVER: Geometry = { type: "LineString", coordinates: LINE };
const ROUTE: Geometry = { type: "Point", coordinates: [1, 2] };

/** GeoJSON has no place for measures, so the layer sends its shapes without them. */
async function openMeasured(layer: { hasM: boolean; objectIdField?: string } = { hasM: true }) {
  const { objectIdField = "OBJECTID" } = layer;
  const saved: Record<string, any>[] = [];
  const reads: string[] = [];
  const client = createHonua({
    retries: 0,
    fetch: async (input, init) => {
      const address = new URL(String(input));
      if (address.pathname.endsWith("/applyEdits")) {
        const updates = JSON.parse(new URLSearchParams(String(init?.body)).get("updates")!);
        saved.push(...updates);
        return Response.json({
          updateResults: updates.map(({ attributes }: { attributes: Record<string, number> }) => ({
            objectId: attributes[objectIdField],
            success: true,
          })),
        });
      }
      if (!address.pathname.endsWith("/query")) return Response.json({ objectIdField, ...layer });
      reads.push(address.searchParams.get("where")!);
      const features = [RIVER, ROUTE].map((geometry, i) => ({ ...edited(geometry), id: i + 1 }));
      return Response.json({ type: "FeatureCollection", features, exceededTransferLimit: false });
    },
  });
  const source = await client.open("https://gis.example.org/rest/services/a/FeatureServer/0");
  return { source, saved, reads };
}

describe("a GeoServices layer with measures", () => {
  it("keeps them when a row is read, edited and saved", async () => {
    const { source, saved } = await openMeasured();
    const { features } = await source.query();
    await source.applyEdits({ updates: features.map((row) => ({ ...row, properties: { name: "Main" } })) });
    expect(saved).toEqual([1, 2].map((OBJECTID) => ({ attributes: { name: "Main", OBJECTID } })));
  });

  it("refuses a changed shape that would erase them, and sends nothing", async () => {
    const { source, saved } = await openMeasured();
    const moved = edited({ type: "LineString", coordinates: [[9, 9, 9], LINE[1]] });
    await expect(source.applyEdits({ updates: [moved] })).rejects.toThrow(/measures \(M\).*erase/);
    expect(saved).toEqual([]);
  });

  it("finds the stored shape by the object ID field of the layer, also before a first query", async () => {
    const { source, saved, reads } = await openMeasured({ hasM: true, objectIdField: "FID" });
    await source.applyEdits({ updates: [{ ...edited(RIVER), properties: { FID: 1 } }] });
    expect(reads).toEqual([expect.stringContaining("FID")]);
    expect(saved).toHaveLength(1);
    expect(saved[0].geometry).toBeUndefined();
  });

  it("leaves it to the server to refuse a row that it does not have", async () => {
    const { source, saved } = await openMeasured();
    const missing = { ...edited(RIVER), id: 99, properties: {} };
    await source.applyEdits({ updates: [missing] }, { rollbackOnFailure: false });
    expect(saved).toMatchObject([{ attributes: { OBJECTID: 99 }, geometry: { paths: [LINE] } }]);
  });

  it("saves a changed shape that has its measures", async () => {
    const { source, saved, reads } = await openMeasured();
    await source.applyEdits({ updates: [edited(PIPE)] });
    expect(saved[0].geometry).toMatchObject({ hasZ: true, hasM: true });
    expect(reads).toEqual([]);
  });
});

it("saves the shapes of a GeoServices layer without measures as they are", async () => {
  const { source, saved, reads } = await openMeasured({ hasM: false });
  await source.applyEdits({ updates: [edited(RIVER)] });
  expect(saved[0].geometry.paths).toEqual([LINE]);
  expect(reads).toEqual([]);
});

it.each([
  ["id field", {}],
  ["measures", { objectIdField: "OBJECTID" }],
])("stops a save at once that is cancelled while the layer is asked for its %s", async (_name, options) => {
  const cancelled = new AbortController();
  const isAsked = vi.fn();
  const client = createHonua({
    retries: 0,
    fetch: () => {
      isAsked();
      return new Promise(() => {});
    },
  });
  const source = await client.open("https://gis.example.org/rest/services/a/FeatureServer/0", options);
  const saving = source.applyEdits({ updates: [edited(RIVER)] }, { signal: cancelled.signal });
  const outcome = saving.catch((error: Error) => error.name);
  await vi.waitFor(() => expect(isAsked).toHaveBeenCalled());
  cancelled.abort();
  const turns = new Promise((resolve) => setTimeout(resolve, 0, "still waits"));
  expect(await Promise.race([outcome, turns])).toBe("HonuaAbortError");
});
