import type { BBox } from "geojson";
import type { CogColorMapName, ValueDomain } from "./cog-colors.js";
import { domainOf, nodataIn, renderPicture } from "./cog-colors.js";
import type { GeoTiffImageLike, RasterValueArray } from "./cog-layout.js";
import {
  type CogPicture,
  type GeoTiffHandleLike,
  levelFor,
  openPicture,
  readArea,
  readPixels,
  sampleDomain,
} from "./cog-picture.js";
import { type TileDstRect, type TileEncoder, blitCogTileRgba, encodeRgbaTile } from "./cog-png.js";
import { type GeoTiffDriver, crsOf, openGeoTiff, resolveCogEpsg } from "./cog-source.js";
import { HonuaCapabilityNotSupportedError, HonuaValidationError, assertNotAborted } from "./errors.js";
import { type HttpTransport, type SourceAccess, clientTransport } from "./http.js";
import { loadLibrary } from "./optional-peer.js";
import type { HonuaClient } from "./types.js";

export { createCogSource, validateTiffHeader } from "./cog-source.js";
export type { CogHeaderInfo } from "./cog-source.js";

export { renderRasterToRgba } from "./cog-colors.js";
export type { CogColorMapName, RenderRasterOptions } from "./cog-colors.js";
export type { RasterValueArray } from "./cog-layout.js";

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
  /** Built-in colormap of a grey band (default: `"grayscale"`). RGB and palette images keep their own colours. */
  readonly colormap?: CogColorMapName;
  /**
   * The stored values to draw as the darkest and the brightest colour of a grey band, or of RGB with more than 8 bits.
   * They change places in the greyscale of a file that declares its lowest value as white.
   * When omitted, one sample of each image sets them for all of its tiles.
   */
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
  const nodata = nodataIn(values, options.nodata);
  const nodataIsNaN = typeof nodata === "number" && Number.isNaN(nodata);
  const rawBins = options.bins ?? 16;
  const binCount = Number.isFinite(rawBins) ? Math.max(1, Math.min(256, Math.floor(rawBins))) : 16;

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

function decodeCogTifUrl(encoded: string, rawUrl: string): string {
  try {
    return decodeURIComponent(encoded);
  } catch (cause) {
    throw new HonuaValidationError(`Malformed COG URL encoding in "${rawUrl}"`, { cause });
  }
}

