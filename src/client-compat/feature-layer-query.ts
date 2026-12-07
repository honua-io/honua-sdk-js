import { HonuaCapabilityNotSupportedError } from "../core/errors.js";
import { detectGeometryType } from "../core/spatial-filter.js";
import type {
  GeoServicesSpatialRel,
  HonuaExtent,
  HonuaFeature,
  QueryFeaturesRequest,
  QueryMethod,
} from "../core/types.js";

/** Feature layer query options in both the Esri `Query` spelling and the Honua request spelling. */
export interface FeatureLayerQueryOptions {
  where?: string;
  outFields?: string | string[];
  returnGeometry?: boolean;
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
  /** Abort the in-flight query when the owning view or workflow is disposed. */
  signal?: AbortSignal;
  objectIds?: readonly number[] | string;
  orderByFields?: string | readonly string[];
  geometry?: unknown;
  geometryType?: string;
  spatialRelationship?: string;
  /** Honua spelling of {@link spatialRelationship}. */
  spatialRel?: string;
  distance?: number;
  units?: string;
  outSpatialReference?: unknown;
  /** Honua spelling of {@link outSpatialReference}. */
  outSr?: unknown;
  num?: number;
  /** Honua spelling of {@link num}. */
  resultRecordCount?: number;
  start?: number;
  /** Honua spelling of {@link start}. */
  resultOffset?: number;
  /** `{ start, end }` with Date, epoch milliseconds or null (open-ended) bounds. */
  timeExtent?: unknown;
  groupByFieldsForStatistics?: string | readonly string[];
  outStatistics?: string | readonly unknown[];
  returnZ?: boolean;
  returnM?: boolean;
  returnDistinctValues?: boolean;
  returnCentroid?: boolean;
}

export type FeatureLayerQueryRequest = Omit<QueryFeaturesRequest, "serviceId" | "layerId">;

const MAPPED_OPTIONS = new Set<string>([
  "where",
  "outFields",
  "returnGeometry",
  "method",
  "extraParams",
  "signal",
  "objectIds",
  "orderByFields",
  "geometry",
  "geometryType",
  "spatialRelationship",
  "spatialRel",
  "distance",
  "units",
  "outSpatialReference",
  "outSr",
  "num",
  "resultRecordCount",
  "start",
  "resultOffset",
  "timeExtent",
  "groupByFieldsForStatistics",
  "outStatistics",
  "returnZ",
  "returnM",
  "returnDistinctValues",
  "returnCentroid",
]);

const SPATIAL_RELATIONSHIPS: Record<string, GeoServicesSpatialRel> = {
  intersects: "esriSpatialRelIntersects",
  contains: "esriSpatialRelContains",
  crosses: "esriSpatialRelCrosses",
  "envelope-intersects": "esriSpatialRelEnvelopeIntersects",
  "index-intersects": "esriSpatialRelIndexIntersects",
  overlaps: "esriSpatialRelOverlaps",
  touches: "esriSpatialRelTouches",
  within: "esriSpatialRelWithin",
};

const QUERY_PROTOCOL = "client-compat-feature-layer-query";

/**
 * Map a feature layer query (plain options or a `Query` instance) onto the core
 * request. A property the request cannot carry is refused, never dropped.
 */
export function toFeatureLayerQueryRequest(query: FeatureLayerQueryOptions, layerId: string): FeatureLayerQueryRequest {
  const options = queryOptionsRecord(query);
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined && !MAPPED_OPTIONS.has(key)) {
      throw new HonuaCapabilityNotSupportedError(key, QUERY_PROTOCOL, layerId);
    }
  }
  const request: FeatureLayerQueryRequest = {
    where: options.where,
    outFields: options.outFields,
    returnGeometry: options.returnGeometry,
    method: options.method,
    signal: options.signal,
    extraParams: withQueryTime(options.extraParams, options.timeExtent, layerId),
    objectIds: Array.isArray(options.objectIds) ? [...options.objectIds] : (options.objectIds as string | undefined),
    orderByFields: joinFieldList(options.orderByFields),
    ...spatialFilter(options, layerId),
    outSr: (options.outSpatialReference ?? options.outSr) as FeatureLayerQueryRequest["outSr"],
    resultRecordCount: options.num ?? options.resultRecordCount,
    resultOffset: options.start ?? options.resultOffset,
    groupByFieldsForStatistics: joinFieldList(options.groupByFieldsForStatistics),
    outStatistics: options.outStatistics as FeatureLayerQueryRequest["outStatistics"],
    distance: options.distance,
    units: options.units,
    returnZ: options.returnZ,
    returnM: options.returnM,
    returnDistinctValues: options.returnDistinctValues,
    returnCentroid: options.returnCentroid,
  };
  return withoutUndefined(request);
}

