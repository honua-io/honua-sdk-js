import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  type HonuaClient,
  type HonuaQuery,
  type HonuaSource,
  HonuaValidationError,
  createHonua,
  filter,
} from "@honua/sdk";
import { openFlatGeobufSource } from "@honua/sdk/cloud-native";
import { reprojectPoint } from "@honua/sdk/geometry";
import type { Feature as GeoJsonFeature, Geometry } from "geojson";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { type FileServer, startFileServer } from "./file-server.js";
import { FIXTURES, MAPPED_PLACES, PLACES, comparable } from "./places.js";
import { PRICES } from "./prices.js";

type Feature = GeoJsonFeature<Geometry | null>;

let server: FileServer;
let honua: HonuaClient;

beforeAll(async () => {
  server = await startFileServer({ files: FIXTURES });
});
afterAll(() => server.close());
beforeEach(() => {
  server.requests.length = 0;
  honua = createHonua();
});
afterEach(() => honua.dispose());

const addressOf = (name: string) => `${server.origin}/files/${name}`;
const namesOf = (features: readonly Feature[]) => features.map(({ properties }) => properties?.name);
const positionOf = ({ geometry }: Feature) => (geometry?.type === "Point" ? geometry.coordinates : null);

const placeOf = (feature: Feature) => ({
  id: comparable(feature.properties?.id),
  name: feature.properties?.name,
  visitors: comparable(feature.properties?.visitors),
  open: comparable(feature.properties?.open),
  position: positionOf(feature),
});

it("GeoParquet: reads the values and places of the rows that have a shape", async () => {
  const source = await honua.geoparquet(addressOf("places-wkb.parquet"));
  const { features } = await source.query();
  expect(features.filter(positionOf).map(placeOf)).toEqual(MAPPED_PLACES);
  expect(await source.count()).toBe(PLACES.length);
});

it("GeoParquet: describes the file from its own metadata", async () => {
  const source = await honua.geoparquet(addressOf("places-wkb.parquet"));
  const { bbox, crs, fields } = await source.inspect();
  expect({ bbox, crs }).toEqual({ bbox: [-157.87, 19.72, -155.09, 21.31], crs: "OGC:CRS84" });
  expect(fields.map(({ name }) => name)).toEqual(expect.arrayContaining(["id", "name", "visitors", "open"]));
});

it("GeoParquet: reads ranges of the file and never the whole file", async () => {
  const source = await honua.geoparquet(addressOf("places-wkb.parquet"));
  await source.query();
  const reads = server.requests.filter(({ method }) => method === "GET");
  expect(reads.length).toBeGreaterThan(0);
  expect(reads.filter(({ range }) => !range)).toEqual([]);
});

it("GeoParquet: finds rows by text and by area", async () => {
  const source = await honua.geoparquet(addressOf("places-wkb.parquet"));
  expect(namesOf((await source.query({ filter: filter.eq("name", "Museum") })).features)).toEqual(["Museum"]);
  expect(namesOf((await source.query({ bbox: [-158, 21, -157, 22] })).features)).toEqual(["Harbor", "Market"]);
});

it("GeoParquet: finds rows by a 64-bit whole number", async () => {
  const source = await honua.geoparquet(addressOf("places-wkb.parquet"));
  expect(namesOf((await source.query({ filter: filter.eq("id", 3) })).features)).toEqual(["Market"]);
  expect(namesOf((await source.query({ filter: filter.eq("id", "9007199254740993") })).features)).toEqual(["Museum"]);
});

it("GeoParquet: keeps the row that has no shape", async () => {
  const source = await honua.geoparquet(addressOf("places-wkb.parquet"));
  expect((await source.query()).features.map(placeOf)).toEqual(PLACES);
});

it("GeoParquet: reads shapes in the native point encoding", async () => {
  const source = await honua.geoparquet(addressOf("places-point.parquet"));
  expect((await source.query()).features.map(placeOf)).toEqual(PLACES);
});

const LINE = [
  [-157, 21],
  [-156, 20.5],
  [-155, 20],
];
const RING = [
  [-157, 20],
  [-155, 20],
  [-155, 22],
  [-157, 20],
];
const HOLE = [
  [-156, 20.5],
  [-155.5, 20.5],
  [-155.5, 21],
  [-156, 20.5],
];

