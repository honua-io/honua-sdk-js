import { HonuaValidationError } from "../errors.js";
import { trimTrailingSlashes } from "../http.js";

const DEFAULT_TILE_SIZE = 256;
const MIN_TILE_SIZE = 64;
const MAX_TILE_SIZE = 4096;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export interface MapLibreRasterSourceSpec {
  readonly type: "raster";
  readonly tiles: readonly string[];
  readonly tileSize: number;
  readonly attribution?: string;
  readonly minzoom?: number;
  readonly maxzoom?: number;
}

export interface RasterLayerSpec {
  readonly source: MapLibreRasterSourceSpec;
  readonly paint: { readonly "raster-opacity": number };
  readonly legendUrl?: string;
}

export interface MapServiceRasterOptions {
  readonly url: string;
  readonly mode?: "export" | "tiles";
  readonly tileSize?: number;
  readonly format?: string;
  readonly transparent?: boolean;
  readonly opacity?: number;
  readonly attribution?: string;
  readonly minzoom?: number;
  readonly maxzoom?: number;
}

export interface WmtsRasterOptions {
  readonly tileUrlTemplate: string;
  readonly tileSize?: number;
  readonly opacity?: number;
  readonly attribution?: string;
  readonly minzoom?: number;
  readonly maxzoom?: number;
}

function assertSafeTileUrl(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new HonuaValidationError(`${label} must not be empty`);
  if ((trimmed.startsWith("/") && !trimmed.startsWith("//")) || trimmed.startsWith("./")) return trimmed;
  let parsed: URL;
  try {
    parsed = new URL(trimmed.replace(/\{[^{}]+\}/g, "0"));
  } catch {
    throw new HonuaValidationError(`${label} must be a valid URL`);
  }
  const isLoopback = parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname);
  if (parsed.protocol !== "https:" && !isLoopback) {
    throw new HonuaValidationError(`${label} must use https://, loopback http://, or a relative path`);
  }
  return trimmed;
}

function normalizeTileSize(tileSize = DEFAULT_TILE_SIZE): number {
  if (!Number.isInteger(tileSize) || tileSize < MIN_TILE_SIZE || tileSize > MAX_TILE_SIZE) {
    throw new HonuaValidationError(`tileSize must be an integer between ${MIN_TILE_SIZE} and ${MAX_TILE_SIZE}`);
  }
  return tileSize;
}

function normalizeOpacity(opacity = 1): number {
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) {
    throw new HonuaValidationError("opacity must be a finite number between 0 and 1");
  }
  return opacity;
}

function buildSourceSpec(
  tileUrl: string,
  options: Pick<MapServiceRasterOptions, "tileSize" | "attribution" | "minzoom" | "maxzoom">,
): MapLibreRasterSourceSpec {
  return {
    type: "raster",
    tiles: [tileUrl],
    tileSize: normalizeTileSize(options.tileSize),
    ...(options.attribution ? { attribution: options.attribution } : {}),
    ...(options.minzoom !== undefined ? { minzoom: options.minzoom } : {}),
    ...(options.maxzoom !== undefined ? { maxzoom: options.maxzoom } : {}),
  };
}

/** Build a MapLibre raster source and opacity paint spec for a MapServer/ImageServer service. */
export function buildMapServiceRasterSource(options: MapServiceRasterOptions): RasterLayerSpec {
  const base = trimTrailingSlashes(assertSafeTileUrl(options.url, "url"));
  const tileSize = normalizeTileSize(options.tileSize);
  const mode = options.mode ?? "export";
  const format = options.format ?? "png";
  const isImageServer = /\/ImageServer$/i.test(base);
  const tileUrl =
    mode === "tiles"
      ? `${base}/tile/{z}/{y}/{x}`
      : `${base}/${isImageServer ? "exportImage" : "export"}?f=image&format=${encodeURIComponent(format)}&transparent=${options.transparent === false ? "false" : "true"}&bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=${tileSize},${tileSize}`;
  return {
    source: buildSourceSpec(tileUrl, { ...options, tileSize }),
    paint: { "raster-opacity": normalizeOpacity(options.opacity) },
    ...(!isImageServer ? { legendUrl: `${base}/legend?f=json` } : {}),
  };
}

/** Build a MapLibre raster source and opacity paint spec for a WMTS tile URL template. */
export function buildWmtsRasterSource(options: WmtsRasterOptions): RasterLayerSpec {
  const tileUrl = assertSafeTileUrl(options.tileUrlTemplate, "tileUrlTemplate");
  if (!/\{z\}/.test(tileUrl) || !/\{x\}/.test(tileUrl) || !/\{y\}/.test(tileUrl)) {
    throw new HonuaValidationError("tileUrlTemplate must include {z}, {x}, and {y} placeholders");
  }
  return {
    source: buildSourceSpec(tileUrl, options),
    paint: { "raster-opacity": normalizeOpacity(options.opacity) },
  };
}
