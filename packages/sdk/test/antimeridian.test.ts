import { type HonuaQuery, type SourceProtocol, createHonua } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { clipFeaturesByLng } from "@honua/sdk/geometry";
import { spatialJoinLocal } from "@honua/sdk/spatial";
import type { BBox, Feature, Geometry, Polygon, Position } from "geojson";
import { describe, expect, it, vi } from "vitest";

const placeAt = (id: string, coordinates: Position): Feature => ({
  type: "Feature",
  id,
  geometry: { type: "Point", coordinates },
  properties: {},
});
const PLACES = [placeAt("Suva", [178.4, -18.1]), placeAt("Apia", [-171.8, -13.8]), placeAt("Lima", [-77, -12])];

describe("a box over the antimeridian", () => {
  it.each([
    ["with its west side east of its east side", [170, -20, -170, -10]],
    ["that passes 180 degrees", [170, -20, 190, -10]],
    ["that passes -180 degrees", [-190, -20, -170, -10]],
  ] as const)("%s selects the rows on both sides", async (_name, [west, south, east, north]) => {
    const source = await createHonua().open({ id: "places", features: PLACES });
    const { features } = await source.query({ bbox: [west, south, east, north] });
    expect(features.map(({ id }) => id).sort()).toEqual(["Apia", "Suva"]);
  });
});

const areaOf = (west: number, east: number): Polygon => ({
  type: "Polygon",
  coordinates: [
    [
      [west, -20],
      [east, -20],
      [east, -10],
      [west, -10],
      [west, -20],
    ],
  ],
});

describe("an area drawn over the antimeridian", () => {
  it.each([
    ["180", areaOf(170, 190)],
    ["-180", areaOf(-190, -170)],
  ])("that passes %s degrees selects the rows on both sides", async (_side, area) => {
    const source = await createHonua().open({ id: "places", features: PLACES });
    for (const query of [{ intersects: area }, { within: area }]) {
      const { features } = await source.query(query);
      expect(features.map(({ id }) => id).sort()).toEqual(["Apia", "Suva"]);
    }
  });

  it("selects an area on the other side that contains it", async () => {
    const region: Feature = { type: "Feature", id: "region", geometry: areaOf(-195, -165), properties: {} };
    const source = await createHonua().open({ id: "regions", features: [region] });
    expect((await source.query({ contains: areaOf(170, 190) })).features).toHaveLength(1);
    expect((await source.query({ contains: areaOf(150, 190) })).features).toHaveLength(0);
  });
});

describe("a shape in two parts, one on each side of 180 degrees", () => {
  const region: Geometry = {
    type: "MultiPolygon",
    coordinates: [areaOf(175, 180).coordinates, areaOf(-180, -175).coordinates],
  };
  it.each<[string, HonuaQuery, number]>([
    ["is within an area that holds both", { within: areaOf(170, 190) }, 1],
    ["is not within an area that holds one", { within: areaOf(170, 180) }, 0],
    ["contains an area over 180 degrees", { contains: areaOf(177, 183) }, 1],
    ["contains no area beyond its parts", { contains: areaOf(177, 187) }, 0],
    ["meets an area on the other side", { intersects: areaOf(183, 190) }, 1],
  ])("%s", async (_name, query, count) => {
    const features = [{ type: "Feature" as const, id: "region", geometry: region, properties: {} }];
    const source = await createHonua().open({ id: "regions", features });
    expect((await source.query(query)).features).toHaveLength(count);
  });
});

it("a spatial join counts an area over 180 degrees for the points on both sides", () => {
  const area: Feature = { type: "Feature", geometry: areaOf(170, 190), properties: {} };
  const targets = PLACES as Feature<Geometry, Record<string, unknown>>[];
  expect(spatialJoinLocal(targets, [area]).map(({ properties }) => properties.join_count)).toEqual([1, 1, 0]);
});

/** The addresses of the requests that a query makes, without a server that answers with rows. */
async function requestsFor(protocol: SourceProtocol, query: HonuaQuery): Promise<string[]> {
  const requests: string[] = [];
  const client = createHonua({
    fetch: async (url) => {
      requests.push(decodeURIComponent(String(url)));
      return Response.json({ type: "FeatureCollection", features: [], value: [], count: 0, conformsTo: [] });
    },
  });
  const source = await client.open({ url: "https://maps.example/rest/services/a/FeatureServer/0", protocol });
  await source.query(query);
  await source.count(query);
  await createSourceAggregationProvider(source).aggregate?.({ kind: "sum", field: "area", extent: query.bbox });
  return requests.filter((url) => url.includes("170"));
}

describe.each<SourceProtocol>(["geoservices", "ogc", "odata", "wfs"])("a request over %s", (protocol) => {
  it.each<[string, BBox, BBox]>([
    ["passes 180 degrees", [170, -20, 190, -10], [170, -20, -170, -10]],
    ["passes -180 degrees", [-190, -20, -170, -10], [170, -20, -170, -10]],
    ["ends at 180 degrees", [-190, -20, -180, -10], [170, -20, 180, -10]],
    ["is wider than the world", [-200, -20, 170, -10], [-180, -20, 180, -10]],
    ["is many worlds wide", [-1700, -20, 1700, -10], [-180, -20, 180, -10]],
    ["lies some turns to the east", [890, -20, 910, -10], [170, -20, -170, -10]],
    ["lies some turns to the west", [-910, -20, -890, -10], [170, -20, -170, -10]],
  ])("names longitudes that every server takes for a box that %s", async (_name, bbox, sent) => {
    const requests = await requestsFor(protocol, { bbox });
    expect(requests).toEqual(await requestsFor(protocol, { bbox: sent }));
  });
});