it.each([
  ["LineString", LINE],
  ["Polygon", [RING, HOLE]],
  ["MultiPoint", LINE],
  ["MultiLineString", [LINE, HOLE]],
  ["MultiPolygon", [[RING, HOLE], [HOLE]]],
])("GeoParquet: reads shapes in the native %s encoding", async (type, coordinates) => {
  const source = await honua.geoparquet(addressOf(`shapes-${type.toLowerCase()}.parquet`));
  const { features } = await source.query();
  expect(features.map(({ geometry }) => geometry)).toEqual([{ type, coordinates }, null]);
  expect(await source.count()).toBe(features.length);
  expect((await source.query({ bbox: [-155.2, 19.9, -154, 20.1] })).features.map(({ id }) => id)).toEqual([1]);
});

const mappedPlaceOf = (feature: Feature) => ({ name: feature.properties?.name, position: positionOf(feature) });
const byName = <Place extends { readonly name: string }>(places: readonly Place[]) =>
  [...places].sort((a, b) => a.name.localeCompare(b.name));
const MAPPED_BY_NAME = byName(MAPPED_PLACES.map(({ name, position }) => ({ name, position })));

it("GeoParquet: does not return the boxes that the file holds for spatial filters", async () => {
  const source = await honua.geoparquet(addressOf("covered.parquet"));
  const { features } = await source.query({ bbox: [-156, 19, -155, 20] });
  expect(features.map(({ properties }) => properties)).toEqual([{ name: "Museum", opened: "2026-03-01T00:00:00Z" }]);
  expect((await source.inspect()).fields).toEqual([
    { name: "name", type: "string" },
    { name: "opened", type: "date" },
  ]);
  const { features: named } = await source.query({ fields: ["name"], limit: 1 });
  expect(named.map(({ properties }) => properties)).toEqual([{ name: "Harbor" }]);
});

it.each([
  { name: "covered.parquet", time: ["2026-01-15", "2026-02-01"], found: ["Market"] },
  {
    name: "visits.fgb",
    time: ["2026-02-28T12:30:00Z", "2026-03-01T08:00:00Z"],
    found: ["2026-02-28", "2026-03-01"],
  },
] as const)("applies the time of a query to $name", async ({ name, time, found }) => {
  const source = await honua.open(addressOf(name));
  const { features } = await source.query({ time, limit: 5 });
  expect(features.map(({ properties }) => properties.day ?? properties.name)).toEqual(found);
  expect(await source.count({ time })).toBe(found.length);
  expect(await source.count({ time: ["2020-01-01", "2020-02-01"] })).toBe(0);
  expect(await source.extent({ time: ["2020-01-01", "2020-02-01"] })).toBeNull();
});

it("GeoParquet: refuses the time of a query when the file has several fields with dates", async () => {
  const source = await honua.geoparquet(addressOf("visits.parquet"));
  await expect(source.query({ time: ["2026-01-01", "2026-02-01"] })).rejects.toThrow('"day", "seen"');
});

it("GeoParquet: reads the decimals of a column without losing digits", async () => {
  const source = await honua.open(addressOf("prices.parquet"));
  expect((await source.query()).features.map(({ properties }) => properties)).toEqual(PRICES);
  const { features } = await source.query({ filter: filter.eq("units", "9007199254740993"), fields: ["total"] });
  expect(features.map(({ properties }) => properties)).toEqual([{ total: 90071992547409.94 }]);
  expect((await source.inspect()).fields.map(({ type }) => type)).toEqual(Object.keys(PRICES[0]).map(() => "number"));
});

it("FlatGeobuf: reads the values and places of every row", async () => {
  const source = openFlatGeobufSource(honua, addressOf("places.fgb"));
  expect(byName((await source.query()).features.map(mappedPlaceOf))).toEqual(MAPPED_BY_NAME);
  expect(await source.count()).toBe(MAPPED_PLACES.length);
});

it("FlatGeobuf: finds a row by a whole number", async () => {
  const source = openFlatGeobufSource(honua, addressOf("places.fgb"));
  expect(namesOf((await source.query({ filter: filter.eq("place_id", 3) })).features)).toEqual(["Market"]);
});

it("FlatGeobuf: reads a whole number above 2^53 without rounding it", async () => {
  const source = openFlatGeobufSource(honua, addressOf("places.fgb"));
  const museum = (await source.query({ filter: filter.eq("name", "Museum") })).features[0];
  expect(comparable(museum.properties?.place_id)).toBe("9007199254740993");
});

