import type { BBox } from "geojson";
import { type TileDstRect, type TileEncoder, blitCogTileRgba, encodeRgbaTile } from "./cog-png.js";
import { type GeoKeyImage, type GeoTiffDriver, crsOf, openGeoTiff, resolveCogEpsg } from "./cog-source.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError, assertNotAborted } from "./errors.js";
import { type HttpTransport, type SourceAccess, clientTransport } from "./http.js";
import { loadLibrary } from "./optional-peer.js";
import type { HonuaClient } from "./types.js";

export { createCogSource, validateTiffHeader } from "./cog-source.js";
export type { CogHeaderInfo } from "./cog-source.js";

export type CogColorMapName = "grayscale" | "viridis" | "terrain";

export interface MapLibreProtocolHost {
  addProtocol?: (
    protocol: string,
    handler: (
      params: { readonly url: string },
      abortController?: AbortController,
    ) => Promise<{ readonly data: ArrayBuffer | ImageBitmap | Uint8Array }>,
  ) => void;
  removeProtocol?: (protocol: string) => void;
}

export interface CogProtocolOptions {
  /** Protocol scheme name (default: `"cog"`). */
  readonly protocol?: string;
  /** Output tile width/height in pixels (default: `256`). */
  readonly tileSize?: number;
  /** Built-in single-band colormap LUT (default: `"grayscale"`). */
  readonly colormap?: CogColorMapName;
  /** Optional `[min, max]` stretch domain for single-band rasters (auto-sampled once per image when omitted). */
  readonly domain?: readonly [number, number];
  /** Optional nodata value rendered transparent. */
  readonly nodata?: number | null;
  /** Optional bounding-box transformer from Web Mercator (`EPSG:3857`) to the COG's native EPSG code (e.g. UTM). */
  readonly transformBBox?: (
    bbox: [number, number, number, number],
    targetEpsg: number,
  ) => [number, number, number, number];
  /** Optional `geotiff` Pool instance forwarded to `image.readRasters`. */
  readonly pool?: unknown;
  /** Optional explicit `geotiff` module override (`null` forces unavailable error). */
  readonly driver?: unknown;
  /** Optional custom RGBA tile encoder override. */
  readonly encodeTile?: TileEncoder;
}

export interface RenderRasterOptions {
  readonly width: number;
  readonly height: number;
  readonly colormap?: CogColorMapName;
  readonly domain?: readonly [number, number];
  readonly nodata?: number | null;
}

export type RasterValueArray =
  | ArrayLike<number>
  | Float32Array
  | Float64Array
  | Uint8Array
  | Uint8ClampedArray
  | Int8Array
  | Uint16Array
  | Int16Array
  | Uint32Array
  | Int32Array;

export interface RasterStatsOptions {
  readonly nodata?: number | null;
  readonly bins?: number;
}

export interface RasterHistogramBin {
  readonly min: number;
  readonly max: number;
  readonly count: number;
}

export interface RasterStats {
  readonly count: number;
  readonly validCount: number;
  readonly nodataCount: number;
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  readonly p50: number;
  readonly p95: number;
  readonly histogram: readonly RasterHistogramBin[];
}

