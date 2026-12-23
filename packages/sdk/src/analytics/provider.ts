import type { BBox, Geometry } from "geojson";
import { aggregateMetric, filterFeaturesBySearch } from "../cartography/format.js";
import { HonuaCapabilityNotSupportedError, isHonuaError } from "../errors.js";
import { compileFilter, filter } from "../filter.js";
import { operationUrl, sourceAccess } from "../http.js";
import { moreRowsRemain } from "../page-signals.js";
import { trackPages } from "../page-tracker.js";
import { readRequest } from "../read-request.js";
import type { FilterExpr, HonuaQuery, HonuaSource, QueryFeature, QueryResult } from "../types.js";

const DEFAULT_MAX_SAMPLE_ROWS = 10_000;
const DEFAULT_HISTOGRAM_BINS = 10;
const DEFAULT_TIMESERIES_BINS = 12;
const STAT_VALUE = "stat_value";
const STAT_COUNT = "stat_count";
const WGS84_SR = { wkid: 4326 } as const;

export type SourceAggregationStat = "count" | "sum" | "avg" | "min" | "max";
export type SourceAggregationKind = SourceAggregationStat | "groupBy" | "histogram" | "timeseries";

interface FilterScopeRequest {
  readonly filter?: FilterExpr | null;
  readonly filters?: FilterExpr | readonly (FilterExpr | null | undefined)[] | null;
  readonly where?: FilterExpr | null;
  readonly extent?: BBox | null;
  readonly spatialFilters?: readonly Geometry[];
  readonly ignoreFilters?: boolean;
  readonly signal?: AbortSignal;
}
export interface SourceAggregationRequest extends FilterScopeRequest {
  readonly kind: SourceAggregationKind;
  readonly field?: string;
  readonly valueField?: string;
  readonly stat?: SourceAggregationStat;
  readonly bins?: number;
  readonly searchText?: string;
  readonly excludeOwnerId?: string;
}
export interface SourceAggregationResult {
  readonly value?: number;
  readonly baseline?: number;
  readonly count?: number;
  readonly totalCount?: number;
  readonly groups?: readonly { readonly category: string; readonly value: number; readonly count: number }[];
  readonly bins?: readonly { readonly min: number; readonly max: number; readonly count: number }[];
  readonly points?: readonly {
    readonly time: number;
    readonly label?: string;
    readonly value: number;
    readonly count: number;
  }[];
}
export interface SourcePageRequest extends FilterScopeRequest {
  readonly offset: number;
  readonly limit: number;
  readonly sortBy?: string | null;
  readonly sortDir?: "asc" | "desc" | null;
  readonly fields?: readonly string[];
  readonly searchText?: string | null;
}
export interface SourcePageResult<P extends Record<string, unknown> = Record<string, unknown>> {
  readonly features: readonly QueryFeature<P>[];
  readonly totalCount: number;
  readonly offset: number;
  readonly limit: number;
}
export interface SourceAggregationProviderOptions {
  readonly enableServerStatistics?: boolean;
  readonly maxSampleRows?: number;
  readonly searchFields?: readonly string[];
  readonly objectIdField?: string;
  readonly countField?: string;
}
export interface SourceAggregationProvider<P extends Record<string, unknown> = Record<string, unknown>> {
  aggregate(request: SourceAggregationRequest): Promise<SourceAggregationResult | null>;
  queryPage(request: SourcePageRequest): Promise<SourcePageResult<P>>;
}

type Props = Record<string, unknown>;
type AggReq = SourceAggregationRequest;
type AggRes = SourceAggregationResult;
type ProviderConfig = SourceAggregationProviderOptions & {
  readonly enableServerStatistics: boolean;
  readonly maxSampleRows: number;
};

type ScopeQuery = Pick<HonuaQuery, "filter" | "bbox" | "intersects">;
const getFeatureId = (feature: QueryFeature): string => (feature.id != null ? String(feature.id) : "");
const searchFeatures = <P extends Props>(rows: readonly QueryFeature<P>[], text: string) =>
  filterFeaturesBySearch(rows, text, getFeatureId);
