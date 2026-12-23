import { createHonua } from "@honua/sdk";
import * as pmtiles from "pmtiles";
import { expect, it, vi } from "vitest";
import { archiveWithOneTile, createMapLibrary, rangeServer } from "./support/map-library.js";

const TILE = Uint8Array.from([9, 8, 7]);
const PNG_TILES = 2;
const ADDRESS = "https://gis.example.org/city.pmtiles";
const METADATA = {
  vector_layers: [{ id: "roads" }, { id: "zones" }],
  tilestats: {
    layers: [
      {
        layer: "zones",
        attributes: [
          { attribute: "use", values: ["home", "shop"] },
          { attribute: "value", count: 500, values: [3], min: 0, max: 1000 },
          { attribute: "floors", count: 2, values: [1, 9], min: 1, max: 9 },
        ],
      },
    ],
  },
};

type Archive = Parameters<typeof archiveWithOneTile>[1];
type MountOptions = Partial<Parameters<ReturnType<typeof createHonua>["mount"]>[1]>;

async function mountArchive(archive: Archive, options: MountOptions = {}) {
  const { serve } = rangeServer({ "/city.pmtiles": archiveWithOneTile(TILE, archive) });
  const library = createMapLibrary();
  const honua = createHonua({ fetch: serve });
  const map = await honua.mount({} as HTMLElement, { source: ADDRESS, maplibre: library, ...options });
  return { library, map };
}

it("draws every layer that the archive names", async () => {
  const { library } = await mountArchive({ metadata: METADATA });
  expect(library.sources.get("city")).toMatchObject({ type: "vector", minzoom: 0, maxzoom: 0 });
  expect(library.layers.map((layer) => [layer["source-layer"], layer.type])).toEqual([
    ["roads", "fill"],
    ["roads", "line"],
    ["roads", "circle"],
    ["zones", "fill"],
    ["zones", "line"],
    ["zones", "circle"],
  ]);
  expect(new Set(library.layers.map(({ source }) => source))).toEqual(new Set(["city"]));
  expect(new Set(library.layers.map(({ id }) => id)).size).toBe(6);
});

