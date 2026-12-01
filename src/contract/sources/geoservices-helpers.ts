import { HonuaCapabilityNotSupportedError } from "../../core/errors.js";
import type { SpatialFilter } from "../../core/spatial-filter.js";
import type {
  GeoServicesGeometryType,
  GeoServicesSpatialRel,
  HonuaQueryResponse,
  HonuaRelatedRecordGroup,
  HonuaRelatedRecordsResponse,
  HonuaTypedQueryResponse,
  QueryMethod,
  QueryRelatedRecordsRequest,
} from "../../core/types.js";
import { resolvePrimaryGeometryLayout } from "../discovery.js";
import type {
  Capability,
  PaginationSpec,
  Query,
  RelatedGroup,
  RelatedQuery,
  RelatedResult,
  Result,
  SourceDescriptor,
} from "../types.js";
import { compileGeoServicesQueryFilter, queryFilterContext } from "./query-helpers.js";
import { toTypedFeature } from "./shared.js";

export interface FeatureLayerRequest {
  where?: string;
  objectIds?: number[] | string;
  outFields?: string | string[];
  returnGeometry?: boolean;
  returnZ?: boolean;
  returnM?: boolean;
  outSr?: string | number;
  orderByFields?: string;
  geometry?: Record<string, unknown>;
  geometryType?: GeoServicesGeometryType;
  spatialRel?: GeoServicesSpatialRel;
  resultOffset?: number;
  resultRecordCount?: number;
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
  method?: QueryMethod;
}

function requireLayerLocator(
  descriptor: SourceDescriptor,
  protocolLabel: string,
): { serviceId: string; layerId: number } {
  const { serviceId, layerId } = descriptor.locator;
  if (typeof serviceId !== "string" || typeof layerId !== "number") {
    throw new Error(
      `createDataset: source "${descriptor.id}" (${protocolLabel}) requires locator.serviceId and locator.layerId`,
    );
  }
  return { serviceId, layerId };
}

export function requireFeatureServiceLocator(descriptor: SourceDescriptor): { serviceId: string; layerId: number } {
  return requireLayerLocator(descriptor, "geoservices-feature-service");
}

export function requireMapServiceLocator(descriptor: SourceDescriptor): { serviceId: string; layerId: number } {
  return requireLayerLocator(descriptor, "geoservices-map-service");
}

export function requireImageServiceLocator(descriptor: SourceDescriptor): { serviceId: string } {
  const { serviceId } = descriptor.locator;
  if (typeof serviceId !== "string") {
    throw new Error(`createDataset: source "${descriptor.id}" (geoservices-image-service) requires locator.serviceId`);
  }
  return { serviceId };
}

export function requireGPServiceLocator(
  descriptor: SourceDescriptor,
  caps: ReadonlySet<Capability>,
): { serviceId: string; taskName: string | undefined } {
  const { serviceId, taskName } = descriptor.locator;
  if (typeof serviceId !== "string") {
    throw new Error(`createDataset: source "${descriptor.id}" (geoservices-gp-service) requires locator.serviceId`);
  }
  if (caps.has("geoprocess") && (typeof taskName !== "string" || taskName.length === 0)) {
    throw new Error(
      `createDataset: source "${descriptor.id}" (geoservices-gp-service) advertises "geoprocess" but locator.taskName is missing; GP lifecycle routes require /GPServer/<taskName>/...`,
    );
  }
  return { serviceId, taskName };
}

export function geoServicesCoordinateFlags<T>(
  descriptor: SourceDescriptor,
  request: Query<T> | undefined,
): { returnZ?: boolean; returnM?: boolean } {
  if (request?.includeGeometry === false) return {};
  const layout = resolvePrimaryGeometryLayout(descriptor);
  if (layout === "xyz") return { returnZ: true };
  if (layout === "xym") return { returnM: true };
  if (layout === "xyzm") return { returnZ: true, returnM: true };
  return {};
}

function buildWhereClause(requestWhere: string | undefined, compiledWhere: string | undefined): string | undefined {
  const parts: string[] = [];
  if (requestWhere !== undefined && requestWhere !== "") parts.push(requestWhere);
  if (compiledWhere !== undefined) parts.push(compiledWhere);
  if (parts.length > 0) {
    return parts.length === 1 ? parts[0] : parts.map((part) => `(${part})`).join(" AND ");
  }
  return requestWhere;
}

function buildSpatialParams<T>(
  request: Query<T>,
  compiledSpatial: SpatialFilter | undefined,
  descriptor: SourceDescriptor,
): Pick<FeatureLayerRequest, "geometry" | "geometryType" | "spatialRel"> {
  if (request.spatialFilter && compiledSpatial) {
    throw new HonuaCapabilityNotSupportedError("filter.spatial.multiple", descriptor.protocol, descriptor.id);
  }
  const spatialFilter = request.spatialFilter ?? compiledSpatial;
  if (!spatialFilter) return {};
  return {
    geometry: spatialFilter.geometry,
    geometryType: spatialFilter.geometryType,
    ...(spatialFilter.spatialRel ? { spatialRel: spatialFilter.spatialRel } : {}),
  };
}