const propOf = (feature: QueryFeature, field: string): unknown => (feature.properties as Props | null)?.[field];
const REPORTED_FAILURES: ReadonlySet<string> = new Set(["aborted", "auth", "network", "rate_limit", "timeout"]);
/** Reading every row instead would meet the same failure, or hide it. */
const isReported = (error: unknown): boolean => isHonuaError(error) && REPORTED_FAILURES.has(error.kind);
const findAttrKey = (attrs: Props, target: string): string | undefined =>
  target in attrs ? target : Object.keys(attrs).find((key) => key.toLowerCase() === target.toLowerCase());
const parseTimeValue = (raw: unknown): number =>
  typeof raw === "number" ? raw : raw == null ? Number.NaN : Date.parse(String(raw));
const parseNumeric = (raw: unknown): number | null => {
  const num = raw == null || raw === "" ? Number.NaN : typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(num) ? num : null;
};
const readRowAttrs = (rawRow: unknown): Props | null => {
  const rec = rawRow && typeof rawRow === "object" ? (rawRow as Props) : null;
  const attrs = rec?.attributes ?? rec?.properties;
  return attrs && typeof attrs === "object" ? (attrs as Props) : null;
};

function buildScopeQuery(request: FilterScopeRequest, search = "", fields?: readonly string[]): ScopeQuery {
  const exprs: FilterExpr[] = request.where ? [request.where] : [];
  if (!request.ignoreFilters) {
    if (request.filter) exprs.push(request.filter);
    const list = Array.isArray(request.filters) ? request.filters : request.filters ? [request.filters] : [];
    for (const item of list) if (item) exprs.push(item);
  }
  if (search && fields?.length) {
    const clauses = fields.map((name) => filter.like(name, `%${search}%`));
    exprs.push(clauses.length === 1 ? clauses[0] : filter.or(...clauses));
  }
  const combined = exprs.length <= 1 ? exprs[0] : filter.and(...exprs);
  const intersects = request.ignoreFilters ? undefined : request.spatialFilters?.[0];
  return {
    ...(combined && { filter: combined }),
    ...(request.extent && { bbox: request.extent }),
    ...(intersects && { intersects }),
  };
}

function serializeSpatial(request: FilterScopeRequest): string | null | undefined {
  const geom = request.ignoreFilters ? undefined : request.spatialFilters?.[0];
  const wrap = (body: Props) => JSON.stringify({ ...body, spatialReference: WGS84_SR });
  if (!geom) {
    const ext = request.extent;
    return ext ? wrap({ xmin: ext[0], ymin: ext[1], xmax: ext[2], ymax: ext[3] }) : undefined;
  }
  if (geom.type === "Point") {
    const [x, y, z] = geom.coordinates;
    return wrap(z !== undefined ? { x, y, z } : { x, y });
  }
  if (geom.type === "MultiPoint") return wrap({ points: geom.coordinates });
  if (geom.type === "LineString") return wrap({ paths: [geom.coordinates] });
  if (geom.type === "MultiLineString") return wrap({ paths: geom.coordinates });
  if (geom.type === "Polygon") return wrap({ rings: geom.coordinates });
  return geom.type === "MultiPolygon" ? wrap({ rings: geom.coordinates.flat(1) }) : null;
}

function buildStatsUrl(sourceUrl: string, request: AggReq, config: ProviderConfig): string | null {
  const geometry = serializeSpatial(request);
  if (geometry === null) return null;
  const combined = buildScopeQuery(request).filter;
  const fallbackCount = request.kind === "groupBy" || request.kind === "count" ? "*" : (request.field ?? "*");
  const cntField = config.objectIdField ?? config.countField ?? fallbackCount;
  const countDef = { statisticType: "count", onStatisticField: cntField, outStatisticFieldName: STAT_COUNT };
  const stat = request.kind === "groupBy" ? (request.stat ?? "count") : request.kind;
  const target = request.kind === "groupBy" ? request.valueField : request.field;
  const valDef = { statisticType: stat, onStatisticField: target ?? "*", outStatisticFieldName: STAT_VALUE };
  const url = operationUrl(sourceUrl, "query");
  for (const [key, value] of Object.entries({
    f: "json",
    where: combined ? compileFilter(combined, "sql") : "1=1",
    returnGeometry: "false",
    outStatistics: JSON.stringify(stat === "count" || !target ? [countDef] : [valDef, countDef]),
    ...(request.kind === "groupBy" && request.field && { groupByFieldsForStatistics: request.field }),
    ...(geometry && { geometry, inSR: "4326" }),
  }))
    url.searchParams.set(key, value);
  return url.toString();
}

