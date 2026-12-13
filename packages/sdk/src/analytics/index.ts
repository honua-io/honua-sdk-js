import type { BBox, FeatureCollection, Geometry } from "geojson";
import { HonuaHttpError, HonuaValidationError } from "../errors.js";
import { compileFilter } from "../filter.js";
import { CLIENT_TRANSPORTS, type HttpTransport, createHttpTransport } from "../http.js";
import type { FilterExpr, HonuaClient, HonuaOptions } from "../types.js";

export type AnalyticsStatType = "count" | "sum" | "min" | "max" | "avg" | "stddev" | "var";
export type DistanceUnit = "meters" | "kilometers" | "feet" | "miles";
export type SpatialJoinPredicate = "intersects" | "contains" | "within" | "dwithin";
export type ClusterAlgorithm = "dbscan" | "kmeans";
export type AggregateGridMode = "hex" | "square" | "h3";

export interface AnalyticsStatistic {
  readonly statisticType: AnalyticsStatType | string;
  readonly onStatisticField: string;
  readonly outStatisticFieldName: string;
}

export interface SpatialAnalyticsMetadata {
  readonly operation: string;
  readonly inputTruncated: boolean;
  readonly resultTruncated: boolean;
  readonly maxInputFeatures: number;
  readonly maxOutputRows?: number | null;
}

export interface SpatialAnalyticsResult<P extends Record<string, unknown> = Record<string, unknown>>
  extends FeatureCollection<Geometry, P> {
  readonly numberReturned: number;
  readonly metadata?: SpatialAnalyticsMetadata;
}

