import { geometryToWkt } from "../../core/odata.js";
import type { HonuaPageLimitBehavior } from "../../core/page-limit.js";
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

/**
 * Default finite ceiling on pages fetched by multi-page `Source` operations
 * (`queryAll`, `queryExtent`, `queryObjectIds`, `queryAggregate`, `stream`)
 * when the caller does not specify `pagination.maxPages`.
 */
export const DEFAULT_SOURCE_MAX_PAGES = 1_000;

export function resolveSourceMaxPages(maxPages?: number): number {
  if (maxPages === undefined) return DEFAULT_SOURCE_MAX_PAGES;
  if (!Number.isSafeInteger(maxPages) || maxPages < 1) {
    throw new RangeError("pagination.maxPages must be a positive safe integer.");
  }
  return maxPages;
}

interface SourcePageLimit {
  readonly maxPages: number;
  readonly onPageLimit: HonuaPageLimitBehavior;
}

/** Source reads never return a silently truncated result: hitting the page limit throws. */
function sourcePageLimit(maxPages?: number): SourcePageLimit {
  return { maxPages: resolveSourceMaxPages(maxPages), onPageLimit: "error" };
}

export function withUnboundedMaxPages<R extends object>(params: R, maxPages?: number): R & SourcePageLimit {
  return { ...params, ...sourcePageLimit(maxPages) };
}

/**
 * Pages for a row-limited read. When the pages needed for `limit + 1` rows fit
 * inside the page limit, the read stops on its row budget and reaching that
 * page count is expected; otherwise the page limit applies and throws.
 */
export function withPagingBounds<R extends object>(
  params: R,
  limit: number | undefined,
  maxPages?: number,
): R & { pageSize?: number; maxPages: number; onPageLimit?: HonuaPageLimitBehavior } {
  if (typeof limit !== "number" || limit < 0) return { ...params, ...sourcePageLimit(maxPages) };
  const pageSize = Math.max(1, Math.min(Math.max(limit, 1), 2000));
  const budgetPages = Math.max(1, Math.ceil((limit + 1) / pageSize));
  const pageLimit = sourcePageLimit(maxPages);
  return budgetPages <= pageLimit.maxPages
    ? { ...params, pageSize, maxPages: budgetPages }
    : { ...params, pageSize, ...pageLimit };
}

export function withRowBudget<R extends object>(
  params: R,
  limit: number | undefined,
  maxPages?: number,
): R & { pageSize?: number; maxPages: number; maxRecords?: number; onPageLimit?: HonuaPageLimitBehavior } {
  const bounded = withPagingBounds(params, limit, maxPages);
  return typeof limit === "number" && limit >= 0
    ? { ...bounded, ...sourcePageLimit(maxPages), maxRecords: limit + 1 }
    : bounded;
}

export function withStreamPageSize<R extends object>(
  params: R,
  limit: number | undefined,
  maxPages?: number,
): R & SourcePageLimit & { pageSize?: number } {
  const base = { ...params, ...sourcePageLimit(maxPages) };
  if (typeof limit !== "number" || !Number.isFinite(limit) || limit < 1) return base;
  return { ...base, pageSize: Math.max(1, Math.trunc(limit)) };
}

export interface CollectionPageHasMoreInput {
  readonly returned: number;
  readonly totalCount?: number;
  readonly offset?: number;
  readonly limit?: number;
  readonly links?: ReadonlyArray<{
    readonly rel?: string;
    readonly href?: string;
    readonly type?: string;
    readonly body?: Record<string, unknown>;
  }>;
}

function parseNextLinkOffset(href: string): number | undefined {
  try {
    const url = new URL(href, "https://placeholder.test");
    const rawOffset =
      url.searchParams.get("offset") ?? url.searchParams.get("startindex") ?? url.searchParams.get("startIndex");
    if (rawOffset === null) return undefined;
    const parsed = Number(rawOffset);
    return Number.isFinite(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function isAdvancingNextLink(
  link: NonNullable<CollectionPageHasMoreInput["links"]>[number],
  pageOffset: number,
  matched: number | undefined,
): boolean {
  if (!link || typeof link !== "object" || link.rel !== "next") return false;
  if (typeof link.type === "string" && link.type.toLowerCase().includes("html")) return false;
  const hasBodyCursor =
    link.body !== undefined &&
    link.body !== null &&
    typeof link.body === "object" &&
    !Array.isArray(link.body) &&
    Object.keys(link.body).length > 0;
  if (hasBodyCursor) return true;
  if (typeof link.href !== "string" || link.href.trim().length === 0) return false;
  const nextOffset = parseNextLinkOffset(link.href);
  if (nextOffset === undefined) return true;
  if (nextOffset <= pageOffset) return false;
  return matched === undefined || nextOffset < matched;
}

/**
 * Determine whether more results exist after one OGC API Features, STAC, or
 * OGC API Records page using `rel="next"` links, `numberMatched` with offset,
 * and page-size fallback when neither hypermedia links nor `numberMatched`
 * proves end-of-stream.
 */
export function hasMoreCollectionPage(input: CollectionPageHasMoreInput): boolean {
  const returned = Math.max(0, Math.trunc(input.returned));
  const pageOffset =
    typeof input.offset === "number" && Number.isFinite(input.offset) && input.offset > 0
      ? Math.trunc(input.offset)
      : 0;
  const requestedLimit =
    typeof input.limit === "number" && Number.isFinite(input.limit) && input.limit >= 0
      ? Math.trunc(input.limit)
      : undefined;
  const matched =
    typeof input.totalCount === "number" && Number.isFinite(input.totalCount) && input.totalCount >= 0
      ? Math.trunc(input.totalCount)
      : undefined;
  const hasNextLink = Array.isArray(input.links)
    ? input.links.some((link) => isAdvancingNextLink(link, pageOffset, matched))
    : false;

  if (returned === 0 && requestedLimit !== 0) {
    return false;
  }
  if (matched !== undefined) {
    return pageOffset + returned < matched;
  }
  if (hasNextLink) {
    return true;
  }
  if (Array.isArray(input.links)) {
    return false;
  }
  return requestedLimit !== undefined && requestedLimit > 0 && returned >= requestedLimit;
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
