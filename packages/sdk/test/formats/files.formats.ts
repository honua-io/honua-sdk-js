import { type HonuaClient, createHonua, filter } from "@honua/sdk";
import { openFlatGeobufSource } from "@honua/sdk/cloud-native";
import type { Feature as GeoJsonFeature, Geometry } from "geojson";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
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

describe("GeoParquet", () => {
  const placeOf = (feature: Feature) => ({
    id: comparable(feature.properties?.id),
    name: feature.properties?.name,
    visitors: comparable(feature.properties?.visitors),
    open: comparable(feature.properties?.open),
    position: positionOf(feature),
  });

  it("reads the values and places of the rows that have a shape", async () => {
    const source = await honua.geoparquet(addressOf("places-wkb.parquet"));
    const { features } = await source.query();
    expect(features.filter(positionOf).map(placeOf)).toEqual(MAPPED_PLACES);
    expect(await source.count()).toBe(PLACES.length);
  });

  it("describes the file from its own metadata", async () => {
    const source = await honua.geoparquet(addressOf("places-wkb.parquet"));
    const { bbox, crs, fields } = await source.inspect();
    expect({ bbox, crs }).toEqual({ bbox: [-157.87, 19.72, -155.09, 21.31], crs: "OGC:CRS84" });
    expect(fields.map(({ name }) => name)).toEqual(expect.arrayContaining(["id", "name", "visitors", "open"]));
  });

  it("reads ranges of the file and never the whole file", async () => {
    const source = await honua.geoparquet(addressOf("places-wkb.parquet"));
    await source.query();
    const reads = server.requests.filter(({ method }) => method === "GET");
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.filter(({ range }) => !range)).toEqual([]);
  });

  it("finds rows by text and by area", async () => {
    const source = await honua.geoparquet(addressOf("places-wkb.parquet"));
    expect(namesOf((await source.query({ filter: filter.eq("name", "Museum") })).features)).toEqual(["Museum"]);
    expect(namesOf((await source.query({ bbox: [-158, 21, -157, 22] })).features)).toEqual(["Harbor", "Market"]);
  });

  it.fails("finds rows by a 64-bit whole number", async () => {
    const source = await honua.geoparquet(addressOf("places-wkb.parquet"));
    expect(namesOf((await source.query({ filter: filter.eq("id", 3) })).features)).toEqual(["Market"]);
    expect(namesOf((await source.query({ filter: filter.eq("id", "9007199254740993") })).features)).toEqual(["Museum"]);
  });

  it.fails("keeps the row that has no shape", async () => {
    const source = await honua.geoparquet(addressOf("places-wkb.parquet"));
    expect((await source.query()).features.map(placeOf)).toEqual(PLACES);
  });

  it.fails("reads shapes in the native point encoding", async () => {
    const source = await honua.geoparquet(addressOf("places-point.parquet"));
    expect((await source.query()).features.filter(positionOf).map(placeOf)).toEqual(MAPPED_PLACES);
  });
});

describe("FlatGeobuf", () => {
  const placeOf = (feature: Feature) => ({ name: feature.properties?.name, position: positionOf(feature) });
  const byName = <Place extends { readonly name: string }>(places: readonly Place[]) =>
    [...places].sort((a, b) => a.name.localeCompare(b.name));
  const expected = byName(MAPPED_PLACES.map(({ name, position }) => ({ name, position })));

  it("reads the values and places of every row", async () => {
    const source = openFlatGeobufSource(honua, addressOf("places.fgb"));
    expect(byName((await source.query()).features.map(placeOf))).toEqual(expected);
    expect(await source.count()).toBe(MAPPED_PLACES.length);
  });

  it("finds a row by a whole number", async () => {
    const source = openFlatGeobufSource(honua, addressOf("places.fgb"));
    expect(namesOf((await source.query({ filter: filter.eq("place_id", 3) })).features)).toEqual(["Market"]);
  });

  it.fails("reads a whole number above 2^53 without rounding it", async () => {
    const source = openFlatGeobufSource(honua, addressOf("places.fgb"));
    const museum = (await source.query({ filter: filter.eq("name", "Museum") })).features[0];
    expect(comparable(museum.properties?.place_id)).toBe("9007199254740993");
  });

  it.fails("opens by its address alone", async () => {
    const source = await honua.open(addressOf("places.fgb"));
    expect(byName((await source.query()).features.map(placeOf))).toEqual(expected);
  });

  it.fails("does not present projected coordinates as degrees", async () => {
    const source = openFlatGeobufSource(honua, addressOf("places-utm.fgb"));
    expect((await source.inspect()).crs).not.toBe("OGC:CRS84");
  });
});

describe("headers of tiled files", () => {
  it.each([
    ["places.pmtiles", { vectorTiles: true, rasterTiles: false }],
    ["colors.pmtiles", { vectorTiles: false, rasterTiles: true }],
  ])("reads the kind of tiles and the extent of %s from its first bytes", async (name, capabilities) => {
    const source = await honua.open(addressOf(name));
    const { bbox, ...metadata } = await source.inspect();
    expect(metadata.capabilities).toMatchObject(capabilities);
    const [west, south, east, north] = bbox!;
    for (const [x, y] of MAPPED_PLACES.map(({ position }) => position!)) {
      expect([west - 1e-5 <= x, south - 1e-5 <= y, x <= east + 1e-5, y <= north + 1e-5]).not.toContain(false);
    }
    expect(server.requests.filter(({ method, range }) => method === "GET" && range !== "bytes=0-126")).toEqual([]);
  });

  it("reads the size and the extent of an image from ranges of the file", async () => {
    const source = await honua.open(addressOf("quarters.tif"));
    const { bbox, cog } = await source.inspect();
    expect(bbox).toEqual([-158, 20, -156, 22]);
    expect(cog).toMatchObject({ width: 512, height: 512, byteOrder: "LE", bigTiff: false });
    expect(server.requests.filter(({ method, range }) => method === "GET" && !range)).toEqual([]);
  });
});
