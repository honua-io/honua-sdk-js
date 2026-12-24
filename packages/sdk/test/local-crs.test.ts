import { HonuaCapabilityNotSupportedError, type HonuaSource, createHonua } from "@honua/sdk";
import { RowLoader } from "@honua/sdk/query";
import * as flatgeobuf from "flatgeobuf/generic";
import { serialize } from "flatgeobuf/geojson";
import type { BBox, FeatureCollection, Geometry, Position } from "geojson";
import { describe, expect, it } from "vitest";
import { openFlatGeobufSource } from "../src/cloud-native/flatgeobuf.js";

const UTM = "EPSG:32604";
const HAWAII: BBox = [-161, 18, -154, 23];
const HILO: Position = [-155.09, 19.72];
const HILO_IN_METERS: Position = [909_000, 2_183_000];
const AROUND_HILO_IN_METERS: BBox = [908_999, 2_182_999, 909_001, 2_183_001];
/** Near each other on the globe, but not on a plan. */
const ACROSS: readonly Position[] = [
  [180, 10],
  [-175, 10],
];

const pointsAt = (positions: readonly Position[], crs?: unknown) =>
  ({
    type: "FeatureCollection",
    ...(crs !== undefined && { crs }),
    features: positions.map((coordinates, id) => ({
      type: "Feature",
      id,
      properties: { id },
      geometry: { type: "Point", coordinates },
    })),
  }) as FeatureCollection;

const named = (name: string) => ({ type: "name", properties: { name } });
const answering = (body: BodyInit) => createHonua({ fetch: async () => new Response(body) });

type Open = (positions: readonly Position[], crs?: string) => Promise<HonuaSource<any>>;

const openMemory: Open = async (positions, crs) =>
  createHonua().open({ features: pointsAt(positions, crs && named(crs)) });
const openGeoJson: Open = (positions, crs) =>
  answering(JSON.stringify(pointsAt(positions, crs && named(crs)))).open("https://files.test/places.geojson");
const openStac: Open = (positions, crs) =>
  answering(JSON.stringify(pointsAt(positions, crs && named(crs)))).open("https://files.test/items.json", {
    protocol: "stac",
  });

interface ParquetFile {
  readonly crs?: string | null;
  readonly bbox?: readonly number[];
  readonly rowGroups?: readonly object[];
}

const openParquet = (positions: readonly Position[], { crs, bbox, rowGroups }: ParquetFile = {}) => {
  const columns = { geometry: { ...(crs !== undefined && { crs }), ...(bbox && { bbox }) } };
  const geo = JSON.stringify({ version: "2.0.0", primary_column: "geometry", columns });
  const rows = positions.map((coordinates, id) => ({ id, geometry: { type: "Point", coordinates } }));
  const driver = {
    parquetMetadata: () => ({
      num_rows: BigInt(rows.length),
      schema: [{ name: "id" }, { name: "geometry" }],
      key_value_metadata: [{ key: "geo", value: geo }],
      ...(rowGroups && { row_groups: rowGroups }),
    }),
    parquetReadObjects: async () => rows,
  };
  return answering(new Uint8Array(8)).geoparquet("https://files.test/places.parquet", { driver });
};

const flatGeobufFile: Open = async (positions, crs = "EPSG:4326") =>
  openFlatGeobufSource(
    answering(new Uint8Array(serialize(pointsAt(positions), Number(crs.split(":")[1])))),
    "https://files.test/places.fgb",
    { driver: flatgeobuf },
  );
const openFlatGeobuf: Open = flatGeobufFile;

const LOCAL: readonly [string, Open][] = [
  ["memory", openMemory],
  ["GeoJSON", openGeoJson],
  ["a static STAC file", openStac],
];

