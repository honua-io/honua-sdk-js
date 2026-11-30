import { HonuaCogError } from "./errors.js";
import type {
  CogBand,
  CogDataType,
  CogDecodedCrs,
  CogDecodedMetadata,
  CogDecodedWindow,
  CogDecoder,
  CogDecoderFactory,
  CogDecoderInspectContext,
  CogDecoderReadContext,
  CogRangeReader,
  CogSampleArray,
  CogWindowRequest,
} from "./types.js";

const GEOTIFF_PEER_SPECIFIER = "geotiff";
const DEFAULT_MAX_OVERVIEW_IMAGES = 32;
const HARD_MAX_OVERVIEW_IMAGES = 64;

const SAMPLE_TYPES: Readonly<Record<string, CogDataType>> = Object.freeze({
  "1:8": "uint8",
  "1:16": "uint16",
  "1:32": "uint32",
  "2:8": "int8",
  "2:16": "int16",
  "2:32": "int32",
  "3:32": "float32",
  "3:64": "float64",
});
const GEOTIFF_UNITS: ReadonlyMap<number, string> = new Map([
  [9001, "metre"],
  [9002, "foot"],
  [9003, "us-survey-foot"],
  [9101, "radian"],
  [9102, "degree"],
  [9103, "arc-minute"],
  [9104, "arc-second"],
]);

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

/** Minimal structural subset of a `geotiff` image directory. */
export interface GeoTiffImageLike {
  readonly isTiled: boolean;
  getWidth(): number;
  getHeight(): number;
  getSamplesPerPixel(): number;
  getSampleFormat(sample?: number): number;
  getBitsPerSample(sample?: number): number;
  getBoundingBox(): readonly [number, number, number, number];
  getResolution(): readonly [number, number] | readonly [number, number, number];
  getGeoKeys(): Readonly<Record<string, unknown>> | undefined;
  getGDALNoData(): number | null;
  getFileDirectory(): Readonly<Record<string, unknown>> & { getValue?(key: string): unknown };
  readRasters(options: {
    readonly window: readonly [number, number, number, number];
    readonly samples: readonly number[];
    readonly width: number;
    readonly height: number;
    readonly resampleMethod: "nearest" | "bilinear";
    readonly interleave: false;
    readonly signal?: AbortSignal;
  }): Promise<ArrayLike<CogSampleArray>>;
}

/** Minimal structural subset of an opened `geotiff` handle. */
export interface GeoTiffDocumentLike {
  getImageCount(): Promise<number>;
  getImage(index: number): Promise<GeoTiffImageLike>;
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
}

const defaultImportGeoTiff = (): Promise<unknown> => import(GEOTIFF_PEER_SPECIFIER);

/** Create a lazy {@link CogDecoderFactory} backed by the optional `geotiff` peer. */
export function createGeoTiffCogDecoder(options: CreateGeoTiffCogDecoderOptions = {}): CogDecoderFactory {
  const maxOverviewImages = normalizeMaxOverviewImages(options.maxOverviewImages);
  const importer = options.importGeoTiff ?? defaultImportGeoTiff;
  let modulePromise: Promise<GeoTiffFromSourceFn> | undefined;
  return async ({ assetUrl }) => {
    modulePromise ??= loadGeoTiffFromSource(importer).catch((error) => {
      modulePromise = undefined;
      throw error;
    });
    return createGeoTiffDecoderInstance(assetUrl, await modulePromise, maxOverviewImages);
  };
}

/** Eagerly load the optional `geotiff` peer and return a ready {@link CogDecoderFactory}. */
export async function loadGeoTiffCogDecoder(options: CreateGeoTiffCogDecoderOptions = {}): Promise<CogDecoderFactory> {
  const maxOverviewImages = normalizeMaxOverviewImages(options.maxOverviewImages);
  const fromSource = await loadGeoTiffFromSource(options.importGeoTiff ?? defaultImportGeoTiff);
  return ({ assetUrl }) => createGeoTiffDecoderInstance(assetUrl, fromSource, maxOverviewImages);
}

type GeoTiffFromSourceFn = (
  source: GeoTiffCustomSourceLike,
  options?: { readonly cache?: boolean },
  signal?: AbortSignal,
) => Promise<GeoTiffDocumentLike>;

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

class BoundedGeoTiffRangeSource implements GeoTiffCustomSourceLike {
  private activeReader: CogRangeReader | undefined;
  private readonly readers = new WeakMap<AbortSignal, CogRangeReader>();
  private closed = false;

  public readonly fileSize = null;

