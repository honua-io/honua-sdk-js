import * as duckdb from "@duckdb/duckdb-wasm";
import * as geotiff from "geotiff";
import * as maplibre from "maplibre-gl";
import { openArchiveTiles } from "../../src/archive-tiles.js";
import { storedValueFilter } from "../../src/cartography/stored-values.js";
import { type MapLibreProtocolHost, registerCogProtocol } from "../../src/cog.js";
import { createDuckDbAggregationProvider, createDuckDbVirtualTable } from "../../src/duckdb/index.js";
import { clientTransport } from "../../src/http.js";
import { createHonua, evaluateFilter, filter } from "../../src/index.js";
import type { FilterExpr } from "../../src/types.js";
import { VISIT_CASES } from "./visits.js";
import "maplibre-gl/dist/maplibre-gl.css";

/** Start the SQL engine from the files of this server, extensions included, and give it one Parquet file as a table. */
async function openTable(root: string, url: string) {
  const engine = new duckdb.AsyncDuckDB(
    new duckdb.VoidLogger(),
    new Worker(`${root}/duckdb/duckdb-browser-eh.worker.js`),
  );
  await engine.instantiate(`${root}/duckdb/duckdb-eh.wasm`);
  await engine.open({ filesystem: { forceFullHTTPReads: false } });
  const connection = await engine.connect();
  await connection.query(`SET custom_extension_repository = '${root}/duckdb-extensions'`);
  const table = createDuckDbVirtualTable({ connection, tableName: "places", url });
  await table.register();
  return Object.assign(table, { connection });
}

/** The groups of 4000 numbers of a type that do not hold the rows which their filter finds, in SQL or in the rows. */
async function readMissedGroups(root: string, url: string, [type, step]: readonly [string, string]) {
  const { connection } = await openTable(root, url);
  const numbers = `SELECT CAST(i * ${step} AS ${type}) AS v FROM range(-1000, 3000) t(i)`;
  await connection.query(`CREATE TABLE measured AS ${numbers} UNION ALL ${numbers}`);
  const provider = createDuckDbAggregationProvider({ connection, tableName: "measured" });
  const { features: rows } = await provider.queryPage({ limit: 10_000 });
  const { groups = [] } = (await provider.aggregate({ kind: "groupBy", field: "v" })) ?? {};
  const missed: unknown[] = [];
  for (const { storedValues, count } of groups) {
    const where = storedValueFilter("v", storedValues);
    const { totalCount } = await provider.queryPage({ where });
    const held = rows.filter(({ properties }) => evaluateFilter(properties ?? {}, where)).length;
    if (totalCount !== count || held !== count) missed.push({ storedValues, count, totalCount, held });
  }
  return { groups: groups.length, missed };
}

/** The rows that a filter finds in a column of 32-bit numbers. */
async function findDepths(root: string, url: string, where: FilterExpr) {
  const { connection } = await openTable(root, url);
  await connection.query(
    "CREATE TABLE wells AS SELECT CAST(d AS FLOAT) AS depth FROM (VALUES (4.7), (0.1), (9.5)) t(d)",
  );
  const provider = createDuckDbAggregationProvider({ connection, tableName: "wells" });
  return (await provider.queryPage({ where })).totalCount;
}

/** The times that the engine gives as rows and as groups, and how many rows have the last group. */
async function readTimes(root: string, url: string) {
  const { connection } = await openTable(root, url);
  await connection.query(
    "CREATE TABLE visits AS SELECT CAST(t AS TIME) AS opened FROM (VALUES ('08:30:00'), ('23:59:59.0625'), ('00:00:00'), (NULL)) v(t)",
  );
  const provider = createDuckDbAggregationProvider({ connection, tableName: "visits" });
  const { features } = await provider.queryPage({ limit: 10 });
  const { groups = [] } = (await provider.aggregate({ kind: "groupBy", field: "opened" })) ?? {};
  const found = [];
  for (const { storedValues } of groups)
    found.push((await provider.queryPage({ where: storedValueFilter("opened", storedValues) })).totalCount);
  return {
    rows: features.map(({ properties }) => properties?.opened),
    groups: groups.flatMap(({ storedValues }) => storedValues),
    found,
  };
}

/** The rows that the engine gives a widget for each case. */
async function readVisitCases(root: string, url: string) {
  const { provider, querySql } = await openTable(root, url);
  const matches: Record<string, unknown> = {};
  for (const { name, expr } of VISIT_CASES) {
    matches[name] = (await provider.queryPage({ where: expr })).features.map(({ id }) => id);
  }
  return { rows: await querySql("SELECT id, amount, day, seen FROM places"), matches };
}

type TileHandler = Parameters<NonNullable<MapLibreProtocolHost["addProtocol"]>>[1];

/** Stands in for the map library where a test needs the bytes of one tile and no map. */
class TileHost {
  #handler?: TileHandler;

  addProtocol(_scheme: string, handler: TileHandler): void {
    this.#handler = handler;
  }

  async readTile(url: string) {
    return (await this.#handler!({ url, type: "arrayBuffer" } as { url: string }, new AbortController())).data;
  }
}

/** Give a map library the tiles of an archive, the way a mounted map does, and return the source to add. */
const openArchive = async (host: object, url: string) =>
  (
    await openArchiveTiles(
      host as Parameters<typeof openArchiveTiles>[0],
      { url },
      {
        transport: clientTransport(createHonua()),
      },
    )
  ).source as { type: "vector"; tiles: [string] };

/** The color and opacity in the middle of a tile. */
async function middlePixel(tile: ArrayBuffer | Uint8Array | ImageBitmap): Promise<number[]> {
  const image =
    tile instanceof ImageBitmap ? tile : await createImageBitmap(new Blob([tile as Uint8Array<ArrayBuffer>]));
  const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
  canvas.drawImage(image, 0, 0);
  return [...canvas.getImageData(image.width / 2, image.height / 2, 1, 1).data];
}

/** The color that a map draws in its middle. It can only be read while the map renders. */
const middleColor = (map: maplibre.Map) =>
  new Promise<number[]>((resolve) => {
    map.once("render", () => {
      const { width, height } = map.getCanvas();
      const gl = map.getCanvas().getContext("webgl2")!;
      const color = new Uint8Array(4);
      gl.readPixels(width / 2, height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, color);
      resolve([...color]);
    });
    map.triggerRepaint();
  });

const imports = {
  TileHost,
  createHonua,
  filter,
  findDepths,
  geotiff,
  maplibre,
  middleColor,
  middlePixel,
  openArchive,
  openTable,
  readMissedGroups,
  readVisitCases,
  readTimes,
  registerCogProtocol,
};

declare global {
  /** What the tests use inside the page. */
  var formats: typeof imports;
}

globalThis.formats = imports;
