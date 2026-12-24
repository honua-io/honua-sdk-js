import { HonuaCapabilityNotSupportedError, HonuaValidationError, createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import type { Geometry } from "geojson";
import { describe, expect, it } from "vitest";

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
