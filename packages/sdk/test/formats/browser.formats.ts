import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, type Page, chromium } from "@playwright/test";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bundlePage } from "../../../../scripts/lib/page-bundle.mjs";
import { prepareExtensions } from "./duckdb-extension.js";
import { type FileServer, startFileServer } from "./file-server.js";
import type {} from "./page.js";
import { FIXTURES, MAPPED_PLACES, PLACES } from "./places.js";

const ROOT = resolve(import.meta.dirname, "../../../..");
/** The SDK asks the browser for these libraries by their bare names. */
const IMPORT_MAP = { imports: { geotiff: "./geotiff.js", pmtiles: "./pmtiles.js" } };
const PAGE_HTML = `<!doctype html>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="page.css">
<script type="importmap">${JSON.stringify(IMPORT_MAP)}</script>
<script type="module" src="page.js"></script>
<body><div id="map" style="width: 600px; height: 400px"></div></body>`;
const EMPTY_STYLE = { version: 8 as const, sources: {}, layers: [] };

const directory = mkdtempSync(join(tmpdir(), "honua-formats-"));
let server: FileServer;
let browser: Browser;
let page: Page;
let problems: string[];

beforeAll(async () => {
  await bundlePage({ entry: resolve(import.meta.dirname, "page.ts"), root: ROOT, outDir: directory });
  await build({
    entryPoints: ["geotiff", "pmtiles"].map((name) => ({ in: name, out: name })),
    absWorkingDir: ROOT,
    outdir: directory,
    bundle: true,
    format: "esm",
  });
  writeFileSync(join(directory, "index.html"), PAGE_HTML);
  server = await startFileServer({
    page: directory,
    files: FIXTURES,
    duckdb: join(ROOT, "node_modules/@duckdb/duckdb-wasm/dist"),
    "duckdb-extensions": await prepareExtensions(),
  });
  browser = await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
  rmSync(directory, { recursive: true, force: true });
});
beforeEach(async () => {
  page = await browser.newPage();
  problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => message.type() === "error" && problems.push(message.text()));
  await page.goto(`${server.origin}/page/index.html`);
  await page.waitForFunction(() => "formats" in globalThis);
  server.requests.length = 0;
});
afterEach(async () => {
  await page.close();
  expect(problems).toEqual([]);
});

const addressOf = (name: string) => `${server.origin}/files/${name}`;
const readsOf = (name: string) =>
  server.requests.filter((request) => request.name === name && request.method === "GET");

describe("the SQL engine", () => {
  const readTable = (sql: string) =>
    page.evaluate(
      async ([root, url, statement]) => {
        const table = await formats.openTable(root, url);
        return table.querySql(statement);
      },
      [server.origin, addressOf("places-wkb.parquet"), sql] as const,
    );

  it("reads every value of a GeoParquet file", async () => {
    const rows = await readTable('SELECT id, name, visitors, "open" FROM places');
    expect(rows).toEqual(PLACES.map(({ id, name, visitors, open }) => ({ id, name, visitors, open })));
    const reads = readsOf("places-wkb.parquet");
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.filter(({ range }) => !range)).toEqual([]);
  });

  it("finds a row by a whole number above 2^53", async () => {
    expect(await readTable("SELECT name FROM places WHERE id = 9007199254740993")).toEqual([{ name: "Museum" }]);
    expect(await readTable("SELECT name FROM places WHERE id = 9007199254740992")).toEqual([]);
  });

  it("answers a widget with pages and totals", async () => {
    const answer = await page.evaluate(
      async ([root, url]) => {
        const table = await formats.openTable(root, url);
        const { features, totalCount } = await table.provider.queryPage({ offset: 1, limit: 2 });
        const total = await table.provider.aggregate({ kind: "sum", field: "id", where: formats.filter.lt("id", 100) });
        return { names: features.map(({ properties }) => properties?.name), totalCount, sum: total?.value };
      },
      [server.origin, addressOf("places-wkb.parquet")] as const,
    );
    expect(answer).toEqual({ names: ["Unmapped", "Market"], totalCount: PLACES.length, sum: 6 });
  });
});

