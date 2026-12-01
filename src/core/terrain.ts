import { encodePathSegment, trimTrailingSlashes } from "./path-utils.js";
import { readBoundedResponseBytes } from "./response-body.js";
import type {
  QuantizedMeshHeader,
  QuantizedMeshLayerMetadataResponse,
  QuantizedMeshTileRequestOptions,
  QuantizedMeshTileResult,
  TerrainClientOptions,
  TerrainMetadataResponse,
  TerrainTileBytesResult,
  TerrainTileCoordinates,
  TerrainTileRequestOptions,
  TerrainTransport,
} from "./terrain-types.js";

export type * from "./terrain-types.js";

/** Exact byte length of the `quantized-mesh-1.0` binary header. */
export const QUANTIZED_MESH_HEADER_BYTE_LENGTH = 88;

/** Terrain-RGB elevation sentinel value in meters (`[0, 0, 0]`). */
export const TERRAIN_RGB_NODATA_SENTINEL_METERS = -10_000;

const DEFAULT_TERRAIN_BASE_PATH = "/terrain";
const DEFAULT_TERRAIN_MAX_BYTES = 16 * 1024 * 1024;
const QUANTIZED_MESH_ACCEPT = "application/vnd.quantized-mesh";
const QUANTIZED_MESH_NORMALS_ACCEPT = "application/vnd.quantized-mesh; extensions=octvertexnormals";
const MAX_TERRAIN_RGB_RAW = 0xffffff;

/**
 * Decode an RGB pixel from a Terrain-RGB tile into elevation in meters:
 * `-10000 + ((R * 256 * 256 + G * 256 + B) * 0.1)`.
 */
export function decodeTerrainRgbElevation(red: number, green: number, blue: number): number {
  const r = clampChannel(red, "red");
  const g = clampChannel(green, "green");
  const b = clampChannel(blue, "blue");
  return TERRAIN_RGB_NODATA_SENTINEL_METERS + (r * 65_536 + g * 256 + b) * 0.1;
}

/** Return true when a Terrain-RGB pixel equals the `[0, 0, 0]` no-data sentinel. */
export function isTerrainRgbNoData(red: number, green: number, blue: number): boolean {
  return red === 0 && green === 0 && blue === 0;
}

/** Encode an elevation in meters into a clamped Terrain-RGB `[R, G, B]` tuple. */
export function encodeTerrainRgbElevation(elevationMeters: number): readonly [number, number, number] {
  if (!Number.isFinite(elevationMeters)) throw new RangeError("elevationMeters must be a finite number.");
  const scaled = Math.round((elevationMeters - TERRAIN_RGB_NODATA_SENTINEL_METERS) * 10);
  const clamped = Math.max(0, Math.min(MAX_TERRAIN_RGB_RAW, scaled));
  return [(clamped >> 16) & 0xff, (clamped >> 8) & 0xff, clamped & 0xff] as const;
}

/** Parse the 88-byte little-endian `quantized-mesh-1.0` binary tile header. */
export function parseQuantizedMeshHeader(input: Uint8Array | ArrayBuffer): QuantizedMeshHeader {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < QUANTIZED_MESH_HEADER_BYTE_LENGTH) {
    throw new RangeError(
      `Quantized-Mesh tile must be at least ${QUANTIZED_MESH_HEADER_BYTE_LENGTH} bytes (got ${bytes.byteLength}).`,
    );
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, QUANTIZED_MESH_HEADER_BYTE_LENGTH);
  return {
    centerX: view.getFloat64(0, true),
    centerY: view.getFloat64(8, true),
    centerZ: view.getFloat64(16, true),
    minimumHeight: view.getFloat32(24, true),
    maximumHeight: view.getFloat32(28, true),
    boundingSphereCenterX: view.getFloat64(32, true),
    boundingSphereCenterY: view.getFloat64(40, true),
    boundingSphereCenterZ: view.getFloat64(48, true),
    boundingSphereRadius: view.getFloat64(56, true),
    horizonOcclusionPointX: view.getFloat64(64, true),
    horizonOcclusionPointY: view.getFloat64(72, true),
    horizonOcclusionPointZ: view.getFloat64(80, true),
  };
}

/** Client for Honua Server Terrain-RGB and Quantized-Mesh 1.0 endpoints. */
export class TerrainClient {
  private readonly basePath: string;
  private readonly maxResponseBytes: number;

  public constructor(
    private readonly transport: TerrainTransport,
    options: TerrainClientOptions = {},
  ) {
    this.basePath = normalizeBasePath(options.basePath ?? DEFAULT_TERRAIN_BASE_PATH);
    this.maxResponseBytes = positiveLimit(options.maxResponseBytes ?? DEFAULT_TERRAIN_MAX_BYTES, "maxResponseBytes");
  }

  /** Fetch Terrain-RGB TileJSON 3.0 metadata (`GET /terrain/{datasetId}/tile.json`). */
  public getTileJson(datasetId: string, signal?: AbortSignal): Promise<TerrainMetadataResponse> {
    const path = `${this.datasetPath(datasetId)}/tile.json`;
    return this.fetchJson<TerrainMetadataResponse>(path, signal);
  }

