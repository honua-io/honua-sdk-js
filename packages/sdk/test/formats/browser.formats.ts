import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, type Page, chromium } from "@playwright/test";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { bundlePage } from "../../../../scripts/lib/page-bundle.mjs";
import { filter } from "../../src/index.js";
import { prepareExtensions } from "./duckdb-extension.js";
import { type FileServer, startFileServer } from "./file-server.js";
import type {} from "./page.js";
import { FIXTURES, MAPPED_PLACES, PLACES } from "./places.js";
import { PRICES } from "./prices.js";
import { VISITS, VISIT_CASES } from "./visits.js";

const ROOT = resolve(import.meta.dirname, "../../../..");
const PAGE_HTML = `<!doctype html>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="page.css">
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

const readTable = (sql: string, file = "places-wkb.parquet") =>
  page.evaluate(
    async ([root, url, statement]) => {
      const table = await formats.openTable(root, url);
      return table.querySql(statement);
    },
    [server.origin, addressOf(file), sql] as const,
  );

it("the SQL engine reads every value of a GeoParquet file", async () => {
  const rows = await readTable('SELECT id, name, visitors, "open" FROM places');
  expect(rows).toEqual(PLACES.map(({ id, name, visitors, open }) => ({ id, name, visitors, open })));
  const reads = readsOf("places-wkb.parquet");
  expect(reads.length).toBeGreaterThan(0);
  expect(reads.filter(({ range }) => !range)).toEqual([]);
});

it("the SQL engine returns decimals as every source does", async () => {
  expect(await readTable("SELECT id, price, total, units, share FROM places", "prices.parquet")).toEqual(PRICES);
});

it("the SQL engine finds a row by a whole number above 2^53", async () => {
  expect(await readTable("SELECT name FROM places WHERE id = 9007199254740993")).toEqual([{ name: "Museum" }]);
  expect(await readTable("SELECT name FROM places WHERE id = 9007199254740992")).toEqual([]);
});

it("the SQL engine returns and compares whole numbers and dates as every source does", async () => {
  const { rows, matches } = await page.evaluate(([root, url]) => formats.readVisitCases(root, url), [
    server.origin,
    addressOf("visits.parquet"),
  ] as const);
  expect(rows).toEqual(VISITS);
  expect(matches).toEqual(Object.fromEntries(VISIT_CASES.map(({ name, ids }) => [name, ids])));
});

it.each([
  ...(["id", "amount", "day", "seen"] as const).map((field) => [field, "visits.parquet", VISITS] as const),
  ...(["price", "units"] as const).map((field) => [field, "prices.parquet", PRICES] as const),
  // A number cannot hold every digit of these, and a filter must find the row.
  ["total", "prices.parquet", [{ total: "90071992547409.93" }, { total: -1.1 }, { total: null }]] as const,
  ["share", "prices.parquet", [{ share: "0.1234567890123456789" }, { share: -2.5 }, { share: null }]] as const,
])("the SQL engine groups rows by the values that they hold in %s of %s", async (field, file, held) => {
  const stored = await page.evaluate(
    async ([root, url, name]) => {
      const table = await formats.openTable(root, url);
      const answer = await table.provider.aggregate({ kind: "groupBy", field: name });
      return answer?.groups?.flatMap(({ storedValues }) => storedValues);
    },
    [server.origin, addressOf(file), field] as const,
  );
  expect(new Set(stored)).toEqual(new Set(held.map((row) => (row as Record<string, unknown>)[field])));
});

it.each([
  ["FLOAT", "0.1"],
  ["DOUBLE", "0.1"],
  ["DECIMAL(9,2)", "0.1"],
  ["DECIMAL(38,18)", "0.0070123456789"],
])("the SQL engine finds each group of a %s again, in steps of %s", async (...column) => {
  const found = await page.evaluate(([root, url, numbers]) => formats.readMissedGroups(root, url, numbers), [
    server.origin,
    addressOf("visits.parquet"),
    column,
  ] as const);
  expect(found).toEqual({ groups: 4000, missed: [] });
});

it.each([
  [filter.eq("depth", 4.7), 1],
  [filter.gte("depth", 4.7), 2],
  [filter.gt("depth", 0.1), 2],
  [filter.neq("depth", 4.7), 2],
  [filter.in("depth", [4.7, 0.1]), 2],
])("the SQL engine compares 32-bit numbers with what a person typed, for %j", async (where, count) => {
  const found = await page.evaluate(([root, url, expr]) => formats.findDepths(root, url, expr), [
    server.origin,
    addressOf("visits.parquet"),
    where,
  ] as const);
  expect(found).toBe(count);
});

it("the SQL engine returns a time of the day as text, which finds its rows again", async () => {
  const { rows, groups, found } = await page.evaluate(([root, url]) => formats.readTimes(root, url), [
    server.origin,
    addressOf("visits.parquet"),
  ] as const);
  const times = ["08:30:00", "23:59:59.0625", "00:00:00", null];
  expect(rows).toEqual(times);
  expect(new Set(groups)).toEqual(new Set(times));
  expect(found).toEqual([1, 1, 1, 1]);
});

it.each([
  ["archive", "places.pmtiles", [-155.09, 19.72]],
  ["image", "quarters.tif", [-156.5, 21]],
  ["file", "places-wkb.parquet", [-155.09, 19.72]],
] as const)("draws a mounted %s again after the app has changed the map style", async (_what, name, position) => {
  const drawn = await page.evaluate(
    async ([url, style, center]) => {
      const { map: mounted } = await formats.createHonua().mount("#map", {
        maplibre: formats.maplibre,
        source: url,
        style,
        center: [...center],
        zoom: 6,
      });
      const map = mounted as InstanceType<typeof formats.maplibre.Map>;
      const idsOf = () => map.getLayersOrder();
      const before = idsOf();
      const after: string[][] = [];
      for (const diff of [true, false]) {
        const isStyled = map.once("style.load");
        map.setStyle({ ...style, name: `Style ${diff}` }, { diff });
        await isStyled;
        after.push(idsOf());
      }
      return { before, after };
    },
    [addressOf(name), EMPTY_STYLE, position] as const,
  );
  expect(drawn.before.length).toBeGreaterThan(0);
  expect(drawn.after).toEqual([drawn.before, drawn.before]);
});

it("the SQL engine answers a widget with pages and totals", async () => {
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

it("draws the features of a vector archive at their places", async () => {
  const drawn = await page.evaluate(
    async ([url, style, places]) => {
      const tiles = await formats.openArchive(formats.maplibre, url);
      const map = new formats.maplibre.Map({ container: "map", style, center: [-156.5, 20.5], zoom: 6 });
      await map.once("load");
      map.addSource("places", tiles);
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
    const read = async (tile: string) =>
      formats.middlePixel(await host.readTile(tiles.tiles[0].replace("{z}/{x}/{y}", tile)));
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

type Visualization = NonNullable<Parameters<ReturnType<typeof formats.createHonua>["mount"]>[1]["visualization"]>;

/** Mount the file, wait until the map is still, and read what it drew at one place. */
const mountAndReadAt = (name: string, position: readonly [number, number], visualization?: Visualization) =>
  page.evaluate(
    async ([url, style, [longitude, latitude], preset]) => {
      const { map: mounted } = await formats.createHonua().mount("#map", {
        maplibre: formats.maplibre,
        source: url,
        style,
        center: [longitude, latitude],
        zoom: 6,
        visualization: preset,
      });
      const map = mounted as InstanceType<typeof formats.maplibre.Map>;
      await new Promise<void>((resolve) => void map.once("idle", () => resolve()).triggerRepaint());
      const found = map.queryRenderedFeatures(map.project([longitude, latitude]));
      return {
        color: await formats.middleColor(map),
        names: found.map(({ properties }) => properties.name ?? properties.kind),
        types: found.map(({ layer }) => layer.type),
      };
    },
    [addressOf(name), EMPTY_STYLE, position, visualization] as const,
  );

it.each(["places-utm.parquet", "places-utm.fgb"])("mounting %s refuses to draw meters as degrees", async (name) => {
  await expect(mountAndReadAt(name, [-155.09, 19.72])).rejects.toThrow("drawing EPSG:32604");
});

it("mounting an address draws the rows of a file", async () => {
  expect((await mountAndReadAt("places-wkb.parquet", [-155.09, 19.72])).names).toContain("Museum");
});

it("mounting an address draws an image", async () => {
  expect((await mountAndReadAt("quarters.tif", [-156.5, 21])).color).toEqual([255, 255, 255, 255]);
});

it.each([
  { what: "points", name: "places.pmtiles", position: [-155.09, 19.72], found: "Museum", type: "circle" },
  { what: "lines", name: "paths.pmtiles", position: [-156, 20.5], found: "west", type: "line" },
  { what: "areas", name: "areas.pmtiles", position: [-155.5, 21], found: "east", type: "fill" },
] as const)("mounting an address draws an archive of $what", async ({ name, position, found, type }) => {
  const { names, types } = await mountAndReadAt(name, position);
  expect(new Set(names)).toEqual(new Set([found]));
  expect(types).toContain(type);
});

it("mounting an address colors an archive the way the caller asks", async () => {
  const categories = { west: "#ff0000", east: "#0000ff" };
  const visualization = { kind: "categorical", field: "kind", categories, opacity: 1 } as const;
  expect((await mountAndReadAt("areas.pmtiles", [-155.5, 21], visualization)).color).toEqual([0, 0, 255, 255]);
  expect((await mountAndReadAt("areas.pmtiles", [-157.5, 21], visualization)).color).toEqual([255, 0, 0, 255]);
});

it("mounting an address colors the lines of an archive the way the caller asks", async () => {
  const colorWith = async (west: string) => {
    const visualization = { kind: "categorical", field: "kind", categories: { west }, opacity: 1 } as const;
    return (await mountAndReadAt("paths.pmtiles", [-156, 20.5], visualization)).color;
  };
  const [red, , blue] = await colorWith("#ff0000");
  expect(red).toBeGreaterThan(blue);
  const [redOfBlue, , blueOfBlue] = await colorWith("#0000ff");
  expect(blueOfBlue).toBeGreaterThan(redOfBlue);
});

it("mounting an address draws a raster archive", async () => {
  expect((await mountAndReadAt("colors.pmtiles", [-155.09, 19.72])).color).toEqual([0, 128, 0, 255]);
});
