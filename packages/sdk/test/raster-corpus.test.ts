import { HonuaCapabilityNotSupportedError, createHonua } from "@honua/sdk";
import { registerCogProtocol, tileToMercatorBBox } from "@honua/sdk/cog";
import * as version2 from "geotiff-2";
import { describe, expect, it } from "vitest";
import { createMapLibrary, mountOn, rangeServer } from "./support/map-library.js";
import {
  CORPUS,
  type CorpusFile,
  FIRST_TILE,
  TILE_SIDE,
  drawLevel,
  expectedPixels,
  openTiles,
  readCorpusFile,
} from "./support/raster-corpus.js";

const drawn = CORPUS.filter(({ refused }) => !refused).flatMap(({ levels = [], ...file }: CorpusFile) =>
  levels.map((level) => ({ ...file, level, part: `${level === 0 ? "image" : "overview"} of ${file.name}` })),
);
const refused = CORPUS.filter((file) => file.refused);
const LEFT_OUT_BLOCK = "heights-left-out-block";

/** The place and the two colours of the pixels that are further apart than the tolerance. */
function findDifferences(actual: Uint8Array, expected: Uint8Array, tolerance: number) {
  const side = Math.sqrt(expected.length / 4);
  const pixels = Array.from({ length: expected.length / 4 }, (_, i) => i);
  return pixels
    .map((i) => ({
      place: [i % side, Math.floor(i / side)],
      drawn: [...actual.subarray(i * 4, i * 4 + 4)],
      stored: [...expected.subarray(i * 4, i * 4 + 4)],
    }))
    .filter((pixel) => pixel.stored.some((value, band) => Math.abs(value - pixel.drawn[band]) > tolerance));
}

it.each(drawn)("draws every pixel as the file stores it: $part", async (file) => {
  const image = await drawLevel(await openTiles(readCorpusFile(file.name)), file.level);
  const differences = findDifferences(image, expectedPixels(file.name, file.level), file.tolerance ?? 0);
  expect({ count: differences.length, first: differences[0] }).toEqual({ count: 0, first: undefined });
});

it.each(refused)("refuses to draw $name, and names what it cannot draw", async ({ name, refused: feature }) => {
  const { z, x, y } = FIRST_TILE;
  const error = await (await openTiles(readCorpusFile(name)))(z, x, y).catch((reason) => reason);
  expect(error).toBeInstanceOf(HonuaCapabilityNotSupportedError);
  expect(error.message).toContain(feature);
});

it.each(refused)("refuses to mount $name", async ({ name, refused: feature }) => {
  const { serve } = rangeServer({ "/image.tif": readCorpusFile(name) });
  const mounting = mountOn(createHonua({ fetch: serve }), createMapLibrary(), "https://gis.example.org/image.tif");
  await expect(mounting).rejects.toThrow(feature);
});

describe("with version 2 of geotiff", () => {
  const open = (name: string) => openTiles(readCorpusFile(name), { driver: version2 });

  it.each(drawn.filter(({ name }) => name !== LEFT_OUT_BLOCK))("draws every pixel of the $part", async (file) => {
    const image = await drawLevel(await open(file.name), file.level);
    expect(findDifferences(image, expectedPixels(file.name, file.level), file.tolerance ?? 0)).toEqual([]);
  });

  it.each(refused)("refuses to draw $name", async ({ name, refused: feature }) => {
    const { z, x, y } = FIRST_TILE;
    await expect((await open(name))(z, x, y)).rejects.toThrow(feature);
  });

  it("refuses only the tile of a block that the file leaves out", async () => {
    const { z, x, y } = FIRST_TILE;
    const readTile = await open(LEFT_OUT_BLOCK);
    const [missing, east, south] = await Promise.allSettled([
      readTile(z, x, y),
      readTile(z, x + 1, y),
      readTile(z, x, y + 1),
    ]);
    expect(missing).toMatchObject({ reason: expect.any(HonuaCapabilityNotSupportedError) });
    const image = expectedPixels(LEFT_OUT_BLOCK, 0);
    expect(east).toMatchObject({ value: cutTile(image, 1, 0) });
    expect(south).toMatchObject({ value: cutTile(image, 0, 1) });
  });
});

