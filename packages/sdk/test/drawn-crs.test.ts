import { HonuaCapabilityNotSupportedError, type MountOptions, createHonua } from "@honua/sdk";
import type { BBox, FeatureCollection, Position } from "geojson";
import { describe, expect, it } from "vitest";
import { createMapLibrary } from "./support/map-library.js";

const HILO: Position = [-155.09, 19.72];
const HILO_IN_METERS: Position = [909_000, 2_183_000];

interface StoredFile {
  /** The system as the footer names it; `null` leaves it undefined. */
  readonly crs?: unknown;
  /** The system in the type of the Parquet column. */
  readonly columnCrs?: string;
  readonly position?: Position;
  readonly rowCount?: number;
  readonly hasShapes?: boolean;
  readonly hasDeclaredArea?: boolean;
}

const openFile = (file: StoredFile, metadata: object[] = []) => {
  const { crs, columnCrs, position = HILO, rowCount = 1, hasShapes = true, hasDeclaredArea = true } = file;
  const geometry = hasShapes ? { type: "Point", coordinates: position } : null;
  const columns = {
    geometry: { ...(crs !== undefined && { crs }), ...(hasDeclaredArea && { bbox: [...position, ...position] }) },
  };
  const geo = { key: "geo", value: JSON.stringify({ version: "2.0.0", primary_column: "geometry", columns }) };
  const driver = {
    parquetMetadata: () => ({
      num_rows: BigInt(rowCount),
      schema: [{ name: "id" }, { name: "geometry", logical_type: { type: "GEOMETRY", crs: columnCrs } }],
      key_value_metadata: columnCrs ? metadata : [geo],
    }),
    parquetReadObjects: async () => Array.from({ length: rowCount }, (_, id) => ({ id, geometry })),
  };
  const honua = createHonua({ fetch: async () => new Response(new Uint8Array(8)) });
  return honua.geoparquet("https://files.test/places.parquet", { driver });
};

async function mountFile(file: StoredFile) {
  const library = createMapLibrary();
  await using honua = createHonua();
  await honua.mount({} as HTMLElement, { source: await openFile(file), maplibre: library });
  return [...library.sources.values()];
}

const projected = (code: number) => ({ type: "ProjectedCRS", name: "a plane", id: { authority: "EPSG", code } });

describe("a map of the rows of a file", () => {
  it.each<[string, StoredFile]>([
    ["WGS 84", { crs: "EPSG:4326" }],
    ["NAD83, which agrees with it to two meters", { crs: "EPSG:4269" }],
    ["no named system, with positions in degrees", { crs: null }],
    ["a system without a code, with positions in degrees", { crs: { name: "Local degrees" } }],
  ])("draws %s", async (_system, file) => {
    expect(await mountFile(file)).toMatchObject([{ data: { features: [{ geometry: { coordinates: HILO } }] } }]);
  });

  it.each<[string, StoredFile, string]>([
    ["UTM", { crs: projected(32604), position: HILO_IN_METERS }, "EPSG:32604"],
    ["Web Mercator near its origin", { crs: projected(3857), position: [12, 34] }, "EPSG:3857"],
    ["degrees on another globe", { crs: "EPSG:4267" }, "EPSG:4267"],
    ["no named system, with positions in meters", { crs: null, position: HILO_IN_METERS }, "undefined"],
    [
      "no named system, too many rows to load whole",
      { crs: null, position: HILO_IN_METERS, rowCount: 10_001 },
      "undefined",
    ],
    ["a system without a code, with positions in meters", { crs: { name: "Site" }, position: HILO_IN_METERS }, "Site"],
  ])("refuses %s instead of drawing it at a wrong place", async (_system, file, name) => {
    const refusal = mountFile(file);
    await expect(refusal).rejects.toBeInstanceOf(HonuaCapabilityNotSupportedError);
    await expect(refusal).rejects.toThrow(`drawing ${name}`);
  });
});

it.each([4152, 4171, 6322, 8255, 4258, 4612, 4619, 4759, 4937, 6318, 6319, 9057])(
  "a map draws EPSG:%i, whose degrees are those of WGS 84",
  async (code) => {
    expect(await mountFile({ crs: `EPSG:${code}` })).toHaveLength(1);
  },
);

it("a map accepts a file in meters whose rows have no shapes", async () => {
  expect(await mountFile({ crs: projected(32604), hasShapes: false })).toHaveLength(1);
});

