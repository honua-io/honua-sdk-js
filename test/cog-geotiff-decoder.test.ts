import { describe, expect, it, vi } from "vitest";

import {
  type GeoTiffCustomSourceLike,
  type GeoTiffImageLike,
  type GeoTiffModuleLike,
  HonuaCogError,
  createGeoTiffCogDecoder,
  loadGeoTiffCogDecoder,
  openStacCogAsset,
} from "../src/cog/index.js";
import type { StacAssetCandidate } from "../src/connect-stac-static.js";
import { isHonuaError } from "../src/core/errors.js";

const SAMPLE_CANDIDATE: StacAssetCandidate = {
  id: "oahu-item:visual",
  state: "classified",
  kind: "cog",
  confidence: "high",
  documentUrl: "https://data.example/items/oahu.json",
  objectType: "item",
  objectId: "oahu-item",
  collectionId: "oahu-imagery",
  itemId: "oahu-item",
  assetKey: "visual",
  href: "https://data.example/scenes/oahu.tif",
  mediaType: "image/tiff; application=geotiff; profile=cloud-optimized",
  roles: ["data", "visual"],
  metadata: { crs: ["EPSG:4326"] },
  evidence: [
    {
      kind: "media-type",
      value: "image/tiff; application=geotiff; profile=cloud-optimized",
      supports: ["cog"],
    },
  ],
  provenance: [
    {
      source: "https://data.example/items/oahu.json",
      retrievedAt: "2026-07-16T08:00:00.000Z",
      validator: '"item-v1"',
    },
  ],
};

function createBoundedRangeFetch(totalBytes = 4096): typeof fetch {
  const payload = new Uint8Array(totalBytes);
  payload.fill(42);
  return vi.fn(async (_input, init) => {
    const headers = new Headers(init?.headers);
    const range = headers.get("Range") ?? "";
    const match = /^bytes=(\d+)-(\d+)$/.exec(range);
    if (!match) return new Response("range required", { status: 416 });
    const start = Number(match[1]);
    const end = Number(match[2]);
    const slice = payload.slice(start, end + 1);
    return new Response(slice, {
      status: 206,
      headers: {
        "Content-Type": "image/tiff",
        "Content-Range": `bytes ${start}-${end}/${totalBytes}`,
        ETag: '"cog-v1"',
      },
    });
  });
}

function createFakeImage(
  width: number,
  height: number,
  options: { readonly newSubfileType?: number } = {},
): GeoTiffImageLike {
  return {
    isTiled: true,
    getWidth: () => width,
    getHeight: () => height,
    getSamplesPerPixel: () => 1,
    getSampleFormat: () => 1,
    getBitsPerSample: () => 8,
    getBoundingBox: () => [-158.3, 21.2, -157.6, 21.75],
    getResolution: () => [0.001, -0.001],
    getGeoKeys: () => ({ GeographicTypeGeoKey: 4326, GeogAngularUnitsGeoKey: 9102, GeogCitationGeoKey: "WGS 84" }),
    getGDALNoData: () => 0,
    getFileDirectory: () => ({
      getValue: (key: string) => {
        if (key === "NewSubfileType") return options.newSubfileType ?? 0;
        if (key === "PhotometricInterpretation") return 1;
        return undefined;
      },
    }),
    readRasters: vi.fn(async ({ width: outW, height: outH }) => {
      const band = new Uint8Array(outW * outH);
      band.fill(123);
      return [band];
    }),
  };
}