function quantileSorted(sorted: Float64Array, q: number): number {
  const n = sorted.length;
  if (n === 0) return Number.NaN;
  if (n === 1) return sorted[0];
  const idx = Math.max(0, Math.min(n - 1, q * (n - 1)));
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Compute pixel-level summary statistics (`min`, `max`, `mean`, `p50`, `p95`, and histogram)
 * directly over numeric COG raster band buffers (`Float32Array`, `Uint8Array`, `Int16Array`, etc.).
 */
export function computeRasterStats(values: RasterValueArray, options: RasterStatsOptions = {}): RasterStats {
  const count = values.length;
  const nodata = options.nodata;
  const nodataIsNaN = typeof nodata === "number" && Number.isNaN(nodata);
  const binCount = Math.max(1, Math.min(256, Math.floor(options.bins ?? 16)));

  const validList: number[] = [];
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let sum = 0;

  for (let i = 0; i < count; i += 1) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (nodata != null && !nodataIsNaN && v === nodata) continue;
    validList.push(v);
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }

  const validCount = validList.length;
  const nodataCount = count - validCount;
  if (validCount === 0) {
    return {
      count,
      validCount: 0,
      nodataCount: count,
      min: Number.NaN,
      max: Number.NaN,
      mean: Number.NaN,
      p50: Number.NaN,
      p95: Number.NaN,
      histogram: [],
    };
  }

  const sorted = Float64Array.from(validList).sort();
  const mean = sum / validCount;
  const p50 = quantileSorted(sorted, 0.5);
  const p95 = quantileSorted(sorted, 0.95);

  const histogram: RasterHistogramBin[] = [];
  if (max === min) {
    histogram.push({ min, max, count: validCount });
  } else {
    const counts = new Uint32Array(binCount);
    const span = max - min;
    for (let i = 0; i < validCount; i += 1) {
      const idx = Math.min(binCount - 1, Math.max(0, Math.floor(((sorted[i] - min) / span) * binCount)));
      counts[idx] += 1;
    }
    const step = span / binCount;
    for (let i = 0; i < binCount; i += 1) {
      histogram.push({
        min: min + i * step,
        max: i === binCount - 1 ? max : min + (i + 1) * step,
        count: counts[i],
      });
    }
  }

  return { count, validCount, nodataCount, min, max, mean, p50, p95, histogram };
}

const MERCATOR_MAX = 20037508.342789244;
const MAX_CACHED_TIFFS = 32;

const COLORMAP_STOPS: Record<CogColorMapName, readonly (readonly [number, number, number])[]> = {
  grayscale: [
    [0, 0, 0],
    [255, 255, 255],
  ],
  viridis: [
    [68, 1, 84],
    [59, 82, 139],
    [33, 145, 140],
    [94, 201, 98],
    [253, 231, 37],
  ],
  terrain: [
    [51, 51, 153],
    [0, 153, 102],
    [204, 204, 102],
    [153, 102, 51],
    [255, 255, 255],
  ],
};

const lutCache = new Map<CogColorMapName, Uint8Array>();

function getColorMapLut(name: CogColorMapName): Uint8Array {
  const existing = lutCache.get(name);
  if (existing) return existing;
  const stops = COLORMAP_STOPS[name] ?? COLORMAP_STOPS.grayscale;
  const lut = new Uint8Array(256 * 3);
  const segs = stops.length - 1;
  for (let i = 0; i < 256; i += 1) {
    const pos = (i / 255) * segs;
    const lo = Math.min(segs, Math.floor(pos));
    const hi = Math.min(segs, Math.ceil(pos));
    const t = pos - lo;
    const a = stops[lo];
    const b = stops[hi];
    lut[i * 3] = Math.round(a[0] + (b[0] - a[0]) * t);
    lut[i * 3 + 1] = Math.round(a[1] + (b[1] - a[1]) * t);
    lut[i * 3 + 2] = Math.round(a[2] + (b[2] - a[2]) * t);
  }
  lutCache.set(name, lut);
  return lut;
}

/** Compute Web Mercator (`EPSG:3857`) bounding box `[minX, minY, maxX, maxY]` for a `{z}/{x}/{y}` tile. */
export function tileToMercatorBBox(z: number, x: number, y: number): [number, number, number, number] {
  const tileSpan = (MERCATOR_MAX * 2) / 2 ** z;
  const minX = -MERCATOR_MAX + x * tileSpan;
  const maxY = MERCATOR_MAX - y * tileSpan;
  return [minX, maxY - tileSpan, minX + tileSpan, maxY];
}

function mercatorBBoxToWgs84(bbox: readonly [number, number, number, number]): [number, number, number, number] {
  const toLon = (mx: number) => (mx / MERCATOR_MAX) * 180;
  const toLat = (my: number) => (Math.atan(Math.sinh((my / MERCATOR_MAX) * Math.PI)) * 180) / Math.PI;
  return [toLon(bbox[0]), toLat(bbox[1]), toLon(bbox[2]), toLat(bbox[3])];
}

function wgs84BBoxToMercator(bbox: readonly [number, number, number, number]): [number, number, number, number] {
  const toX = (lon: number) => (lon / 180) * MERCATOR_MAX;
  const toY = (lat: number) => {
    const clamped = Math.max(-85.0511287798066, Math.min(85.0511287798066, lat));
    return (Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360)) / Math.PI) * MERCATOR_MAX;
  };
  return [toX(bbox[0]), toY(bbox[1]), toX(bbox[2]), toY(bbox[3])];
}