function parseStatsResponse(rawRows: readonly unknown[], request: AggReq): AggRes | null {
  if (!rawRows.length)
    return request.kind === "groupBy" ? { groups: [], count: 0, totalCount: 0 } : { value: 0, count: 0, totalCount: 0 };
  const first = readRowAttrs(rawRows[0]);
  if (!first) return null;
  const numOf = (attrs: Props, key?: string) => (key ? (parseNumeric(attrs[key]) ?? 0) : 0);
  if (request.kind !== "groupBy") {
    const [valKey, cntKey] = [findAttrKey(first, STAT_VALUE), findAttrKey(first, STAT_COUNT)];
    if (!valKey && !cntKey) return null;
    const count = numOf(first, cntKey);
    return { value: numOf(first, valKey), count, totalCount: count };
  }
  if (!findAttrKey(first, STAT_COUNT)) return null;
  const stat = request.stat ?? "count";
  const groups = rawRows.flatMap((row) => {
    const attrs = readRowAttrs(row);
    if (!attrs) return [];
    const catKey = findAttrKey(attrs, request.field ?? "");
    const rawCat = catKey ? attrs[catKey] : undefined;
    const count = numOf(attrs, findAttrKey(attrs, STAT_COUNT));
    const value = stat === "count" ? count : request.valueField ? numOf(attrs, findAttrKey(attrs, STAT_VALUE)) : 0;
    return [{ category: rawCat == null || rawCat === "" ? "Unknown" : String(rawCat), value, count }];
  });
  groups.sort((left, right) => right.value - left.value || left.category.localeCompare(right.category));
  const totalCount = groups.reduce((sum, group) => sum + group.count, 0);
  return { groups, count: totalCount, totalCount };
}

async function tryServerStatistics<P extends Props>(
  source: HonuaSource<P>,
  request: AggReq,
  config: ProviderConfig,
): Promise<AggRes | null> {
  const access = sourceAccess(source);
  if (!config.enableServerStatistics || !access || source.protocol !== "geoservices" || !source.url) return null;
  const url = buildStatsUrl(source.url, request, config);
  if (!url) return null;
  try {
    const { headers, transport } = access;
    const { url: address, options } = await readRequest(url, source.protocol);
    const { retries } = transport;
    const body = await transport.json<Props | null>(address, { ...options, headers, signal: request.signal, retries });
    return body && typeof body === "object" && !body.error && Array.isArray(body.features) && !moreRowsRemain(body)
      ? parseStatsResponse(body.features, request)
      : null;
  } catch (error) {
    if (isReported(error)) throw error;
    return null;
  }
}

function computeGroupBy(features: readonly QueryFeature[], request: AggReq): AggRes {
  if (!request.field) return { groups: [], count: 0, totalCount: features.length };
  const buckets = new Map<string, QueryFeature[]>();
  for (const feature of features) {
    const raw = propOf(feature, request.field);
    const cat = raw == null || raw === "" ? "Unknown" : String(raw);
    (buckets.get(cat) ?? buckets.set(cat, []).get(cat)!).push(feature);
  }
  const stat = request.stat ?? "count";
  const groups = [...buckets.entries()]
    .map(([category, items]) => ({
      category,
      count: items.length,
      value: aggregateMetric(items, stat, request.valueField),
    }))
    .sort((left, right) => right.value - left.value || left.category.localeCompare(right.category));
  return { groups, count: features.length, totalCount: features.length };
}

