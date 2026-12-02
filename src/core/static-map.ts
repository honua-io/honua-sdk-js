import { type HonuaHttpTransport, createProtocolTransport } from "./http-transport.js";
import { encodePathSegment, trimTrailingSlashes } from "./path-utils.js";
import { readBoundedResponseBytes } from "./response-body.js";
import type { HonuaClientOptions } from "./types.js";

const DEFAULT_STATIC_MAP_MAX_BYTES = 16 * 1024 * 1024;
const MAX_STATIC_MAP_DIMENSION = 4096;
const MAX_STATIC_MAP_DPI = 300;
const MAX_STATIC_MAP_ZOOM = 22;
const SUPPORTED_STATIC_MAP_FORMATS = new Set(["png", "jpeg", "webp"]);

export type StaticMapFormat = "png" | "jpeg" | "webp";

export interface StaticMapMarker {
  readonly lon: number;
  readonly lat: number;
  readonly color?: string;
}

export interface StaticMapPath {
  readonly vertices: readonly (readonly [number, number])[];
  readonly color?: string;
  readonly strokeWidth?: number;
}

export interface StaticMapCommonOptions {
  readonly serviceId: string;
  readonly width: number;
  readonly height: number;
  readonly format?: StaticMapFormat;
  readonly dpi?: number;
  readonly layers?: readonly (string | number)[] | string;
  readonly markers?: readonly StaticMapMarker[] | string;
  readonly path?: StaticMapPath | string;
  readonly filter?: string;
}

export interface StaticMapCenterZoomRequest extends StaticMapCommonOptions {
  readonly center: readonly [number, number];
  readonly zoom: number;
  readonly bbox?: never;
}

export interface StaticMapBboxRequest extends StaticMapCommonOptions {
  readonly bbox: readonly [number, number, number, number];
  readonly center?: never;
  readonly zoom?: never;
}

export type StaticMapRequest = StaticMapCenterZoomRequest | StaticMapBboxRequest;

export type StaticMapFetchRequest = StaticMapRequest & {
  readonly signal?: AbortSignal;
  readonly maxResponseBytes?: number;
};

export interface StaticMapImageResult {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly etag?: string;
  readonly url: string;
  readonly status: number;
}

/** Structural transport subset used by {@link StaticMapClient}. */
export type StaticMapFetchTarget = Pick<HonuaHttpTransport, "pipelineFetch">;

export interface StaticMapClientOptions extends HonuaClientOptions {
  /** Optional existing `HonuaClient` to share auth, retries, interceptors, and fetch transport. */
  readonly client?: StaticMapFetchTarget;
  /** Default hard ceiling in bytes for downloaded static map images. Defaults to 16 MiB. */
  readonly maxResponseBytes?: number;
}

/** Build a validated Honua Static Map URL without performing network I/O. */
export function buildStaticMapUrl(baseUrl: string, request: StaticMapRequest): string {
  const normalizedBase = normalizeBaseUrl(baseUrl);
  return `${normalizedBase}${buildStaticMapPath(request)}`;
}

/** Client for Honua Server Static Map endpoints (`/static/{serviceId}/...`). */
export class StaticMapClient {
  private readonly baseUrl: string;
  private readonly maxResponseBytes: number;
  private readonly options: StaticMapClientOptions;
  private client: StaticMapFetchTarget | undefined;

  public constructor(options: StaticMapClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.maxResponseBytes = positiveByteLimit(options.maxResponseBytes ?? DEFAULT_STATIC_MAP_MAX_BYTES);
    this.options = options;
    this.client = options.client;
  }

  /** Build a validated static map image URL suitable for `<img>` tags, thumbnails, or reports. */
  public buildUrl(request: StaticMapRequest): string {
    return `${this.baseUrl}${buildStaticMapPath(request)}`;
  }

  /** Fetch a rendered static map image with bounded response-size enforcement. */
  public async fetchImage(request: StaticMapFetchRequest): Promise<StaticMapImageResult> {
    const path = buildStaticMapPath(request);
    const format = normalizeFormat(request.format);
    const maxBytes = positiveByteLimit(request.maxResponseBytes ?? this.maxResponseBytes);
    const target = this.resolveClient();
    const response = await target.pipelineFetch(
      "GET",
      path,
      { headers: { Accept: acceptHeaderForFormat(format) } },
      request.signal,
      { redirect: "safe-follow" },
    );
    const bytes = await readBoundedResponseBytes(response, maxBytes, request.signal);
    const etag = response.headers.get("etag") ?? undefined;
    return {
      bytes,
      contentType: response.headers.get("content-type") ?? acceptHeaderForFormat(format),
      etag,
      url: `${this.baseUrl}${path}`,
      status: response.status,
    };
  }

  private resolveClient(): StaticMapFetchTarget {
    if (!this.client) {
      this.client = createProtocolTransport(this.options);
    }
    return this.client;
  }
}

/** Create a {@link StaticMapClient} targeting Honua Server's `/static/{serviceId}` endpoints. */
export function createStaticMapClient(options: StaticMapClientOptions): StaticMapClient {
  return new StaticMapClient(options);
}

function buildStaticMapPath(request: StaticMapRequest): string {
  const serviceId = assertServiceId(request.serviceId);
  const { width, height } = validateDimensions(request.width, request.height);
  const format = normalizeFormat(request.format);
  const routeSegment =
    "bbox" in request && request.bbox !== undefined
      ? `bbox/${formatBbox(request.bbox)}`
      : formatCenterZoom(request.center, request.zoom);
  const query = buildStaticMapQuery(request);
  const basePath = `/static/${encodePathSegment(serviceId)}/${routeSegment}/${width}x${height}.${format}`;
  return query ? `${basePath}?${query}` : basePath;
}