function readCogColormap(queryPart: string): CogColorMapName | undefined {
  if (!queryPart) return undefined;
  const cm = new URLSearchParams(queryPart).get("colormap");
  return cm === "grayscale" || cm === "viridis" || cm === "terrain" ? cm : undefined;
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
  const match = /^(.+)\/(\d+)\/(\d+)\/(\d+)$/.exec(pathPart);
  if (!match) {
    throw new HonuaValidationError(`Malformed COG tile coordinates in "${rawUrl}"`);
  }
  const tifUrl = decodeCogTifUrl(match[1], rawUrl);
  const [z, x, y] = [Number(match[2]), Number(match[3]), Number(match[4])];
  const maxCoord = 2 ** z;
  if (!Number.isInteger(z) || z < 0 || !Number.isFinite(maxCoord) || x < 0 || y < 0 || x >= maxCoord || y >= maxCoord) {
    throw new HonuaValidationError(`Out-of-range COG tile coordinates ${z}/${x}/${y}`);
  }
  const colormap = readCogColormap(qIdx >= 0 ? rest.slice(qIdx + 1) : "");
  return { tifUrl, z, x, y, colormap };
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

/** Rounding in the coordinates must not add a row or a column, which would move the pixels of the others. */
const PIXEL_TOLERANCE = 1e-3;
const floorPixel = (position: number) => Math.floor(position + PIXEL_TOLERANCE);
const ceilPixel = (position: number) => Math.ceil(position - PIXEL_TOLERANCE);

/** The pixels between two positions: at least the one that holds them, as in a tile smaller than a pixel. */
function pixelsBetween(from: number, to: number, count: number): readonly [number, number] {
  const clamp = (pixel: number) => Math.max(0, Math.min(count, pixel));
  const [start, end] = [clamp(floorPixel(from)), clamp(ceilPixel(to))];
  if (end > start) return [start, end];
  const holding = Math.max(0, Math.min(count - 1, Math.floor((from + to) / 2)));
  return [holding, holding + 1];
}

function computeTileDstRect(
  clip: readonly [number, number, number, number],
  tileBBox: readonly [number, number, number, number],
  tileSize: number,
): TileDstRect | undefined {
  const tileW = tileBBox[2] - tileBBox[0];
  const tileH = tileBBox[3] - tileBBox[1];
  if (tileW <= 0 || tileH <= 0) return undefined;
  const clamp = (v: number) => Math.max(0, Math.min(tileSize, v));
  const x0 = clamp(floorPixel(((clip[0] - tileBBox[0]) / tileW) * tileSize));
  const x1 = clamp(ceilPixel(((clip[2] - tileBBox[0]) / tileW) * tileSize));
  const y0 = clamp(floorPixel(((tileBBox[3] - clip[3]) / tileH) * tileSize));
  const y1 = clamp(ceilPixel(((tileBBox[3] - clip[1]) / tileH) * tileSize));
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
  const [columns, rows] = [imgWidth / imgW, imgHeight / imgH];
  const [x0, x1] = pixelsBetween((clip[0] - imgMinX) * columns, (clip[2] - imgMinX) * columns, imgWidth);
  const [y0, y1] = pixelsBetween((imgMaxY - clip[3]) * rows, (imgMaxY - clip[1]) * rows, imgHeight);
  const latRange: readonly [number, number] | undefined =
    ctx.epsg === 4326 ? [imgMaxY - (y1 / imgHeight) * imgH, imgMaxY - (y0 / imgHeight) * imgH] : undefined;
  return { kind: "window", window: [x0, y0, x1, y1], dst, latRange };
}

type SampleOptions = Parameters<typeof sampleDomain>[1];

interface CogFile extends CogPicture {
  /** The range that every tile shares, so that a stored value has one colour. */
  readonly sharedDomain: (options: SampleOptions) => Promise<ValueDomain | undefined>;
  /** The range of the first tile that shows something, when the sample found no data. */
  firstDomain?: ValueDomain;
}

interface CogProtocolRuntime {
  readonly protocol: string;
  readonly tileSize: number;
  readonly options: CogProtocolOptions;
  readonly getFile: (tifUrl: string) => Promise<CogFile>;
}

/** Sample a picture once, and again after a failure. No tile's abort signal may stop what the others wait for. */
function shareDomain(picture: CogPicture): CogFile["sharedDomain"] {
  let domain: Promise<ValueDomain | undefined> | undefined;
  return (options) => {
    domain ??= sampleDomain(picture, options).catch((error) => {
      domain = undefined;
      throw error;
    });
    return domain;
  };
}

type TileAddress = ReturnType<typeof parseCogTileUrl>;

/** The pixels of the image that a tile shows, or undefined when it shows none. */
function placeTile({ options, tileSize }: CogProtocolRuntime, tile: TileAddress, file: CogFile) {
  const baseImage = file.base.image;
  const { bbox, mercBBox, epsg } = resolveTileBBox(baseImage, tile, options.transformBBox);
  const baseBBox = safeGetBoundingBox(baseImage);
  if (baseBBox && !bboxesOverlap(bbox, baseBBox)) return undefined;
  const level = baseBBox ? levelFor(file, baseBBox[2] - baseBBox[0], (bbox[2] - bbox[0]) / tileSize) : file.base;
  const pixelWindow = computePixelWindow(level.image, { baseBBox, tileBBox: bbox, mercBBox, tileSize, epsg });
  if (pixelWindow.kind === "empty") return undefined;
  const isPlaced = pixelWindow.kind === "window";
  const wholeTile = { x0: 0, y0: 0, width: tileSize, height: tileSize };
  const latRange: readonly [number, number] = (isPlaced && pixelWindow.latRange) || [bbox[1], bbox[3]];
  return {
    level,
    bbox,
    window: isPlaced ? pixelWindow.window : undefined,
    dst: isPlaced ? pixelWindow.dst : wholeTile,
    projection: { tileSize, epsg, mercBBox, latRange },
  };
}

async function drawTile(
  runtime: CogProtocolRuntime,
  tile: TileAddress,
  signal?: AbortSignal,
): Promise<Uint8ClampedArray> {
  const { options, tileSize } = runtime;
  const { tifUrl: url } = tile;
  const file = await runtime.getFile(url);
  const place = placeTile(runtime, tile, file);
  if (!place) return new Uint8ClampedArray(tileSize * tileSize * 4);
  const { level, window, bbox, dst } = place;
  const nodata = options.nodata !== undefined ? options.nodata : (file.base.layout.nodata ?? null);
  const pool = options.pool === undefined ? {} : { pool: options.pool };
  const size = { width: dst.width, height: dst.height };
  const request = { ...size, ...pool, ...(signal ? { signal } : {}) };
  const needsDomain = !options.domain && !level.layout.isDrawnAsStored;
  const [sampled, pixels] = await Promise.all([
    needsDomain ? file.sharedDomain({ ...pool, nodata, url }) : options.domain,
    window ? readPixels(level, { window, ...request }, url) : readArea(file, { bbox, ...request }, url),
  ]);
  if (needsDomain && !sampled) file.firstDomain ??= domainOf(pixels, level.layout, nodata);
  const rendered = renderPicture(pixels, level.layout, {
    ...size,
    colormap: tile.colormap ?? options.colormap,
    domain: sampled ?? file.firstDomain,
    nodata,
  });
  return blitCogTileRgba(rendered, dst, place.projection);
}

async function handleCogTileRequest(
  runtime: CogProtocolRuntime,
  params: { readonly url: string },
  signal?: AbortSignal,
): Promise<{ readonly data: ArrayBuffer | ImageBitmap | Uint8Array }> {
  const { tileSize, options } = runtime;
  const rgba = await drawTile(runtime, parseCogTileUrl(params.url, runtime.protocol), signal);
  return { data: await encodeRgbaTile(rgba, { width: tileSize, height: tileSize }, options.encodeTile) };
}

function createFileCache(geotiff: GeoTiffDriver<GeoTiffHandleLike>, access: SourceAccess) {
  const files = new Map<string, Promise<CogFile>>();
  const open = async (tifUrl: string): Promise<CogFile> => {
    const picture = await openPicture(await openGeoTiff(geotiff, tifUrl, access), tifUrl);
    return { ...picture, sharedDomain: shareDomain(picture) };
  };
  const getFile = (tifUrl: string): Promise<CogFile> => {
    const known = files.get(tifUrl);
    if (known) return known;
    const oldest = files.size >= MAX_CACHED_TIFFS ? files.keys().next().value : undefined;
    if (oldest !== undefined) files.delete(oldest);
    const pending = open(tifUrl).catch((error) => {
      if (!(error instanceof HonuaCapabilityNotSupportedError)) files.delete(tifUrl);
      throw error;
    });
    files.set(tifUrl, pending);
    return pending;
  };
  return { getFile, clear: () => files.clear() };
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
    const { getFile, unregister } = await registerCogTiles(maplibregl, opening.access, {
      protocol,
      driver: access.driver,
    });
    const release = close;
    close = () => {
      unregister();
      release();
    };
    const bounds = areaOf((await getFile(url)).base.image, url);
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
): Promise<Pick<CogProtocolRuntime, "getFile"> & { unregister(): void }> {
  const protocol = options.protocol ?? "cog";
  if (!maplibregl || typeof maplibregl.addProtocol !== "function") {
    throw new HonuaCapabilityNotSupportedError("cog-protocol (MapLibre instance missing addProtocol)", "cog", protocol);
  }
  const geotiff = await loadLibrary<GeoTiffDriver<GeoTiffHandleLike>>("geotiff", {
    driver: options.driver,
    member: "fromCustomClient",
    protocol: "cog",
  });
  const cache = createFileCache(geotiff, access);
  const runtime: CogProtocolRuntime = {
    protocol,
    tileSize: Math.max(1, Math.floor(options.tileSize ?? 256)),
    options,
    getFile: cache.getFile,
  };
  maplibregl.addProtocol(protocol, (params, abortController) =>
    handleCogTileRequest(runtime, params, abortController?.signal),
  );
  return {
    getFile: cache.getFile,
    unregister() {
      maplibregl.removeProtocol?.(protocol);
      cache.clear();
    },
  };
}
