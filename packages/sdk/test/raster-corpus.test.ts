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

  it("refuses three bands with WebP compression, which it reads as four", async () => {
    const readRasters = vi.fn();
    const fileDirectory = { Compression: 50001, BitsPerSample: [8, 8, 8], PhotometricInterpretation: 2 };
    const image = { fileDirectory, getSamplesPerPixel: () => 3, getBoundingBox: () => [0, 0, 1, 1], readRasters };
    const readTile = await openTiles(new ArrayBuffer(0), {
      driver: { fromCustomClient: async () => ({ getImage: async () => image }) },
    });
    await expect(readTile(0, 0, 0)).rejects.toThrow("WebP");
    expect(readRasters).not.toHaveBeenCalled();
  });

  it("draws the tiles whose picture and mask are complete, beside a part that the mask leaves out", async () => {
    const image = {
      getWidth: () => 128,
      getHeight: () => 128,
      getTileWidth: () => 64,
      getTileHeight: () => 64,
      getBoundingBox: () => tileToMercatorBBox(0, 0, 0),
      readRasters: async ({
        window: [west, north, east, south] = [0, 0, 128, 128],
        width = east - west,
        height = south - north,
      }) => {
        if (west < 64 && north < 64) throw new TypeError("no block");
        return [new Uint16Array(width * height).fill(1)];
      },
    };
    const sizes = [0, 9, 9, 9];
    const images = [
      {
        ...image,
        fileDirectory: { BitsPerSample: [16], TileByteCounts: [9, 9, 9, 9] },
        readRasters: async (request: { window?: number[] }) => {
          const [west, north, east, south] = request.window!;
          return [new Uint16Array((east - west) * (south - north)).fill(1)];
        },
      },
      { ...image, fileDirectory: { BitsPerSample: [1], NewSubfileType: 4, TileByteCounts: sizes } },
    ];
    const readTile = await openTiles(new ArrayBuffer(0), {
      driver: {
        fromCustomClient: async () => ({ getImage: async (i = 0) => images[i], getImageCount: async () => 2 }),
      },
    });
    await expect(readTile(1, 0, 0)).rejects.toThrow(HonuaCapabilityNotSupportedError);
    expect((await readTile(1, 1, 1))[3]).toBe(255);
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

/** Draw the one pixel at the west of an image whose copies are 512 and 256 pixels wide. Its range is 0 to 1. */
async function drawBesideCopies(copies: { bits: number; value: number }[]) {
  const describeImage = (side: number, bits: number, valueAt: (column: number) => number, subfile: number) => ({
    fileDirectory: { BitsPerSample: [bits], NewSubfileType: subfile, TileByteCounts: [1, 1, 1, 1] },
    getWidth: () => side,
    getHeight: () => side,
    getBoundingBox: () => tileToMercatorBBox(0, 0, 0),
    getGDALNoData: () => 9,
    readRasters: async ({
      window: [west, north, east, south] = [0, 0, side, side],
      width = east - west,
      height = south - north,
    }) => [
      Uint8Array.from({ length: width * height }, (_, i) => valueAt(west + ((i % width) * (east - west)) / width)),
    ],
  });
  const images = [
    describeImage(1024, 8, (column) => (column < 512 ? 1 : 0), 0),
    ...copies.map(({ bits, value }, i) => describeImage(512 >> i, bits, () => value, 1)),
  ];
  const readTile = await openTiles(new ArrayBuffer(0), {
    driver: {
      fromCustomClient: async () => ({
        getImage: async (i = 0) => images[i],
        getImageCount: async () => images.length,
      }),
    },
  });
  return readTile;
}

it("does not take the range of the values from a copy without data", async () => {
  const readTile = await drawBesideCopies([{ bits: 8, value: 9 }]);
  const tiles = [await readTile(4, 12, 1), await readTile(4, 1, 1)];
  expect(tiles.map(([grey]) => grey)).toEqual([0, 255]);
});

it("does not draw from a copy that stores another type of value", async () => {
  const readTile = await drawBesideCopies([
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