function buildStaticMapQuery(request: StaticMapRequest): string {
  const params = new URLSearchParams();
  if (request.dpi !== undefined) {
    if (!Number.isInteger(request.dpi) || request.dpi < 1 || request.dpi > MAX_STATIC_MAP_DPI) {
      throw new RangeError(`dpi must be an integer between 1 and ${MAX_STATIC_MAP_DPI}.`);
    }
    params.set("dpi", String(request.dpi));
  }
  const layers = formatLayers(request.layers);
  if (layers) params.set("layers", layers);
  const markers = formatMarkers(request.markers);
  if (markers) params.set("markers", markers);
  const path = formatPath(request.path);
  if (path) params.set("path", path);
  if (request.filter !== undefined && request.filter.trim() !== "") {
    params.set("filter", request.filter);
  }
  return params.toString();
}

function formatCenterZoom(center: readonly [number, number], zoom: number): string {
  const [lon, lat] = center;
  assertLonLat(lon, lat, "center");
  if (!Number.isInteger(zoom) || zoom < 0 || zoom > MAX_STATIC_MAP_ZOOM) {
    throw new RangeError(`zoom must be an integer between 0 and ${MAX_STATIC_MAP_ZOOM}.`);
  }
  return `${lon},${lat},${zoom}`;
}

function formatBbox(bbox: readonly [number, number, number, number]): string {
  const [xmin, ymin, xmax, ymax] = bbox;
  assertLonLat(xmin, ymin, "bbox min");
  assertLonLat(xmax, ymax, "bbox max");
  if (ymin >= ymax) {
    throw new RangeError("bbox ymin must be strictly less than ymax.");
  }
  return `${xmin},${ymin},${xmax},${ymax}`;
}

function formatLayers(layers: StaticMapCommonOptions["layers"]): string | undefined {
  if (layers === undefined) return undefined;
  return typeof layers === "string" ? layers.trim() || undefined : layers.map(String).join(",");
}

function formatMarkers(markers: StaticMapCommonOptions["markers"]): string | undefined {
  if (markers === undefined) return undefined;
  if (typeof markers === "string") return markers.trim() || undefined;
  if (markers.length === 0) return undefined;
  return markers
    .map((marker, index) => {
      assertLonLat(marker.lon, marker.lat, `markers[${index}]`);
      return marker.color ? `${marker.lon},${marker.lat},${marker.color}` : `${marker.lon},${marker.lat}`;
    })
    .join("|");
}

function formatPath(path: StaticMapCommonOptions["path"]): string | undefined {
  if (path === undefined) return undefined;
  if (typeof path === "string") return path.trim() || undefined;
  if (path.vertices.length < 2) throw new RangeError("Static map path requires at least 2 vertices.");
  const coords = path.vertices.map(([lon, lat], index) => {
    assertLonLat(lon, lat, `path.vertices[${index}]`);
    return `${lon},${lat}`;
  });
  const stylePrefix = formatPathStyle(path.color, path.strokeWidth);
  return stylePrefix ? `${stylePrefix}|${coords.join("|")}` : coords.join("|");
}

function formatPathStyle(color: string | undefined, strokeWidth: number | undefined): string | undefined {
  if (strokeWidth !== undefined && (!Number.isFinite(strokeWidth) || strokeWidth <= 0)) {
    throw new RangeError("path.strokeWidth must be a positive finite number.");
  }
  if (color === undefined && strokeWidth === undefined) return undefined;
  return `${color ?? "#FF0000"}:${strokeWidth ?? 2}`;
}

function validateDimensions(width: number, height: number): { readonly width: number; readonly height: number } {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > MAX_STATIC_MAP_DIMENSION ||
    height > MAX_STATIC_MAP_DIMENSION
  ) {
    throw new RangeError(`width and height must be integers between 1 and ${MAX_STATIC_MAP_DIMENSION}.`);
  }
  return { width, height };
}

function normalizeFormat(format: StaticMapFormat | undefined): StaticMapFormat {
  const normalized = (format ?? "png").toLowerCase();
  if (!SUPPORTED_STATIC_MAP_FORMATS.has(normalized)) {
    throw new RangeError(`Unsupported static map format "${format}". Supported formats: png, jpeg, webp.`);
  }
  return normalized as StaticMapFormat;
}

function acceptHeaderForFormat(format: StaticMapFormat): string {
  return format === "jpeg" ? "image/jpeg" : format === "webp" ? "image/webp" : "image/png";
}

function assertLonLat(lon: number, lat: number, label: string): void {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
    throw new RangeError(`${label} must have finite coordinates with lon in [-180, 180] and lat in [-90, 90].`);
  }
}

function assertServiceId(serviceId: string): string {
  if (typeof serviceId !== "string" || serviceId.trim() === "") {
    throw new TypeError("serviceId must be a non-empty string.");
  }
  return serviceId.trim();
}

function normalizeBaseUrl(baseUrl: string): string {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new TypeError("StaticMapClient baseUrl must use http or https.");
  }
  return trimTrailingSlashes(parsed.toString());
}

function positiveByteLimit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError("maxResponseBytes must be a positive finite number.");
  }
  return Math.floor(value);
}