export function toFeatureLayerRequest<T>(
  request: Query<T> | undefined,
  descriptor: SourceDescriptor,
): FeatureLayerRequest {
  const coordFlags = geoServicesCoordinateFlags(descriptor, request);
  if (!request) return coordFlags;
  const compiled = compileGeoServicesQueryFilter(request, queryFilterContext(descriptor));
  const where = buildWhereClause(request.where, compiled.where);
  const orderByFields =
    request.orderBy && request.orderBy.length > 0
      ? request.orderBy.map((s) => `${s.field}${s.direction === "desc" ? " DESC" : ""}`).join(",")
      : undefined;
  return {
    ...coordFlags,
    ...(where !== undefined ? { where } : {}),
    ...(request.ids && request.ids.length > 0 ? { objectIds: request.ids.map(String).join(",") } : {}),
    ...(request.fields && request.fields.length > 0 ? { outFields: [...request.fields] } : {}),
    ...(request.includeGeometry !== undefined ? { returnGeometry: request.includeGeometry } : {}),
    ...(request.crs !== undefined ? { outSr: request.crs } : {}),
    ...(orderByFields !== undefined ? { orderByFields } : {}),
    ...buildSpatialParams(request, compiled.spatialFilter, descriptor),
    ...(compiled.time !== undefined ? { extraParams: { time: compiled.time } } : {}),
    ...(request.pagination?.offset !== undefined ? { resultOffset: request.pagination.offset } : {}),
    ...(request.pagination?.limit !== undefined ? { resultRecordCount: request.pagination.limit } : {}),
    ...(request.signal ? { signal: request.signal } : {}),
  };
}

export function toExtentOnlyRequest(params: FeatureLayerRequest): FeatureLayerRequest & { returnGeometry: false } {
  const {
    resultOffset: _offset,
    resultRecordCount: _count,
    outFields: _outFields,
    returnZ: _returnZ,
    returnM: _returnM,
    ...rest
  } = params;
  void _offset;
  void _returnZ;
  void _returnM;
  void _count;
  void _outFields;
  return {
    ...rest,
    returnGeometry: false,
    extraParams: {
      ...(rest.extraParams ?? {}),
      returnExtentOnly: true,
      returnCountOnly: true,
    },
  };
}

export function toGrpcExtentOnlyRequest(params: FeatureLayerRequest): FeatureLayerRequest & { returnGeometry: false } {
  const request = toExtentOnlyRequest(params);
  const { returnCountOnly: _count, ...extraParams } = request.extraParams ?? {};
  void _count;
  return { ...request, extraParams };
}

export function featureLayerResultFromTyped<T>(response: HonuaTypedQueryResponse<T>): Result<T> {
  return {
    features: response.features ?? [],
    exceededTransferLimit: response.exceededTransferLimit ?? false,
    fields: response.fields,
  };
}

export function featureLayerResultFromUntyped<T>(response: HonuaQueryResponse): Result<T> {
  const features = (response.features ?? []).map(toTypedFeature<T>);
  return {
    features,
    exceededTransferLimit: response.exceededTransferLimit ?? false,
    fields: response.fields,
  };
}

export type RelatedRecordsLayerRequest = Pick<
  QueryRelatedRecordsRequest,
  | "relationshipId"
  | "objectIds"
  | "where"
  | "outFields"
  | "returnGeometry"
  | "resultOffset"
  | "resultRecordCount"
  | "signal"
>;

export function toRelatedRecordsRequest(request: RelatedQuery): RelatedRecordsLayerRequest {
  const out: RelatedRecordsLayerRequest = { relationshipId: request.relationshipId };
  if (request.sourceIds.length > 0) {
    const numeric = request.sourceIds.map(Number);
    out.objectIds = numeric.every(Number.isSafeInteger) ? numeric : request.sourceIds.map(String).join(",");
  }
  if (request.where !== undefined) out.where = request.where;
  if (request.outFields && request.outFields.length > 0) out.outFields = [...request.outFields];
  if (request.returnGeometry !== undefined) out.returnGeometry = request.returnGeometry;
  if (request.pagination) Object.assign(out, relatedWindow(request.pagination));
  if (request.signal) out.signal = request.signal;
  return out;
}

/** A related-record window is always bounded: an offset without a limit would read every row after it. */
export function relatedWindow(pagination: PaginationSpec): { resultOffset: number; resultRecordCount: number } {
  const offset = pagination.offset ?? 0;
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new RangeError(`Related-record pagination.offset must be a non-negative integer, not ${offset}.`);
  }
  const limit = pagination.limit;
  if (limit === undefined || !Number.isSafeInteger(limit) || limit < 1) {
    throw new RangeError(`Related-record pagination.limit must be a positive integer, not ${limit}.`);
  }
  return { resultOffset: offset, resultRecordCount: limit };
}

export function canonicalRelatedResult<R>(
  response: HonuaRelatedRecordsResponse,
  request: RelatedQuery,
  descriptor: SourceDescriptor,
): RelatedResult<R> {
  const groups: RelatedGroup<R>[] = (response.relatedRecordGroups ?? []).map((g: HonuaRelatedRecordGroup) => ({
    sourceId: g.objectId,
    features: (g.relatedRecords ?? []).map((f) => ({
      attributes: f.attributes as R,
      geometry: f.geometry ?? null,
    })),
  }));
  const limit = request.pagination?.limit;
  const returned = groups.reduce((sum, group) => sum + group.features.length, 0);
  if (limit !== undefined && returned > limit) {
    throw new HonuaCapabilityNotSupportedError("queryRelated.pagination", descriptor.protocol, descriptor.id);
  }
  return {
    groups,
    ...(response.fields ? { fields: response.fields } : {}),
    ...(response.exceededTransferLimit !== undefined ? { exceededTransferLimit: response.exceededTransferLimit } : {}),
  };
}
