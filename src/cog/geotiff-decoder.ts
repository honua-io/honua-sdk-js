import { HonuaCogError } from "./errors.js";
import {
  COG_BYTES_PER_SAMPLE,
  type GeoTiffImageLike,
  buildGeoTiffCogMetadata,
  overviewDecimation,
} from "./geotiff-metadata.js";
import { DEFAULT_COG_TRANSFER_LIMITS } from "./range-transport.js";
import type {
  CogDecodedMetadata,
  CogDecodedWindow,
  CogDecoder,
  CogDecoderFactory,
  CogDecoderInspectContext,
  CogDecoderReadContext,
  CogRangeReader,
  CogWindowRequest,
} from "./types.js";

export type { GeoTiffImageLike } from "./geotiff-metadata.js";

const GEOTIFF_PEER_SPECIFIER = "geotiff";
const DEFAULT_MAX_OVERVIEW_IMAGES = 32;
const HARD_MAX_OVERVIEW_IMAGES = 64;
const HARD_MAX_INTERMEDIATE_PIXELS = 16_777_216;
const HARD_MAX_INTERMEDIATE_BYTES = 256 * 1024 * 1024;

/** Minimal structural slice shape passed by `geotiff` to a custom range source. */
export interface GeoTiffSliceLike {
  readonly offset: number;
  readonly length: number;
}

/** Minimal structural custom range source consumed by `geotiff`. */
export interface GeoTiffCustomSourceLike {
  fetch(slices: readonly GeoTiffSliceLike[], signal?: AbortSignal): Promise<ArrayBuffer[]>;
  readonly fileSize: number | null;
  close(): Promise<void>;
}

/** Minimal structural subset of an opened `geotiff` handle. */
export interface GeoTiffDocumentLike {
  getImageCount(signal?: AbortSignal): Promise<number>;
  getImage(index: number, signal?: AbortSignal): Promise<GeoTiffImageLike>;
  close?(): Promise<void>;
}

/** Minimal structural subset of the optional `geotiff` peer module (v2 or v3). */
export interface GeoTiffModuleLike {
  readonly GeoTIFF?: { fromSource: GeoTiffFromSourceFn };
  fromSource?: GeoTiffFromSourceFn;
}

/** Options for {@link createGeoTiffCogDecoder} and {@link loadGeoTiffCogDecoder}. */
export interface CreateGeoTiffCogDecoderOptions {
  /** Custom importer for the optional `geotiff` peer (defaults to lazy `import("geotiff")`). */
  readonly importGeoTiff?: () => Promise<unknown>;
  /** Upper bound on IFD images inspected per COG (defaults to 32, capped at 64). */
  readonly maxOverviewImages?: number;
  /** Upper bound on overview pixels allocated before resampling (defaults to 4,194,304). */
  readonly maxIntermediatePixels?: number;
  /** Upper bound on intermediate decoded bytes allocated before resampling (defaults to 64 MiB). */
  readonly maxIntermediateBytes?: number;
}

interface DecoderBounds {
  readonly maxOverviewImages: number;
  readonly maxIntermediatePixels: number;
  readonly maxIntermediateBytes: number;
}

type GeoTiffFromSourceFn = (
  source: GeoTiffCustomSourceLike,
  options?: { readonly cache?: boolean },
  signal?: AbortSignal,
) => Promise<GeoTiffDocumentLike>;

const defaultImportGeoTiff = (): Promise<unknown> => import(GEOTIFF_PEER_SPECIFIER);

/** Create a lazy {@link CogDecoderFactory} backed by the optional `geotiff` peer. */
export function createGeoTiffCogDecoder(options: CreateGeoTiffCogDecoderOptions = {}): CogDecoderFactory {
  const bounds = normalizeDecoderBounds(options);
  const importer = options.importGeoTiff ?? defaultImportGeoTiff;
  let modulePromise: Promise<GeoTiffFromSourceFn> | undefined;
  return async ({ assetUrl }) => {
    modulePromise ??= loadGeoTiffFromSource(importer).catch((error) => {
      modulePromise = undefined;
      throw error;
    });
    return createGeoTiffDecoderInstance(assetUrl, await modulePromise, bounds);
  };
}

/** Eagerly load the optional `geotiff` peer and return a ready {@link CogDecoderFactory}. */
export async function loadGeoTiffCogDecoder(options: CreateGeoTiffCogDecoderOptions = {}): Promise<CogDecoderFactory> {
  const bounds = normalizeDecoderBounds(options);
  const fromSource = await loadGeoTiffFromSource(options.importGeoTiff ?? defaultImportGeoTiff);
  return ({ assetUrl }) => createGeoTiffDecoderInstance(assetUrl, fromSource, bounds);
}

