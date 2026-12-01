import { expect, test, vi } from "vitest";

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
    { kind: "media-type", value: "image/tiff; application=geotiff; profile=cloud-optimized", supports: ["cog"] },
  ],
  provenance: [
    { source: "https://data.example/items/oahu.json", retrievedAt: "2026-07-16T08:00:00.000Z", validator: '"item-v1"' },
  ],
};

function createBoundedRangeFetch(totalBytes = 4096): typeof fetch {
  const payload = new Uint8Array(totalBytes);
  payload.fill(42);
  return vi.fn(async (_input, init) => {
    const range = new Headers(init?.headers).get("Range") ?? "";
    const match = /^bytes=(\d+)-(\d+)$/.exec(range);
    if (!match) return new Response("range required", { status: 416 });
    const [start, end] = [Number(match[1]), Number(match[2])];
    return new Response(payload.slice(start, end + 1), {
      status: 206,
      headers: {
        "Content-Type": "image/tiff",
        "Content-Range": `bytes ${start}-${end}/${totalBytes}`,
        ETag: '"cog-v1"',
      },
    });
  });
}

interface FakeImageOptions {
  readonly newSubfileType?: number;
  readonly resolution?: readonly [number, number];
  readonly sampleFormat?: number;
  readonly bitsPerSample?: number;
}

function createFakeImage(width: number, height: number, options: FakeImageOptions = {}): GeoTiffImageLike {
  return {
    isTiled: true,
    getWidth: () => width,
    getHeight: () => height,
    getSamplesPerPixel: () => 1,
    getSampleFormat: () => options.sampleFormat ?? 1,
    getBitsPerSample: () => options.bitsPerSample ?? 8,
    getBoundingBox: () => [-158.3, 21.2, -157.6, 21.75],
    getResolution: () => options.resolution ?? [0.001, -0.001],
    getGeoKeys: () => ({ GeographicTypeGeoKey: 4326, GeogAngularUnitsGeoKey: 9102, GeogCitationGeoKey: "WGS 84" }),
    getGDALNoData: () => 0,
    getFileDirectory: () => ({
      getValue: (key: string) =>
        key === "NewSubfileType" ? (options.newSubfileType ?? 0) : key === "PhotometricInterpretation" ? 1 : undefined,
    }),
    readRasters: vi.fn(async ({ width: outW, height: outH }) => {
      const band = new Uint8Array(outW * outH);
      band.fill(123);
      return [band];
    }),
  };
}

function fakeV3Module(
  images: readonly GeoTiffImageLike[],
  closeSpy?: () => Promise<void>,
): () => Promise<GeoTiffModuleLike> {
  return vi.fn(async () => ({
    GeoTIFF: {
      fromSource: async (
        source: GeoTiffCustomSourceLike,
        _options?: { readonly cache?: boolean },
        signal?: AbortSignal,
      ) => {
        const [header] = await source.fetch([{ offset: 0, length: 64 }], signal);
        expect(header?.byteLength).toBe(64);
        return {
          getImageCount: async () => images.length,
          getImage: async (index: number) => images[index]!,
          ...(closeSpy ? { close: closeSpy } : {}),
        };
      },
    },
  }));
}

test("geotiff decoder throws actionable HonuaCogError when optional peer is missing and allows retry", async () => {
  let attempts = 0;
  const decoderFactory = createGeoTiffCogDecoder({
    importGeoTiff: async () => {
      attempts += 1;
      throw new Error("Cannot find package 'geotiff'");
    },
  });
  const session = openStacCogAsset(SAMPLE_CANDIDATE, { decoderFactory, fetchFn: createBoundedRangeFetch() });
  const first = await session.inspect().catch((err: unknown) => err);
  expect(first).toBeInstanceOf(HonuaCogError);
  expect(isHonuaError(first)).toBe(true);
  expect((first as HonuaCogError).reason).toBe("decoder-failed");
  expect((first as HonuaCogError).message).toContain("npm install geotiff");
  expect(attempts).toBe(1);
  await expect(session.inspect()).rejects.toThrow("npm install geotiff");
  expect(attempts).toBe(2);
  await session.dispose();
});

test("geotiff decoder rejects invalid modules and out-of-bounds limits", async () => {
  await expect(loadGeoTiffCogDecoder({ importGeoTiff: async () => ({}) })).rejects.toMatchObject({
    reason: "decoder-failed",
  });
  expect(() => createGeoTiffCogDecoder({ maxOverviewImages: 0 })).toThrow(HonuaCogError);
  expect(() => createGeoTiffCogDecoder({ maxOverviewImages: 65 })).toThrow(HonuaCogError);
  expect(() => createGeoTiffCogDecoder({ maxIntermediatePixels: 0 })).toThrow(HonuaCogError);
});

