import { HonuaCapabilityNotSupportedError, HonuaValidationError } from "./errors.js";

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
  readonly encodeTile?: (
    rgba: Uint8ClampedArray,
    width: number,
    height: number,
  ) => Promise<ArrayBuffer | ImageBitmap | Uint8Array>;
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

function clampByte(n: number): number {
  return n <= 0 ? 0 : n >= 255 ? 255 : Math.round(n);
}

/** Map single-band or RGB(A) raster band buffers into a 4-channel RGBA `Uint8ClampedArray`. */
export function renderRasterToRgba(
  rasters: RasterValueArray | readonly RasterValueArray[],
  width: number,
  height: number,
  options: {
    readonly colormap?: CogColorMapName;
    readonly domain?: readonly [number, number];
    readonly nodata?: number | null;
  } = {},
): Uint8ClampedArray {
  const pixelCount = width * height;
  const rgba = new Uint8ClampedArray(pixelCount * 4);
  const bands: readonly RasterValueArray[] = Array.isArray(rasters) ? rasters : [rasters];
  if (bands.length === 0) return rgba;

  const nodata = options.nodata;
  const isNodata = (v: number): boolean =>
    !Number.isFinite(v) || (nodata != null && !Number.isNaN(nodata) && v === nodata);

  if (bands.length >= 3) {
    const rBand = bands[0];
    const gBand = bands[1];
    const bBand = bands[2];
    const aBand = bands.length >= 4 ? bands[3] : undefined;
    let maxVal = 255;
    if (
      rBand instanceof Uint16Array ||
      rBand instanceof Int16Array ||
      rBand instanceof Float32Array ||
      rBand instanceof Float64Array
    ) {
      let peak = 0;
      for (let i = 0; i < pixelCount; i += 1) {
        const rv = rBand[i];
        const gv = gBand[i];
        const bv = bBand[i];
        if (Number.isFinite(rv) && rv > peak) peak = rv;
        if (Number.isFinite(gv) && gv > peak) peak = gv;
        if (Number.isFinite(bv) && bv > peak) peak = bv;
      }
      if (peak > 255) maxVal = peak;
    }
    const scale = maxVal > 255 ? 255 / maxVal : 1;
    for (let i = 0; i < pixelCount; i += 1) {
      const r = rBand[i];
      const g = gBand[i];
      const b = bBand[i];
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) continue;
      if (nodata != null && !Number.isNaN(nodata) && r === nodata && g === nodata && b === nodata) continue;
      const off = i * 4;
      rgba[off] = clampByte(r * scale);
      rgba[off + 1] = clampByte(g * scale);
      rgba[off + 2] = clampByte(b * scale);
      rgba[off + 3] = aBand ? clampByte(aBand[i] * scale) : 255;
    }
    return rgba;
  }

  const band = bands[0];
  let min = options.domain ? options.domain[0] : Number.POSITIVE_INFINITY;
  let max = options.domain ? options.domain[1] : Number.NEGATIVE_INFINITY;
  if (!options.domain) {
    for (let i = 0; i < pixelCount; i += 1) {
      const v = band[i];
      if (isNodata(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return rgba;

  const lut = getColorMapLut(options.colormap ?? "grayscale");
  const span = max > min ? max - min : 0;
  for (let i = 0; i < pixelCount; i += 1) {
    const v = band[i];
    if (isNodata(v)) continue;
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

let crcTable: Uint32Array | undefined;

function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function encodeRawPng(rgba: Uint8ClampedArray, width: number, height: number): ArrayBuffer {
  const rowBytes = width * 4 + 1;
  const raw = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * rowBytes] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * rowBytes + 1);
  }
  // Wrap in valid uncompressed zlib stream (RFC 1950 + stored DEFLATE blocks)
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
  const zlib = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  let pos = 2;
  let a = 1;
  let b = 0;
  for (let off = 0; off < raw.length || off === 0; off += maxBlock) {
    const len = Math.min(maxBlock, raw.length - off);
    const isFinal = off + len >= raw.length ? 1 : 0;
    zlib[pos++] = isFinal;
    zlib[pos++] = len & 0xff;
    zlib[pos++] = (len >>> 8) & 0xff;
    const nlen = ~len & 0xffff;
    zlib[pos++] = nlen & 0xff;
    zlib[pos++] = (nlen >>> 8) & 0xff;
    for (let i = 0; i < len; i += 1) {
      const byte = raw[off + i];
      zlib[pos++] = byte;
      a = (a + byte) % 65521;
      b = (b + a) % 65521;
    }
    if (isFinal) break;
  }
  const adler = ((b << 16) | a) >>> 0;
  new DataView(zlib.buffer).setUint32(pos, adler, false);

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = pngChunk("IHDR", ihdr);
  const c2 = pngChunk("IDAT", zlib.subarray(0, pos + 4));
  const c3 = pngChunk("IEND", new Uint8Array(0));
  const png = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  png.set(sig, 0);
  png.set(c1, sig.length);
  png.set(c2, sig.length + c1.length);
  png.set(c3, sig.length + c1.length + c2.length);
  return png.buffer;
}

async function encodeRgbaTile(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  custom?: CogProtocolOptions["encodeTile"],
): Promise<ArrayBuffer | ImageBitmap | Uint8Array> {
  if (custom) return custom(rgba, width, height);
  if (typeof OffscreenCanvas !== "undefined" && typeof ImageData !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
      if (typeof canvas.convertToBlob === "function") {
        const blob = await canvas.convertToBlob({ type: "image/png" });
        return blob.arrayBuffer();
      }
      if (typeof canvas.transferToImageBitmap === "function") {
        return canvas.transferToImageBitmap();
      }
    }
  }
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const imgData = ctx.createImageData(width, height);
      imgData.data.set(rgba);
      ctx.putImageData(imgData, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (blob) return blob.arrayBuffer();
    }
  }
  return encodeRawPng(rgba, width, height);
}