describe("tiled files", () => {
  it("draws the features of a vector archive at their places", async () => {
    const drawn = await page.evaluate(
      async ([url, style, places]) => {
        const tiles = await formats.openArchive(formats.maplibre, url);
        const map = new formats.maplibre.Map({ container: "map", style, center: [-156.5, 20.5], zoom: 6 });
        await map.once("load");
        map.addSource("places", { type: "vector", url: tiles });
        map.addLayer({ id: "places", type: "circle", source: "places", "source-layer": "places" });
        await map.once("idle");
        return places.map(({ position }) =>
          map.queryRenderedFeatures(map.project(position as [number, number])).map(({ properties }) => properties.name),
        );
      },
      [addressOf("places.pmtiles"), EMPTY_STYLE, MAPPED_PLACES] as const,
    );
    expect(drawn.map((names, index) => names.includes(MAPPED_PLACES[index].name))).toEqual([true, true, true]);
    expect(drawn[2]).toEqual(["Museum"]);
    expect(readsOf("places.pmtiles").filter(({ range }) => !range)).toEqual([]);
  });

  it("reads the images of a raster archive", async () => {
    const colors = await page.evaluate(async (url) => {
      const host = new formats.TileHost();
      const tiles = await formats.openArchive(host, url);
      const read = async (tile: string) => formats.middlePixel(await host.readTile(`${tiles}/${tile}`));
      return { world: await read("0/0/0"), northEast: await read("1/1/0"), southWest: await read("1/0/1") };
    }, addressOf("colors.pmtiles"));
    expect(colors).toEqual({ world: [255, 0, 0, 255], northEast: [0, 0, 255, 255], southWest: [255, 255, 0, 255] });
    expect(readsOf("colors.pmtiles").filter(({ range }) => !range)).toEqual([]);
  });

  it("reads the values and the empty part of an image at the zoom of a tile", async () => {
    const values = await page.evaluate(async (url) => {
      const host = new formats.TileHost();
      await formats.registerCogProtocol(formats.createHonua(), host, { driver: formats.geotiff, domain: [0, 255] });
      const readAt = async (longitude: number, latitude: number) => {
        const zoom = 12;
        const { x, y } = formats.maplibre.MercatorCoordinate.fromLngLat([longitude, latitude]);
        const tile = [zoom, Math.floor(x * 2 ** zoom), Math.floor(y * 2 ** zoom)].join("/");
        return formats.middlePixel(await host.readTile(`cog://${url}/${tile}`));
      };
      return {
        northWest: await readAt(-157.5, 21.5),
        southEast: await readAt(-156.5, 20.5),
        southWest: await readAt(-157.5, 20.5),
      };
    }, addressOf("quarters.tif"));
    expect(values).toMatchObject({ northWest: [10, 10, 10, 255], southEast: [200, 200, 200, 255] });
    expect(values.southWest[3]).toBe(0);
    expect(readsOf("quarters.tif").filter(({ range }) => !range)).toEqual([]);
  });

  describe("when they are mounted by their address", () => {
    /** Mount the file, wait until the map is still, and read what it drew at one place. */
    const mountAndReadAt = (name: string, position: readonly [number, number]) =>
      page.evaluate(
        async ([url, style, [longitude, latitude]]) => {
          const { map: mounted } = await formats.createHonua().mount("#map", {
            maplibre: formats.maplibre,
            source: url,
            style,
            center: [longitude, latitude],
            zoom: 6,
          });
          const map = mounted as InstanceType<typeof formats.maplibre.Map>;
          await new Promise<void>((resolve) => void map.once("idle", () => resolve()).triggerRepaint());
          const { width, height } = map.getCanvas();
          const color = new Uint8Array(4);
          await new Promise<void>((resolve) => {
            map.once("render", () => {
              const gl = map.getCanvas().getContext("webgl2")!;
              gl.readPixels(width / 2, height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, color);
              resolve();
            });
            map.triggerRepaint();
          });
          const names = map.queryRenderedFeatures(map.project([longitude, latitude])).map((f) => f.properties.name);
          return { color: [...color], names };
        },
        [addressOf(name), EMPTY_STYLE, position] as const,
      );

    it("draws an image", async () => {
      expect((await mountAndReadAt("quarters.tif", [-156.5, 21])).color).toEqual([255, 255, 255, 255]);
    });

    it.fails("draws a vector archive", async () => {
      expect((await mountAndReadAt("places.pmtiles", [-155.09, 19.72])).names).toContain("Museum");
    });

    it.fails("draws a raster archive", async () => {
      expect((await mountAndReadAt("colors.pmtiles", [-155.09, 19.72])).color).toEqual([0, 128, 0, 255]);
    });
  });
});
