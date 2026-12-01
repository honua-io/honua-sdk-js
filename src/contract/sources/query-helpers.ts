import { geometryToWkt } from "../../core/odata.js";
import type { SpatialFilter } from "../../core/spatial-filter.js";
import type { HonuaExtent } from "../../core/types.js";
import {
  type QueryFilterContext,
  andQueryFilters,
  compileQueryFilterToCql2Text,
  compileQueryFilterToSql92,
  compileTemporalFilterToGeoServicesTime,
  compileTemporalFilterToOgcDatetime,
  queryFilterConstraints,
  temporalFilterToExpression,
} from "../query-filter.js";
import type { Query, SourceDescriptor } from "../types.js";

export function withUnboundedMaxPages<R extends object>(params: R): R & { maxPages: number } {
  return { ...params, maxPages: Number.MAX_SAFE_INTEGER };
}

export function withPagingBounds<R extends object>(
  params: R,
  limit: number | undefined,
): R & { pageSize?: number; maxPages: number } {
  if (typeof limit !== "number" || limit < 0) return { ...params, maxPages: Number.MAX_SAFE_INTEGER };
  const pageSize = Math.max(1, Math.min(Math.max(limit, 1), 2000));
  return { ...params, pageSize, maxPages: Math.max(1, Math.ceil((limit + 1) / pageSize)) };
}

export function withRowBudget<R extends object>(
  params: R,
  limit: number | undefined,
): R & { pageSize?: number; maxPages: number; maxRecords?: number } {
  const bounded = withPagingBounds(params, limit);
  return typeof limit === "number" && limit >= 0
    ? { ...bounded, maxPages: Number.MAX_SAFE_INTEGER, maxRecords: limit + 1 }
    : bounded;
}

export function withStreamPageSize<R extends object>(
  params: R,
  limit: number | undefined,
): R & { pageSize?: number; maxPages: number } {
  const base = { ...params, maxPages: Number.MAX_SAFE_INTEGER };
  if (typeof limit !== "number" || !Number.isFinite(limit) || limit < 1) return base;
  return { ...base, pageSize: Math.max(1, Math.trunc(limit)) };
}

export function applyQueryAllLimit<F>(
  features: readonly F[],
  limit: number | undefined,
): { features: readonly F[]; exceededTransferLimit: boolean } {
  if (typeof limit !== "number" || limit < 0 || features.length <= limit) {
    return { features, exceededTransferLimit: false };
  }
  return { features: features.slice(0, limit), exceededTransferLimit: true };
}

export function hasExtentFilter<T>(request?: Query<T>): boolean {
  if (!request) return false;
  return Boolean(
    (request.where !== undefined && request.where !== "") ||
      (request.ids !== undefined && request.ids.length > 0) ||
      request.spatialFilter ||
      request.filter !== undefined ||
      request.temporalFilter !== undefined,
  );
}

export function visitCoordinates(coords: unknown, visit: (x: number, y: number) => void): void {
  if (!Array.isArray(coords)) return;
  if (coords.length >= 2 && typeof coords[0] === "number" && typeof coords[1] === "number") {
    visit(coords[0], coords[1]);
    return;
  }
  for (const inner of coords) visitCoordinates(inner, visit);
}

export function visitGeometryCoords(geometry: unknown, visit: (x: number, y: number) => void): void {
  if (typeof geometry !== "object" || geometry === null) return;
  const geom = geometry as { coordinates?: unknown; geometries?: unknown };
  if (Array.isArray(geom.geometries)) {
    for (const inner of geom.geometries) visitGeometryCoords(inner, visit);
    return;
  }
  visitCoordinates(geom.coordinates, visit);
}

export function computeExtentFromFeatures(features: ReadonlyArray<{ readonly geometry?: unknown }>): {
  extent: HonuaExtent | null;
  count: number;
} {
  let xmin = Number.POSITIVE_INFINITY;
  let ymin = Number.POSITIVE_INFINITY;
  let xmax = Number.NEGATIVE_INFINITY;
  let ymax = Number.NEGATIVE_INFINITY;
  let saw = false;
  for (const feature of features) {
    visitGeometryCoords(feature.geometry, (x, y) => {
      if (x < xmin) xmin = x;
      if (y < ymin) ymin = y;
      if (x > xmax) xmax = x;
      if (y > ymax) ymax = y;
      saw = true;
    });
  }
  return { extent: saw ? { xmin, ymin, xmax, ymax } : null, count: features.length };
}

export function computeExtentFromFeatureCollection(data: unknown): {
  extent: HonuaExtent | null;
  count: number;
} {
  if (typeof data !== "object" || data === null) return { extent: null, count: 0 };
  return computeExtentFromFeatures((data as { features?: ReadonlyArray<{ geometry?: unknown }> }).features ?? []);
}

export function extractExtentEnvelope(response: unknown): { extent: HonuaExtent | null; count?: number } {
  if (typeof response !== "object" || response === null) return { extent: null };
  const obj = response as { extent?: unknown; count?: unknown };
  const extent = typeof obj.extent === "object" && obj.extent !== null ? (obj.extent as HonuaExtent) : null;
  const count = typeof obj.count === "number" && Number.isFinite(obj.count) ? obj.count : undefined;
  return { extent, count };
}

