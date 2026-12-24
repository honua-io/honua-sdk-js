import { HonuaCapabilityNotSupportedError, createHonua } from "@honua/sdk";
import { type MapLibreProtocolHost, registerCogProtocol, renderRasterToRgba, tileToMercatorBBox } from "@honua/sdk/cog";
import { expect, it, vi } from "vitest";

const client = createHonua();

type ProtocolHandler = (params: { readonly url: string }, ac?: AbortController) => Promise<{ readonly data: unknown }>;

function createProtocolHost() {
  let handler: ProtocolHandler | undefined;
  const addProtocol = vi.fn((_scheme: string, fn: ProtocolHandler) => {
    handler = fn;
  });
  const removeProtocol = vi.fn();
  const host: MapLibreProtocolHost = { addProtocol, removeProtocol };
  return {
    host,
    addProtocol,
    removeProtocol,
    invoke: (url: string) => handler!({ url }),
  };
}

function createWindowedDriver(opts: {
  readonly width: number;
  readonly height: number;
  readonly bbox: readonly [number, number, number, number];
}) {
  const readRasters = vi.fn(
    async (req: {
      window?: readonly number[];
      bbox?: readonly number[];
      width?: number;
      height?: number;
      pool?: unknown;
    }) => {
      const len = (req.width ?? 256) * (req.height ?? 256);
      const band = new Float32Array(len);
      for (let i = 0; i < len; i += 1) band[i] = i % 256;
      return [band];
    },
  );
  const fromCustomClient = vi.fn(async () => ({
    getImage: async () => ({
      getWidth: () => opts.width,
      getHeight: () => opts.height,
      getBoundingBox: () => opts.bbox,
      getGDALNoData: () => null,
      readRasters,
    }),
  }));
  return { driver: { fromCustomClient }, fromCustomClient, readRasters };
}

it("computes Web Mercator EPSG:3857 tile bounding boxes accurately", () => {
  const world = tileToMercatorBBox(0, 0, 0);
  expect(world[0]).toBeCloseTo(-20037508.342789244, 4);
  expect(world[1]).toBeCloseTo(-20037508.342789244, 4);
  expect(world[2]).toBeCloseTo(20037508.342789244, 4);
  expect(world[3]).toBeCloseTo(20037508.342789244, 4);

  const nw = tileToMercatorBBox(1, 0, 0);
  expect(nw[0]).toBeCloseTo(-20037508.342789244, 4);
  expect(nw[1]).toBeCloseTo(0, 4);
  expect(nw[2]).toBeCloseTo(0, 4);
  expect(nw[3]).toBeCloseTo(20037508.342789244, 4);
});

it("maps single-band rasters through grayscale, viridis, and terrain colormaps and respects nodata", () => {
  const band = new Float32Array([0, 50, 100, -9999]);

  const gray = renderRasterToRgba(band, { width: 2, height: 2, colormap: "grayscale", nodata: -9999 });
  expect([...gray.slice(0, 4)]).toEqual([0, 0, 0, 255]);
  expect([...gray.slice(8, 12)]).toEqual([255, 255, 255, 255]);
  expect([...gray.slice(12, 16)]).toEqual([0, 0, 0, 0]);

  const viridis = renderRasterToRgba(band, { width: 2, height: 2, colormap: "viridis", nodata: -9999 });
  expect([...viridis.slice(0, 4)]).toEqual([68, 1, 84, 255]);
  expect([...viridis.slice(8, 12)]).toEqual([253, 231, 37, 255]);
  expect(viridis[15]).toBe(0);

  const terrain = renderRasterToRgba(band, { width: 2, height: 2, colormap: "terrain", nodata: -9999 });
  expect([...terrain.slice(0, 4)]).toEqual([51, 51, 153, 255]);
  expect([...terrain.slice(8, 12)]).toEqual([255, 255, 255, 255]);
});