/** Plain options for a query given as options or as a `Query` instance, whose own fields include lifecycle state. */
export function queryOptionsRecord<T extends FeatureLayerQueryOptions>(query: T): T {
  const serializable = query as { toJSON?: () => unknown };
  return typeof serializable.toJSON === "function" ? (serializable.toJSON() as T) : query;
}

function joinFieldList(fields: string | readonly string[] | undefined): string | undefined {
  if (fields === undefined) return undefined;
  return typeof fields === "string" ? fields : fields.join(",");
}

function spatialFilter(options: FeatureLayerQueryOptions, layerId: string): Partial<FeatureLayerQueryRequest> {
  if (options.geometry === undefined || options.geometry === null) return {};
  const geometry = plainGeometry(options.geometry);
  return {
    geometry,
    geometryType: options.geometryType ?? detectGeometryType(geometry),
    spatialRel: spatialRelationship(options.spatialRelationship ?? options.spatialRel, layerId),
  };
}

function plainGeometry(geometry: unknown): Record<string, unknown> {
  return JSON.parse(JSON.stringify(geometry)) as Record<string, unknown>;
}

function spatialRelationship(relationship: string | undefined, layerId: string): GeoServicesSpatialRel | undefined {
  if (relationship === undefined || relationship.startsWith("esriSpatialRel")) return relationship;
  const mapped = SPATIAL_RELATIONSHIPS[relationship];
  if (!mapped)
    throw new HonuaCapabilityNotSupportedError(`spatialRelationship ${relationship}`, QUERY_PROTOCOL, layerId);
  return mapped;
}

function withQueryTime(
  extraParams: FeatureLayerQueryOptions["extraParams"],
  timeExtent: FeatureLayerQueryOptions["timeExtent"],
  layerId: string,
): FeatureLayerQueryOptions["extraParams"] {
  if (timeExtent === undefined || timeExtent === null || (extraParams && "time" in extraParams)) return extraParams;
  if (typeof timeExtent !== "object") throw new HonuaCapabilityNotSupportedError("timeExtent", QUERY_PROTOCOL, layerId);
  const { start, end } = timeExtent as { start?: unknown; end?: unknown };
  const time = `${timeInstant(start, layerId)},${timeInstant(end, layerId)}`;
  return { ...(extraParams ?? {}), time };
}

function timeInstant(instant: unknown, layerId: string): string {
  if (instant === undefined || instant === null) return "null";
  const milliseconds = instant instanceof Date ? instant.getTime() : instant;
  if (typeof milliseconds !== "number" || !Number.isFinite(milliseconds))
    throw new HonuaCapabilityNotSupportedError("timeExtent", QUERY_PROTOCOL, layerId);
  return String(milliseconds);
}

function withoutUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, member]) => member !== undefined)) as T;
}

export function memoryExtent(
  features: readonly HonuaFeature[],
  layerId: string,
): { extent: HonuaExtent | null; count: number } {
  let extent: HonuaExtent | null = null;
  for (const { geometry } of features) {
    if (!geometry) continue;
    const spatialReference = geometry.spatialReference as HonuaExtent["spatialReference"];
    for (const position of memoryGeometryCoordinates(geometry as Record<string, unknown>, layerId)) {
      extent = extentIncluding(extent, position, spatialReference);
    }
  }
  return { extent, count: features.length };
}

function extentIncluding(
  extent: HonuaExtent | null,
  [x, y]: number[],
  spatialReference: HonuaExtent["spatialReference"],
): HonuaExtent {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError("Invalid in-memory coordinates");
  const px = x as number;
  const py = y as number;
  if (!extent) return { xmin: px, ymin: py, xmax: px, ymax: py, spatialReference };
  return {
    ...extent,
    xmin: Math.min(extent.xmin, px),
    ymin: Math.min(extent.ymin, py),
    xmax: Math.max(extent.xmax, px),
    ymax: Math.max(extent.ymax, py),
  };
}

function memoryGeometryCoordinates(geometry: Record<string, unknown>, layerId: string): number[][] {
  if (typeof geometry.x === "number") return [[geometry.x, geometry.y as number]];
  if (typeof geometry.xmin === "number") {
    return [
      [geometry.xmin, geometry.ymin as number],
      [geometry.xmax as number, geometry.ymax as number],
    ];
  }
  if (Array.isArray(geometry.points)) return geometry.points;
  if (Array.isArray(geometry.paths)) return geometry.paths.flat();
  if (Array.isArray(geometry.rings)) return geometry.rings.flat();
  throw new HonuaCapabilityNotSupportedError("geometry extent", "in-memory", layerId);
}
