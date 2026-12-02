import type { HonuaClient } from "./client.js";

/** Narrow transport required by {@link VectorTileServerClient}. */
export type VectorTileServerTransport = Pick<HonuaClient, "pipelineFetch">;

export interface VectorTileServerClientOptions {
  readonly serviceId: string;
  readonly maxResponseBytes?: number;
}

export interface VectorTileSpatialReference {
  readonly wkid: number;
  readonly latestWkid?: number | null;
}

export interface VectorTileOrigin {
  readonly x: number;
  readonly y: number;
}

export interface VectorTileLevelOfDetail {
  readonly level: number;
  readonly resolution: number;
  readonly scale: number;
}

export interface VectorTileInfo {
  readonly rows: number;
  readonly cols: number;
  readonly dpi: number;
  readonly format: string;
  readonly origin?: VectorTileOrigin | null;
  readonly spatialReference?: VectorTileSpatialReference | null;
  readonly lods?: readonly VectorTileLevelOfDetail[] | null;
}

export interface VectorTileExtent {
  readonly xmin: number;
  readonly ymin: number;
  readonly xmax: number;
  readonly ymax: number;
  readonly spatialReference: VectorTileSpatialReference;
}

export interface VectorTileServerMetadataResponse {
  readonly name?: string | null;
  readonly capabilities: string;
  readonly type: string;
  readonly tiles: readonly string[];
  readonly exportTilesAllowed: boolean;
  readonly minLOD: number;
  readonly maxLOD: number;
  readonly defaultStyles: string;
  readonly tileMap: string;
  readonly tileInfo?: VectorTileInfo | null;
  readonly fullExtent?: VectorTileExtent | null;
  readonly initialExtent?: VectorTileExtent | null;
}

export interface VectorTileMapLocation {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface VectorTileMapResponse {
  readonly adjusted: boolean;
  readonly location: VectorTileMapLocation;
  readonly data: readonly number[];
}

export interface VectorTileMapRequest {
  readonly z: number;
  readonly y: number;
  readonly x: number;
  readonly width: number;
  readonly height: number;
  readonly signal?: AbortSignal;
}

export interface VectorTileCoordinates {
  readonly z: number;
  readonly y: number;
  readonly x: number;
}

export interface VectorTileSpriteOptions {
  /** Select `@2x` retina sprite asset variant. */
  readonly highDpi?: boolean;
  readonly signal?: AbortSignal;
}

export interface VectorTileBinaryResult {
  readonly bytes: Uint8Array;
  readonly contentType: string;
  readonly etag?: string;
  readonly status: number;
  readonly url: string;
}

export interface VectorTileResult extends VectorTileBinaryResult {
  /** True when the server returned HTTP 204 No Content for an empty tile. */
  readonly empty: boolean;
}