function computeHistogram(features: readonly QueryFeature[], request: AggReq): AggRes {
  const field = request.field;
  if (!field) return { bins: [], count: 0, totalCount: features.length };
  const values = features.map((f) => parseNumeric(propOf(f, field))).filter((n): n is number => n !== null);
  if (!values.length) return { bins: [], count: 0, totalCount: features.length };
  const [minVal, maxVal] = values.reduce<[number, number]>(
    (acc, n) => [n < acc[0] ? n : acc[0], n > acc[1] ? n : acc[1]],
    [values[0], values[0]],
  );
  const binCount = Math.max(1, Math.floor(request.bins ?? DEFAULT_HISTOGRAM_BINS));
  const step = (maxVal > minVal ? maxVal - minVal : 1) / binCount;
  const counts = new Array<number>(binCount).fill(0);
  for (const n of values)
    counts[maxVal === minVal ? 0 : Math.min(binCount - 1, Math.max(0, Math.floor((n - minVal) / step)))] += 1;
  const bins = counts.map((count, i) => ({
    min: minVal + step * i,
    max: i === binCount - 1 ? maxVal : minVal + step * (i + 1),
    count,
  }));
  return { bins, count: values.length, totalCount: features.length };
}

function computeTimeseries(features: readonly QueryFeature[], request: AggReq): AggRes {
  const field = request.field;
  if (!field) return { points: [], count: 0, totalCount: features.length };
  const rows = features
    .map((f) => [parseTimeValue(propOf(f, field)), f] as const)
    .filter(([t]) => Number.isFinite(t))
    .sort((a, b) => a[0] - b[0]);
  if (!rows.length) return { points: [], count: 0, totalCount: features.length };
  const maxBins = Math.max(1, Math.floor(request.bins ?? DEFAULT_TIMESERIES_BINS));
  const [minTime, maxTime] = [rows[0][0], rows[rows.length - 1][0]];
  const step = new Set(rows.map(([t]) => t)).size > maxBins && maxTime > minTime ? (maxTime - minTime) / maxBins : 0;
  const buckets = new Map<number, QueryFeature[]>();
  for (const [time, feat] of rows) {
    const key = step ? minTime + (Math.min(maxBins - 1, Math.floor((time - minTime) / step)) + 0.5) * step : time;
    (buckets.get(key) ?? buckets.set(key, []).get(key)!).push(feat);
  }
  const stat = request.stat ?? "count";
  const points = [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([time, items]) => ({ time, value: aggregateMetric(items, stat, request.valueField), count: items.length }));
  return { points, count: rows.length, totalCount: features.length };
}

async function fetchSampleFeatures<P extends Props>(
  source: HonuaSource<P>,
  baseQuery: HonuaQuery,
  options: { readonly maxRows: number; readonly capability: string; readonly signal?: AbortSignal },
): Promise<QueryFeature<P>[]> {
  const collected: QueryFeature<P>[] = [];
  const reqOpts = options.signal ? { signal: options.signal } : undefined;
  const track = trackPages(0);
  let nextPage: QueryResult<P>["nextPage"];
  for (let offset = 0; ; ) {
    const limit = options.maxRows - collected.length;
    const res: QueryResult<P> = nextPage
      ? await nextPage()
      : await source.query({ ...baseQuery, limit, ...(offset > 0 && { offset }) }, reqOpts);
    track(res);
    nextPage = res.nextPage;
    collected.push(...res.features);
    if (!res.truncated && collected.length <= options.maxRows) return collected;
    const nextOffset = res.nextOffset ?? offset + res.features.length;
    if (collected.length >= options.maxRows || (!nextPage && (res.features.length === 0 || nextOffset <= offset))) {
      const cap = `${options.capability} (dataset exceeds maxSampleRows=${options.maxRows}; server statistics unavailable)`;
      throw new HonuaCapabilityNotSupportedError(cap, source.protocol, source.id);
    }
    offset = nextOffset;
  }
}