test("geotiff decoder lazily imports peer, inspects metadata via CogRangeReader, and closes on dispose", async () => {
  const closeSpy = vi.fn(async () => undefined);
  const importSpy = fakeV3Module(
    [createFakeImage(512, 512), createFakeImage(256, 256, { newSubfileType: 1 })],
    closeSpy,
  );
  const session = openStacCogAsset(SAMPLE_CANDIDATE, {
    decoderFactory: createGeoTiffCogDecoder({ importGeoTiff: importSpy }),
    fetchFn: createBoundedRangeFetch(),
  });
  expect(importSpy).not.toHaveBeenCalled();
  const inspection = await session.inspect();
  expect(importSpy).toHaveBeenCalledTimes(1);
  expect(inspection).toMatchObject({
    format: "cog",
    width: 512,
    height: 512,
    crs: { kind: "known", authority: "EPSG", code: "4326", name: "WGS 84" },
    resolution: { x: 0.001, y: 0.001, unit: "degree" },
    overviewDecimations: [2],
    transfer: { metadataRequests: 1, metadataBytes: 64 },
  });
  await session.dispose();
  expect(closeSpy).toHaveBeenCalledTimes(1);
});

test("geotiff decoder decodes overview windows with resampled output dimensions", async () => {
  const overviewImage = createFakeImage(256, 256, { newSubfileType: 1 });
  const session = openStacCogAsset(SAMPLE_CANDIDATE, {
    decoderFactory: createGeoTiffCogDecoder({
      importGeoTiff: fakeV3Module([createFakeImage(512, 512), overviewImage]),
    }),
    fetchFn: createBoundedRangeFetch(),
  });
  await session.inspect();
  const window = await session.readWindow({
    x: 0,
    y: 0,
    width: 128,
    height: 128,
    bands: [1],
    sampling: { width: 64, height: 64, resampling: "bilinear", overviewDecimation: 2 },
  });
  expect(window.width).toBe(64);
  expect(window.bands[0]?.values[0]).toBe(123);
  expect(overviewImage.readRasters).toHaveBeenCalledWith(
    expect.objectContaining({
      window: [0, 0, 64, 64],
      samples: [0],
      width: 64,
      height: 64,
      resampleMethod: "bilinear",
    }),
  );
  await session.dispose();
});

test("geotiff decoder bounds intermediate allocation before invoking readRasters on downsampled windows", async () => {
  const hugeImage = createFakeImage(20_000, 20_000, { sampleFormat: 3, bitsPerSample: 32 });
  const session = openStacCogAsset(SAMPLE_CANDIDATE, {
    decoderFactory: createGeoTiffCogDecoder({ importGeoTiff: fakeV3Module([hugeImage]) }),
    fetchFn: createBoundedRangeFetch(),
  });
  await session.inspect();
  await expect(
    session.readWindow({
      x: 0,
      y: 0,
      width: 20_000,
      height: 20_000,
      bands: [1],
      sampling: { width: 256, height: 256, resampling: "bilinear", overviewDecimation: 1 },
    }),
  ).rejects.toMatchObject({ reason: "invalid-window" });
  expect(hugeImage.readRasters).not.toHaveBeenCalled();
  await session.dispose();
});

test("geotiff decoder rejects non-north-up raster orientations instead of silently mirroring", async () => {
  const southUp = createFakeImage(256, 256, { resolution: [0.001, 0.001] });
  const sessionA = openStacCogAsset(SAMPLE_CANDIDATE, {
    decoderFactory: createGeoTiffCogDecoder({ importGeoTiff: fakeV3Module([southUp]) }),
    fetchFn: createBoundedRangeFetch(),
  });
  await expect(sessionA.inspect()).rejects.toMatchObject({ reason: "unsupported-extent" });
  await sessionA.dispose();

  const flippedX = createFakeImage(256, 256, { resolution: [-0.001, -0.001] });
  const sessionB = openStacCogAsset(SAMPLE_CANDIDATE, {
    decoderFactory: createGeoTiffCogDecoder({ importGeoTiff: fakeV3Module([flippedX]) }),
    fetchFn: createBoundedRangeFetch(),
  });
  await expect(sessionB.inspect()).rejects.toMatchObject({ reason: "unsupported-extent" });
  await sessionB.dispose();
});

test("geotiff decoder supports v2 top-level fromSource and loads real optional peer", async () => {
  const baseImage = createFakeImage(256, 256);
  const factory = await loadGeoTiffCogDecoder({
    importGeoTiff: async (): Promise<GeoTiffModuleLike> => ({
      fromSource: async (source, _options, signal) => {
        await source.fetch([{ offset: 0, length: 32 }], signal);
        return { getImageCount: async () => 1, getImage: async () => baseImage };
      },
    }),
  });
  const session = openStacCogAsset(SAMPLE_CANDIDATE, { decoderFactory: factory, fetchFn: createBoundedRangeFetch() });
  const inspection = await session.inspect();
  expect(inspection.width).toBe(256);
  await session.dispose();
  expect(typeof (await loadGeoTiffCogDecoder())).toBe("function");
});

