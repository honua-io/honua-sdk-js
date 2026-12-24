import { HonuaCapabilityNotSupportedError, createHonua } from "@honua/sdk";
import { registerCogProtocol, tileToMercatorBBox } from "@honua/sdk/cog";
import * as version2 from "geotiff-2";
import { describe, expect, it, vi } from "vitest";
import { createMapLibrary, mountOn, rangeServer } from "./support/map-library.js";
import {
  CORPUS,
  type CorpusFile,
  FIRST_TILE,
  TILE_SIDE,
  drawLevel,
  expectedPixels,
  openImages,
  openTiles,
  readCorpusFile,
  storedImage,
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

it("draws the pixel around a tile that is smaller than a pixel", async () => {
  const image = {
    getWidth: () => 1440,
    getHeight: () => 1440,
    getSamplesPerPixel: () => 3,
    getBoundingBox: () => tileToMercatorBBox(0, 0, 0),
    readRasters: async ({ window: [west] = [-1] }: { window?: readonly number[] }) =>
      [west, 0, 0].map((value) => new Uint8Array(TILE_SIDE ** 2).fill(value)),
  };
  const library = createMapLibrary();
  await registerCogProtocol(createHonua(), library, {
    driver: { fromCustomClient: async () => ({ getImage: async () => image }) },
    tileSize: TILE_SIDE,
    encodeTile: async (rgba) => Uint8Array.from(rgba),
  });
  const address = encodeURIComponent("https://gis.example.org/world.tif");
  const columns = [131070, 131071, 131072];
  const tiles = await Promise.all(columns.map((x) => library.readTile(`cog://${address}/22/${x}/${x}`)));
  expect(tiles.map(({ data }) => [...(data as Uint8Array).slice(0, 4)])).toEqual([
    [44, 0, 0, 255],
    [44, 0, 0, 255],
    [45, 0, 0, 255],
  ]);
});

describe("with version 2 of geotiff", () => {
  const open = (name: string) => openTiles(readCorpusFile(name), { driver: version2 });

  it.each(drawn.filter(({ name }) => !name.endsWith("left-out-block")))(
    "draws every pixel of the $part",
    async (file) => {
      const image = await drawLevel(await open(file.name), file.level);
      expect(findDifferences(image, expectedPixels(file.name, file.level), file.tolerance ?? 0)).toEqual([]);
    },
  );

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

describe("with the tags that version 2 of geotiff gives", () => {
  it.each([
    ["three bands with WebP compression, which it reads as four", 3],
    ["a fourth band with WebP compression that is not transparency", 4],
  ])("refuses %s", async (_, bandCount) => {
    const tags = { Compression: 50001, BitsPerSample: [8, 8, 8], PhotometricInterpretation: 2 };
    const image = storedImage({ side: 64, tags, valueAt: () => 1 });
    const readRasters = vi.spyOn(image, "readRasters");
    const readTile = await openImages([{ ...image, readRasters, getSamplesPerPixel: () => bandCount }]);
    await expect(readTile(0, 0, 0)).rejects.toThrow("WebP");
    expect(readRasters).not.toHaveBeenCalled();
  });

  it("refuses signed numbers of 12 bits, which it cannot read", async () => {
    const tags = { BitsPerSample: [12], SampleFormat: [2] };
    const readTile = await openImages([storedImage({ side: 64, tags, valueAt: () => 1 })]);
    await expect(readTile(0, 0, 0)).rejects.toThrow("12-bit whole numbers");
  });

  it("draws the tiles whose picture and mask are complete, beside a part that the mask leaves out", async () => {
    const block = { side: 128, blockSide: 64, valueAt: () => 1 };
    const readTile = await openImages([
      storedImage({ ...block, tags: { BitsPerSample: [16], TileByteCounts: [9, 9, 9, 9] } }),
      storedImage({ ...block, tags: { BitsPerSample: [1], NewSubfileType: 4, TileByteCounts: [0, 9, 9, 9] } }),
    ]);
    await expect(readTile(1, 0, 0)).rejects.toThrow(HonuaCapabilityNotSupportedError);
    expect((await readTile(1, 1, 1))[3]).toBe(255);
  });

  it("draws the other tiles when the file leaves out every block that is sampled", async () => {
    const TileByteCounts = Array.from({ length: 32 * 32 }, (_, i) => (i % 8 === 4 ? 0 : 9));
    const tags = { BitsPerSample: [16], TileByteCounts };
    const readTile = await openImages([storedImage({ side: 2048, blockSide: 64, tags, valueAt: () => 1 })]);
    expect((await readTile(4, 0, 0))[3]).toBe(255);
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
async function openLargeImage(valueOfBlock: (column: number, row: number) => number, blockSide = BLOCK) {
  const reads: { width: number; height: number }[] = [];
  const image = {
    getWidth: () => LARGE_SIDE,
    getHeight: () => LARGE_SIDE,
    getTileWidth: () => blockSide,
    getTileHeight: () => blockSide,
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

it("draws the other tiles of an image with a damaged block", async () => {
  const { reads, readGrey } = await openLargeImage((column) => {
    if (reads.length === 1) throw new TypeError("damaged");
    return column;
  });
  const [west, east] = [await readGrey(40, 0), await readGrey(200, 0)];
  expect(east - west).toBeGreaterThan(100);
});

it("draws the other tiles of a small image with a damaged block", async () => {
  const damaged = { side: 128, blockSide: 64, damagedBlock: 0, tags: { BitsPerSample: [16] } };
  const readTile = await openImages([storedImage({ ...damaged, valueAt: (column) => (column < 64 ? 1 : 0) })]);
  await expect(readTile(1, 0, 0)).rejects.toThrow("cannot be read");
  expect((await readTile(1, 0, 1))[0]).toBe(255);
  expect((await readTile(1, 1, 1))[0]).toBe(0);
});

it("draws an image whose copy cannot be read", async () => {
  const tags = { BitsPerSample: [16] };
  const readTile = await openImages([
    storedImage({ side: 1024, tags, valueAt: (column) => (column < 512 ? 1 : 0) }),
    storedImage({ side: 256, damagedBlock: 0, tags: { ...tags, NewSubfileType: 1 }, valueAt: () => 1 }),
  ]);
  expect((await readTile(4, 1, 1))[0]).toBe(255);
  expect((await readTile(4, 12, 1))[0]).toBe(0);
});

it("loads an image of one block once for its range and once for a tile", async () => {
  const image = {
    getWidth: () => 2048,
    getHeight: () => 2048,
    getTileWidth: () => 2048,
    getTileHeight: () => 2048,
    getBoundingBox: () => tileToMercatorBBox(0, 0, 0),
    readRasters: vi.fn(async ({ width = 2048, height = 2048 }) => [new Float32Array(width * height)]),
  };
  const library = createMapLibrary();
  const driver = { fromCustomClient: async () => ({ getImage: async () => image }) };
  await registerCogProtocol(createHonua(), library, { driver, encodeTile: async (rgba) => Uint8Array.from(rgba) });
  await library.readTile(`cog://${encodeURIComponent("https://gis.example.org/one-block.tif")}/3/2/2`);
  expect(image.readRasters).toHaveBeenCalledTimes(2);
});

/** Open an image of 1 in its west and 0 in its east, with copies of 512 and 256 pixels that hold one value each. */
function openBesideCopies(copies: { bits: number; value: number }[]) {
  return openImages([
    storedImage({ side: 1024, tags: { BitsPerSample: [8] }, valueAt: (column) => (column < 512 ? 1 : 0) }),
    ...copies.map(({ bits, value }, i) =>
      storedImage({ side: 512 >> i, tags: { BitsPerSample: [bits], NewSubfileType: 1 }, valueAt: () => value }),
    ),
  ]);
}

it("does not take the range of the values from a copy without data", async () => {
  const readTile = await openBesideCopies([{ bits: 8, value: 9 }]);
  const tiles = [await readTile(4, 12, 1), await readTile(4, 1, 1)];
  expect(tiles.map(([grey]) => grey)).toEqual([0, 255]);
});

it("does not draw from a copy that stores another type of value", async () => {
  const readTile = await openBesideCopies([
    { bits: 16, value: 200 },
    { bits: 16, value: 100 },
  ]);
  expect((await readTile(4, 1, 1))[0]).toBe(255);
  const whole = await readTile(0, 0, 0);
  expect([whole[0], whole[63 * 4]]).toEqual([255, 0]);
});

it("gives a stored value one colour when the sampled blocks have no data", async () => {
  const { readGrey } = await openLargeImage((column, row) => (row < 2 ? column : Number.NaN));
  const tiles = await Promise.all([readGrey(40, 0), readGrey(200, 0), readGrey(40, 1), readGrey(200, 1)]);
  expect(tiles[0]).not.toBe(tiles[1]);
  expect(tiles.slice(2)).toEqual(tiles.slice(0, 2));
});

describe("a further page of the file", () => {
  const picture = storedImage({
    side: 1024,
    tags: { BitsPerSample: [8] },
    valueAt: (column) => (column < 512 ? 1 : 0),
  });
  const page = storedImage({ side: 1024, tags: { BitsPerSample: [8] }, valueAt: () => 1 });
  const ofPage = (side: number, NewSubfileType: number, value: number) =>
    storedImage({ side, tags: { BitsPerSample: [8], NewSubfileType }, valueAt: () => value });

  it("keeps its mask", async () => {
    const readTile = await openImages([picture, page, ofPage(1024, 4, 0)]);
    expect((await readTile(4, 1, 1))[3]).toBe(255);
  });

  it("keeps its smaller copy", async () => {
    const readTile = await openImages([picture, page, ofPage(512, 1, 1)]);
    const whole = await readTile(0, 0, 0);
    expect([whole[0], whole[63 * 4]]).toEqual([255, 0]);
  });
});
