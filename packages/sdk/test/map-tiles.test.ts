import { createHonua } from "@honua/sdk";
import { registerCogProtocol } from "@honua/sdk/cog";
import { fromCustomClient, writeArrayBuffer } from "geotiff";
import { expect, it, vi } from "vitest";
import { archiveWithOneTile, createMapLibrary, mountOn, rangeServer } from "./support/map-library.js";

async function elevation(): Promise<ArrayBuffer> {
  return (await writeArrayBuffer(new Uint8Array(256 * 256).fill(7), {
    width: 256,
    height: 256,
    ModelPixelScale: [360 / 256, 170 / 256, 0],
    ModelTiepoint: [0, 0, 0, -180, 85, 0],
    GeographicTypeGeoKey: 4326,
    GTModelTypeGeoKey: 2,
  })) as ArrayBuffer;
}

const TILE = Uint8Array.from([9, 8, 7]);
const tileOf = (source: any): string => source.tiles[0].replace("{z}/{x}/{y}", "0/0/0");
const FORMATS = [
  { file: "/parcels.pmtiles", build: async () => archiveWithOneTile(TILE) },
  { file: "/dem.tif", build: elevation },
];

it.each(FORMATS)("reads $file tiles for each mounted map as the client that opened it", async (format) => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("Tiles must use the client's own requests")));
  const { requests, serve } = rangeServer({ [format.file]: await format.build() });
  const library = createMapLibrary();
  const clients = ["first", "second"].map((apiKey) =>
    createHonua({ baseUrl: "https://gis.example.org", apiKey, fetch: serve }),
  );
  const mounted = [];
  for (const client of clients) mounted.push(await mountOn(client, library, `https://gis.example.org${format.file}`));

  for (const [index, source] of [...library.sources.values()].entries()) {
    requests.length = 0;
    const { data } = await library.readTile(tileOf(source));
    expect((data as Uint8Array).byteLength).toBeGreaterThan(0);
    expect(requests.length).toBeGreaterThan(0);
    expect(requests.every(({ range }) => range?.startsWith("bytes="))).toBe(true);
    expect(new Set(requests.map(({ key }) => key))).toEqual(new Set([["first", "second"][index]]));
  }
  vi.unstubAllGlobals();
  for (const map of mounted) await map.dispose();
});

it("stops serving a disposed map's tiles and gives a later map the current client's sign-in", async () => {
  const { requests, serve } = rangeServer({ "/dem.tif": await elevation() });
  const library = createMapLibrary();
  for (const apiKey of ["first", "second"]) {
    const client = createHonua({ baseUrl: "https://gis.example.org", apiKey, fetch: serve });
    const map = await mountOn(client, library, "https://gis.example.org/dem.tif");
    requests.length = 0;
    const [source] = [...library.sources.values()].slice(-1) as { tiles: string[] }[];
    await library.readTile(tileOf(source));
    expect(new Set(requests.map(({ key }) => key))).toEqual(new Set([apiKey]));
    await map.dispose();
    expect(library.handlers.size).toBe(0);
  }
});

it.each(FORMATS)("stops serving $file when the map is disposed as soon as its tiles are open", async (format) => {
  const { serve } = rangeServer({ [format.file]: await format.build(), "/base.tif": await elevation() });
  const library = createMapLibrary();
  const client = createHonua({ baseUrl: "https://gis.example.org", fetch: serve });
  const map = await mountOn(client, library, "https://gis.example.org/base.tif");
  const register = library.addProtocol;
  library.addProtocol = (scheme, handler) => {
    void map.dispose();
    return register(scheme, handler);
  };
  const url = `https://gis.example.org${format.file}`;
  await expect(map.addLayer({ url, id: "late" })).rejects.toMatchObject({ code: "honua.aborted" });
  expect(library.sources.has("late")).toBe(false);
  expect([...library.handlers.keys()].filter((scheme) => scheme !== "honua-pmtiles")).toEqual([]);

  library.addProtocol = register;
  const later = await mountOn(client, library, url);
  const [source] = [...library.sources.values()].slice(-1);
  // An archive that is still open keeps its address, and the next one gets a number.
  expect(tileOf(source)).not.toContain("#2");
  await later.dispose();
});

it("keeps imagery an app registered itself apart from a mounted source", async () => {
  const { requests, serve } = rangeServer({ "/dem.tif": await elevation() });
  const library = createMapLibrary();
  const [app, other] = ["app", "other"].map((apiKey) =>
    createHonua({ baseUrl: "https://gis.example.org", apiKey, fetch: serve }),
  );
  const unregister = await registerCogProtocol(app, library);
  const map = await mountOn(other, library, "https://gis.example.org/dem.tif");
  const ownTile = `cog://${encodeURIComponent("https://gis.example.org/dem.tif")}/0/0/0`;
  requests.length = 0;
  await library.readTile(ownTile);
  expect(new Set(requests.map(({ key }) => key))).toEqual(new Set(["app"]));
  await map.dispose();
  await library.readTile(ownTile);
  unregister();
  expect(library.handlers.size).toBe(0);
});

it("reads an image with the driver of the caller", async () => {
  const { serve } = rangeServer({ "/dem.tif": await elevation() });
  const library = createMapLibrary();
  const driver = { fromCustomClient: vi.fn(fromCustomClient) };
  const honua = createHonua({ fetch: serve });
  const source = await honua.open("https://gis.example.org/dem.tif", { driver });
  const map = await honua.mount({} as HTMLElement, { source, maplibre: library });
  await library.readTile(tileOf(library.sources.get("dem")));
  expect(driver.fromCustomClient).toHaveBeenCalled();
  await map.dispose();
});

it("leaves the handler that an app registered for its own archives in place", async () => {
  const { serve } = rangeServer({ "/parcels.pmtiles": archiveWithOneTile(TILE) });
  const library = createMapLibrary();
  const ownHandler = async () => ({ data: "the app's own tile" });
  library.addProtocol("pmtiles", ownHandler);
  const client = createHonua({ baseUrl: "https://gis.example.org", fetch: serve });
  const map = await mountOn(client, library, "https://gis.example.org/parcels.pmtiles");
  expect(library.handlers.get("pmtiles")).toBe(ownHandler);
  const [source] = library.sources.values();
  expect((await library.readTile(tileOf(source))).data).toEqual(TILE);
  await map.dispose();
  expect(library.handlers.get("pmtiles")).toBe(ownHandler);
});

it("reads an archive again when it changed on the server", async () => {
  const { serve } = rangeServer({ "/parcels.pmtiles": archiveWithOneTile(TILE) });
  let version = 1;
  const changing: typeof fetch = async (address, init) => {
    const response = await serve(address, init);
    response.headers.set("etag", `"v${version}"`);
    return response;
  };
  const library = createMapLibrary();
  const client = createHonua({ baseUrl: "https://gis.example.org", fetch: changing });
  const map = await mountOn(client, library, "https://gis.example.org/parcels.pmtiles");
  const [source] = library.sources.values();
  await library.readTile(tileOf(source));
  version = 2;
  const { data } = await library.readTile(tileOf(source));
  expect([...(data as Uint8Array)]).toEqual([...TILE]);
  await map.dispose();
});