async function loadGeoTiffFromSource(importer: () => Promise<unknown>): Promise<GeoTiffFromSourceFn> {
  let loaded: unknown;
  try {
    loaded = await importer();
  } catch (cause) {
    throw new HonuaCogError(
      "decoder-failed",
      'Optional peer "geotiff" is required for createGeoTiffCogDecoder(). Install it with: npm install geotiff',
      { cause },
    );
  }
  const mod = loaded as GeoTiffModuleLike | null | undefined;
  const fromSource = mod?.GeoTIFF?.fromSource ?? mod?.fromSource;
  if (typeof fromSource !== "function") {
    throw new HonuaCogError(
      "decoder-failed",
      'Loaded "geotiff" module does not expose GeoTIFF.fromSource() or fromSource(). Upgrade geotiff to >=2.1.',
    );
  }
  return mod?.GeoTIFF?.fromSource ? mod.GeoTIFF.fromSource.bind(mod.GeoTIFF) : fromSource.bind(mod);
}

interface BoundGeoTiffReader {
  readonly readRange: CogRangeReader;
  readonly signal: AbortSignal;
}

class BoundedGeoTiffRangeSource implements GeoTiffCustomSourceLike {
  private readonly readers = new WeakMap<AbortSignal, CogRangeReader>();
  private readonly activeBindings = new Set<BoundGeoTiffReader>();
  private closed = false;

  public readonly fileSize = null;

  public async withReader<T>(readRange: CogRangeReader, signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
    if (this.closed) throw new HonuaCogError("disposed", "The GeoTIFF range source is closed.");
    const binding: BoundGeoTiffReader = { readRange, signal };
    this.readers.set(signal, readRange);
    this.activeBindings.add(binding);
    try {
      return await operation();
    } finally {
      this.activeBindings.delete(binding);
      this.readers.delete(signal);
    }
  }

  public async fetch(slices: readonly GeoTiffSliceLike[], signal?: AbortSignal): Promise<ArrayBuffer[]> {
    if (this.closed) throw new HonuaCogError("disposed", "The GeoTIFF range source is closed.");
    if (signal?.aborted) throw new HonuaCogError("aborted", "The COG range request was aborted.");
    const readRange = this.resolveReader(signal);
    return Promise.all(
      slices.map(async ({ offset, length }) => copyToArrayBuffer(await readRange({ offset, length }))),
    );
  }

  public async close(): Promise<void> {
    this.closed = true;
    this.activeBindings.clear();
  }

  private resolveReader(signal: AbortSignal | undefined): CogRangeReader {
    if (signal) {
      const bound = this.readers.get(signal);
      if (bound) return bound;
      throw new HonuaCogError("decoder-failed", "GeoTIFF requested bytes for an unbound or completed operation.");
    }
    const live = [...this.activeBindings].filter((binding) => !binding.signal.aborted);
    if (live.length === 1) return live[0]!.readRange;
    if (live.length > 1) {
      throw new HonuaCogError(
        "decoder-failed",
        "GeoTIFF requested bytes without an AbortSignal while multiple decoder operations were active.",
      );
    }
    if (this.activeBindings.size > 0) throw new HonuaCogError("aborted", "The COG range request was aborted.");
    throw new HonuaCogError("decoder-failed", "GeoTIFF requested bytes outside an active Honua decoder operation.");
  }
}

function createGeoTiffDecoderInstance(
  assetUrl: string,
  fromSource: GeoTiffFromSourceFn,
  bounds: DecoderBounds,
): CogDecoder {
  const source = new BoundedGeoTiffRangeSource();
  let tiff: GeoTiffDocumentLike | undefined;
  let images: GeoTiffImageLike[] = [];
  let metadata: CogDecodedMetadata | undefined;
  let disposed = false;

  return {
    async inspect(context: CogDecoderInspectContext): Promise<CogDecodedMetadata> {
      return source.withReader(context.readRange, context.signal, async () => {
        tiff ??= await fromSource(source, { cache: true }, context.signal);
        const options = { assetUrl, maxOverviewImages: bounds.maxOverviewImages, signal: context.signal };
        images = await loadBoundedImages(tiff, options);
        metadata = buildGeoTiffCogMetadata(images, assetUrl);
        return metadata;
      });
    },
    async readWindow(request: CogWindowRequest, context: CogDecoderReadContext): Promise<CogDecodedWindow> {
      if (!metadata || !tiff || images.length === 0) {
        throw new HonuaCogError("decoder-failed", "Inspect the GeoTIFF before reading a window.");
      }
      const decode = () => decodeWindowFromImages({ images, request, context, bounds });
      return source.withReader(context.readRange, context.signal, decode);
    },
    async dispose(): Promise<void> {
      if (disposed) return;
      disposed = true;
      await tiff?.close?.();
      await source.close();
      images = [];
      metadata = undefined;
    },
  };
}