export interface AnalyticsFilterOptions {
  readonly where?: string;
  readonly filter?: FilterExpr;
  readonly geometry?: Geometry | BBox;
  readonly spatialRel?: string;
  readonly time?: string | readonly [string | Date, string | Date];
  readonly signal?: AbortSignal;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface ClusterCollectionOptions extends AnalyticsFilterOptions {
  readonly algorithm?: ClusterAlgorithm;
  /** DBSCAN search radius in meters (required when `algorithm` is `"dbscan"`). */
  readonly eps?: number;
  /** DBSCAN minimum features per cluster (required when `algorithm` is `"dbscan"`). */
  readonly minPoints?: number;
  /** K-Means partition count (required when `algorithm` is `"kmeans"`). */
  readonly k?: number;
  readonly distanceUnit?: DistanceUnit;
  readonly returnHullPerCluster?: boolean;
  readonly outStatistics?: readonly AnalyticsStatistic[];
}

export interface SpatialJoinOptions extends AnalyticsFilterOptions {
  readonly joinLayerId: number | string;
  readonly predicate?: SpatialJoinPredicate;
  /** Distance in meters (required when `predicate` is `"dwithin"`). */
  readonly distance?: number;
  readonly carryFields?: readonly string[] | string;
  readonly outStatistics?: readonly AnalyticsStatistic[];
}

export interface BufferCollectionOptions extends AnalyticsFilterOptions {
  readonly distance: number;
  readonly unit?: DistanceUnit;
  readonly dissolve?: boolean;
  readonly groupByFields?: readonly string[] | string;
  readonly outStatistics?: readonly AnalyticsStatistic[];
}

export interface AggregateCollectionOptions extends AnalyticsFilterOptions {
  /** Spatial binning mode (`"hex"`, `"square"`, or `"h3"`). Defaults to `"hex"`. */
  readonly mode?: AggregateGridMode;
  /** Cell size in meters (required for `"hex"` / `"square"` grids; optional when `resolution` is given for `"h3"`). */
  readonly cellSize?: number;
  /** Optional H3 resolution (`0–11`) when aggregating into hexagonal grids. */
  readonly resolution?: number;
  readonly weightField?: string;
  readonly groupByFields?: readonly string[] | string;
  readonly outStatistics?: readonly AnalyticsStatistic[];
}

export interface AnalyticsRequestClient {
  readonly baseUrl?: string;
  readonly url?: string;
  request?(path: string, init?: RequestInit): Promise<Response>;
  readonly fetch?: typeof globalThis.fetch;
  readonly headers?: Readonly<Record<string, string>>;
}

export type AnalyticsClientInput = HonuaClient | HonuaOptions | AnalyticsRequestClient;

// Approximate average H3 cell edge length in meters (resolutions 0..11) for H3->density cellSize fallback.
const H3_EDGE_METERS = [1_107_712, 418_676, 158_245, 59_811, 22_606, 8_544, 3_229, 1_221, 461, 174, 66, 25] as const;

function assertCollectionId(collectionId: string): string {
  const trimmed = collectionId.trim();
  if (!trimmed) throw new HonuaValidationError("collectionId must be a non-empty string");
  return encodeURIComponent(trimmed);
}

function serializeCsvFieldList(fields: readonly string[] | string | undefined): string | undefined {
  if (fields === undefined) return undefined;
  if (typeof fields === "string") return fields.trim() || undefined;
  const cleaned = fields.map((f) => f.trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned.join(",") : undefined;
}

function serializeTime(time: AnalyticsFilterOptions["time"]): string | undefined {
  if (!time) return undefined;
  if (typeof time === "string") return time;
  const fmt = (v: string | Date) => (v instanceof Date ? v.toISOString() : v);
  return `${fmt(time[0])}/${fmt(time[1])}`;
}

function buildFilterPayload(options: AnalyticsFilterOptions): Record<string, unknown> {
  const payload: Record<string, unknown> = {};
  const compiledWhere = options.filter ? compileFilter(options.filter, "sql") : undefined;
  const where =
    options.where && compiledWhere ? `(${options.where}) AND (${compiledWhere})` : (options.where ?? compiledWhere);
  if (where) payload.where = where;
  if (options.geometry) payload.geometry = options.geometry;
  if (options.spatialRel) payload.spatialRel = options.spatialRel;
  const time = serializeTime(options.time);
  if (time) payload.time = time;
  return payload;
}

async function postAnalytics<P extends Record<string, unknown>>(
  client: AnalyticsClientInput,
  path: string,
  payload: Record<string, unknown>,
  options: AnalyticsFilterOptions,
): Promise<SpatialAnalyticsResult<P>> {
  const headers: Record<string, string> = {
    Accept: "application/geo+json, application/json",
    "Content-Type": "application/json",
    ...options.headers,
  };
  const body = JSON.stringify(payload);

  const custom = client as AnalyticsRequestClient;
  if (typeof custom.request === "function") {
    const base = (custom.baseUrl ?? custom.url ?? "").replace(/\/+$/, "");
    const targetUrl = base ? `${base}${path}` : path;
    const response = await custom.request(targetUrl, {
      method: "POST",
      headers: { ...custom.headers, ...headers },
      body,
      signal: options.signal,
    });
    if (!response.ok) {
      throw new HonuaHttpError(response.status, response.statusText || `HTTP ${response.status}`, {
        url: targetUrl,
        method: "POST",
      });
    }
    return (await response.json()) as SpatialAnalyticsResult<P>;
  }

  const transport: HttpTransport =
    CLIENT_TRANSPORTS.get(client as object) ?? createHttpTransport(client as HonuaOptions);
  return transport.json<SpatialAnalyticsResult<P>>(path, {
    method: "POST",
    headers,
    body,
    signal: options.signal,
  });
}

/**
 * Run server-side DBSCAN or K-Means clustering on an OGC API Features collection
 * (`POST /ogc/features/collections/{collectionId}/clusters`).
 */
export async function clusterCollection<P extends Record<string, unknown> = Record<string, unknown>>(
  client: AnalyticsClientInput,
  collectionId: string,
  options: ClusterCollectionOptions,
): Promise<SpatialAnalyticsResult<P>> {
  const id = assertCollectionId(collectionId);
  const algorithm = options.algorithm ?? "dbscan";
  if (algorithm === "dbscan") {
    if (options.eps === undefined || !Number.isFinite(options.eps) || options.eps <= 0) {
      throw new HonuaValidationError("clusterCollection (dbscan) requires a positive numeric eps (meters)");
    }
    if (options.minPoints === undefined || !Number.isInteger(options.minPoints) || options.minPoints < 2) {
      throw new HonuaValidationError("clusterCollection (dbscan) requires an integer minPoints >= 2");
    }
  } else if (options.k === undefined || !Number.isInteger(options.k) || options.k < 2) {
    throw new HonuaValidationError("clusterCollection (kmeans) requires an integer k >= 2");
  }

  const payload: Record<string, unknown> = {
    ...buildFilterPayload(options),
    algorithm,
    ...(options.eps !== undefined ? { eps: options.eps } : {}),
    ...(options.minPoints !== undefined ? { minPoints: options.minPoints } : {}),
    ...(options.k !== undefined ? { k: options.k } : {}),
    ...(options.distanceUnit ? { distanceUnit: options.distanceUnit } : {}),
    ...(options.returnHullPerCluster !== undefined ? { returnHullPerCluster: options.returnHullPerCluster } : {}),
    ...(options.outStatistics?.length ? { outStatistics: options.outStatistics } : {}),
  };

  return postAnalytics<P>(client, `/ogc/features/collections/${id}/clusters`, payload, options);
}

/**
 * Run a server-side spatial join enriching target collection features with attributes and statistics from a join layer
 * (`POST /ogc/features/collections/{collectionId}/spatial-join`).
 */
export async function spatialJoin<P extends Record<string, unknown> = Record<string, unknown>>(
  client: AnalyticsClientInput,
  collectionId: string,
  options: SpatialJoinOptions,
): Promise<SpatialAnalyticsResult<P>> {
  const id = assertCollectionId(collectionId);
  const predicate = options.predicate ?? "intersects";
  if (
    predicate === "dwithin" &&
    (options.distance === undefined || !Number.isFinite(options.distance) || options.distance <= 0)
  ) {
    throw new HonuaValidationError(
      "spatialJoin with predicate 'dwithin' requires a positive numeric distance (meters)",
    );
  }

  const carryFields = serializeCsvFieldList(options.carryFields);
  const payload: Record<string, unknown> = {
    ...buildFilterPayload(options),
    joinLayerId: options.joinLayerId,
    predicate,
    ...(options.distance !== undefined ? { distance: options.distance } : {}),
    ...(carryFields ? { carryFields } : {}),
    ...(options.outStatistics?.length ? { outStatistics: options.outStatistics } : {}),
  };

  return postAnalytics<P>(client, `/ogc/features/collections/${id}/spatial-join`, payload, options);
}

/**
 * Buffer collection features by a fixed distance and optionally dissolve by group fields
 * (`POST /ogc/features/collections/{collectionId}/buffer-aggregate`).
 */
export async function bufferCollection<P extends Record<string, unknown> = Record<string, unknown>>(
  client: AnalyticsClientInput,
  collectionId: string,
  options: BufferCollectionOptions,
): Promise<SpatialAnalyticsResult<P>> {
  const id = assertCollectionId(collectionId);
  if (!Number.isFinite(options.distance) || options.distance < 0) {
    throw new HonuaValidationError("bufferCollection requires a non-negative numeric distance");
  }

  const groupByFields = serializeCsvFieldList(options.groupByFields);
  const payload: Record<string, unknown> = {
    ...buildFilterPayload(options),
    distance: options.distance,
    unit: options.unit ?? "meters",
    ...(options.dissolve !== undefined ? { dissolve: options.dissolve } : {}),
    ...(groupByFields ? { groupByFields } : {}),
    ...(options.outStatistics?.length ? { outStatistics: options.outStatistics } : {}),
  };

  return postAnalytics<P>(client, `/ogc/features/collections/${id}/buffer-aggregate`, payload, options);
}

/**
 * Aggregate collection features into hex, square, or H3 density grids (with optional weights, grouping, and statistics)
 * (`POST /ogc/features/collections/{collectionId}/density`).
 */
export async function aggregateCollection<P extends Record<string, unknown> = Record<string, unknown>>(
  client: AnalyticsClientInput,
  collectionId: string,
  options: AggregateCollectionOptions,
): Promise<SpatialAnalyticsResult<P>> {
  const id = assertCollectionId(collectionId);
  const requestedMode = options.mode ?? "hex";
  const resolvedCellSize =
    options.cellSize ??
    (options.resolution !== undefined
      ? H3_EDGE_METERS[Math.max(0, Math.min(H3_EDGE_METERS.length - 1, Math.round(options.resolution)))]
      : undefined);

  if (resolvedCellSize === undefined || !Number.isFinite(resolvedCellSize) || resolvedCellSize <= 0) {
    throw new HonuaValidationError("aggregateCollection requires a positive cellSize (meters) or H3 resolution");
  }

  const groupByFields = serializeCsvFieldList(options.groupByFields);
  const payload: Record<string, unknown> = {
    ...buildFilterPayload(options),
    mode: requestedMode === "h3" ? "hex" : requestedMode,
    cellSize: resolvedCellSize,
    ...(options.resolution !== undefined ? { resolution: options.resolution } : {}),
    ...(options.weightField ? { weightField: options.weightField } : {}),
    ...(groupByFields ? { groupByFields } : {}),
    ...(options.outStatistics?.length ? { outStatistics: options.outStatistics } : {}),
  };

  return postAnalytics<P>(client, `/ogc/features/collections/${id}/density`, payload, options);
}
