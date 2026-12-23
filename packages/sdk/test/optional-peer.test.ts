import { type HonuaClient, createHonua } from "@honua/sdk";
import { openFlatGeobufSource } from "@honua/sdk/cloud-native";
import { registerCogProtocol } from "@honua/sdk/cog";
import { createDeckOverlay } from "@honua/sdk/deck";
import { reprojectPoint } from "@honua/sdk/geometry";
import { loadTurfSpatialEngine } from "@honua/sdk/spatial";
import { afterEach, expect, it, vi } from "vitest";

const LIBRARIES = {
  "@deck.gl/mapbox": () => createDeckOverlay({ map: { addControl: () => {}, removeControl: () => {} } } as never, {}),
  "@turf/turf": () => loadTurfSpatialEngine(),
  flatgeobuf: (honua: HonuaClient) => openFlatGeobufSource(honua, "https://files.test/a.fgb").query(),
  geotiff: (honua: HonuaClient) => registerCogProtocol(honua, { addProtocol: () => {} }),
  hyparquet: async (honua: HonuaClient) => (await honua.geoparquet("https://files.test/a.parquet")).query(),
  "maplibre-gl": (honua: HonuaClient) => honua.mount("#map", {}),
  pmtiles: (honua: HonuaClient) =>
    honua.mount({} as HTMLElement, {
      source: "https://files.test/a.pmtiles",
      maplibre: { addProtocol: () => {}, Map: class {} } as never,
    }),
  proj4: () => reprojectPoint([1, 2], "EPSG:3857", "EPSG:4326"),
};
const MODULES: Partial<Record<string, string>> = { flatgeobuf: "flatgeobuf/generic" };

afterEach(() => vi.resetModules());

it.each(Object.entries(LIBRARIES))("without %s, the error names the package to install", async (name, use) => {
  const module = MODULES[name] ?? name;
  vi.doMock(module, () => Promise.reject(new Error("The optional package is not installed")));
  await using honua = createHonua({ fetch: async () => new Response(new Uint8Array(8)) });
  try {
    await expect(use(honua)).rejects.toMatchObject({
      code: "honua.capability.unsupported",
      message: expect.stringContaining(`npm install ${name}`),
    });
  } finally {
    vi.doUnmock(module);
  }
});

it("says that a driver of the caller lacks the function that is needed", async () => {
  await using honua = createHonua({ fetch: async () => new Response(new Uint8Array(8)) });
  const source = await honua.open("https://files.test/a.fgb", { driver: {} });
  await expect(source.query()).rejects.toThrow('it has no "deserialize"');
});