it("a map does not move to an area in meters before it refuses the rows", async () => {
  const maplibre = createMapLibrary();
  const source = await openFile({ crs: null, position: HILO_IN_METERS, rowCount: 10_001 });
  const refusal = createHonua().mount({} as HTMLElement, { source, maplibre });
  await expect(refusal).rejects.toThrow("drawing undefined");
  expect(maplibre.areas).toEqual([]);
});

describe("a map of a file with too many rows to load whole", () => {
  const HAWAII: BBox = [-161, 18, -154, 23];
  const mountLargeFile = async (file: StoredFile, query?: MountOptions["query"]) => {
    const maplibre = createMapLibrary(HAWAII);
    const source = await openFile({ rowCount: 10_001, ...file });
    await createHonua().mount({} as HTMLElement, { source, maplibre, query });
    return [...maplibre.sources.values()] as { data: FeatureCollection }[];
  };

  it.each<[string, StoredFile]>([
    ["UTM", { crs: projected(32604) }],
    ["no named system", { crs: null }],
    ["no named system and no declared area", { crs: null, hasDeclaredArea: false }],
  ])("refuses positions in meters, of which none is in view: %s", async (_system, file) => {
    await expect(mountLargeFile({ ...file, position: HILO_IN_METERS })).rejects.toThrow("drawing ");
  });

  it("refuses them also when the query has an area in meters", async () => {
    const [x, y] = HILO_IN_METERS;
    const mounted = mountLargeFile(
      { crs: projected(32604), position: HILO_IN_METERS },
      { bbox: [x - 1, y - 1, x + 1, y + 1] },
    );
    await expect(mounted).rejects.toThrow("drawing EPSG:32604");
  });

  it("accepts positions in degrees, of which none is in view", async () => {
    const [mounted] = await mountLargeFile({ crs: null, hasDeclaredArea: false, position: [10, 50] });
    expect(mounted.data.features).toEqual([]);
  });
});

describe("the coordinate system of a GeoParquet file", () => {
  const projjson = JSON.stringify(projected(32604));
  it.each<[string, string, string]>([
    ["a code", "srid:32604", "EPSG:32604"],
    ["a name", "EPSG:32604", "EPSG:32604"],
    ["a definition", projjson, "EPSG:32604"],
    ["the key of a definition", "projjson:plane", "EPSG:32604"],
    ["longitude and latitude", "OGC:CRS84", "OGC:CRS84"],
  ])("comes from the type of its column when it has no other: %s", async (_form, columnCrs, name) => {
    const source = await openFile({ columnCrs }, [{ key: "plane", value: projjson }]);
    expect((await source.inspect()).crs).toBe(name);
    expect((await source.query()).crs).toBe(name);
  });

  it("is not made up when the file leaves it undefined", async () => {
    const source = await openFile({ crs: null });
    expect((await source.inspect()).crs).toBeUndefined();
    expect((await source.query()).crs).toBeNull();
    await expect(source.query({ crs: 4326 })).rejects.toThrow(HonuaCapabilityNotSupportedError);
  });

  it("is the only one that a query can ask for", async () => {
    const source = await openFile({ crs: "EPSG:4326" });
    expect((await source.query({ crs: 4326 })).crs).toBe("OGC:CRS84");
    await expect(source.query({ crs: 3857 })).rejects.toThrow("crs EPSG:3857");
    await expect(source.query({ crs: 3857, bbox: [0, 0, 1, 1] })).rejects.toThrow("crs EPSG:3857");
  });
});

it("rows whose system is still being checked do not replace the features of the app", async () => {
  const library = createMapLibrary();
  const shown: unknown[] = [];
  library.sources.set = (id, source) =>
    Map.prototype.set.call(library.sources, id, { ...source, setData: (data: unknown) => shown.push(data) });
  const source = await openFile({ crs: null });
  await using honua = createHonua();
  const mounted = await honua.mount({} as HTMLElement, { source, maplibre: library });

  let answer = (_metadata: Awaited<ReturnType<typeof source.inspect>>) => {};
  const metadata = await source.inspect();
  const isAsked = new Promise<void>((resolve) => {
    source.inspect = () => {
      resolve();
      return new Promise((settle) => {
        answer = settle;
      });
    };
  });
  const filtered = mounted.setFilter({ op: "isNotNull", field: "id" });
  await isAsked;
  mounted.setFeatures([]);
  answer(metadata);
  await filtered;
  expect(shown).toEqual([{ type: "FeatureCollection", features: [] }]);
});