it("draws the visualization of the caller with the values that the archive describes", async () => {
  const { library, map } = await mountArchive(
    { metadata: METADATA },
    { visualization: { kind: "categorical", field: "use" } },
  );
  const fillOf = (name: string) =>
    library.layers.find((layer) => layer["source-layer"] === name && layer.type === "fill")?.paint?.["fill-color"];
  expect(JSON.stringify(fillOf("zones"))).toMatch(/"home","#\w+","shop","#\w+"/);

  map.setVisualization({ kind: "categorical", field: "floors" });
  expect(JSON.stringify(fillOf("zones"))).toMatch(/"1","#\w+","9","#\w+","#/);

  map.setVisualization({ kind: "categorical", field: "value" });
  expect(JSON.stringify(fillOf("zones"))).toMatch(/\["to-string",\["get","value"\]\],"3","#\w+","#/);

  map.setVisualization({ kind: "choropleth", field: "value", classes: 4, classification: "equal-interval" });
  expect(library.layers).toHaveLength(6);
  expect(JSON.stringify(fillOf("zones"))).toMatch(/250,"#\w+",500,"#\w+",750,/);
});

it("refuses a visualization that the tiles cannot give, and keeps what is drawn", async () => {
  const clusters = { kind: "cluster" } as const;
  const { library, map } = await mountArchive({ metadata: METADATA });
  const unsupported = { code: "honua.capability.unsupported" };
  expect(() => map.setVisualization(clusters)).toThrow(expect.objectContaining(unsupported));
  expect(library.layers).toHaveLength(6);
  await expect(mountArchive({ metadata: METADATA }, { visualization: clusters })).rejects.toMatchObject(unsupported);

  const { serve } = rangeServer({ "/city.pmtiles": archiveWithOneTile(TILE) });
  const honua = createHonua({ fetch: serve });
  const second = await honua.open(`${ADDRESS}?retry`, { id: "again" });
  await expect(map.addLayer(second, { visualization: clusters })).rejects.toMatchObject(unsupported);
  await map.addLayer(second);
  // An archive that is still open keeps its address, and the next one gets a number.
  const [address] = library.sources.get("again")?.tiles as string[];
  expect(address).toBe(`honua-pmtiles://${ADDRESS}?retry/{z}/{x}/{y}`);

  const images = await mountArchive({ tileType: PNG_TILES, metadata: {} });
  const byUse = { kind: "categorical", field: "use" } as const;
  expect(() => images.map.setVisualization(byUse)).toThrow(expect.objectContaining(unsupported));
  images.map.setVisualization(null);
  expect(images.library.layers.map(({ type }) => type)).toEqual(["raster"]);
});

it.each([
  { kind: "choropleth", field: "value", normalizeBy: "floors" },
  { kind: "choropleth", field: "unknown" },
  { kind: "categorical", field: "unknown" },
  { kind: "choropleth", field: "value", classification: "manual" },
  { kind: "choropleth", field: "unknown", values: [] },
  { kind: "extrusion", heightField: "floors", colorField: "unknown", categories: {} },
  { kind: "extrusion", heightField: "unknown", palette: "viridis" },
] as const)("asks for the classes that the archive does not tell: %o", async (visualization) => {
  await expect(mountArchive({ metadata: METADATA }, { visualization })).rejects.toThrow("without `breaks`");
  const classes = visualization.kind === "categorical" ? { categories: { home: "#ff0000" } } : { breaks: [1, 2] };
  const { library } = await mountArchive(
    { metadata: METADATA },
    { visualization: { ...visualization, ...classes } as MountOptions["visualization"] },
  );
  expect(library.layers.length).toBeGreaterThan(0);
});

it("draws the images of a raster archive", async () => {
  const { library } = await mountArchive({ tileType: PNG_TILES, metadata: {} });
  expect(library.sources.get("city")).toMatchObject({ type: "raster", maxzoom: 0 });
  expect(library.layers).toEqual([{ id: "city-raster", type: "raster", source: "city" }]);
});

it.each([
  ["an unknown type of tiles", { tileType: 0 }],
  ["vector tiles without a list of layers", { metadata: {} }],
  ["vector tiles without a description", { metadata: null }],
])("rejects the mount call for %s", async (_what, archive) => {
  await expect(mountArchive(archive)).rejects.toMatchObject({ code: "honua.capability.unsupported" });
});

it("shows the area of the archive when the caller names no place", async () => {
  const bounds = [-158, 20, -155, 22];
  const area = [
    [-158, 20],
    [-155, 22],
  ];
  const { library } = await mountArchive({ bounds });
  expect(library.areas).toEqual([area]);
  expect(library.sources.get("city")).toMatchObject({ bounds });
  expect((await mountArchive({ bounds }, { zoom: 3 })).library.areas).toEqual([]);
});

it("reads the archive with the driver of the caller", async () => {
  const opened = vi.fn();
  class OwnReader extends pmtiles.PMTiles {
    constructor(...args: ConstructorParameters<typeof pmtiles.PMTiles>) {
      super(...args);
      opened();
    }
  }
  const { serve } = rangeServer({ "/city.pmtiles": archiveWithOneTile(TILE) });
  const honua = createHonua({ fetch: serve });
  const source = await honua.open(ADDRESS, { driver: { ...pmtiles, PMTiles: OwnReader } });
  await honua.mount({} as HTMLElement, { source, maplibre: createMapLibrary() });
  expect(opened).toHaveBeenCalledOnce();
});

it("rejects the mount call when the map library takes no tiles from an app", async () => {
  await expect(mountArchive({}, { maplibre: { ...createMapLibrary(), addProtocol: undefined } })).rejects.toMatchObject(
    { code: "honua.capability.unsupported" },
  );
});
