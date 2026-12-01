import { encodePathSegment } from "./path-utils.js";
import { toGeoServicesError } from "./request-pipeline.js";
import { readBoundedResponseBytes } from "./response-body.js";
import type {
  VectorTileBinaryResult,
  VectorTileCoordinates,
  VectorTileMapRequest,
  VectorTileMapResponse,
  VectorTileResult,
  VectorTileServerClientOptions,
  VectorTileServerMetadataResponse,
  VectorTileServerTransport,
  VectorTileSpriteOptions,
} from "./vector-tiles-types.js";

export type * from "./vector-tiles-types.js";

const DEFAULT_VECTOR_TILE_MAX_BYTES = 16 * 1024 * 1024;
const PBF_CONTENT_TYPE = "application/x-protobuf";
const EMPTY_BYTES = new Uint8Array(0);

/** Client for Honua Server GeoServices `VectorTileServer` endpoints. */
export class VectorTileServerClient {
  private readonly basePath: string;
  private readonly maxResponseBytes: number;

  public constructor(
    private readonly transport: VectorTileServerTransport,
    options: VectorTileServerClientOptions,
  ) {
    const serviceId = requireNonEmpty(options.serviceId, "serviceId");
    this.basePath = `/rest/services/${encodePathSegment(serviceId)}/VectorTileServer`;
    this.maxResponseBytes = positiveLimit(
      options.maxResponseBytes ?? DEFAULT_VECTOR_TILE_MAX_BYTES,
      "maxResponseBytes",
    );
  }

  /** Fetch VectorTileServer service metadata (`GET /VectorTileServer?f=json`). */
  public getServiceInfo(signal?: AbortSignal): Promise<VectorTileServerMetadataResponse> {
    return this.fetchJson<VectorTileServerMetadataResponse>(`${this.basePath}?f=json`, signal);
  }

  /** Fetch the default MapLibre GL v8 style document (`GET /resources/styles`). */
  public getDefaultStyle<TStyle = Record<string, unknown>>(signal?: AbortSignal): Promise<TStyle> {
    return this.fetchJson<TStyle>(`${this.basePath}/resources/styles`, signal);
  }

  /** Fetch a style sub-resource (`GET /resources/styles/{resourcePath}`, e.g. `"root.json"`). */
  public getStyleResource<TResource = Record<string, unknown>>(
    resourcePath: string,
    signal?: AbortSignal,
  ): Promise<TResource> {
    const safePath = encodeRelativeResourcePath(resourcePath, "resourcePath");
    return this.fetchJson<TResource>(`${this.basePath}/resources/styles/${safePath}`, signal);
  }

  /** Fetch the sprite JSON index (`GET /resources/sprites/sprite[.json|@2x.json]`). */
  public getSpriteJson<TSprite = Record<string, unknown>>(options: VectorTileSpriteOptions = {}): Promise<TSprite> {
    const resource = options.highDpi ? "sprite@2x.json" : "sprite.json";
    return this.fetchJson<TSprite>(`${this.basePath}/resources/sprites/${resource}`, options.signal);
  }

  /** Fetch the sprite PNG atlas (`GET /resources/sprites/sprite[.png|@2x.png]`). */
  public getSpriteImage(options: VectorTileSpriteOptions = {}): Promise<VectorTileBinaryResult> {
    const resource = options.highDpi ? "sprite@2x.png" : "sprite.png";
    return this.fetchBinary(`${this.basePath}/resources/sprites/${resource}`, "image/png", options.signal);
  }

  /** Fetch a PBF glyph range (`GET /resources/fonts/{fontstack}/{range}.pbf`). */
  public getGlyphs(fontstack: string, range: string, signal?: AbortSignal): Promise<VectorTileBinaryResult> {
    const safeFont = encodePathSegment(requireNonEmpty(fontstack, "fontstack"));
    const normalizedRange = normalizeGlyphRange(range);
    const path = `${this.basePath}/resources/fonts/${safeFont}/${encodePathSegment(normalizedRange)}.pbf`;
    return this.fetchBinary(path, PBF_CONTENT_TYPE, signal);
  }

  /** Fetch tile availability (`GET /tilemap` or `GET /tilemap/{z}/{y}/{x}/{width}/{height}`). */
  public getTileMap(request?: VectorTileMapRequest, signal?: AbortSignal): Promise<VectorTileMapResponse> {
    if (!request) {
      return this.fetchJson<VectorTileMapResponse>(`${this.basePath}/tilemap`, signal);
    }
    const { z, y, x } = validateTileCoords(request);
    const width = positiveInteger(request.width, "width");
    const height = positiveInteger(request.height, "height");
    const path = `${this.basePath}/tilemap/${z}/${y}/${x}/${width}/${height}`;
    return this.fetchJson<VectorTileMapResponse>(path, request.signal ?? signal);
  }

