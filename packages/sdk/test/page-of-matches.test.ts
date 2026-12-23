import { type HonuaQuery, type HonuaSource, HonuaValidationError, createHonua, filter } from "@honua/sdk";
import type { Feature, Point } from "geojson";
import { describe, expect, it } from "vitest";

const FEATURES: readonly Feature<Point, { n: number }>[] = [0, 1, 2, 3, 4, 5].map((n) => ({
  type: "Feature",
  id: n,
  geometry: { type: "Point", coordinates: [n, 10 - n] },
  properties: { n },
}));

const parquetDriver = {
  parquetMetadata: () => ({
    num_rows: 6n,
    schema: [{ name: "id" }, { name: "n" }, { name: "geometry" }],
    row_groups: [{ num_rows: 4n }, { num_rows: 2n }],
  }),
  parquetReadObjects: async ({ rowStart = 0, rowEnd = 6 }) =>
    FEATURES.slice(rowStart, rowEnd).map(({ id, geometry, properties }) => ({ id, geometry, ...properties })),
};

const openers: Record<string, () => Promise<HonuaSource>> = {
  memory: () => createHonua().open({ features: FEATURES }),
  GeoJSON: () =>
    createHonua({ fetch: async () => Response.json({ type: "FeatureCollection", features: FEATURES }) }).open(
      "https://files.test/rows.geojson",
    ),
  GeoParquet: () =>
    createHonua({ fetch: async () => new Response(new Uint8Array(8)) }).geoparquet("https://files.test/rows.parquet", {
      driver: parquetDriver,
    }),
};

const PAGE: HonuaQuery = {
  limit: 1,
  offset: 1,
  orderBy: [{ field: "n", dir: "desc" }],
  fields: ["n"],
  includeGeometry: false,
};

describe.each(Object.entries(openers))("the matching rows of %s", (_kind, open) => {
  it.each<[string, HonuaQuery, { count: number; extent: number[] }]>([
    ["every row", {}, { count: 6, extent: [0, 5, 5, 10] }],
    ["a filter", { filter: filter.gte("n", 2) }, { count: 4, extent: [2, 5, 5, 8] }],
    ["an area", { bbox: [0.5, 5.5, 4.5, 9.5] }, { count: 4, extent: [1, 6, 4, 9] }],
  ])("are counted and measured in full with the page of a query for %s", async (_what, matches, { count, extent }) => {
    const source = await open();
    expect(await source.count({ ...matches, ...PAGE })).toBe(count);
    expect(await source.extent({ ...matches, ...PAGE })).toEqual(extent);
    expect(await source.count({ ...matches, limit: 0 })).toBe(count);
    expect(await source.count({ ...matches, offset: -1 })).toBe(count);
  });
});

const server = "https://gis.test";
const layerOf = (address: string, protocol: "ogc" | "stac" | "wfs" | "odata" | "geoservices" | "grpc") => () =>
  createHonua({ fetch: () => Promise.reject(new Error("The page was requested")) }).open(server + address, {
    protocol,
  });
const layers = {
  "OGC API Features": layerOf("/collections/rows", "ogc"),
  STAC: layerOf("/stac/collections/rows", "stac"),
  WFS: layerOf("/wfs?typeNames=rows", "wfs"),
  OData: layerOf("/odata/Rows", "odata"),
  "GeoServices REST": layerOf("/rest/services/rows/FeatureServer/0", "geoservices"),
  gRPC: layerOf("/rest/services/rows/FeatureServer/0", "grpc"),
};

describe.each(Object.entries({ ...openers, ...layers }))("a page of %s", (_kind, open) => {
  it.each<HonuaQuery>([
    { offset: -1 },
    { offset: -1, limit: 0 },
    { offset: 0.5 },
    { limit: -1 },
    { limit: 3, offset: -2, bbox: [90, 0, 91, 1] },
  ])("that no source can have is refused: %j", async (query) => {
    const refusal = (await open()).query(query);
    await expect(refusal).rejects.toBeInstanceOf(HonuaValidationError);
    await expect(refusal).rejects.toThrow("Offset and limit");
  });
});