export function descriptorQueryFilterConstraints(
  descriptor: SourceDescriptor,
): Pick<
  QueryFilterContext,
  "supportedFilterOperators" | "supportedSpatialPredicates" | "supportedTemporalPredicates" | "constraintSource"
> {
  const constraints = descriptor.capabilityProfile?.entries.find((entry) => entry.id === "query")?.constraints;
  if (!constraints) return {};
  const bound = queryFilterConstraints(constraints);
  if (
    bound.supportedFilterOperators === undefined &&
    bound.supportedSpatialPredicates === undefined &&
    bound.supportedTemporalPredicates === undefined
  ) {
    return {};
  }
  return { ...bound, constraintSource: "capability-profile" };
}

export function queryFilterContext(descriptor: SourceDescriptor, geometryProperty?: string): QueryFilterContext {
  return {
    protocol: descriptor.protocol,
    sourceId: descriptor.id,
    ...(descriptor.schema?.fields
      ? { fieldTypes: Object.fromEntries(descriptor.schema.fields.map((field) => [field.name, field.type])) }
      : {}),
    ...(geometryProperty !== undefined ? { geometryProperty } : {}),
    ...descriptorQueryFilterConstraints(descriptor),
  };
}

export function compileGeoServicesQueryFilter<T>(
  request: Query<T>,
  ctx: QueryFilterContext,
): { where?: string; spatialFilter?: SpatialFilter; time?: string } {
  const temporalExpression = request.temporalFilter
    ? temporalFilterToExpression(request.temporalFilter, ctx)
    : undefined;
  const expression = andQueryFilters(request.filter, temporalExpression);
  const compiled = expression ? compileQueryFilterToSql92(expression, ctx) : {};
  const time =
    request.temporalFilter && temporalExpression === undefined
      ? compileTemporalFilterToGeoServicesTime(request.temporalFilter, ctx)
      : undefined;
  return {
    ...(compiled.where !== undefined ? { where: compiled.where } : {}),
    ...(compiled.spatialFilter ? { spatialFilter: compiled.spatialFilter } : {}),
    ...(time !== undefined ? { time } : {}),
  };
}

export function ogcGeometryProperty(descriptor: SourceDescriptor): string {
  const declared = descriptor.locator.geometryName;
  return typeof declared === "string" && declared.length > 0 ? declared : "geometry";
}

export function compileCql2QueryFilter<T>(
  request: Query<T>,
  descriptor: SourceDescriptor,
): { filter?: string; datetime?: string } {
  const ctx = queryFilterContext(descriptor, ogcGeometryProperty(descriptor));
  const temporalExpression = request.temporalFilter
    ? temporalFilterToExpression(request.temporalFilter, ctx)
    : undefined;
  const expression = andQueryFilters(request.filter, temporalExpression);
  const filter = expression ? compileQueryFilterToCql2Text(expression, ctx, geometryToWkt) : undefined;
  const datetime =
    request.temporalFilter && temporalExpression === undefined
      ? compileTemporalFilterToOgcDatetime(request.temporalFilter, ctx)
      : undefined;
  return { ...(filter !== undefined ? { filter } : {}), ...(datetime !== undefined ? { datetime } : {}) };
}

export interface Cql2FilterParams {
  readonly filter?: string;
  readonly filterLang?: "cql2-text";
  readonly datetime?: string;
}

export function buildCql2FilterParams<T>(request: Query<T>, descriptor: SourceDescriptor): Cql2FilterParams {
  const cql2 = compileCql2QueryFilter(request, descriptor);
  const filterParts: string[] = [];
  if (request.where !== undefined && request.where !== "") filterParts.push(request.where);
  if (cql2.filter !== undefined) filterParts.push(cql2.filter);
  const datetime = cql2.datetime !== undefined ? { datetime: cql2.datetime } : {};
  if (filterParts.length > 0) {
    const filter = filterParts.length === 1 ? filterParts[0] : filterParts.map((part) => `(${part})`).join(" AND ");
    return { filter, filterLang: "cql2-text", ...datetime };
  }
  if (request.where !== undefined) return { filter: request.where, filterLang: "cql2-text", ...datetime };
  return datetime;
}

export function formatCql2SortBy<T>(orderBy: Query<T>["orderBy"]): string | undefined {
  if (!orderBy || orderBy.length === 0) return undefined;
  return orderBy.map((s) => `${s.direction === "desc" ? "-" : ""}${s.field}`).join(",");
}

export function extractEnvelopeTuple(geometry: Record<string, unknown>): [number, number, number, number] | undefined {
  const env = geometry as { xmin?: unknown; ymin?: unknown; xmax?: unknown; ymax?: unknown };
  if (
    typeof env.xmin === "number" &&
    typeof env.ymin === "number" &&
    typeof env.xmax === "number" &&
    typeof env.ymax === "number"
  ) {
    return [env.xmin, env.ymin, env.xmax, env.ymax];
  }
  return undefined;
}