it("FlatGeobuf: opens by its address alone", async () => {
  const source = await honua.open(addressOf("places.fgb"));
  expect(byName((await source.query()).features.map(mappedPlaceOf))).toEqual(MAPPED_BY_NAME);
});

it.each(["places-utm.fgb", "places-utm.parquet"])(
  "%s: names its coordinate system, and refuses another",
  async (file) => {
    const source = await honua.open(addressOf(file));
    const { crs, features } = await source.query();
    expect([crs, (await source.inspect()).crs]).toEqual(["EPSG:32604", "EPSG:32604"]);
    for (const feature of features) {
      const [longitude, latitude] = await reprojectPoint(positionOf(feature) as [number, number], crs!, "EPSG:4326");
      const { position } = MAPPED_PLACES.find(({ name }) => name === feature.properties?.name)!;
      expect([longitude, latitude]).toEqual(position!.map((degrees) => expect.closeTo(degrees, 6)));
    }
    expect((await source.query({ crs: 32604, limit: 1 })).features).toHaveLength(1);
    const inDegrees: HonuaQuery = { crs: "EPSG:4326" };
    await expect(source.query(inDegrees)).rejects.toThrow("crs OGC:CRS84");
    await expect(source.count(inDegrees)).rejects.toThrow("crs OGC:CRS84");
    await expect(source.extent(inDegrees)).rejects.toThrow("crs OGC:CRS84");
  },
);

it("FlatGeobuf: refuses a coordinate system that has no code", async () => {
  const source = await honua.open(addressOf("local.fgb"));
  await expect(source.inspect()).rejects.toThrow("coordinate system without a code");
  await expect(source.query()).rejects.toThrow("coordinate system without a code");
  await expect(source.count()).rejects.toThrow("coordinate system without a code");
  await expect(source.extent()).rejects.toThrow("coordinate system without a code");
});

it("FlatGeobuf: describes a file from its header", async () => {
  const { protocol, crs, featureCount, bbox, fields } = await (await honua.open(addressOf("grid.fgb"))).inspect();
  expect({ protocol, crs, featureCount }).toEqual({ protocol: "flatgeobuf", crs: "OGC:CRS84", featureCount: 1000 });
  expect(bbox).toEqual([-160, 19, -156.1, 21.4].map((degrees) => expect.closeTo(degrees, 9)));
  expect(fields).toEqual([
    { name: "cell", type: "number" },
    { name: "note", type: "string" },
  ]);
});

it("FlatGeobuf: reads every type of shape and a row without one", async () => {
  const multiPolygon = [[RING, HOLE], [HOLE]];
  const line = { type: "LineString", coordinates: LINE };
  const { features } = await (await honua.open(addressOf("shapes.fgb"))).query();
  expect(features.map(({ geometry }) => geometry)).toEqual([
    { type: "Point", coordinates: [-157, 21] },
    line,
    { type: "Polygon", coordinates: [RING, HOLE] },
    { type: "MultiPoint", coordinates: LINE },
    { type: "MultiLineString", coordinates: [LINE, HOLE] },
    { type: "MultiPolygon", coordinates: multiPolygon },
    { type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [-157, 21] }, line] },
    null,
  ]);
  expect(features.map(({ properties }) => properties.kind)).toEqual(features.map((f) => f.geometry?.type ?? null));
  const heights = await (await honua.open(addressOf("heights.fgb"))).query();
  expect(heights.features[0].geometry).toEqual({
    type: "LineString",
    coordinates: [
      [-157, 21, 5],
      [-156, 20.5, 7],
    ],
  });
});

const GRID_QUERIES: readonly HonuaQuery[] = [
  {},
  { bbox: [-159.05, 19.95, -158.75, 20.15] },
  { bbox: [10, 10, 11, 11] },
  { bbox: [-159.05, 19.95, -158.75, 20.15], limit: 5, offset: 3, orderBy: [{ field: "cell", dir: "desc" }] },
  { filter: filter.lt("cell", 83), fields: ["cell"] },
  { where: "cell BETWEEN 100 AND 120", limit: 7 },
  { limit: 10, offset: 40 },
  { limit: 10, offset: 995 },
  { limit: 10, offset: 2000 },
  { limit: 0 },
  { intersects: { type: "Polygon", coordinates: [RING] }, includeGeometry: false },
];