  /** Fetch a vector tile (`GET /tile/{z}/{y}/{x}.pbf`), returning `{ empty: true }` on HTTP 204. */
  public async getTile(coords: VectorTileCoordinates, signal?: AbortSignal): Promise<VectorTileResult> {
    const { z, y, x } = validateTileCoords(coords);
    const path = `${this.basePath}/tile/${z}/${y}/${x}.pbf`;
    const response = await this.transport.pipelineFetch(
      "GET",
      path,
      { headers: { Accept: PBF_CONTENT_TYPE } },
      signal,
      { okStatuses: [200, 204] },
    );
    const etag = response.headers.get("etag") ?? undefined;
    if (response.status === 204) {
      return {
        empty: true,
        bytes: EMPTY_BYTES,
        contentType: response.headers.get("content-type") ?? PBF_CONTENT_TYPE,
        ...(etag ? { etag } : {}),
        status: 204,
        url: response.url || path,
      };
    }
    const bytes = await readBoundedResponseBytes(response, this.maxResponseBytes, signal);
    return {
      empty: false,
      bytes,
      contentType: response.headers.get("content-type") ?? PBF_CONTENT_TYPE,
      ...(etag ? { etag } : {}),
      status: response.status,
      url: response.url || path,
    };
  }

  private async fetchJson<T>(path: string, signal?: AbortSignal): Promise<T> {
    const response = await this.transport.pipelineFetch(
      "GET",
      path,
      { headers: { Accept: "application/json" } },
      signal,
    );
    const bytes = await readBoundedResponseBytes(response, this.maxResponseBytes, signal);
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    const geoError = toGeoServicesError(response.status, parsed, response.headers);
    if (geoError) throw geoError;
    return parsed as T;
  }

  private async fetchBinary(path: string, accept: string, signal?: AbortSignal): Promise<VectorTileBinaryResult> {
    const response = await this.transport.pipelineFetch("GET", path, { headers: { Accept: accept } }, signal);
    const bytes = await readBoundedResponseBytes(response, this.maxResponseBytes, signal);
    const etag = response.headers.get("etag") ?? undefined;
    return {
      bytes,
      contentType: response.headers.get("content-type") ?? accept,
      ...(etag ? { etag } : {}),
      status: response.status,
      url: response.url || path,
    };
  }
}

/** Create a {@link VectorTileServerClient} over a narrow transport. */
export function createVectorTileServerClient(
  transport: VectorTileServerTransport,
  options: VectorTileServerClientOptions,
): VectorTileServerClient {
  return new VectorTileServerClient(transport, options);
}

function encodeRelativeResourcePath(value: string, fieldName: string): string {
  const trimmed = requireNonEmpty(value, fieldName).replace(/^\/+/, "");
  const segments = trimmed.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((segment) => segment === "." || segment === "..")) {
    throw new RangeError(`${fieldName} must not contain relative path traversal segments.`);
  }
  return segments.map(encodePathSegment).join("/");
}

function normalizeGlyphRange(range: string): string {
  const trimmed = requireNonEmpty(range, "range").replace(/\.pbf$/i, "");
  if (!/^\d+-\d+$/.test(trimmed)) {
    throw new RangeError(`range must be formatted as "<start>-<end>" (got "${range}").`);
  }
  return trimmed;
}

function validateTileCoords(coords: VectorTileCoordinates): VectorTileCoordinates {
  const { z, y, x } = coords;
  if (!Number.isInteger(z) || z < 0) throw new RangeError("z must be a non-negative integer.");
  if (!Number.isInteger(y) || y < 0) throw new RangeError("y must be a non-negative integer.");
  if (!Number.isInteger(x) || x < 0) throw new RangeError("x must be a non-negative integer.");
  return { z, y, x };
}

function positiveInteger(value: number, fieldName: string): number {
  if (!Number.isInteger(value) || value <= 0) throw new RangeError(`${fieldName} must be a positive integer.`);
  return value;
}

function requireNonEmpty(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new RangeError(`${fieldName} must be a non-empty string.`);
  return trimmed;
}

function positiveLimit(value: number, fieldName: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${fieldName} must be a positive finite number.`);
  return Math.floor(value);
}
