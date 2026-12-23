import * as duckdb from "@duckdb/duckdb-wasm";
import * as geotiff from "geotiff";
import * as maplibre from "maplibre-gl";
import { openArchiveTiles } from "../../src/archive-tiles.js";
import { type MapLibreProtocolHost, registerCogProtocol } from "../../src/cog.js";
import { createDuckDbVirtualTable } from "../../src/duckdb/index.js";
import { clientTransport } from "../../src/http.js";
import { createHonua, filter } from "../../src/index.js";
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
  return table;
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
  geotiff,
  maplibre,
  middleColor,
  middlePixel,
  openArchive,
  openTable,
  readVisitCases,
  registerCogProtocol,
};

declare global {
  /** What the tests use inside the page. */
  var formats: typeof imports;
}

globalThis.formats = imports;