function clampByte(n: number): number {
  return n <= 0 ? 0 : n >= 255 ? 255 : Math.round(n);
}

function isNodataValue(v: number, nodata: number | null | undefined): boolean {
  return !Number.isFinite(v) || (nodata != null && !Number.isNaN(nodata) && v === nodata);
}

function computeRgbScale(bands: readonly RasterValueArray[], pixelCount: number): number {
  const [rBand, gBand, bBand] = bands;
  const wide =
    rBand instanceof Uint16Array ||
    rBand instanceof Int16Array ||
    rBand instanceof Float32Array ||
    rBand instanceof Float64Array;
  if (!wide) return 1;
  let peak = 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const rv = rBand[i];
    const gv = gBand[i];
    const bv = bBand[i];
    if (Number.isFinite(rv) && rv > peak) peak = rv;
    if (Number.isFinite(gv) && gv > peak) peak = gv;
    if (Number.isFinite(bv) && bv > peak) peak = bv;
  }
  return peak > 255 ? 255 / peak : 1;
}

function renderRgbBands(
  bands: readonly RasterValueArray[],
  pixelCount: number,
  nodata: number | null | undefined,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(pixelCount * 4);
  const [rBand, gBand, bBand] = bands;
  const aBand = bands.length >= 4 ? bands[3] : undefined;
  const scale = computeRgbScale(bands, pixelCount);
  const checkNodata = nodata != null && !Number.isNaN(nodata);
  for (let i = 0; i < pixelCount; i += 1) {
    const r = rBand[i];
    const g = gBand[i];
    const b = bBand[i];
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) continue;
    if (checkNodata && r === nodata && g === nodata && b === nodata) continue;
    const off = i * 4;
    rgba[off] = clampByte(r * scale);
    rgba[off + 1] = clampByte(g * scale);
    rgba[off + 2] = clampByte(b * scale);
    rgba[off + 3] = aBand ? clampByte(aBand[i] * scale) : 255;
  }
  return rgba;
}