  public bind(readRange: CogRangeReader, signal: AbortSignal): void {
    if (this.closed) throw new HonuaCogError("disposed", "The GeoTIFF range source is closed.");
    this.activeReader = readRange;
    this.readers.set(signal, readRange);
  }

  public async fetch(slices: readonly GeoTiffSliceLike[], signal?: AbortSignal): Promise<ArrayBuffer[]> {
    if (this.closed) throw new HonuaCogError("disposed", "The GeoTIFF range source is closed.");
    const readRange = (signal && this.readers.get(signal)) || this.activeReader;
    if (!readRange) {
      throw new HonuaCogError("decoder-failed", "GeoTIFF requested bytes outside an active Honua decoder operation.");
    }
    return Promise.all(
      slices.map(async ({ offset, length }) => copyToArrayBuffer(await readRange({ offset, length }))),
    );
  }

  public async close(): Promise<void> {
    this.closed = true;
    this.activeReader = undefined;
  }
}

function createGeoTiffDecoderInstance(
  assetUrl: string,
  fromSource: GeoTiffFromSourceFn,
  maxOverviewImages: number,
): CogDecoder {
  const source = new BoundedGeoTiffRangeSource();
  let tiff: GeoTiffDocumentLike | undefined;
  let images: GeoTiffImageLike[] = [];
  let metadata: CogDecodedMetadata | undefined;
  let disposed = false;

  return {
    async inspect(context: CogDecoderInspectContext): Promise<CogDecodedMetadata> {
      source.bind(context.readRange, context.signal);
      tiff ??= await fromSource(source, { cache: true }, context.signal);
      const imageCount = await tiff.getImageCount();
      if (!Number.isSafeInteger(imageCount) || imageCount <= 0) {
        throw new HonuaCogError("invalid-metadata", `GeoTIFF ${assetUrl} contains no images.`);
      }
      if (imageCount > maxOverviewImages) {
        throw new HonuaCogError(
          "invalid-metadata",
          `GeoTIFF image count ${imageCount} exceeds the ${maxOverviewImages}-image ceiling.`,
        );
      }
      images = await Promise.all(Array.from({ length: imageCount }, (_, index) => tiff!.getImage(index)));
      metadata = buildMetadataFromImages(images, assetUrl);
      return metadata;
    },

    async readWindow(request: CogWindowRequest, context: CogDecoderReadContext): Promise<CogDecodedWindow> {
      if (!metadata || !tiff || images.length === 0) {
        throw new HonuaCogError("decoder-failed", "Inspect the GeoTIFF before reading a window.");
      }
      source.bind(context.readRange, context.signal);
      return decodeWindowFromImages(images, request, context);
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

function buildMetadataFromImages(images: readonly GeoTiffImageLike[], assetUrl: string): CogDecodedMetadata {
  const base = images[0];
  if (!base) throw new HonuaCogError("invalid-metadata", `GeoTIFF ${assetUrl} contains no base image.`);
  const tiledPyramid = images.every((image, index) => image.isTiled && (index === 0 || isReducedImage(image)));
  const geoKeys = base.getGeoKeys() ?? {};
  const [minX, minY, maxX, maxY] = base.getBoundingBox();
  const [resolutionX, resolutionY] = base.getResolution();
  const unit = geoTiffResolutionUnit(geoKeys);
  const sampleCount = base.getSamplesPerPixel();
  const photometric = directoryField(base, "PhotometricInterpretation");
  const nodata = base.getGDALNoData();
  const bands: CogBand[] = Array.from({ length: sampleCount }, (_, sample) => {
    const interpretation = colorInterpretation(photometric, sample, sampleCount);
    return {
      index: sample + 1,
      dataType: sampleDataType(base, sample),
      ...(interpretation ? { name: interpretation, colorInterpretation: interpretation } : {}),
      ...(nodata === null ? {} : { nodata }),
    };
  });
  const overviewDecimations = images
    .slice(1)
    .map((image) => overviewDecimation(base.getWidth(), image.getWidth()))
    .filter((value, index, values) => value > 1 && values.indexOf(value) === index)
    .sort((left, right) => left - right);
  return {
    format: tiledPyramid ? "cog" : "geotiff",
    width: base.getWidth(),
    height: base.getHeight(),
    crs: crsFromGeoKeys(geoKeys),
    bands,
    resolution: { x: Math.abs(resolutionX), y: Math.abs(resolutionY), ...(unit ? { unit } : {}) },
    footprint: {
      type: "Polygon",
      coordinates: [
        [
          [minX, minY],
          [maxX, minY],
          [maxX, maxY],
          [minX, maxY],
          [minX, minY],
        ],
      ],
    },
    overviewDecimations,
  };
}

async function decodeWindowFromImages(
  images: readonly GeoTiffImageLike[],
  request: CogWindowRequest,
  context: CogDecoderReadContext,
): Promise<CogDecodedWindow> {
  const { metadata, signal } = context;
  const decimation = request.sampling?.overviewDecimation ?? 1;
  const image = images.find((candidate) => overviewDecimation(metadata.width, candidate.getWidth()) === decimation);
  if (!image) {
    throw new HonuaCogError("invalid-window", `GeoTIFF overview decimation ${decimation} is unavailable.`);
  }
  const left = Math.max(0, Math.floor(request.x / decimation));
  const top = Math.max(0, Math.floor(request.y / decimation));
  const right = Math.min(image.getWidth(), Math.ceil((request.x + request.width) / decimation));
  const bottom = Math.min(image.getHeight(), Math.ceil((request.y + request.height) / decimation));
  const bands = request.bands ?? metadata.bands.map((band) => band.index);
  const width = request.sampling?.width ?? request.width;
  const height = request.sampling?.height ?? request.height;
  const values = await image.readRasters({
    window: [left, top, right, bottom],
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

function sampleDataType(image: GeoTiffImageLike, sample: number): CogDataType {
  const format = image.getSampleFormat(sample);
  const bits = image.getBitsPerSample(sample);
  const resolved = SAMPLE_TYPES[`${format}:${bits}`];
  if (!resolved) {
    throw new HonuaCogError("unsupported-sample-type", `Unsupported GeoTIFF sample format ${format} (${bits}-bit).`);
  }
  return resolved;
}

function crsFromGeoKeys(keys: Readonly<Record<string, unknown>>): CogDecodedCrs {
  const code = keys.ProjectedCSTypeGeoKey ?? keys.GeographicTypeGeoKey;
  if (!isAuthoritativeGeoKey(code)) {
    const label = keys.GTCitationGeoKey ?? keys.GeogCitationGeoKey ?? "No authoritative CRS code";
    return { kind: "unsupported", description: String(label) };
  }
  const name = keys.GTCitationGeoKey ?? keys.GeogCitationGeoKey ?? `EPSG:${code}`;
  return { kind: "known", authority: "EPSG", code: String(code), name: String(name) };
}

function geoTiffResolutionUnit(keys: Readonly<Record<string, unknown>>): string | undefined {
  const code = isAuthoritativeGeoKey(keys.ProjectedCSTypeGeoKey)
    ? keys.ProjLinearUnitsGeoKey
    : isAuthoritativeGeoKey(keys.GeographicTypeGeoKey)
      ? keys.GeogAngularUnitsGeoKey
      : undefined;
  if (!isAuthoritativeGeoKey(code)) return undefined;
  return GEOTIFF_UNITS.get(code) ?? `EPSG:${code}`;
}

function isAuthoritativeGeoKey(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value !== 32767;
}

function isReducedImage(image: GeoTiffImageLike): boolean {
  const subfileType = directoryField(image, "SubfileType");
  const newSubfileType = directoryField(image, "NewSubfileType");
  return subfileType === 2 || (typeof newSubfileType === "number" && (newSubfileType & 1) === 1);
}

function directoryField(image: GeoTiffImageLike, key: string): unknown {
  const dir = image.getFileDirectory();
  return typeof dir.getValue === "function" ? dir.getValue(key) : dir[key];
}

function colorInterpretation(photometric: unknown, sample: number, sampleCount: number): string | undefined {
  if (photometric === 2 && sampleCount >= 3) return ["red", "green", "blue"][sample] ?? "alpha";
  return sample === 0 ? "gray" : undefined;
}

function overviewDecimation(baseWidth: number, imageWidth: number): number {
  return Math.max(1, Math.round(baseWidth / imageWidth));
}

function normalizeMaxOverviewImages(value: number | undefined): number {
  const resolved = value ?? DEFAULT_MAX_OVERVIEW_IMAGES;
  if (!Number.isSafeInteger(resolved) || resolved <= 0 || resolved > HARD_MAX_OVERVIEW_IMAGES) {
    throw new HonuaCogError(
      "invalid-metadata",
      `maxOverviewImages must be a positive safe integer no greater than ${HARD_MAX_OVERVIEW_IMAGES}.`,
    );
  }
  return resolved;
}

function copyToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}