  /** Fetch an XYZ Terrain-RGB PNG tile (`GET /terrain/{datasetId}/{z}/{x}/{y}.png`). */
  public async getTerrainRgbTile(
    datasetId: string,
    coords: TerrainTileCoordinates,
    options: TerrainTileRequestOptions = {},
  ): Promise<TerrainTileBytesResult> {
    const { z, x, y } = validateTileCoords(coords);
    const path = `${this.datasetPath(datasetId)}/${z}/${x}/${y}.png`;
    const response = await this.transport.pipelineFetch(
      "GET",
      path,
      { headers: { Accept: "image/png" } },
      options.signal,
    );
    const limit = positiveLimit(options.maxResponseBytes ?? this.maxResponseBytes, "maxResponseBytes");
    const bytes = await readBoundedResponseBytes(response, limit, options.signal);
    return {
      bytes,
      contentType: response.headers.get("content-type") ?? "image/png",
      ...(response.headers.get("etag") ? { etag: response.headers.get("etag")! } : {}),
      status: response.status,
      url: response.url || path,
    };
  }

  /** Fetch Quantized-Mesh 1.0 `layer.json` metadata (`GET /terrain/{datasetId}/layer.json`). */
  public getLayerJson(datasetId: string, signal?: AbortSignal): Promise<QuantizedMeshLayerMetadataResponse> {
    const path = `${this.datasetPath(datasetId)}/layer.json`;
    return this.fetchJson<QuantizedMeshLayerMetadataResponse>(path, signal);
  }

  /** Fetch a TMS Quantized-Mesh 1.0 `.terrain` tile (`GET /terrain/{datasetId}/{z}/{x}/{y}.terrain`). */
  public async getQuantizedMeshTile(
    datasetId: string,
    coords: TerrainTileCoordinates,
    options: QuantizedMeshTileRequestOptions = {},
  ): Promise<QuantizedMeshTileResult> {
    const { z, x, y } = validateTileCoords(coords);
    const path = `${this.datasetPath(datasetId)}/${z}/${x}/${y}.terrain`;
    const accept = options.includeVertexNormals ? QUANTIZED_MESH_NORMALS_ACCEPT : QUANTIZED_MESH_ACCEPT;
    const response = await this.transport.pipelineFetch("GET", path, { headers: { Accept: accept } }, options.signal);
    const limit = positiveLimit(options.maxResponseBytes ?? this.maxResponseBytes, "maxResponseBytes");
    const bytes = await readBoundedResponseBytes(response, limit, options.signal);
    const contentEncoding = response.headers.get("content-encoding") ?? undefined;
    const header = canParseRawHeader(bytes) ? parseQuantizedMeshHeader(bytes) : undefined;
    return {
      bytes,
      contentType: response.headers.get("content-type") ?? QUANTIZED_MESH_ACCEPT,
      ...(contentEncoding ? { contentEncoding } : {}),
      ...(response.headers.get("etag") ? { etag: response.headers.get("etag")! } : {}),
      ...(header ? { header } : {}),
      status: response.status,
      url: response.url || path,
    };
  }

  private datasetPath(datasetId: string): string {
    const trimmed = datasetId.trim();
    if (!trimmed) throw new RangeError("datasetId must be a non-empty string.");
    return `${this.basePath}/${encodePathSegment(trimmed)}`;
  }

  private async fetchJson<T>(path: string, signal?: AbortSignal): Promise<T> {
    const response = await this.transport.pipelineFetch(
      "GET",
      path,
      { headers: { Accept: "application/json" } },
      signal,
    );
    const bytes = await readBoundedResponseBytes(response, this.maxResponseBytes, signal);
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  }
}

/** Create a {@link TerrainClient} over a narrow transport. */
export function createTerrainClient(transport: TerrainTransport, options?: TerrainClientOptions): TerrainClient {
  return new TerrainClient(transport, options);
}

function canParseRawHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < QUANTIZED_MESH_HEADER_BYTE_LENGTH) return false;
  return !(bytes[0] === 0x1f && bytes[1] === 0x8b);
}

function clampChannel(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new RangeError(`${name} channel must be an integer between 0 and 255.`);
  }
  return value;
}

function validateTileCoords(coords: TerrainTileCoordinates): TerrainTileCoordinates {
  const { z, x, y } = coords;
  if (!Number.isInteger(z) || z < 0) throw new RangeError("z must be a non-negative integer.");
  if (!Number.isInteger(x) || x < 0) throw new RangeError("x must be a non-negative integer.");
  if (!Number.isInteger(y) || y < 0) throw new RangeError("y must be a non-negative integer.");
  return { z, x, y };
}

function normalizeBasePath(path: string): string {
  const trimmed = trimTrailingSlashes(path.trim());
  if (!trimmed) throw new RangeError("basePath must be a non-empty path.");
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function positiveLimit(value: number, fieldName: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${fieldName} must be a positive finite number.`);
  return Math.floor(value);
}