/** One tile of the expected pixels of a whole image. */
function cutTile(image: Uint8Array, column: number, row: number): Uint8Array {
  const starts = Array.from(
    { length: TILE_SIDE },
    (_, line) => ((row * TILE_SIDE + line) * 2 + column) * TILE_SIDE * 4,
  );
  return Uint8Array.from(starts.flatMap((start) => [...image.subarray(start, start + TILE_SIDE * 4)]));
}

it("gives a stored value one colour, although the first tile that asked was cancelled", async () => {
  const library = createMapLibrary();
  const client = createHonua({ fetch: rangeServer({ "/image.tif": readCorpusFile("heights") }).serve });
  await registerCogProtocol(client, library, {
    tileSize: TILE_SIDE,
    encodeTile: async (rgba) => Uint8Array.from(rgba),
  });
  const { z, x, y } = FIRST_TILE;
  const addressOf = (column: number) =>
    `cog://${encodeURIComponent("https://gis.example.org/image.tif")}/${z}/${x + column}/${y}`;
  const cancelled = new AbortController();
  const first = library.handlers.get("cog")!({ url: addressOf(0) }, cancelled).catch(() => undefined);
  cancelled.abort();
  const [{ data }] = await Promise.all([library.readTile(addressOf(1)), first]);
  expect(data).toEqual(cutTile(expectedPixels("heights", 0), 1, 0));
});

const LARGE_SIDE = 65_536;
const BLOCK = 256;

/** Open an image without overviews that is far too large to read. Each block holds one value. */
async function openLargeImage(valueOfBlock: (column: number, row: number) => number) {
  const reads: { width: number; height: number }[] = [];
  const image = {
    getWidth: () => LARGE_SIDE,
    getHeight: () => LARGE_SIDE,
    getTileWidth: () => BLOCK,
    getTileHeight: () => BLOCK,
    getBoundingBox: () => tileToMercatorBBox(0, 0, 0),
    readRasters: async ({ window: [west, north, east, south] = [0, 0, LARGE_SIDE, LARGE_SIDE] }) => {
      reads.push({ width: east - west, height: south - north });
      return [new Float32Array((east - west) * (south - north)).fill(valueOfBlock(west / BLOCK, north / BLOCK))];
    },
  };
  const library = createMapLibrary();
  const driver = { fromCustomClient: async () => ({ getImage: async () => image }) };
  await registerCogProtocol(createHonua(), library, { driver, encodeTile: async (rgba) => Uint8Array.from(rgba) });
  const address = encodeURIComponent("https://gis.example.org/large.tif");
  const readGrey = async (column: number, row: number) =>
    ((await library.readTile(`cog://${address}/8/${column}/${row}`)).data as Uint8Array)[0];
  return { reads, readGrey };
}

it("samples a large image without overviews in a few blocks, and not as a whole", async () => {
  const { reads, readGrey } = await openLargeImage((column) => column);
  const [west, east] = await Promise.all([readGrey(40, 0), readGrey(200, 0)]);
  expect(reads.length).toBeLessThanOrEqual(18);
  expect(reads.every(({ width, height }) => width <= BLOCK && height <= BLOCK)).toBe(true);
  expect(east - west).toBeGreaterThan(100);
});

it("gives a stored value one colour when the sampled blocks have no data", async () => {
  const { readGrey } = await openLargeImage((column, row) => (row < 2 ? column : Number.NaN));
  const tiles = await Promise.all([readGrey(40, 0), readGrey(200, 0), readGrey(40, 1), readGrey(200, 1)]);
  expect(tiles[0]).not.toBe(tiles[1]);
  expect(tiles.slice(2)).toEqual(tiles.slice(0, 2));
});