describe.each(LOCAL)("the coordinate system of rows from %s", (_name, open) => {
  it("is longitude and latitude, in any spelling, and no other can be asked for", async () => {
    const source = await open([HILO]);
    expect((await source.query({ crs: "urn:ogc:def:crs:EPSG::4326" })).crs).toBe("OGC:CRS84");
    for (const read of [source.query, source.count, source.extent]) {
      const refusal = read.call(source, { crs: 3857 });
      await expect(refusal).rejects.toThrow(HonuaCapabilityNotSupportedError);
      await expect(refusal).rejects.toThrow("crs EPSG:3857");
    }
    await expect(source.query({ crs: 3857, limit: 0 })).rejects.toThrow("crs EPSG:3857");
  });

  it("is the one that the collection declares", async () => {
    const source = await open([HILO_IN_METERS], "urn:ogc:def:crs:EPSG::32604");
    expect((await source.query()).crs).toBe(UTM);
    expect((await source.query({ crs: 32604 })).features).toHaveLength(1);
    await expect(source.query({ crs: 4326 })).rejects.toThrow("crs OGC:CRS84");
  });
});

it.each(LOCAL)("%s describes the declared coordinate system", async (_name, open) => {
  expect((await (await open([HILO_IN_METERS], UTM)).inspect()).crs).toBe(UTM);
  expect((await (await open([HILO])).inspect()).crs).toBe("OGC:CRS84");
});

const PROJECTED: readonly [string, () => Promise<HonuaSource<any>>][] = [
  ["memory", () => openMemory([HILO_IN_METERS], UTM)],
  ["GeoJSON", () => openGeoJson([HILO_IN_METERS], UTM)],
  ["FlatGeobuf", () => openFlatGeobuf([HILO_IN_METERS], UTM)],
  [
    "GeoParquet with a declared area",
    () => openParquet([HILO_IN_METERS], { crs: UTM, bbox: [...HILO_IN_METERS, ...HILO_IN_METERS] }),
  ],
  ["GeoParquet without a declared area", () => openParquet([HILO_IN_METERS], { crs: UTM })],
  [
    "GeoParquet with an area for each part",
    () => {
      const [x, y] = HILO_IN_METERS;
      const bbox = { xmin: x, ymin: y, xmax: x, ymax: y };
      const column = { meta_data: { path_in_schema: ["geometry"], geospatial_statistics: { bbox } } };
      return openParquet([HILO_IN_METERS], { crs: UTM, rowGroups: [{ num_rows: 1n, columns: [column] }] });
    },
  ],
  ["GeoParquet without a named system", () => openParquet([HILO_IN_METERS], { crs: null })],
];

describe.each(PROJECTED)("an area in degrees over a projected file: %s", (_name, open) => {
  const inDegrees: Geometry = {
    type: "Polygon",
    coordinates: [
      [
        [-161, 18],
        [-154, 18],
        [-154, 23],
        [-161, 18],
      ],
    ],
  };

  it("is refused, because it would match no row", async () => {
    const source = await open();
    for (const query of [
      { bbox: HAWAII },
      { bbox: HAWAII, limit: 1 },
      { intersects: inDegrees },
      { within: inDegrees },
    ])
      await expect(source.query(query)).rejects.toThrow("an area in degrees");
    await expect(source.count({ bbox: HAWAII })).rejects.toThrow(HonuaCapabilityNotSupportedError);
    await expect(source.extent({ bbox: HAWAII })).rejects.toThrow(HonuaCapabilityNotSupportedError);
  });

  it("does not stop an area in the units of the file", async () => {
    const source = await open();
    expect((await source.query({ bbox: AROUND_HILO_IN_METERS })).features).toHaveLength(1);
    expect((await source.query({ bbox: [0, 0, 1000, 1000] })).features).toEqual([]);
  });

  it("is refused as a drawing for the view of a map", async () => {
    const loader = new RowLoader(await open(), { load: "viewport" });
    await expect(loader.load({ visibleArea: HAWAII })).rejects.toThrow("drawing ");
  });
});

it("an area in degrees around the origin of a projected world file is refused", async () => {
  const source = await openMemory(
    [
      [-2e7, -1e7],
      [2e7, 1e7],
      [10, 10],
    ],
    "EPSG:3857",
  );
  await expect(source.query({ bbox: [0, 0, 20, 20] })).rejects.toThrow("an area in degrees over EPSG:3857");
});

