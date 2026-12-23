import { createHonua } from "@honua/sdk";
import { writeArrayBuffer } from "geotiff";
import { describe, expect, it } from "vitest";
import { createMapLibrary, rangeServer } from "./support/map-library.js";

const SIDE = 16;
const ADDRESS = "https://gis.example.org/dem.tif";
const PROJECTED = 1;
const GEOGRAPHIC = 2;
const USER_DEFINED = 32767;

const DEGREES = { bounds: [-156, 20, -155, 21], keys: { GTModelTypeGeoKey: GEOGRAPHIC, GeographicTypeGeoKey: 4326 } };
const UTM = {
  bounds: [240_000, 2_180_000, 250_000, 2_190_000],
  keys: { GTModelTypeGeoKey: PROJECTED, ProjectedCSTypeGeoKey: 32604 },
};
const MERCATOR = {
  bounds: [-17_366_000, 2_273_000, -17_254_000, 2_391_000],
  keys: { GTModelTypeGeoKey: PROJECTED, ProjectedCSTypeGeoKey: 3857 },
};
const OWN_SYSTEM = {
  bounds: [0, 0, 1000, 1000],
  keys: { GTModelTypeGeoKey: PROJECTED, ProjectedCSTypeGeoKey: USER_DEFINED },
};
const UNNAMED_PROJECTION = {
  bounds: [0, 0, 1000, 1000],
  keys: { GTModelTypeGeoKey: PROJECTED, GeographicTypeGeoKey: 4326 },
};

type Image = Readonly<{ bounds: number[]; keys: Record<string, number> }>;

async function serve({ bounds: [west, south, east, north], keys }: Image) {
  const file = await writeArrayBuffer(new Uint8Array(SIDE * SIDE).fill(7), {
    width: SIDE,
    height: SIDE,
    ModelPixelScale: [(east - west) / SIDE, (north - south) / SIDE, 0],
    ModelTiepoint: [0, 0, 0, west, north, 0],
    ...keys,
  });
  return createHonua({ fetch: rangeServer({ "/dem.tif": file as ArrayBuffer }).serve, retries: 0 });
}

async function mount(image: Image, place: { readonly center?: [number, number]; readonly zoom?: number } = {}) {
  const maplibre = createMapLibrary();
  await (await serve(image)).mount({} as HTMLElement, { source: ADDRESS, maplibre, ...place });
  return maplibre;
}

describe("the bounds of an image", () => {
  it.each([
    ["degrees", DEGREES, "OGC:CRS84"],
    ["the meters of a zone", UTM, "EPSG:32604"],
    ["the meters of a web map", MERCATOR, "EPSG:3857"],
    ["a system of its own", OWN_SYSTEM, undefined],
    ["a projection without a name", UNNAMED_PROJECTION, undefined],
  ])("are named in %s", async (_what, image, crs) => {
    const source = await (await serve(image)).open(ADDRESS);
    const metadata = await source.inspect();
    expect(metadata.crs).toBe(crs);
    for (const [side, value] of image.bounds.entries()) expect(metadata.bbox?.[side]).toBeCloseTo(value, 6);
  });

  it("are refused in a system that the file does not have", async () => {
    const source = await (await serve(UTM)).open(ADDRESS);
    expect(await source.extent({ crs: 32604 })).toEqual(UTM.bounds);
    await expect(source.extent({ crs: 4326 })).rejects.toMatchObject({ code: "honua.capability.unsupported" });
  });
});

describe("a mounted image", () => {
  it.each([
    ["degrees", DEGREES, DEGREES.bounds],
    ["the meters of a web map", MERCATOR, [-156.001, 20.001, -154.995, 20.992]],
  ])("moves the map to its area in %s", async (_what, image, expected) => {
    const { areas } = await mount(image);
    expect(areas).toHaveLength(1);
    for (const [side, value] of (areas as number[][][]).flat(2).entries()) expect(value).toBeCloseTo(expected[side], 2);
  });

  it("moves the map no further than the poles when its outer pixels reach over them", async () => {
    const { areas } = await mount({ ...DEGREES, bounds: [-180.125, -90.125, 179.875, 90.125] });
    const [west, south, east, north] = (areas as number[][][]).flat(2);
    expect([south, north]).toEqual([-90, 90]);
    expect([west, east]).toEqual([expect.closeTo(-180.125, 6), expect.closeTo(179.875, 6)]);
  });

  it("leaves the map where the caller put it", async () => {
    expect((await mount(DEGREES, { zoom: 3 })).areas).toEqual([]);
  });

  it("is refused when it names degrees but has bounds in meters", async () => {
    const mislabelled = { ...DEGREES, bounds: UTM.bounds };
    await expect(mount(mislabelled)).rejects.toMatchObject({ code: "honua.capability.unsupported" });
  });

  it.each([
    ["EPSG:32604", UTM],
    ["a system of its own", OWN_SYSTEM],
    ["a projection without a name", UNNAMED_PROJECTION],
  ])("is refused in %s, which the map cannot draw", async (_what, image) => {
    await expect(mount(image)).rejects.toMatchObject({ code: "honua.capability.unsupported" });
  });
});

it("a mounted image is not read any further when the caller gives up", async () => {
  const opening = new AbortController();
  const signals: (AbortSignal | null | undefined)[] = [];
  const honua = createHonua({
    retries: 0,
    fetch: (_input, init) => {
      signals.push(init?.signal);
      return new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        opening.abort();
      });
    },
  });
  const options = { source: ADDRESS, maplibre: createMapLibrary(), signal: opening.signal };
  await expect(honua.mount({} as HTMLElement, options)).rejects.toMatchObject({ name: "HonuaAbortError" });
  expect(signals.every((signal) => signal?.aborted)).toBe(true);
});