it("maps 3-band RGB rasters directly into RGBA pixels", () => {
  const rgb = [new Uint8Array([255, 10]), new Uint8Array([128, 20]), new Uint8Array([0, 30])];
  const rgba = renderRasterToRgba(rgb, { width: 2, height: 1 });
  expect([...rgba]).toEqual([255, 128, 0, 255, 10, 20, 30, 255]);
});

it("keeps the transparency of 16-bit arrays from 0 to 255", () => {
  const bands = [100, 50, 20, 255].map((value) => Uint16Array.of(value));
  expect([...renderRasterToRgba(bands, { width: 1, height: 1 })]).toEqual([100, 50, 20, 255]);
});

it("registers cog:// protocol, caches GeoTIFF handles, reads exact pixel windows, and returns PNG bytes", async () => {
  const { host, addProtocol, removeProtocol, invoke } = createProtocolHost();
  const worldBBox = tileToMercatorBBox(0, 0, 0);
  const { driver, fromCustomClient, readRasters } = createWindowedDriver({
    width: 1024,
    height: 1024,
    bbox: worldBBox,
  });
  const fakePool = { id: "pool-1" };

  const unregister = await registerCogProtocol(client, host, {
    driver,
    colormap: "viridis",
    domain: [0, 255],
    pool: fakePool,
  });
  expect(addProtocol).toHaveBeenCalledTimes(1);

  const tifUrl = "https://cdn.example.com/dem/maui.tif";
  const encoded = encodeURIComponent(tifUrl);
  const res1 = await invoke(`cog://${encoded}/2/1/1`);
  const res2 = await invoke(`cog://${encoded}/2/1/2`);

  expect(fromCustomClient).toHaveBeenCalledTimes(1);
  expect(fromCustomClient).toHaveBeenCalledWith(expect.objectContaining({ url: tifUrl }));
  expect(readRasters).toHaveBeenCalledTimes(2);
  // Tile 2/1/1 covers X=[256..512], Y=[256..512]; tile 2/1/2 covers X=[256..512], Y=[512..768] (inverted Y axis)
  const read = { width: 256, height: 256, pool: fakePool };
  expect(readRasters.mock.calls[0][0]).toEqual({ ...read, window: [256, 256, 512, 512] });
  expect(readRasters.mock.calls[1][0]).toEqual({ ...read, window: [256, 512, 512, 768] });
  expect(readRasters.mock.calls[0][0].bbox).toBeUndefined();

  expect(res1.data).toBeInstanceOf(ArrayBuffer);
  expect(res2.data).toBeInstanceOf(ArrayBuffer);
  expect([...new Uint8Array(res1.data as ArrayBuffer).slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);

  unregister();
  expect(removeProtocol).toHaveBeenCalledWith("cog");
});

it("returns transparent RGBA tile without calling readRasters when requested tile is outside image extent", async () => {
  const { host, invoke } = createProtocolHost();
  // Image covers only the NW quadrant (tile 1/0/0)
  const nwBBox = tileToMercatorBBox(1, 0, 0);
  const { driver, readRasters } = createWindowedDriver({ width: 512, height: 512, bbox: nwBBox });
  const encodedTiles: Uint8ClampedArray[] = [];

  const unregister = await registerCogProtocol(client, host, {
    driver,
    tileSize: 2,
    encodeTile: async (rgba) => {
      encodedTiles.push(new Uint8ClampedArray(rgba));
      return rgba.buffer;
    },
  });

  const encoded = encodeURIComponent("https://cdn.example.com/nw-only.tif");
  // Request SE quadrant tile (1/1/1) — strictly outside NW image extent
  await invoke(`cog://${encoded}/1/1/1`);
  expect(readRasters).not.toHaveBeenCalled();
  expect([...encodedTiles[0]]).toEqual(new Array(16).fill(0));
  unregister();
});

it("throws HonuaCapabilityNotSupportedError when addProtocol or geotiff peer is unavailable", async () => {
  await expect(registerCogProtocol(client, {})).rejects.toThrow(HonuaCapabilityNotSupportedError);
  await expect(registerCogProtocol(client, { addProtocol: vi.fn() }, { driver: null })).rejects.toThrow(
    HonuaCapabilityNotSupportedError,
  );
});

it("throws HonuaCapabilityNotSupportedError for non-4326/3857 COGs unless transformBBox is provided", async () => {
  const { host, invoke } = createProtocolHost();
  const readRasters = vi.fn(async () => [new Float32Array(4).fill(42)]);
  const utmDriver = {
    fromCustomClient: vi.fn(async () => ({
      getImage: async () => ({
        getGeoKeys: () => ({ ProjectedCSTypeGeoKey: 32604, GeographicTypeGeoKey: 4326 }),
        getGDALNoData: () => null,
        readRasters,
      }),
    })),
  };

  const unregister1 = await registerCogProtocol(client, host, { driver: utmDriver, tileSize: 2 });
  const encoded = encodeURIComponent("https://cdn.example.com/sentinel-utm.tif");
  await expect(invoke(`cog://${encoded}/4/2/6`)).rejects.toThrow(/EPSG:32604[\s\S]*transformBBox/);
  await expect(invoke(`cog://${encoded}/4/2/6`)).rejects.toThrow(HonuaCapabilityNotSupportedError);
  unregister1();

  const transformed: [number, number, number, number] = [700000, 2290000, 750000, 2340000];
  const transformBBox = vi.fn(() => transformed);
  const unregister2 = await registerCogProtocol(client, host, { driver: utmDriver, tileSize: 2, transformBBox });
  await invoke(`cog://${encoded}/4/2/6`);
  expect(transformBBox).toHaveBeenCalledWith(tileToMercatorBBox(4, 2, 6), 32604);
  expect(readRasters).toHaveBeenCalledWith(expect.objectContaining({ bbox: transformed }));
  unregister2();
});

function createOverviewCogDriver(fullBBox: readonly [number, number, number, number]) {
  let tileCall = 0;
  const overviewRead = vi.fn(async () => [new Float32Array([0, 200, 400, 0])]);
  const mainRead = vi.fn(async () => {
    tileCall += 1;
    return [tileCall === 1 ? new Float32Array([100, 100, 200, 200]) : new Float32Array([200, 200, 300, 300])];
  });
  const driver = {
    fromCustomClient: vi.fn(async () => ({
      getImageCount: async () => 2,
      getImage: async (idx = 0) => ({
        getWidth: () => (idx === 0 ? 2048 : 256),
        getHeight: () => (idx === 0 ? 2048 : 256),
        getBoundingBox: () => fullBBox,
        getGDALNoData: () => null,
        readRasters: idx === 0 ? mainRead : overviewRead,
      }),
    })),
  };
  return { driver, overviewRead, mainRead };
}

it("caches a consistent global [min, max] domain from the smallest overview when options.domain is omitted", async () => {
  const { host, invoke } = createProtocolHost();
  const { driver, overviewRead, mainRead } = createOverviewCogDriver(tileToMercatorBBox(0, 0, 0));
  const encodedTiles: Uint8ClampedArray[] = [];

  const unregister = await registerCogProtocol(client, host, {
    driver,
    tileSize: 2,
    colormap: "grayscale",
    encodeTile: async (rgba) => {
      encodedTiles.push(new Uint8ClampedArray(rgba));
      return rgba.buffer;
    },
  });

  const encoded = encodeURIComponent("https://cdn.example.com/dem-tiled.tif");
  await invoke(`cog://${encoded}/8/40/100`);
  await invoke(`cog://${encoded}/8/41/100`);

  expect(overviewRead).toHaveBeenCalledTimes(1);
  expect(mainRead).toHaveBeenCalledTimes(2);
  expect(encodedTiles[0][8]).toBe(128);
  expect(encodedTiles[1][0]).toBe(128);
  expect(encodedTiles[0][8]).toBe(encodedTiles[1][0]);
  unregister();
});

it("preserves transparent margins when a COG only covers the northwest quadrant of a requested tile", async () => {
  const { host, invoke } = createProtocolHost();
  const { driver, readRasters } = createWindowedDriver({ width: 512, height: 512, bbox: tileToMercatorBBox(1, 0, 0) });
  const encodedTiles: Uint8ClampedArray[] = [];

  const unregister = await registerCogProtocol(client, host, {
    driver,
    tileSize: 4,
    encodeTile: async (rgba) => {
      encodedTiles.push(new Uint8ClampedArray(rgba));
      return rgba.buffer;
    },
  });

  await invoke(`cog://${encodeURIComponent("https://cdn.example.com/nw-partial.tif")}/0/0/0`);

  expect(readRasters).toHaveBeenCalledWith(expect.objectContaining({ window: [0, 0, 512, 512], width: 2, height: 2 }));
  const rgba = encodedTiles[0];
  const alphaAt = (x: number, y: number) => rgba[(y * 4 + x) * 4 + 3];
  expect([alphaAt(0, 0), alphaAt(1, 0), alphaAt(0, 1), alphaAt(1, 1)]).toEqual([255, 255, 255, 255]);
  expect([alphaAt(2, 2), alphaAt(3, 2), alphaAt(2, 3), alphaAt(3, 3)]).toEqual([0, 0, 0, 0]);
  unregister();
});

function createWgs84MarkerCogDriver() {
  const readRasters = vi.fn(async (req: { window?: readonly number[]; width?: number; height?: number }) => {
    const w = req.width ?? 256;
    const h = req.height ?? 256;
    const [, y0 = 0, , y1 = 180] = req.window ?? [];
    const band = new Float32Array(w * h);
    for (let row = 0; row < h; row += 1) {
      const imgY = y0 + ((row + 0.5) / h) * (y1 - y0);
      const lat = 90 - (imgY / 180) * 180;
      if (Math.abs(lat - 45) <= 0.6) band.fill(100, row * w, (row + 1) * w);
    }
    return [band];
  });
  return {
    fromCustomClient: vi.fn(async () => ({
      getImage: async () => ({
        getWidth: () => 360,
        getHeight: () => 180,
        getBoundingBox: () => [-180, -90, 180, 90],
        getGeoKeys: () => ({ GeographicTypeGeoKey: 4326 }),
        getGDALNoData: () => null,
        readRasters,
      }),
    })),
  };
}

it("resamples EPSG:4326 COG rows nonlinearly onto Mercator latitudes (45° lands near row 92, not linear row 60)", async () => {
  const { host, invoke } = createProtocolHost();
  let renderedTile: Uint8ClampedArray | undefined;
  const unregister = await registerCogProtocol(client, host, {
    driver: createWgs84MarkerCogDriver(),
    tileSize: 256,
    domain: [0, 100],
    colormap: "grayscale",
    encodeTile: async (rgba) => {
      renderedTile = new Uint8ClampedArray(rgba);
      return rgba.buffer;
    },
  });

  await invoke(`cog://${encodeURIComponent("https://cdn.example.com/world-4326.tif")}/0/0/0`);

  const rgba = renderedTile!;
  const rowRed = (row: number) => rgba[(row * 256 + 128) * 4];
  const brightRows: number[] = [];
  for (let row = 0; row < 256; row += 1) {
    if (rowRed(row) > 200) brightRows.push(row);
  }
  expect(rowRed(92)).toBe(255);
  expect(rowRed(60)).toBe(0);
  expect(brightRows.length).toBeGreaterThan(0);
  expect(brightRows.every((r) => r >= 90 && r <= 94)).toBe(true);
  unregister();
});
