import type { HonuaClient } from "./client.js";

/** Narrow transport required by {@link TerrainClient}. */
export type TerrainTransport = Pick<HonuaClient, "pipelineFetch">;

export interface TerrainClientOptions {
  /** Base path prefix for terrain routes. Defaults to `"/terrain"`. */
  readonly basePath?: string;
  /** Maximum response size in bytes for metadata and tiles. Defaults to 16 MiB. */
  readonly maxResponseBytes?: number;
}

export interface TerrainTileCoordinates {
  readonly z: number;
  readonly x: number;
  readonly y: number;
}

export interface TerrainEncodingMetadata {
  readonly type: string;
  readonly formula: string;
  readonly units: string;
  readonly tileSize: number;
}

export interface TerrainExtentMetadata {
  readonly xmin: number;
  readonly ymin: number;
  readonly xmax: number;
  readonly ymax: number;
  readonly srid?: number | null;
}

export interface TerrainSourceMetadata {
  readonly datasetId: string;
  readonly layerId: number;
  readonly rasterIds: readonly number[];
  readonly rasterCount: number;
  readonly sourceCrs?: string | null;
  readonly sourceSrid?: number | null;
  readonly sourceExtent?: TerrainExtentMetadata | null;
  readonly pixelType?: string | null;
  readonly bandCount?: number | null;
  readonly verticalUnit?: string | null;
  readonly verticalDatum?: string | null;
  readonly verticalUnitAssumption: string;
}

export interface TerrainNoDataMetadata {
  readonly sourceNoDataValue?: number | null;
  readonly terrainRgbSentinelMeters: number;
  readonly terrainRgbSentinel: readonly [number, number, number];
  readonly semantics: string;
}

export interface TerrainCoverageMetadata {
  readonly wgs84Bounds?: readonly number[] | null;
  readonly minZoom: number;
  readonly maxZoom: number;
  readonly rasterCount: number;
  readonly hasCoverage: boolean;
}

export interface TerrainCapabilityStatus {
  readonly capability: string;
  readonly format: string;
  readonly available: boolean;
  readonly status: string;
  readonly href?: string | null;
  readonly reasons: readonly string[];
}

export interface TerrainCapabilitiesMetadata {
  readonly terrainRgb: TerrainCapabilityStatus;
  readonly quantizedMesh: TerrainCapabilityStatus;
}

export interface TerrainLinkMetadata {
  readonly rel: string;
  readonly href: string;
  readonly type: string;
  readonly format: string;
  readonly title: string;
}

export interface TerrainMetadataResponse {
  readonly tilejson: string;
  readonly name?: string | null;
  readonly description?: string | null;
  readonly attribution?: string | null;
  readonly scheme: string;
  readonly tiles: readonly string[];
  readonly minzoom: number;
  readonly maxzoom: number;
  readonly bounds?: readonly number[] | null;
  readonly center?: readonly number[] | null;
  readonly format: string;
  readonly encoding: TerrainEncodingMetadata;
  readonly source: TerrainSourceMetadata;
  readonly noData: TerrainNoDataMetadata;
  readonly coverage: TerrainCoverageMetadata;
  readonly capabilities: TerrainCapabilitiesMetadata;
  readonly links: readonly TerrainLinkMetadata[];
  readonly supported: boolean;
  readonly unsupportedReasons: readonly string[];
}

export interface QuantizedMeshTileRange {
  readonly startX: number;
  readonly startY: number;
  readonly endX: number;
  readonly endY: number;
}

export interface QuantizedMeshLayerMetadataResponse {
  readonly tilejson: string;
  readonly name?: string | null;
  readonly description?: string | null;
  readonly attribution?: string | null;
  readonly version: string;
  readonly format: string;
  readonly scheme: string;
  readonly projection: string;
  readonly bounds?: readonly number[] | null;
  readonly minzoom: number;
  readonly maxzoom: number;
  readonly tiles: readonly string[];
  readonly extensions: readonly string[];
  readonly available: readonly (readonly QuantizedMeshTileRange[])[];
  readonly coverage: TerrainCoverageMetadata;
  readonly capabilities: TerrainCapabilitiesMetadata;
  readonly links: readonly TerrainLinkMetadata[];
  readonly source: TerrainSourceMetadata;
  readonly supported: boolean;
  readonly unsupportedReasons: readonly string[];
}

/** Parsed 88-byte little-endian header of a `quantized-mesh-1.0` terrain tile. */
export interface QuantizedMeshHeader {
  readonly centerX: number;
  readonly centerY: number;
  readonly centerZ: number;
  readonly minimumHeight: number;
  readonly maximumHeight: number;
  readonly boundingSphereCenterX: number;
  readonly boundingSphereCenterY: number;
  readonly boundingSphereCenterZ: number;
  readonly boundingSphereRadius: number;
  readonly horizonOcclusionPointX: number;
  readonly horizonOcclusionPointY: number;
  readonly horizonOcclusionPointZ: number;
}

export interface TerrainTileRequestOptions {
  readonly signal?: AbortSignal;
  readonly maxResponseBytes?: number;
}

export interface QuantizedMeshTileRequestOptions extends TerrainTileRequestOptions {
  /** Request `extensions=octvertexnormals` in the `Accept` header. */
  readonly includeVertexNormals?: boolean;
}

export interface TerrainTileBytesResult {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly etag?: string;
  readonly status: number;
  readonly url: string;
}

export interface QuantizedMeshTileResult extends TerrainTileBytesResult {
  readonly contentEncoding?: string;
  /** Parsed 88-byte header when tile bytes are uncompressed quantized-mesh data. */
  readonly header?: QuantizedMeshHeader;
}
