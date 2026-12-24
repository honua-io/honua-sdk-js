import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { createHonua } from "@honua/sdk";
import { type CogProtocolOptions, registerCogProtocol } from "@honua/sdk/cog";
import { createMapLibrary, rangeServer } from "./map-library.js";

const FOLDER = join(import.meta.dirname, "../fixtures/rasters");
export const TILE_SIDE = 64;

export interface CorpusFile {
  readonly name: string;
  /** What the refusal names. Undefined for a file that is drawn. */
  readonly refused?: string;
  /** 0 is the image, and 1 its overview. */
  readonly levels?: readonly number[];
  /** How far a drawn colour may be from the expected one. Two readers of a JPEG round differently. */
  readonly tolerance?: number;
}

export const { tile: FIRST_TILE, files: CORPUS } = JSON.parse(readFileSync(join(FOLDER, "corpus.json"), "utf8")) as {
  tile: { z: number; x: number; y: number };
  files: CorpusFile[];
};

export function readCorpusFile(name: string): ArrayBuffer {
  const file = readFileSync(join(FOLDER, `${name}.tif`));
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
}

export const expectedPixels = (name: string, level: number) =>
  new Uint8Array(gunzipSync(readFileSync(join(FOLDER, `${name}.${level}.rgba.gz`))));

/** Serve one file, and draw its tiles as the pixels that the map would get. */
export async function openTiles(file: ArrayBuffer, options: CogProtocolOptions = {}) {
  const library = createMapLibrary();
  const client = createHonua({ fetch: rangeServer({ "/image.tif": file }).serve, retries: 0 });
  await registerCogProtocol(client, library, {
    tileSize: TILE_SIDE,
    encodeTile: async (rgba) => Uint8Array.from(rgba),
    ...options,
  });
  const address = encodeURIComponent("https://gis.example.org/image.tif");
  return async (z: number, x: number, y: number) =>
    (await library.readTile(`cog://${address}/${z}/${x}/${y}`)).data as Uint8Array;
}

/** Draw every tile of a level at the same time, and join them into one image. */
export async function drawLevel(readTile: Awaited<ReturnType<typeof openTiles>>, level: number) {
  const across = 2 >> level;
  const side = across * TILE_SIDE;
  const image = new Uint8Array(side * side * 4);
  const places = Array.from({ length: across * across }, (_, i) => [i % across, Math.floor(i / across)]);
  const { z, x, y } = FIRST_TILE;
  const drawn = await Promise.all(
    places.map(([column, row]) => readTile(z - level, (x >> level) + column, (y >> level) + row)),
  );
  for (const [i, [column, row]] of places.entries()) {
    for (let line = 0; line < TILE_SIDE; line += 1) {
      const pixels = drawn[i].subarray(line * TILE_SIDE * 4, (line + 1) * TILE_SIDE * 4);
      image.set(pixels, ((row * TILE_SIDE + line) * side + column * TILE_SIDE) * 4);
    }
  }
  return image;
}