async function loadBoundedImages(
  tiff: GeoTiffDocumentLike,
  options: { readonly assetUrl: string; readonly maxOverviewImages: number; readonly signal: AbortSignal },
): Promise<GeoTiffImageLike[]> {
  const { assetUrl, maxOverviewImages, signal } = options;
  if (signal.aborted) throw new HonuaCogError("aborted", "The COG inspection was aborted.");
  const imageCount = await tiff.getImageCount(signal);
  if (signal.aborted) throw new HonuaCogError("aborted", "The COG inspection was aborted.");
  if (!Number.isSafeInteger(imageCount) || imageCount <= 0) {
    throw new HonuaCogError("invalid-metadata", `GeoTIFF ${assetUrl} contains no images.`);
  }
  if (imageCount > maxOverviewImages) {
    throw new HonuaCogError(
      "invalid-metadata",
      `GeoTIFF image count ${imageCount} exceeds the ${maxOverviewImages}-image ceiling.`,
    );
  }
  const loaded: GeoTiffImageLike[] = [];
  for (let index = 0; index < imageCount; index += 1) {
    if (signal.aborted) throw new HonuaCogError("aborted", "The COG inspection was aborted.");
    loaded.push(await tiff.getImage(index, signal));
  }
  if (signal.aborted) throw new HonuaCogError("aborted", "The COG inspection was aborted.");
  return loaded;
}

function computeWindowBox(
  request: CogWindowRequest,
  image: GeoTiffImageLike,
  decimation: number,
): readonly [number, number, number, number] {
  return [
    Math.max(0, Math.floor(request.x / decimation)),
    Math.max(0, Math.floor(request.y / decimation)),
    Math.min(image.getWidth(), Math.ceil((request.x + request.width) / decimation)),
    Math.min(image.getHeight(), Math.ceil((request.y + request.height) / decimation)),
  ];
}

async function decodeWindowFromImages(input: {
  readonly images: readonly GeoTiffImageLike[];
  readonly request: CogWindowRequest;
  readonly context: CogDecoderReadContext;
  readonly bounds: DecoderBounds;
}): Promise<CogDecodedWindow> {
  const { images, request, context, bounds } = input;
  const { metadata, signal } = context;
  const decimation = request.sampling?.overviewDecimation ?? 1;
  const image = images.find((candidate) => overviewDecimation(metadata.width, candidate.getWidth()) === decimation);
  if (!image) throw new HonuaCogError("invalid-window", `GeoTIFF overview decimation ${decimation} is unavailable.`);
  const windowBox = computeWindowBox(request, image, decimation);
  const bands = request.bands ?? metadata.bands.map((band) => band.index);
  assertIntermediateBounds(windowBox, bands, { metadata, bounds });
  const width = request.sampling?.width ?? request.width;
  const height = request.sampling?.height ?? request.height;
  const values = await image.readRasters({
    window: windowBox,
    samples: bands.map((band) => band - 1),
    width,
    height,
    resampleMethod: request.sampling?.resampling ?? "nearest",
    interleave: false,
    signal,
  });
  return {
    width,
    height,
    bands: bands.map((band, index) => {
      const bandValues = values[index];
      if (!bandValues)
        throw new HonuaCogError("decoder-failed", `GeoTIFF did not return sample array for band ${band}.`);
      return { band, values: bandValues };
    }),
  };
}

function assertIntermediateBounds(
  windowBox: readonly [number, number, number, number],
  bands: readonly number[],
  options: { readonly metadata: CogDecodedMetadata; readonly bounds: DecoderBounds },
): void {
  const pixels = Math.max(0, windowBox[2] - windowBox[0]) * Math.max(0, windowBox[3] - windowBox[1]);
  if (!Number.isSafeInteger(pixels) || pixels > options.bounds.maxIntermediatePixels) {
    throw new HonuaCogError(
      "invalid-window",
      `Source overview window (${pixels} pixels) exceeds the ${options.bounds.maxIntermediatePixels}-pixel intermediate ceiling.`,
    );
  }
  const byIndex = new Map(options.metadata.bands.map((band) => [band.index, COG_BYTES_PER_SAMPLE[band.dataType]]));
  let bytes = 0;
  for (const band of bands) bytes += pixels * (byIndex.get(band) ?? 8);
  if (!Number.isSafeInteger(bytes) || bytes > options.bounds.maxIntermediateBytes) {
    throw new HonuaCogError(
      "invalid-window",
      `Source overview allocation (${bytes} bytes) exceeds the ${options.bounds.maxIntermediateBytes}-byte intermediate ceiling.`,
    );
  }
}

function normalizeDecoderBounds(options: CreateGeoTiffCogDecoderOptions): DecoderBounds {
  return {
    maxOverviewImages: boundedPositiveInt(
      options.maxOverviewImages,
      DEFAULT_MAX_OVERVIEW_IMAGES,
      HARD_MAX_OVERVIEW_IMAGES,
    ),
    maxIntermediatePixels: boundedPositiveInt(
      options.maxIntermediatePixels,
      DEFAULT_COG_TRANSFER_LIMITS.maxWindowPixels,
      HARD_MAX_INTERMEDIATE_PIXELS,
    ),
    maxIntermediateBytes: boundedPositiveInt(
      options.maxIntermediateBytes,
      DEFAULT_COG_TRANSFER_LIMITS.maxDecodedBytes,
      HARD_MAX_INTERMEDIATE_BYTES,
    ),
  };
}

function boundedPositiveInt(value: number | undefined, fallback: number, hardMax: number): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved <= 0 || resolved > hardMax) {
    throw new HonuaCogError("invalid-metadata", `GeoTIFF decoder bound must be a positive safe integer <= ${hardMax}.`);
  }
  return resolved;
}

function copyToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}