function renderSingleBand(
  band: RasterValueArray,
  pixelCount: number,
  options: Omit<RenderRasterOptions, "width" | "height">,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(pixelCount * 4);
  const nodata = options.nodata;
  let min = options.domain ? options.domain[0] : Number.POSITIVE_INFINITY;
  let max = options.domain ? options.domain[1] : Number.NEGATIVE_INFINITY;
  if (!options.domain) {
    for (let i = 0; i < pixelCount; i += 1) {
      const v = band[i];
      if (isNodataValue(v, nodata)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return rgba;

  const lut = getColorMapLut(options.colormap ?? "grayscale");
  const span = max > min ? max - min : 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const v = band[i];
    if (isNodataValue(v, nodata)) continue;
    const t = span > 0 ? Math.max(0, Math.min(1, (v - min) / span)) : 0.5;
    const idx = Math.round(t * 255) * 3;
    const off = i * 4;
    rgba[off] = lut[idx];
    rgba[off + 1] = lut[idx + 1];
    rgba[off + 2] = lut[idx + 2];
    rgba[off + 3] = 255;
  }
  return rgba;
}

/** Map single-band or RGB(A) raster band buffers into a 4-channel RGBA `Uint8ClampedArray`. */
export function renderRasterToRgba(
  rasters: RasterValueArray | readonly RasterValueArray[],
  options: RenderRasterOptions,
): Uint8ClampedArray {
  const pixelCount = options.width * options.height;
  const bands: readonly RasterValueArray[] = Array.isArray(rasters) ? rasters : [rasters];
  if (bands.length === 0) return new Uint8ClampedArray(pixelCount * 4);
  if (bands.length >= 3) return renderRgbBands(bands, pixelCount, options.nodata);
  return renderSingleBand(bands[0], pixelCount, options);
}

interface GeoTiffReadOptions {
  readonly window?: readonly [number, number, number, number];
  readonly bbox?: readonly [number, number, number, number];
  readonly width?: number;
  readonly height?: number;
  readonly pool?: unknown;
  readonly signal?: AbortSignal;
}

interface GeoTiffImageLike extends GeoKeyImage {
  getWidth?(): number;
  getHeight?(): number;
  getSamplesPerPixel?(): number;
  getBoundingBox?(): readonly number[];
  getGDALNoData?(): number | null;
  readRasters(options?: GeoTiffReadOptions): Promise<RasterValueArray | readonly RasterValueArray[]>;
}

interface GeoTiffHandleLike {
  getImage(index?: number): Promise<GeoTiffImageLike>;
  getImageCount?(): Promise<number>;
  readRasters?(options?: GeoTiffReadOptions): Promise<RasterValueArray | readonly RasterValueArray[]>;
}

function parseCogTileUrl(
  rawUrl: string,
  protocol: string,
): {
  readonly tifUrl: string;
  readonly z: number;
  readonly x: number;
  readonly y: number;
  readonly colormap?: CogColorMapName;
} {
  const prefix = `${protocol}://`;
  if (!rawUrl.startsWith(prefix)) {
    throw new HonuaValidationError(`Invalid COG tile URL "${rawUrl}" (expected ${prefix}<url>/{z}/{x}/{y})`);
  }
  const rest = rawUrl.slice(prefix.length);
  const qIdx = rest.indexOf("?");
  const pathPart = qIdx >= 0 ? rest.slice(0, qIdx) : rest;
  const queryPart = qIdx >= 0 ? rest.slice(qIdx + 1) : "";
  const match = /^(.+)\/(\d+)\/(\d+)\/(\d+)$/.exec(pathPart);
  if (!match) {
    throw new HonuaValidationError(`Malformed COG tile coordinates in "${rawUrl}"`);
  }
  const tifUrl = decodeURIComponent(match[1]);
  const z = Number(match[2]);
  const x = Number(match[3]);
  const y = Number(match[4]);
  const maxCoord = 2 ** z;
  if (!Number.isInteger(z) || z < 0 || x < 0 || y < 0 || x >= maxCoord || y >= maxCoord) {
    throw new HonuaValidationError(`Out-of-range COG tile coordinates ${z}/${x}/${y}`);
  }
  let colormap: CogColorMapName | undefined;
  if (queryPart) {
    const cm = new URLSearchParams(queryPart).get("colormap");
    if (cm === "grayscale" || cm === "viridis" || cm === "terrain") colormap = cm;
  }
  return { tifUrl, z, x, y, colormap };
}

function computeBandDomain(
  rasters: RasterValueArray | readonly RasterValueArray[],
  nodata: number | null,
): readonly [number, number] | undefined {
  const bands: readonly RasterValueArray[] = Array.isArray(rasters) ? rasters : [rasters];
  if (bands.length !== 1) return undefined;
  const band = bands[0];
  const nodataIsNaN = typeof nodata === "number" && Number.isNaN(nodata);
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < band.length; i += 1) {
    const v = band[i];
    if (!Number.isFinite(v)) continue;
    if (nodata != null && !nodataIsNaN && v === nodata) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return Number.isFinite(min) && Number.isFinite(max) ? [min, max] : undefined;
}

function bboxesOverlap(a: readonly number[], b: readonly number[]): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function safeGetBoundingBox(image: GeoTiffImageLike): readonly number[] | undefined {
  try {
    const bbox = image.getBoundingBox?.();
    return Array.isArray(bbox) && bbox.length >= 4 ? bbox : undefined;
  } catch {
    return undefined;
  }
}

interface ResolvedTileBounds {
  readonly bbox: [number, number, number, number];
  readonly mercBBox: [number, number, number, number];
  readonly epsg?: number;
}

/** The tiles of an image that names no system are drawn as if it were the one of the map. */
const isMapSystem = (epsg: number | undefined) => epsg === undefined || epsg === 3857 || epsg === 900913;

/** The outer pixels of an image of the whole world can reach over the poles, where no map can go. */
const withinPoles = ([west, south, east, north]: BBox): BBox => [west, Math.max(-90, south), east, Math.min(90, north)];

/** The area of an image in degrees. Undefined when the image does not say where it is. */
function areaOf(image: GeoTiffImageLike, url: string): BBox | undefined {
  const epsg = resolveCogEpsg(image);
  const isInMeters = isMapSystem(epsg);
  if (!isInMeters && epsg !== 4326)
    throw new HonuaCapabilityNotSupportedError(`drawing ${crsOf(image) ?? "undefined"} coordinates`, "cog", url);
  const bbox = safeGetBoundingBox(image) as BBox | undefined;
  if (!bbox) return;
  if (isInMeters) return mercatorBBoxToWgs84(bbox as [number, number, number, number]);
  const area = withinPoles(bbox);
  if (area[1] <= area[3]) return area;
  throw new HonuaCapabilityNotSupportedError("drawing an image outside the world", "cog", url);
}

function resolveTileBBox(
  image: GeoTiffImageLike,
  tile: { readonly z: number; readonly x: number; readonly y: number; readonly tifUrl: string },
  transformBBox?: CogProtocolOptions["transformBBox"],
): ResolvedTileBounds {
  const mercBBox = tileToMercatorBBox(tile.z, tile.x, tile.y);
  const epsg = resolveCogEpsg(image);
  if (isMapSystem(epsg)) return { bbox: mercBBox, mercBBox, epsg };
  if (epsg === 4326) return { bbox: mercatorBBoxToWgs84(mercBBox), mercBBox, epsg };
  if (transformBBox) return { bbox: transformBBox(mercBBox, epsg), mercBBox, epsg };
  throw new HonuaCapabilityNotSupportedError(
    `cog-crs EPSG:${epsg} (pass options.transformBBox to reproject EPSG:3857 tile bounds to EPSG:${epsg})`,
    "cog",
    tile.tifUrl,
  );
}

interface PixelWindowContext {
  readonly baseBBox?: readonly number[];
  readonly tileBBox: readonly [number, number, number, number];
  readonly mercBBox: readonly [number, number, number, number];
  readonly tileSize: number;
  readonly epsg?: number;
}

type PixelWindowResult =
  | {
      readonly kind: "window";
      readonly window: [number, number, number, number];
      readonly dst: TileDstRect;
      readonly latRange?: readonly [number, number];
    }
  | { readonly kind: "empty" }
  | { readonly kind: "fallback" };

function computeTileDstRect(
  clip: readonly [number, number, number, number],
  tileBBox: readonly [number, number, number, number],
  tileSize: number,
): TileDstRect | undefined {
  const tileW = tileBBox[2] - tileBBox[0];
  const tileH = tileBBox[3] - tileBBox[1];
  if (tileW <= 0 || tileH <= 0) return undefined;
  const clamp = (v: number) => Math.max(0, Math.min(tileSize, v));
  const x0 = clamp(Math.floor(((clip[0] - tileBBox[0]) / tileW) * tileSize));
  const x1 = clamp(Math.ceil(((clip[2] - tileBBox[0]) / tileW) * tileSize));
  const y0 = clamp(Math.floor(((tileBBox[3] - clip[3]) / tileH) * tileSize));
  const y1 = clamp(Math.ceil(((tileBBox[3] - clip[1]) / tileH) * tileSize));
  return x1 > x0 && y1 > y0 ? { x0, y0, width: x1 - x0, height: y1 - y0 } : undefined;
}

function computePixelWindow(image: GeoTiffImageLike, ctx: PixelWindowContext): PixelWindowResult {
  const imgBBox = safeGetBoundingBox(image) ?? ctx.baseBBox;
  const imgWidth = image.getWidth?.();
  const imgHeight = image.getHeight?.();
  if (!imgBBox || !imgWidth || !imgHeight) return { kind: "fallback" };
  const [imgMinX, imgMinY, imgMaxX, imgMaxY] = imgBBox;
  const imgW = imgMaxX - imgMinX;
  const imgH = imgMaxY - imgMinY;
  if (imgW <= 0 || imgH <= 0) return { kind: "empty" };
  const [tileMinX, tileMinY, tileMaxX, tileMaxY] = ctx.tileBBox;
  const clip: [number, number, number, number] = [
    Math.max(tileMinX, imgMinX),
    Math.max(tileMinY, imgMinY),
    Math.min(tileMaxX, imgMaxX),
    Math.min(tileMaxY, imgMaxY),
  ];
  if (clip[2] <= clip[0] || clip[3] <= clip[1]) return { kind: "empty" };
  const dst =
    ctx.epsg === 4326
      ? computeTileDstRect(wgs84BBoxToMercator(clip), ctx.mercBBox, ctx.tileSize)
      : computeTileDstRect(clip, ctx.tileBBox, ctx.tileSize);
  if (!dst) return { kind: "empty" };
  const x0 = Math.max(0, Math.min(imgWidth, Math.floor(((clip[0] - imgMinX) / imgW) * imgWidth)));
  const x1 = Math.max(0, Math.min(imgWidth, Math.ceil(((clip[2] - imgMinX) / imgW) * imgWidth)));
  const y0 = Math.max(0, Math.min(imgHeight, Math.floor(((imgMaxY - clip[3]) / imgH) * imgHeight)));
  const y1 = Math.max(0, Math.min(imgHeight, Math.ceil(((imgMaxY - clip[1]) / imgH) * imgHeight)));
  if (x1 <= x0 || y1 <= y0) return { kind: "empty" };
  const latRange: readonly [number, number] | undefined =
    ctx.epsg === 4326 ? [imgMaxY - (y1 / imgHeight) * imgH, imgMaxY - (y0 / imgHeight) * imgH] : undefined;
  return { kind: "window", window: [x0, y0, x1, y1], dst, latRange };
}

async function selectCogOverview(
  tiff: GeoTiffHandleLike,
  baseImage: GeoTiffImageLike,
  opts: { readonly baseBBox?: readonly number[]; readonly targetRes: number },
): Promise<{ readonly image: GeoTiffImageLike; readonly smallestOverview?: GeoTiffImageLike }> {
  let image = baseImage;
  let smallestOverview: GeoTiffImageLike | undefined;
  if (typeof tiff.getImageCount !== "function") return { image };
  const count = await tiff.getImageCount();
  if (count <= 1) return { image };
  for (let i = 1; i < count; i += 1) {
    const ov = await tiff.getImage(i);
    if (i === count - 1) smallestOverview = ov;
    const ovW = ov.getWidth?.() ?? 0;
    if (ovW > 0 && opts.baseBBox) {
      const ovRes = (opts.baseBBox[2] - opts.baseBBox[0]) / ovW;
      if (ovRes <= opts.targetRes * 1.25) image = ov;
    }
  }
  return { image, smallestOverview };
}

interface CogProtocolRuntime {
  readonly protocol: string;
  readonly tileSize: number;
  readonly options: CogProtocolOptions;
  readonly getTiff: (tifUrl: string) => Promise<GeoTiffHandleLike>;
  readonly domainCache: Map<string, Promise<readonly [number, number] | undefined>>;
}

async function resolveCogDomain(
  runtime: CogProtocolRuntime,
  input: {
    readonly tifUrl: string;
    readonly image: GeoTiffImageLike;
    readonly smallestOverview?: GeoTiffImageLike;
    readonly nodata: number | null;
    readonly signal?: AbortSignal;
  },
): Promise<readonly [number, number] | undefined> {
  if (runtime.options.domain) return runtime.options.domain;
  const cached = runtime.domainCache.get(input.tifUrl);
  if (cached) return cached;
  const { smallestOverview, image, nodata, tifUrl, signal } = input;
  if (!smallestOverview || (image.getSamplesPerPixel?.() ?? 1) >= 3) return undefined;
  const pending = smallestOverview
    .readRasters({
      width: Math.min(smallestOverview.getWidth?.() || 64, 64),
      height: Math.min(smallestOverview.getHeight?.() || 64, 64),
      ...(runtime.options.pool !== undefined ? { pool: runtime.options.pool } : {}),
      ...(signal ? { signal } : {}),
    })
    .then((ovRasters) => computeBandDomain(ovRasters, nodata))
    .catch(() => {
      runtime.domainCache.delete(tifUrl);
      return undefined;
    });
  runtime.domainCache.set(tifUrl, pending);
  return pending;
}

function readCogTileRasters(
  tiff: GeoTiffHandleLike,
  image: GeoTiffImageLike,
  req: {
    readonly pixelWindow: PixelWindowResult;
    readonly bbox: [number, number, number, number];
    readonly tileSize: number;
    readonly pool?: unknown;
    readonly signal?: AbortSignal;
  },
): Promise<RasterValueArray | readonly RasterValueArray[]> {
  const shared = {
    ...(req.pool !== undefined ? { pool: req.pool } : {}),
    ...(req.signal ? { signal: req.signal } : {}),
  };
  if (req.pixelWindow.kind === "window") {
    return image.readRasters({
      window: req.pixelWindow.window,
      width: req.pixelWindow.dst.width,
      height: req.pixelWindow.dst.height,
      ...shared,
    });
  }
  const fullSize = { width: req.tileSize, height: req.tileSize, ...shared };
  if (typeof tiff.readRasters === "function") {
    return tiff.readRasters({ bbox: req.bbox, ...fullSize });
  }
  return image.readRasters({ bbox: req.bbox, ...fullSize });
}

function encodeEmptyTile(
  size: { readonly width: number; readonly height: number },
  encodeTile?: TileEncoder,
): Promise<{ readonly data: ArrayBuffer | ImageBitmap | Uint8Array }> {
  const empty = new Uint8ClampedArray(size.width * size.height * 4);
  return encodeRgbaTile(empty, size, encodeTile).then((data) => ({ data }));
}

function cacheSampledDomain(
  runtime: CogProtocolRuntime,
  tifUrl: string,
  input: { readonly rasters: RasterValueArray | readonly RasterValueArray[]; readonly nodata: number | null },
): readonly [number, number] | undefined {
  if (runtime.domainCache.has(tifUrl)) return undefined;
  const sampled = computeBandDomain(input.rasters, input.nodata);
  if (sampled) runtime.domainCache.set(tifUrl, Promise.resolve(sampled));
  return sampled;
}

async function handleCogTileRequest(
  runtime: CogProtocolRuntime,
  params: { readonly url: string },
  signal?: AbortSignal,
): Promise<{ readonly data: ArrayBuffer | ImageBitmap | Uint8Array }> {
  const tile = parseCogTileUrl(params.url, runtime.protocol);
  const { tileSize, options } = runtime;
  const size = { width: tileSize, height: tileSize };
  const tiff = await runtime.getTiff(tile.tifUrl);
  const baseImage = await tiff.getImage(0);
  const { bbox, mercBBox, epsg } = resolveTileBBox(baseImage, tile, options.transformBBox);
  const baseBBox = safeGetBoundingBox(baseImage);
  if (baseBBox && !bboxesOverlap(bbox, baseBBox)) return encodeEmptyTile(size, options.encodeTile);

  const { image, smallestOverview } = await selectCogOverview(tiff, baseImage, {
    baseBBox,
    targetRes: (bbox[2] - bbox[0]) / tileSize,
  });
  const pixelWindow = computePixelWindow(image, { baseBBox, tileBBox: bbox, mercBBox, tileSize, epsg });
  if (pixelWindow.kind === "empty") return encodeEmptyTile(size, options.encodeTile);

  const nodata = options.nodata !== undefined ? options.nodata : (image.getGDALNoData?.() ?? null);
  let domain = await resolveCogDomain(runtime, { tifUrl: tile.tifUrl, image, smallestOverview, nodata, signal });
  const rasters = await readCogTileRasters(tiff, image, { pixelWindow, bbox, tileSize, pool: options.pool, signal });
  if (!domain) domain = cacheSampledDomain(runtime, tile.tifUrl, { rasters, nodata });
  const dst = pixelWindow.kind === "window" ? pixelWindow.dst : { x0: 0, y0: 0, width: tileSize, height: tileSize };
  const rendered = renderRasterToRgba(rasters, {
    width: dst.width,
    height: dst.height,
    colormap: tile.colormap ?? options.colormap ?? "grayscale",
    domain,
    nodata,
  });
  const latRange: readonly [number, number] =
    pixelWindow.kind === "window" && pixelWindow.latRange ? pixelWindow.latRange : [bbox[1], bbox[3]];
  const rgba = blitCogTileRgba(rendered, dst, { tileSize, epsg, mercBBox, latRange });
  return { data: await encodeRgbaTile(rgba, size, options.encodeTile) };
}

function createTiffCache(geotiff: GeoTiffDriver<GeoTiffHandleLike>, access: SourceAccess) {
  const tiffCache = new Map<string, Promise<GeoTiffHandleLike>>();
  const domainCache = new Map<string, Promise<readonly [number, number] | undefined>>();
  const getTiff = (tifUrl: string): Promise<GeoTiffHandleLike> => {
    let pending = tiffCache.get(tifUrl);
    if (!pending) {
      if (tiffCache.size >= MAX_CACHED_TIFFS) {
        const oldest = tiffCache.keys().next().value;
        if (oldest !== undefined) {
          tiffCache.delete(oldest);
          domainCache.delete(oldest);
        }
      }
      pending = openGeoTiff(geotiff, tifUrl, access).catch((err) => {
        tiffCache.delete(tifUrl);
        domainCache.delete(tifUrl);
        throw err;
      });
      tiffCache.set(tifUrl, pending);
    }
    return pending;
  };
  return {
    getTiff,
    domainCache,
    clear: () => {
      tiffCache.clear();
      domainCache.clear();
    },
  };
}

const mountedSchemes = new WeakMap<object, Set<string>>();

/** Requests that stop with the signal until the file is open. Its tiles are read long after that. */
function openingWith(signal: AbortSignal | undefined, access: SourceAccess) {
  let isOpening = true;
  const { transport } = access;
  const request: HttpTransport["request"] = (url, options, consume) => {
    const openSignal = isOpening ? signal : undefined;
    return transport.request(url, { ...options, signal: options?.signal ?? openSignal }, consume);
  };
  return {
    access: { ...access, transport: { ...transport, request } },
    settle: () => {
      isOpening = false;
    },
  };
}

/** Serve one opened file under a scheme of its own, apart from other sources and from `registerCogProtocol`. */
export async function openCogTiles(
  maplibregl: MapLibreProtocolHost,
  { url, signal }: { readonly url: string; readonly signal?: AbortSignal },
  access: SourceAccess,
): Promise<{ readonly url: string; readonly bounds?: BBox; close(): void }> {
  assertNotAborted(signal);
  const opening = openingWith(signal, access);
  const taken = mountedSchemes.get(maplibregl) ?? new Set<string>();
  mountedSchemes.set(maplibregl, taken);
  let protocol = "honua-cog";
  for (let n = 2; taken.has(protocol); n += 1) protocol = `honua-cog-${n}`;
  taken.add(protocol);
  let close = () => void taken.delete(protocol);
  try {
    const { getTiff, unregister } = await registerCogTiles(maplibregl, opening.access, {
      protocol,
      driver: access.driver,
    });
    const release = close;
    close = () => {
      unregister();
      release();
    };
    const bounds = areaOf(await (await getTiff(url)).getImage(0), url);
    assertNotAborted(signal);
    return { url: `${protocol}://${encodeURIComponent(url)}/{z}/{x}/{y}`, bounds, close };
  } catch (error) {
    close();
    assertNotAborted(signal);
    throw error;
  } finally {
    opening.settle();
  }
}

/**
 * Register a client-side `cog://` MapLibre custom protocol that streams Cloud Optimized GeoTIFF
 * windows via the optional `geotiff` peer, applies RGB or single-band colormaps, and returns PNG tiles.
 */
export async function registerCogProtocol(
  client: HonuaClient,
  maplibregl: MapLibreProtocolHost,
  options: CogProtocolOptions = {},
): Promise<() => void> {
  return (await registerCogTiles(maplibregl, { transport: clientTransport(client) }, options)).unregister;
}

async function registerCogTiles(
  maplibregl: MapLibreProtocolHost,
  access: SourceAccess,
  options: CogProtocolOptions,
): Promise<Pick<CogProtocolRuntime, "getTiff"> & { unregister(): void }> {
  const protocol = options.protocol ?? "cog";
  if (!maplibregl || typeof maplibregl.addProtocol !== "function") {
    throw new HonuaCapabilityNotSupportedError("cog-protocol (MapLibre instance missing addProtocol)", "cog", protocol);
  }
  const geotiff = await loadLibrary<GeoTiffDriver<GeoTiffHandleLike>>("geotiff", {
    driver: options.driver,
    member: "fromCustomClient",
    protocol: "cog",
  });
  const cache = createTiffCache(geotiff, access);
  const runtime: CogProtocolRuntime = {
    protocol,
    tileSize: Math.max(1, Math.floor(options.tileSize ?? 256)),
    options,
    getTiff: cache.getTiff,
    domainCache: cache.domainCache,
  };
  maplibregl.addProtocol(protocol, (params, abortController) =>
    handleCogTileRequest(runtime, params, abortController?.signal),
  );
  return {
    getTiff: cache.getTiff,
    unregister() {
      maplibregl.removeProtocol?.(protocol);
      cache.clear();
    },
  };
}
