/** Shapes and errors shared by the session-data readers. */

import { HonuaSdkError } from "../core/error-envelope.js";

export const BYTES_PER_KIB = 1024;
export const BYTES_PER_MIB = BYTES_PER_KIB * BYTES_PER_KIB;
const DEFAULT_MAX_MEBIBYTES = 50;

/** Formats a session layer can be read from. */
export type HonuaSessionDataFormat = "geojson" | "csv" | "geoparquet" | "pmtiles";

export interface HonuaSessionDataLimits {
  /** Largest file or download read, in bytes. @default 52428800 (50 MiB) */
  readonly maxBytes?: number;
  /** Most features a layer may hold. @default 50000 */
  readonly maxFeatures?: number;
}

export const DEFAULT_SESSION_DATA_LIMITS: Required<HonuaSessionDataLimits> = Object.freeze({
  maxBytes: DEFAULT_MAX_MEBIBYTES * BYTES_PER_MIB,
  maxFeatures: 50_000,
});

export type HonuaSessionDataErrorCode =
  | "unsupported-format"
  | "too-large"
  | "too-many-features"
  | "invalid-content"
  | "invalid-url"
  | "unreachable"
  | "reader-missing"
  | "map-unavailable";

export class HonuaSessionDataError extends HonuaSdkError {
  public constructor(
    public readonly reason: HonuaSessionDataErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super("app.session-data", message, { ...options, context: { reason: reason } });
    this.name = "HonuaSessionDataError";
  }
}

export interface HonuaSessionFeature {
  readonly type: "Feature";
  readonly geometry: { readonly type: string; readonly coordinates?: unknown; readonly geometries?: unknown } | null;
  readonly properties: Readonly<Record<string, unknown>>;
}

export interface HonuaSessionFeatureCollection {
  readonly type: "FeatureCollection";
  readonly features: readonly HonuaSessionFeature[];
}

/** A layer read from the user's data: features drawn from GeoJSON, or a PMTiles archive drawn as tiles. */
export type HonuaSessionData =
  | {
      readonly kind: "features";
      readonly format: "geojson" | "csv" | "geoparquet";
      readonly name: string;
      readonly data: HonuaSessionFeatureCollection;
      /** CSV rows left out because their coordinates were missing or out of range. */
      readonly skippedRows?: number;
    }
  | {
      readonly kind: "tiles";
      readonly format: "pmtiles";
      readonly name: string;
      /** MapLibre source URL, `pmtiles://…`. */
      readonly url: string;
      /** Releases the object URL of a local archive. */
      readonly release?: () => void;
    };

/** Reads GeoParquet into features; `createGeoparquetSessionReader()` in `@honua/sdk-js/geoparquet` provides one. */
export interface HonuaGeoparquetSessionReader {
  read(input: {
    readonly name: string;
    readonly bytes?: Uint8Array;
    readonly url?: string;
    /** Return at most this many features. */
    readonly limit: number;
    readonly signal?: AbortSignal;
  }): Promise<HonuaSessionFeatureCollection>;
}

export interface ReadSessionDataOptions {
  readonly limits?: HonuaSessionDataLimits;
  readonly geoparquet?: HonuaGeoparquetSessionReader;
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
}

/** A dropped or chosen file. A browser `File` satisfies it. */
export interface HonuaSessionFile {
  readonly name: string;
  readonly size: number;
  readonly type?: string;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** The data is not what its name says it is. */
export function invalidContent(message: string, options?: ErrorOptions): HonuaSessionDataError {
  return new HonuaSessionDataError("invalid-content", message, options);
}

/** More features than the configured limit; `unit` names what was counted ("features", "rows"). */
export function tooManyFeatures(name: string, maxFeatures: number, unit: string): HonuaSessionDataError {
  return new HonuaSessionDataError(
    "too-many-features",
    `"${name}" has more than ${maxFeatures.toLocaleString("en-US")} ${unit}.`,
  );
}
