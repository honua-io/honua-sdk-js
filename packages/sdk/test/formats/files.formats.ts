import { type HonuaClient, createHonua, filter } from "@honua/sdk";
import { openFlatGeobufSource } from "@honua/sdk/cloud-native";
import type { Feature as GeoJsonFeature, Geometry } from "geojson";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { type FileServer, startFileServer } from "./file-server.js";
import { FIXTURES, MAPPED_PLACES, PLACES, comparable } from "./places.js";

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

it("FlatGeobuf: reads the values and places of every row", async () => {
  const source = openFlatGeobufSource(honua, addressOf("places.fgb"));
  expect(byName((await source.query()).features.map(mappedPlaceOf))).toEqual(MAPPED_BY_NAME);
  expect(await source.count()).toBe(MAPPED_PLACES.length);
});

it("FlatGeobuf: finds a row by a whole number", async () => {
  const source = openFlatGeobufSource(honua, addressOf("places.fgb"));
  expect(namesOf((await source.query({ filter: filter.eq("place_id", 3) })).features)).toEqual(["Market"]);
});

it.fails("FlatGeobuf: reads a whole number above 2^53 without rounding it", async () => {
  const source = openFlatGeobufSource(honua, addressOf("places.fgb"));
  const museum = (await source.query({ filter: filter.eq("name", "Museum") })).features[0];
  expect(comparable(museum.properties?.place_id)).toBe("9007199254740993");
});

it.fails("FlatGeobuf: opens by its address alone", async () => {
  const source = await honua.open(addressOf("places.fgb"));
  expect(byName((await source.query()).features.map(mappedPlaceOf))).toEqual(MAPPED_BY_NAME);
});

it.fails("FlatGeobuf: does not present projected coordinates as degrees", async () => {
  const source = openFlatGeobufSource(honua, addressOf("places-utm.fgb"));
  expect((await source.inspect()).crs).not.toBe("OGC:CRS84");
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