describe("optional lazy geotiff COG decoder adapter", () => {
  it("throws an actionable HonuaCogError when the optional geotiff peer is missing and allows retry", async () => {
    let attempts = 0;
    const decoderFactory = createGeoTiffCogDecoder({
      importGeoTiff: async () => {
        attempts += 1;
        throw new Error("Cannot find package 'geotiff'");
      },
    });
    const session = openStacCogAsset(SAMPLE_CANDIDATE, {
      decoderFactory,
      fetchFn: createBoundedRangeFetch(),
    });

    const first = await session.inspect().catch((err: unknown) => err);
    expect(first).toBeInstanceOf(HonuaCogError);
    expect(isHonuaError(first)).toBe(true);
    expect((first as HonuaCogError).code).toBe("decoder-failed");
    expect((first as HonuaCogError).message).toContain("npm install geotiff");
    expect(attempts).toBe(1);

    await expect(session.inspect()).rejects.toThrow("npm install geotiff");
    expect(attempts).toBe(2);
    await session.dispose();
  });

  it("rejects invalid geotiff modules and out-of-bounds maxOverviewImages", async () => {
    await expect(loadGeoTiffCogDecoder({ importGeoTiff: async () => ({}) })).rejects.toMatchObject({
      code: "decoder-failed",
    });

    expect(() => createGeoTiffCogDecoder({ maxOverviewImages: 0 })).toThrow(HonuaCogError);
    expect(() => createGeoTiffCogDecoder({ maxOverviewImages: 65 })).toThrow(HonuaCogError);
  });

  it("lazily imports geotiff and routes all byte reads through Honua's bounded CogRangeReader", async () => {
    const baseImage = createFakeImage(512, 512);
    const overviewImage = createFakeImage(256, 256, { newSubfileType: 1 });
    const closeSpy = vi.fn(async () => undefined);
    const importSpy = vi.fn(
      async (): Promise<GeoTiffModuleLike> => ({
        GeoTIFF: {
          fromSource: async (source: GeoTiffCustomSourceLike, _options, signal) => {
            const [header] = await source.fetch([{ offset: 0, length: 64 }], signal);
            expect(header?.byteLength).toBe(64);
            return {
              getImageCount: async () => 2,
              getImage: async (index: number) => (index === 0 ? baseImage : overviewImage),
              close: closeSpy,
            };
          },
        },
      }),
    );

    const fetchFn = createBoundedRangeFetch();
    const session = openStacCogAsset(SAMPLE_CANDIDATE, {
      decoderFactory: createGeoTiffCogDecoder({ importGeoTiff: importSpy }),
      fetchFn,
    });

    expect(importSpy).not.toHaveBeenCalled();

    const inspection = await session.inspect();
    expect(importSpy).toHaveBeenCalledTimes(1);
    expect(inspection.format).toBe("cog");
    expect(inspection.width).toBe(512);
    expect(inspection.height).toBe(512);
    expect(inspection.crs).toEqual({ kind: "known", authority: "EPSG", code: "4326", name: "WGS 84" });
    expect(inspection.resolution).toEqual({ x: 0.001, y: 0.001, unit: "degree" });
    expect(inspection.overviewDecimations).toEqual([2]);
    expect(inspection.transfer.metadataRequests).toBe(1);
    expect(inspection.transfer.metadataBytes).toBe(64);

    const window = await session.readWindow({
      x: 0,
      y: 0,
      width: 128,
      height: 128,
      bands: [1],
      sampling: { width: 64, height: 64, resampling: "bilinear", overviewDecimation: 2 },
    });
    expect(window.width).toBe(64);
    expect(window.height).toBe(64);
    expect(window.bands[0]?.values).toBeInstanceOf(Uint8Array);
    expect(window.bands[0]?.values[0]).toBe(123);
    expect(overviewImage.readRasters).toHaveBeenCalledWith(
      expect.objectContaining({
        window: [0, 0, 64, 64],
        samples: [0],
        width: 64,
        height: 64,
        resampleMethod: "bilinear",
        interleave: false,
      }),
    );

    await session.dispose();
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it("supports geotiff v2 top-level fromSource export and eager loadGeoTiffCogDecoder", async () => {
    const baseImage = createFakeImage(256, 256);
    const factory = await loadGeoTiffCogDecoder({
      importGeoTiff: async (): Promise<GeoTiffModuleLike> => ({
        fromSource: async (source, _options, signal) => {
          await source.fetch([{ offset: 0, length: 32 }], signal);
          return {
            getImageCount: async () => 1,
            getImage: async () => baseImage,
          };
        },
      }),
    });
    const session = openStacCogAsset(SAMPLE_CANDIDATE, {
      decoderFactory: factory,
      fetchFn: createBoundedRangeFetch(),
    });
    const inspection = await session.inspect();
    expect(inspection.width).toBe(256);
    expect(inspection.bands[0]?.dataType).toBe("uint8");
    await session.dispose();
  });

  it("loads the real optional geotiff peer via loadGeoTiffCogDecoder when installed", async () => {
    const factory = await loadGeoTiffCogDecoder();
    expect(typeof factory).toBe("function");
  });
});
