import { type HonuaClient, createHonua } from "@honua/sdk";
import { registerCogProtocol } from "@honua/sdk/cog";
import { writeArrayBuffer } from "geotiff";
import { expect, it, vi } from "vitest";

type TileHandler = (request: { url: string; type?: string }, abort: AbortController) => Promise<{ data: unknown }>;

/** The parts of a map library that mounting raster and vector tile sources touches. */
function createMapLibrary() {
  const handlers = new Map<string, TileHandler>();
  const sources = new Map<string, Record<string, unknown>>();
  class Map_ {
    addSource = (id: string, source: Record<string, unknown>) => sources.set(id, source);
    getSource = (id: string) => sources.get(id);
    addLayer() {}
    loaded = () => true;
    isStyleLoaded = () => true;
    on() {}
    off() {}
    once(_event: string, ready: () => void) {
      ready();
    }
    remove() {}
  }
  return {
    Map: Map_,
    handlers,
    sources,
    addProtocol: (scheme: string, handler: TileHandler) => handlers.set(scheme, handler),
    removeProtocol: (scheme: string) => handlers.delete(scheme),
    readTile(url: string) {
      return handlers.get(url.split("://")[0])!({ url, type: "arrayBuffer" }, new AbortController());
    },
  };
}

function rangeServer(files: Readonly<Record<string, ArrayBuffer>>) {
  const requests: { path: string; key: string | null; range: string | null }[] = [];
  const serve: typeof fetch = async (address, init) => {
    const headers = new Headers(init?.headers);
    const range = headers.get("range");
    const path = new URL(String(address)).pathname;
    requests.push({ path, key: headers.get("x-api-key"), range });
    const [, start, end] = /bytes=(\d+)-(\d+)/.exec(range ?? "") ?? [];
    const file = files[path];
    const bytes = file.slice(Number(start), Number(end) + 1);
    const contentRange = `bytes ${start}-${Number(start) + bytes.byteLength - 1}/${file.byteLength}`;
    return new Response(bytes, { status: 206, headers: { "Content-Range": contentRange, ETag: '"v1"' } });
  };
  return { requests, serve };
}

/** One uncompressed vector tile at zoom 0. */
function archiveWithOneTile(tile: Uint8Array): ArrayBuffer {
  const directory = Uint8Array.from([1, 0, 1, tile.length, 1]);
  const bytes = new Uint8Array(127 + directory.length + tile.length);
  bytes.set(new TextEncoder().encode("PMTiles"));
  const view = new DataView(bytes.buffer);
  view.setUint8(7, 3);
  view.setBigUint64(8, 127n, true);
  view.setBigUint64(16, BigInt(directory.length), true);
  view.setBigUint64(56, BigInt(127 + directory.length), true);
  view.setBigUint64(64, BigInt(tile.length), true);
  view.setUint8(97, 1);
  view.setUint8(98, 1);
  view.setUint8(99, 1);
  bytes.set(directory, 127);
  bytes.set(tile, 127 + directory.length);
  return bytes.buffer;
}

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

const mountOn = (client: HonuaClient, library: unknown, source: string) =>
  client.mount({} as HTMLElement, { source: { url: source, id: `layer-${Math.random()}` }, maplibre: library });

const TILE = Uint8Array.from([9, 8, 7]);
const FORMATS = [
  { file: "/parcels.pmtiles", build: async () => archiveWithOneTile(TILE), address: (s: any) => `${s.url}/0/0/0` },
  { file: "/dem.tif", build: elevation, address: (s: any) => s.tiles[0].replace("{z}/{x}/{y}", "0/0/0") },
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
    const { data } = await library.readTile(format.address(source));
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
    await library.readTile(source.tiles[0].replace("{z}/{x}/{y}", "0/0/0"));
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
  expect([...library.handlers.keys()].filter((scheme) => scheme !== "pmtiles")).toEqual([]);

  library.addProtocol = register;
  const later = await mountOn(client, library, url);
  const [source] = [...library.sources.values()].slice(-1);
  // An archive that is still open keeps its address, and the next one gets a number.
  expect(format.address(source)).not.toContain("#2");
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
  await library.readTile(`${source.url}/0/0/0`);
  version = 2;
  const { data } = await library.readTile(`${source.url}/0/0/0`);
  expect([...(data as Uint8Array)]).toEqual([...TILE]);
  await map.dispose();
});