test("geotiff decoder forwards AbortSignal through loadBoundedImages and stops loading images on abort", async () => {
  const controller = new AbortController();
  const seenSignals: Array<AbortSignal | undefined> = [];
  let loadedCount = 0;
  const factory = await loadGeoTiffCogDecoder({
    importGeoTiff: async (): Promise<GeoTiffModuleLike> => ({
      GeoTIFF: {
        fromSource: async (_source, _options, signal) => {
          seenSignals.push(signal);
          return {
            getImageCount: async (countSignal) => {
              seenSignals.push(countSignal);
              return 3;
            },
            getImage: async (index, imageSignal) => {
              seenSignals.push(imageSignal);
              loadedCount += 1;
              if (index === 0) controller.abort();
              return createFakeImage(256, 256);
            },
          };
        },
      },
    }),
  });
  const session = openStacCogAsset(SAMPLE_CANDIDATE, { decoderFactory: factory, fetchFn: createBoundedRangeFetch() });
  await expect(session.inspect({ signal: controller.signal })).rejects.toMatchObject({ reason: "aborted" });
  expect(loadedCount).toBe(1);
  expect(seenSignals.every((signal) => signal instanceof AbortSignal)).toBe(true);
  await session.dispose();
});

test("geotiff range source rejects out-of-operation fetches after inspect completes", async () => {
  let capturedSource: GeoTiffCustomSourceLike | undefined;
  const factory = await loadGeoTiffCogDecoder({
    importGeoTiff: async (): Promise<GeoTiffModuleLike> => ({
      GeoTIFF: {
        fromSource: async (source) => {
          capturedSource = source;
          return { getImageCount: async () => 1, getImage: async () => createFakeImage(256, 256) };
        },
      },
    }),
  });
  const decoder = await factory({ assetUrl: SAMPLE_CANDIDATE.href!, signal: new AbortController().signal });
  await decoder.inspect({ signal: new AbortController().signal, readRange: vi.fn(async () => new Uint8Array(4)) });
  await expect(capturedSource!.fetch([{ offset: 0, length: 4 }])).rejects.toMatchObject({ reason: "decoder-failed" });
  await decoder.dispose?.();
});

function createCapturingGeoTiffModule(
  image: GeoTiffImageLike,
  onSource: (source: GeoTiffCustomSourceLike) => void,
): () => Promise<GeoTiffModuleLike> {
  return async () => ({
    GeoTIFF: {
      fromSource: async (source) => {
        onSource(source);
        return { getImageCount: async () => 1, getImage: async () => image };
      },
    },
  });
}

test("geotiff range source isolates concurrent signals across overlapping reads", async () => {
  let capturedSource: GeoTiffCustomSourceLike | undefined;
  let releaseA: (() => void) | undefined;
  let firstStarted: (() => void) | undefined;
  const waitFirst = new Promise<void>((resolve) => {
    firstStarted = resolve;
  });
  const sigA = new AbortController().signal;
  const sigB = new AbortController().signal;
  const image = createFakeImage(256, 256);
  image.readRasters = vi.fn(async ({ signal }) => {
    if (signal === sigA) {
      firstStarted?.();
      await new Promise<void>((resolve) => {
        releaseA = resolve;
      });
    }
    const [buf] = await capturedSource!.fetch([{ offset: 0, length: 4 }], signal);
    return [new Uint8Array(buf!)];
  });
  const importGeoTiff = createCapturingGeoTiffModule(image, (source) => {
    capturedSource = source;
  });
  const factory = await loadGeoTiffCogDecoder({ importGeoTiff });
  const decoder = await factory({ assetUrl: SAMPLE_CANDIDATE.href!, signal: new AbortController().signal });
  const readerA = vi.fn(async () => new Uint8Array([1, 2, 3, 4]));
  const readerB = vi.fn(async () => new Uint8Array([5, 6, 7, 8]));
  const meta = await decoder.inspect({ signal: sigA, readRange: readerA });
  const req = { x: 0, y: 0, width: 2, height: 2, bands: [1] };
  const readA = decoder.readWindow(req, { metadata: meta, signal: sigA, readRange: readerA });
  await waitFirst;
  const readB = decoder.readWindow(req, { metadata: meta, signal: sigB, readRange: readerB });
  releaseA?.();
  const [resA, resB] = await Promise.all([readA, readB]);
  expect(Array.from(resA.bands[0]?.values ?? [])).toEqual([1, 2, 3, 4]);
  expect(Array.from(resB.bands[0]?.values ?? [])).toEqual([5, 6, 7, 8]);
  await decoder.dispose?.();
});