it("a small area of a plan without a named system is not taken for degrees", async () => {
  const plan: Position[] = [
    [10, 10],
    [900, 900],
  ];
  const source = await openParquet(plan, { crs: null });
  expect((await source.query({ bbox: [0, 0, 20, 20] })).features).toHaveLength(1);
});

it("a row outside the world does not stop an area over longitude and latitude", async () => {
  const source = await openMemory([HILO, [999, 999]]);
  expect((await source.query({ bbox: HAWAII })).features).toHaveLength(1);
});

const FLAT: BBox = [-161, 18, -154, 23];
const TALL: BBox = [-161, 18, -10, -154, 23, 4000];
const WEST: BBox = [-170, 18, -10, -165, 23, 4000];

describe("a box with heights", () => {
  it.each<[string, () => Promise<HonuaSource<any>>]>([
    ["memory", () => openMemory([HILO])],
    ["GeoJSON", () => openGeoJson([HILO])],
    ["FlatGeobuf", () => openFlatGeobuf([HILO])],
    ["GeoParquet", () => openParquet([HILO])],
    ["GeoParquet with a declared area", () => openParquet([HILO], { bbox: FLAT })],
    ["GeoParquet with a declared area with heights", () => openParquet([HILO], { bbox: TALL })],
  ])("selects by its sides: %s", async (_name, open) => {
    const source = await open();
    expect((await source.query({ bbox: TALL })).features).toHaveLength(1);
    expect((await source.query({ bbox: TALL, limit: 1 })).features).toHaveLength(1);
    expect((await source.query({ bbox: WEST })).features).toEqual([]);
  });
});

describe("the area of a file, given with heights", () => {
  it("is reported for GeoParquet as the area of its rows", async () => {
    const source = await openParquet([HILO], { bbox: TALL });
    expect((await source.inspect()).bbox).toEqual(FLAT);
    expect(await source.extent()).toEqual(FLAT);
    expect((await source.query({ bbox: FLAT })).features).toHaveLength(1);
  });

  it("is reported for static STAC as the area of its rows", async () => {
    const file = JSON.stringify({ ...pointsAt([HILO]), bbox: TALL });
    const source = await answering(file).open("https://files.test/items.json", { protocol: "stac" });
    expect((await source.inspect()).bbox).toEqual(FLAT);
  });
});

describe("a box with heights that leaves the SDK", () => {
  it("limits what a map loads of its visible area", async () => {
    const asked: unknown[] = [];
    const source = await openMemory([HILO]);
    const query = source.query.bind(source);
    source.query = (wanted) => {
      asked.push(wanted?.bbox);
      return query(wanted);
    };
    await new RowLoader(source, { load: "viewport", bbox: TALL }).load({ visibleArea: [-156, 19, -150, 21] });
    expect(asked[0]).toEqual([-156, 19, -154, 21]);
  });

  it("is sent to a feature layer as its sides", async () => {
    const sent: URLSearchParams[] = [];
    const client = createHonua({
      fetch: async (input) => {
        sent.push(new URL(String(input)).searchParams);
        return Response.json({ type: "FeatureCollection", features: [] });
      },
    });
    await (await client.open("https://gis.test/rest/services/roads/FeatureServer/0")).query({ bbox: TALL });
    expect(JSON.parse(sent[0].get("geometry") ?? "")).toEqual({ xmin: -161, ymin: 18, xmax: -154, ymax: 23 });
  });
});

it.each<[string, () => Promise<HonuaSource<any>>]>([
  ["memory", () => openMemory(ACROSS, "urn:site:plan")],
  ["GeoJSON", () => openGeoJson(ACROSS, UTM)],
  ["FlatGeobuf", () => openFlatGeobuf(ACROSS, UTM)],
  ["GeoParquet", () => openParquet(ACROSS, { crs: UTM })],
])("a box in the system of the rows does not go on at the other side of 180: %s", async (_name, open) => {
  const { features } = await (await open()).query({ bbox: [170, 0, 190, 50] });
  expect(features.map(({ geometry }) => geometry.coordinates)).toEqual([[180, 10]]);
});