interface GeoTiffImageLike {
  getWidth?(): number;
  getHeight?(): number;
  getSamplesPerPixel?(): number;
  getBoundingBox?(): readonly number[];
  getGeoKeys?(): Readonly<Record<string, unknown>> | null;
  getGDALNoData?(): number | null;
  readRasters(options?: {
    readonly bbox?: readonly [number, number, number, number];
    readonly width?: number;
    readonly height?: number;
    readonly pool?: unknown;
    readonly signal?: AbortSignal;
  }): Promise<RasterValueArray | readonly RasterValueArray[]>;
}

interface GeoTiffHandleLike {
  getImage(index?: number): Promise<GeoTiffImageLike>;
  getImageCount?(): Promise<number>;
}

interface GeoTiffModuleLike {
  fromUrl(url: string, options?: unknown, signal?: AbortSignal): Promise<GeoTiffHandleLike>;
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

function resolveCogEpsg(image: GeoTiffImageLike): number | undefined {
  const keys = image.getGeoKeys?.();
  if (!keys) return undefined;
  const proj = Number(keys.ProjectedCSTypeGeoKey);
  if (Number.isInteger(proj) && proj > 0) return proj;
  const geo = Number(keys.GeographicTypeGeoKey);
  if (Number.isInteger(geo) && geo > 0) return geo;
  if (keys.GTModelTypeGeoKey === 2) return 4326;
  return undefined;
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

/**
 * Register a client-side `cog://` MapLibre custom protocol that streams Cloud Optimized GeoTIFF
 * windows via the optional `geotiff` peer, applies RGB or single-band colormaps, and returns PNG tiles.
 */
export async function registerCogProtocol(
  maplibregl: MapLibreProtocolHost,
  options: CogProtocolOptions = {},
): Promise<() => void> {
  const protocol = options.protocol ?? "cog";
  if (!maplibregl || typeof maplibregl.addProtocol !== "function") {
    throw new HonuaCapabilityNotSupportedError("cog-protocol (MapLibre instance missing addProtocol)", "cog", protocol);
  }

  const geotiffPkg = "geotiff";
  const resolvedDriver =
    "driver" in options ? options.driver : await import(/* @vite-ignore */ geotiffPkg).catch(() => null);
  const geotiff = resolvedDriver as GeoTiffModuleLike | null | undefined;
  if (!geotiff || typeof geotiff.fromUrl !== "function") {
    throw new HonuaCapabilityNotSupportedError("cog-protocol (install optional peer `geotiff`)", "cog", protocol);
  }

  const tileSize = Math.max(1, Math.floor(options.tileSize ?? 256));
  const tiffCache = new Map<string, Promise<GeoTiffHandleLike>>();
  const domainCache = new Map<string, Promise<readonly [number, number] | undefined>>();

  function getTiff(tifUrl: string): Promise<GeoTiffHandleLike> {
    let pending = tiffCache.get(tifUrl);
    if (!pending) {
      if (tiffCache.size >= MAX_CACHED_TIFFS) {
        const oldest = tiffCache.keys().next().value;
        if (oldest !== undefined) {
          tiffCache.delete(oldest);
          domainCache.delete(oldest);
        }
      }
      pending = geotiff!.fromUrl(tifUrl).catch((err) => {
        tiffCache.delete(tifUrl);
        domainCache.delete(tifUrl);
        throw err;
      });
      tiffCache.set(tifUrl, pending);
    }
    return pending;
  }

  maplibregl.addProtocol(protocol, async (params, abortController) => {
    const { tifUrl, z, x, y, colormap } = parseCogTileUrl(params.url, protocol);
    const tiff = await getTiff(tifUrl);
    let image = await tiff.getImage(0);
    const mercBBox = tileToMercatorBBox(z, x, y);
    const epsg = resolveCogEpsg(image);
    let bbox: [number, number, number, number];
    if (epsg === undefined || epsg === 3857 || epsg === 900913) {
      bbox = mercBBox;
    } else if (epsg === 4326) {
      bbox = mercatorBBoxToWgs84(mercBBox);
    } else if (options.transformBBox) {
      bbox = options.transformBBox(mercBBox, epsg);
    } else {
      throw new HonuaCapabilityNotSupportedError(
        `cog-crs EPSG:${epsg} (pass options.transformBBox to reproject EPSG:3857 tile bounds to EPSG:${epsg})`,
        "cog",
        tifUrl,
      );
    }

    let smallestOverview: GeoTiffImageLike | undefined;
    // Select a matching overview when available to minimize range bytes fetched.
    if (typeof tiff.getImageCount === "function") {
      const imgBBox = image.getBoundingBox?.();
      if (Array.isArray(imgBBox) && imgBBox.length >= 4 && !bboxesOverlap(bbox, imgBBox)) {
        const empty = new Uint8ClampedArray(tileSize * tileSize * 4);
        return { data: await encodeRgbaTile(empty, tileSize, tileSize, options.encodeTile) };
      }
      const count = await tiff.getImageCount();
      if (count > 1) {
        const targetRes = (bbox[2] - bbox[0]) / tileSize;
        for (let i = 1; i < count; i += 1) {
          const ov = await tiff.getImage(i);
          if (i === count - 1) smallestOverview = ov;
          const ovW = ov.getWidth?.() ?? 0;
          if (ovW > 0 && Array.isArray(imgBBox) && imgBBox.length >= 4) {
            const ovRes = (imgBBox[2] - imgBBox[0]) / ovW;
            if (ovRes <= targetRes * 1.25) image = ov;
          }
        }
      }
    }

    const nodata = options.nodata !== undefined ? options.nodata : (image.getGDALNoData?.() ?? null);
    let domain = options.domain;
    if (!domain) {
      const cached = domainCache.get(tifUrl);
      if (cached) {
        domain = await cached;
      } else if (smallestOverview && (image.getSamplesPerPixel?.() ?? 1) < 3) {
        const sampleW = Math.min(smallestOverview.getWidth?.() || 64, 64);
        const sampleH = Math.min(smallestOverview.getHeight?.() || 64, 64);
        const pending = smallestOverview
          .readRasters({
            width: sampleW,
            height: sampleH,
            ...(options.pool !== undefined ? { pool: options.pool } : {}),
            ...(abortController?.signal ? { signal: abortController.signal } : {}),
          })
          .then((ovRasters) => computeBandDomain(ovRasters, nodata))
          .catch(() => {
            domainCache.delete(tifUrl);
            return undefined;
          });
        domainCache.set(tifUrl, pending);
        domain = await pending;
      }
    }

    const rasters = await image.readRasters({
      bbox,
      width: tileSize,
      height: tileSize,
      ...(options.pool !== undefined ? { pool: options.pool } : {}),
      ...(abortController?.signal ? { signal: abortController.signal } : {}),
    });
    if (!domain && !domainCache.has(tifUrl)) {
      const sampled = computeBandDomain(rasters, nodata);
      if (sampled) {
        domain = sampled;
        domainCache.set(tifUrl, Promise.resolve(sampled));
      }
    }
    const rgba = renderRasterToRgba(rasters, tileSize, tileSize, {
      colormap: colormap ?? options.colormap ?? "grayscale",
      domain,
      nodata,
    });
    const data = await encodeRgbaTile(rgba, tileSize, tileSize, options.encodeTile);
    return { data };
  });

  return () => {
    maplibregl.removeProtocol?.(protocol);
    tiffCache.clear();
    domainCache.clear();
  };
}