async function executeAggregate<P extends Props>(
  source: HonuaSource<P>,
  request: AggReq,
  config: ProviderConfig,
): Promise<AggRes | null> {
  const search = request.ignoreFilters ? "" : (request.searchText?.trim() ?? "");
  const clientSearch = Boolean(search && !config.searchFields?.length);
  const scope = buildScopeQuery(request, search, config.searchFields);
  const reqOpts = request.signal ? { signal: request.signal } : undefined;
  if (request.kind === "count" && !clientSearch) {
    const total = await source.count(scope, reqOpts);
    return { value: total, count: total, totalCount: total };
  }
  if (!search && request.kind !== "histogram" && request.kind !== "timeseries") {
    if (!request.field)
      return request.kind === "groupBy"
        ? { groups: [], count: 0, totalCount: 0 }
        : { value: 0, count: 0, totalCount: 0 };
    const pushed = await tryServerStatistics(source, request, config);
    if (pushed) return pushed;
  }
  const projected = [request.field, request.valueField].filter((name): name is string => Boolean(name));
  const fieldsOpt = !clientSearch && projected.length ? { fields: [...new Set(projected)] } : {};
  const query: HonuaQuery = { ...scope, ...fieldsOpt, includeGeometry: false };
  const sampleOpts = { maxRows: config.maxSampleRows, capability: `aggregate:${request.kind}`, signal: request.signal };
  const queried = await fetchSampleFeatures(source, query, sampleOpts);
  const features = clientSearch ? searchFeatures(queried, search) : queried;
  if (request.kind === "groupBy") return computeGroupBy(features, request);
  if (request.kind === "histogram") return computeHistogram(features, request);
  if (request.kind === "timeseries") return computeTimeseries(features, request);
  const value = aggregateMetric(features, request.kind, request.field);
  return { value, count: features.length, totalCount: features.length };
}

function projectRecord<P extends Props>(item: QueryFeature<P>, fields?: readonly string[]): QueryFeature<P> {
  if (!fields?.length) return item;
  const props = item.properties as Props | null;
  const entries = fields.filter((name) => props && name in props).map((name) => [name, props![name]]);
  return { ...item, properties: Object.fromEntries(entries) as P };
}

async function executeQueryPage<P extends Props>(
  source: HonuaSource<P>,
  request: SourcePageRequest,
  config: ProviderConfig,
): Promise<SourcePageResult<P>> {
  const [offset, limit] = [Math.max(0, Math.floor(request.offset)), Math.max(0, Math.floor(request.limit))];
  const search = request.searchText?.trim() ?? "";
  const reqOpts = request.signal ? { signal: request.signal } : undefined;
  const orderBy = request.sortBy ? [{ field: request.sortBy, dir: request.sortDir ?? "asc" }] : undefined;
  if (search && !config.searchFields?.length) {
    const query: HonuaQuery = { ...buildScopeQuery(request), ...(orderBy && { orderBy }) };
    const sampleOpts = { maxRows: config.maxSampleRows, capability: "queryPage:search", signal: request.signal };
    const matched = searchFeatures(await fetchSampleFeatures(source, query, sampleOpts), search);
    const features = matched.slice(offset, offset + limit).map((item) => projectRecord(item, request.fields));
    return { features, totalCount: matched.length, offset, limit };
  }
  const countQuery = buildScopeQuery(request, search, config.searchFields);
  if (limit === 0) return { features: [], totalCount: await source.count(countQuery, reqOpts), offset, limit };
  const pageQuery: HonuaQuery = {
    ...countQuery,
    offset,
    limit,
    ...(orderBy && { orderBy }),
    ...(request.fields?.length && { fields: request.fields }),
  };
  const [pageResult, totalCount] = await Promise.all([
    source.query(pageQuery, reqOpts),
    source.count(countQuery, reqOpts),
  ]);
  return { features: pageResult.features, totalCount, offset, limit };
}

/** Create a widget aggregation and server-paged table provider backed by a `HonuaSource`. */
export function createSourceAggregationProvider<P extends Props = Props>(
  source: HonuaSource<P>,
  options: SourceAggregationProviderOptions = {},
): SourceAggregationProvider<P> {
  const config: ProviderConfig = {
    ...options,
    enableServerStatistics: options.enableServerStatistics ?? true,
    maxSampleRows: Math.max(1, Math.floor(options.maxSampleRows ?? DEFAULT_MAX_SAMPLE_ROWS)),
  };
  return {
    aggregate: (req) => executeAggregate(source, req, config),
    queryPage: (req) => executeQueryPage(source, req, config),
  };
}