it.each(GRID_QUERIES)("FlatGeobuf: answers %j as the same rows in GeoJSON do", async (query) => {
  const stored = await honua.open(addressOf("grid.fgb"));
  const everyRow = (await stored.query()).features;
  expect(new Set(everyRow.map(({ properties }) => properties.cell)).size).toBe(1000);
  const same = await honua.open({ features: everyRow });
  const [answer, expected] = await Promise.all([stored.query(query), same.query(query)]);
  expect(answer.features).toEqual(expected.features);
  expect([answer.truncated, answer.nextOffset]).toEqual([expected.truncated, expected.nextOffset]);
  const { limit, offset, ...everyMatch } = query;
  expect(await stored.count(query)).toBe(await same.count(everyMatch));
  const box = await stored.extent(query);
  expect(box).toEqual((await same.extent(everyMatch))?.map((degrees) => expect.closeTo(degrees, 9)) ?? null);
});

it.each(["grid.fgb", "places-wkb.parquet"])("%s: refuses a negative offset", async (file) => {
  const source = await honua.open(addressOf(file));
  await expect(source.query({ limit: 3, offset: -2 })).rejects.toBeInstanceOf(HonuaValidationError);
});

const GRID_BYTES = statSync(join(FIXTURES, "grid.fgb")).size;
const bytesRead = () =>
  server.requests.reduce((total, { range }) => {
    const [, first, last] = /^bytes=(\d+)-(\d*)$/.exec(range ?? "") ?? [undefined, "0", ""];
    return total + (last ? Number(last) + 1 : GRID_BYTES) - Number(first);
  }, 0);

it.each<[string, (source: HonuaSource) => Promise<unknown>, number]>([
  ["the description", (source) => source.inspect(), 0.12],
  ["the number of rows", (source) => source.count(), 0.12],
  ["the extent", (source) => source.extent(), 0.12],
  ["one page", (source) => source.query({ limit: 10, offset: 500 }), 0.3],
  ["a small area", (source) => source.query({ bbox: [-159.05, 19.95, -158.75, 20.15] }), 0.5],
  ["an area without rows", (source) => source.query({ bbox: [10, 10, 11, 11] }), 0.12],
])("FlatGeobuf: reads only a part of an indexed file for %s", async (_name, read, share) => {
  await read(await honua.open(addressOf("grid.fgb")));
  expect(bytesRead()).toBeGreaterThan(0);
  expect(bytesRead()).toBeLessThan(GRID_BYTES * share);
});

it.each([20, 100])("FlatGeobuf: refuses a file that lacks its last %i bytes", async (missing) => {
  const stored = readFileSync(join(FIXTURES, "grid.fgb"));
  await using client = createHonua({ fetch: async () => new Response(stored.subarray(0, -missing)) });
  await expect((await client.open("https://files.test/grid.fgb")).query()).rejects.toThrow("ends before");
});

it("FlatGeobuf: says which part of a query the file answered", async () => {
  const source = await honua.open(addressOf("grid.fgb"));
  const receiptOf = async (query: HonuaQuery) => (await source.query(query)).receipt.pushdown;
  expect(await receiptOf({ bbox: [-160, 19, -159, 20] })).toEqual(["http-range", "bbox-index"]);
  expect(await receiptOf({ limit: 3 })).toEqual(["http-range", "limit"]);
  expect(await receiptOf({})).toEqual(["http-range"]);
});

it.each([
  ["places.pmtiles", { vectorTiles: true, rasterTiles: false }, [-157.87, 19.72, -155.09, 21.31]],
  ["colors.pmtiles", { vectorTiles: false, rasterTiles: true }, [-180, -85.0511287, 180, 85.0511287]],
])("reads the kind of tiles and the extent of %s from its first bytes", async (name, capabilities, extent) => {
  const source = await honua.open(addressOf(name));
  const { bbox, ...metadata } = await source.inspect();
  expect(metadata.capabilities).toMatchObject(capabilities);
  expect(bbox).toEqual(extent.map((degrees) => expect.closeTo(degrees, 4)));
  expect(server.requests.filter(({ method, range }) => method === "GET" && range !== "bytes=0-126")).toEqual([]);
});

it("reads the size and the extent of an image from ranges of the file", async () => {
  const source = await honua.open(addressOf("quarters.tif"));
  const { bbox, cog } = await source.inspect();
  expect(bbox).toEqual([-158, 20, -156, 22]);
  expect(cog).toMatchObject({ width: 512, height: 512, byteOrder: "LE", bigTiff: false });
  expect(server.requests.filter(({ method, range }) => method === "GET" && !range)).toEqual([]);
});
