import { HonuaCapabilityNotSupportedError } from "@honua/sdk";
import { type MapLibreProtocolHost, registerCogProtocol, renderRasterToRgba, tileToMercatorBBox } from "@honua/sdk/cog";
import { describe, expect, it, vi } from "vitest";

describe("Client-side COG MapLibre protocol (@honua/sdk/cog)", () => {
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

    const gray = renderRasterToRgba(band, 2, 2, { colormap: "grayscale", nodata: -9999 });
    expect([...gray.slice(0, 4)]).toEqual([0, 0, 0, 255]);
    expect([...gray.slice(8, 12)]).toEqual([255, 255, 255, 255]);
    expect([...gray.slice(12, 16)]).toEqual([0, 0, 0, 0]);

    const viridis = renderRasterToRgba(band, 2, 2, { colormap: "viridis", nodata: -9999 });
    expect([...viridis.slice(0, 4)]).toEqual([68, 1, 84, 255]);
    expect([...viridis.slice(8, 12)]).toEqual([253, 231, 37, 255]);
    expect(viridis[15]).toBe(0);

    const terrain = renderRasterToRgba(band, 2, 2, { colormap: "terrain", nodata: -9999 });
    expect([...terrain.slice(0, 4)]).toEqual([51, 51, 153, 255]);
    expect([...terrain.slice(8, 12)]).toEqual([255, 255, 255, 255]);
  });

  it("maps 3-band RGB rasters directly into RGBA pixels", () => {
    const rgb = [new Uint8Array([255, 10]), new Uint8Array([128, 20]), new Uint8Array([0, 30])];
    const rgba = renderRasterToRgba(rgb, 2, 1);
    expect([...rgba]).toEqual([255, 128, 0, 255, 10, 20, 30, 255]);
  });

  it("registers cog:// protocol, caches GeoTIFF handles, reads 256x256 Mercator windows, and returns PNG bytes", async () => {
    let registeredHandler:
      | ((params: { readonly url: string }, ac?: AbortController) => Promise<{ readonly data: unknown }>)
      | undefined;
    const addProtocol = vi.fn((scheme: string, handler: typeof registeredHandler) => {
      expect(scheme).toBe("cog");
      registeredHandler = handler;
    });
    const removeProtocol = vi.fn();
    const host: MapLibreProtocolHost = { addProtocol, removeProtocol };

    const readRasters = vi.fn(
      async (opts: { bbox?: readonly number[]; width?: number; height?: number; pool?: unknown }) => {
        const len = (opts.width ?? 256) * (opts.height ?? 256);
        const band = new Float32Array(len);
        for (let i = 0; i < len; i += 1) band[i] = i % 256;
        return [band];
      },
    );
    const fromUrl = vi.fn(async () => ({
      getImage: async () => ({
        readRasters,
        getGDALNoData: () => null,
      }),
    }));
    const fakePool = { id: "pool-1" };

    const unregister = await registerCogProtocol(host, {
      driver: { fromUrl },
      colormap: "viridis",
      pool: fakePool,
    });
    expect(addProtocol).toHaveBeenCalledTimes(1);
    expect(registeredHandler).toBeDefined();

    const tifUrl = "https://cdn.example.com/dem/maui.tif";
    const encoded = encodeURIComponent(tifUrl);
    const res1 = await registeredHandler!({ url: `cog://${encoded}/2/1/1` });
    const res2 = await registeredHandler!({ url: `cog://${encoded}/2/1/2` });

    // GeoTIFF handle is cached across tile requests for the same URL
    expect(fromUrl).toHaveBeenCalledTimes(1);
    expect(fromUrl).toHaveBeenCalledWith(tifUrl);
    expect(readRasters).toHaveBeenCalledTimes(2);
    expect(readRasters.mock.calls[0][0]).toMatchObject({
      bbox: tileToMercatorBBox(2, 1, 1),
      width: 256,
      height: 256,
      pool: fakePool,
    });

    // Returns valid PNG ArrayBuffer (magic header 89 50 4E 47 0D 0A 1A 0A)
    expect(res1.data).toBeInstanceOf(ArrayBuffer);
    expect(res2.data).toBeInstanceOf(ArrayBuffer);
    const header = [...new Uint8Array(res1.data as ArrayBuffer).slice(0, 8)];
    expect(header).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);

    unregister();
    expect(removeProtocol).toHaveBeenCalledWith("cog");
  });

  it("throws HonuaCapabilityNotSupportedError when addProtocol or geotiff peer is unavailable", async () => {
    await expect(registerCogProtocol({})).rejects.toThrow(HonuaCapabilityNotSupportedError);
    await expect(registerCogProtocol({ addProtocol: vi.fn() }, { driver: null })).rejects.toThrow(
      HonuaCapabilityNotSupportedError,
    );
  });

  it("throws HonuaCapabilityNotSupportedError for non-4326/3857 COGs unless transformBBox is provided", async () => {
    let handler: ((params: { readonly url: string }) => Promise<{ readonly data: unknown }>) | undefined;
    const host: MapLibreProtocolHost = {
      addProtocol: (_scheme, fn) => {
        handler = fn;
      },
      removeProtocol: vi.fn(),
    };
    const readRasters = vi.fn(async () => [new Float32Array(4).fill(42)]);
    const utmDriver = {
      fromUrl: vi.fn(async () => ({
        getImage: async () => ({
          getGeoKeys: () => ({ ProjectedCSTypeGeoKey: 32604, GeographicTypeGeoKey: 4326 }),
          getGDALNoData: () => null,
          readRasters,
        }),
      })),
    };

    const unregister1 = await registerCogProtocol(host, { driver: utmDriver, tileSize: 2 });
    const encoded = encodeURIComponent("https://cdn.example.com/sentinel-utm.tif");
    await expect(handler!({ url: `cog://${encoded}/4/2/6` })).rejects.toThrow(/EPSG:32604[\s\S]*transformBBox/);
    await expect(handler!({ url: `cog://${encoded}/4/2/6` })).rejects.toThrow(HonuaCapabilityNotSupportedError);
    unregister1();

    const transformed: [number, number, number, number] = [700000, 2290000, 750000, 2340000];
    const transformBBox = vi.fn(() => transformed);
    const unregister2 = await registerCogProtocol(host, { driver: utmDriver, tileSize: 2, transformBBox });
    await handler!({ url: `cog://${encoded}/4/2/6` });
    expect(transformBBox).toHaveBeenCalledWith(tileToMercatorBBox(4, 2, 6), 32604);
    expect(readRasters).toHaveBeenCalledWith(expect.objectContaining({ bbox: transformed }));
    unregister2();
  });

  it("caches a consistent global [min, max] domain from the smallest overview when options.domain is omitted", async () => {
    let handler: ((params: { readonly url: string }) => Promise<{ readonly data: unknown }>) | undefined;
    const host: MapLibreProtocolHost = {
      addProtocol: (_scheme, fn) => {
        handler = fn;
      },
      removeProtocol: vi.fn(),
    };

    const fullBBox = tileToMercatorBBox(0, 0, 0);
    const tile1Vals = new Float32Array([100, 100, 200, 200]);
    const tile2Vals = new Float32Array([200, 200, 300, 300]);
    let tileCall = 0;
    const overviewRead = vi.fn(async () => [new Float32Array([0, 200, 400, 0])]);
    const mainRead = vi.fn(async () => {
      tileCall += 1;
      return [tileCall === 1 ? tile1Vals : tile2Vals];
    });
    const driver = {
      fromUrl: vi.fn(async () => ({
        getImageCount: async () => 2,
        getImage: async (idx = 0) =>
          idx === 0
            ? {
                getWidth: () => 2048,
                getHeight: () => 2048,
                getBoundingBox: () => fullBBox,
                getGDALNoData: () => null,
                readRasters: mainRead,
              }
            : {
                getWidth: () => 32,
                getHeight: () => 32,
                getBoundingBox: () => fullBBox,
                getGDALNoData: () => null,
                readRasters: overviewRead,
              },
      })),
    };

    const encodedTiles: Uint8ClampedArray[] = [];
    const unregister = await registerCogProtocol(host, {
      driver,
      tileSize: 2,
      colormap: "grayscale",
      encodeTile: async (rgba) => {
        encodedTiles.push(new Uint8ClampedArray(rgba));
        return rgba.buffer;
      },
    });

    const encoded = encodeURIComponent("https://cdn.example.com/dem-tiled.tif");
    await handler!({ url: `cog://${encoded}/8/40/100` });
    await handler!({ url: `cog://${encoded}/8/41/100` });

    // Overview sampled exactly once for global domain [0, 400]; full-res tiles read from main image
    expect(overviewRead).toHaveBeenCalledTimes(1);
    expect(mainRead).toHaveBeenCalledTimes(2);
    // Value 200 in tile 1 (pixel 2) and tile 2 (pixel 0) map to identical grayscale (~128) with zero seam!
    expect(encodedTiles[0][8]).toBe(128);
    expect(encodedTiles[1][0]).toBe(128);
    expect(encodedTiles[0][8]).toBe(encodedTiles[1][0]);
    unregister();
  });
});