it("refuses a box that is not in degrees, where a server reads only degrees", async () => {
  const fetch = vi.fn(async () => Response.json({}));
  const source = await createHonua({ fetch }).open("https://maps.example/rest/services/a/FeatureServer/0");
  const bbox: BBox = [-17_600_000, 2_000_000, -17_100_000, 2_500_000];
  for (const read of [source.query({ bbox }), source.count({ bbox })])
    await expect(read).rejects.toThrow("degrees of longitude and latitude");
  expect(fetch).not.toHaveBeenCalled();
});

it.each(["geojson", "stac"] as const)("searches a file opened as %s in its own coordinates", async (protocol) => {
  const crs = { type: "name", properties: { name: "EPSG:3857" } };
  const features = [1000, 9000].map((x, id) => ({
    type: "Feature",
    id,
    geometry: { type: "Point", coordinates: [x, x] },
    properties: {},
  }));
  const fetch = async () => Response.json({ type: "FeatureCollection", crs, features });
  const source = await createHonua({ fetch }).open("https://maps.example/wells.json", { protocol });
  const bbox: BBox = [0, 0, 2000, 2000];
  expect((await source.query({ bbox })).features).toMatchObject([{ id: 0 }]);
  expect(await source.count({ bbox })).toBe(1);
  expect(await source.extent?.({ bbox })).toMatchObject([1000, 1000, 1000, 1000]);
});

it("cuts a drawn area at 180 degrees for a server", async () => {
  const [request] = await requestsFor("geoservices", { intersects: areaOf(170, 190) });
  const { rings } = JSON.parse(new URL(request).searchParams.get("geometry")!);
  const sides = (rings as Position[][]).map((ring) => ring.map(([longitude]) => longitude));
  expect(sides.map((side) => [Math.min(...side), Math.max(...side)])).toEqual([
    [170, 180],
    [-180, -170],
  ]);
});

it.each([
  ["180", areaOf(180, 190), [-180, -170]],
  ["-180", areaOf(-190, -180), [170, 180]],
])("sends no part without an area for a drawn area that begins at %s degrees", async (_name, area, sides) => {
  const [request] = await requestsFor("geoservices", { intersects: area });
  const { rings } = JSON.parse(new URL(request).searchParams.get("geometry")!) as { rings: Position[][] };
  expect(rings).toHaveLength(1);
  const longitudes = rings[0].map(([longitude]) => longitude);
  expect([Math.min(...longitudes), Math.max(...longitudes)]).toEqual(sides);
});

it("sends points on both sides of 180 degrees as points", async () => {
  const intersects: Geometry = {
    type: "MultiPoint",
    coordinates: [
      [170, -15],
      [190, -15],
    ],
  };
  const [request] = await requestsFor("geoservices", { intersects });
  expect(JSON.parse(new URL(request).searchParams.get("geometry")!).points).toEqual([
    [170, -15],
    [-170, -15],
  ]);
});

const clipped = (geometry: Geometry, side: "left" | "right") =>
  clipFeaturesByLng([{ type: "Feature", geometry, properties: {} }], 0, side).map((feature) => feature.geometry);

const zigzag: Geometry = {
  type: "LineString",
  coordinates: [
    [-2, 0],
    [2, 4],
    [2, 6],
    [-2, 10],
  ],
};

it("a swipe split cuts a line where it crosses the divider", () => {
  expect(clipped(zigzag, "left")).toEqual([
    {
      type: "MultiLineString",
      coordinates: [
        [
          [-2, 0],
          [0, 2],
        ],
        [
          [0, 8],
          [-2, 10],
        ],
      ],
    },
  ]);
  expect(clipped(zigzag, "right")).toEqual([
    {
      type: "LineString",
      coordinates: [
        [0, 2],
        [2, 4],
        [2, 6],
        [0, 8],
      ],
    },
  ]);
});

it("a swipe split keeps the part of a line with one corner on each side", () => {
  const coordinates = [
    [-1, 0],
    [1, 0],
  ];
  expect(clipped({ type: "LineString", coordinates }, "left")).toEqual([
    {
      type: "LineString",
      coordinates: [
        [-1, 0],
        [0, 0],
      ],
    },
  ]);
});

it("a swipe split cuts shapes with many parts, and shows each point on one side", () => {
  const coordinates = [
    [-1, 0],
    [0, 0],
    [1, 0],
  ];
  const points: Geometry = { type: "MultiPoint", coordinates };
  const lines: Geometry = {
    type: "MultiLineString",
    coordinates: [coordinates.slice(0, 2), [...coordinates.slice(2), [2, 0]]],
  };
  const collection: Geometry = { type: "GeometryCollection", geometries: [points, lines] };
  const left = [
    { type: "MultiPoint", coordinates: coordinates.slice(0, 2) },
    { type: "LineString", coordinates: coordinates.slice(0, 2) },
  ];
  const right = [
    { type: "MultiPoint", coordinates: coordinates.slice(2) },
    {
      type: "LineString",
      coordinates: [
        [1, 0],
        [2, 0],
      ],
    },
  ];
  expect([points, lines].flatMap((geometry) => clipped(geometry, "left"))).toEqual(left);
  expect([points, lines].flatMap((geometry) => clipped(geometry, "right"))).toEqual(right);
  expect(clipped(collection, "right")).toEqual([{ type: "GeometryCollection", geometries: right }]);
});
