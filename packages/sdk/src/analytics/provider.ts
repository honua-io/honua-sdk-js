import type { BBox, Geometry } from "geojson";
import { aggregateMetric, filterFeaturesBySearch, statisticOfNothing } from "../cartography/format.js";
import { type GroupSummary, mergeAnswers, summarizeGroups } from "../cartography/stored-values.js";
import { instantText, isInstantText } from "../cell-value.js";
import { HonuaCapabilityNotSupportedError, isHonuaError } from "../errors.js";
import { filter } from "../filter.js";
import { sourceAccess } from "../http.js";
import { moreRowsRemain } from "../page-signals.js";
import { loadOnce, trackPages } from "../page-tracker.js";
import { dateFieldsOf } from "../protocols-result.js";
import { sampleFields } from "../query/sample-fields.js";
import { readRequest } from "../read-request.js";
import { fieldsOnServer, searchFilter } from "../text-search.js";
import type { FilterExpr, HonuaQuery, HonuaSource, QueryFeature, QueryResult, SourceField } from "../types.js";

const DEFAULT_MAX_SAMPLE_ROWS = 10_000;
const DEFAULT_HISTOGRAM_BINS = 10;
const DEFAULT_TIMESERIES_BINS = 12;
const STAT_VALUE = "stat_value";
const STAT_COUNT = "stat_count";
const STAT_VALUE_COUNT = "stat_value_count";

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
  /** Null when no row has a value to compute the statistic from. */
  readonly value?: number | null;
  readonly baseline?: number | null;
  readonly count?: number;
  readonly totalCount?: number;
  readonly groups?: readonly GroupSummary[];
  readonly bins?: readonly { readonly min: number; readonly max: number; readonly count: number }[];
  readonly points?: readonly {
    readonly time: number;
    readonly label?: string;
    readonly value: number | null;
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
  readonly readFields: () => Promise<readonly SourceField[]>;
};

type ScopeQuery = Pick<HonuaQuery, "filter" | "bbox" | "intersects">;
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
/** A moment in milliseconds. A server gives the first and the last day of a field with days only as text. */
const readMoment = (raw: unknown): unknown => (isInstantText(raw) ? Date.parse(raw) : raw);
const readRowAttrs = (rawRow: unknown): Props | null => {
  const rec = rawRow && typeof rawRow === "object" ? (rawRow as Props) : null;
  const attrs = rec?.attributes ?? rec?.properties;
  return attrs && typeof attrs === "object" ? (attrs as Props) : null;
};

/** The one shape that a query can name. More of them cannot be applied together. */
function shapeOf({ ignoreFilters, spatialFilters = [] }: FilterScopeRequest): Geometry | undefined {
  if (ignoreFilters) return undefined;
  if (spatialFilters.length > 1) throw new HonuaCapabilityNotSupportedError("several spatial filters", "aggregation");
  return spatialFilters[0];
}

function buildScopeQuery(request: FilterScopeRequest, search?: FilterExpr | null): ScopeQuery {
  const exprs: FilterExpr[] = request.where ? [request.where] : [];
  if (!request.ignoreFilters) {
    if (request.filter) exprs.push(request.filter);
    const list = Array.isArray(request.filters) ? request.filters : request.filters ? [request.filters] : [];
    for (const item of list) if (item) exprs.push(item);
  }
  if (search) exprs.push(search);
  const combined = exprs.length <= 1 ? exprs[0] : filter.and(...exprs);
  const intersects = shapeOf(request);
  return {
    ...(combined && { filter: combined }),
    ...(request.extent && { bbox: request.extent }),
    ...(intersects && { intersects }),
  };
}

async function describeFields(source: HonuaSource<any>): Promise<readonly SourceField[]> {
  const listed = (await source.inspect().catch(() => null))?.fields ?? [];
  return listed.length ? listed : sampleFields(source);
}

/** The condition of a search in the named fields. One whose type is not known counts as text. */
async function searchIn({ readFields, searchFields: names = [] }: ProviderConfig, text: string) {
  if (!text || !names.length) return null;
  const known = await readFields();
  const typeOf = (wanted: string) => known.find(({ name, type }) => name === wanted && type !== "unknown")?.type;
  return searchFilter(text, fieldsOnServer(names.map((name) => ({ name, type: typeOf(name) ?? "string" }))));
}

async function buildStatsUrl(source: HonuaSource<any>, request: AggReq, config: ProviderConfig): Promise<string> {
  const [{ buildQueryUrl }, { onGlobe }] = await Promise.all([
    import("../protocols.js"),
    import("../query/on-globe.js"),
  ]);
  const { id, protocol, url: base = "" } = source;
  const rows = buildQueryUrl(onGlobe(buildScopeQuery(request)), { id, protocol, base, isStatic: false });
  const fallbackCount = request.kind === "groupBy" || request.kind === "count" ? "*" : (request.field ?? "*");
  const cntField = config.objectIdField ?? config.countField ?? fallbackCount;
  const countDef = { statisticType: "count", onStatisticField: cntField, outStatisticFieldName: STAT_COUNT };
  const stat = request.kind === "groupBy" ? (request.stat ?? "count") : request.kind;
  const target = request.kind === "groupBy" ? request.valueField : request.field;
  const valDef = { statisticType: stat, onStatisticField: target ?? "*", outStatisticFieldName: STAT_VALUE };
  const valueCountDef = { ...countDef, onStatisticField: target, outStatisticFieldName: STAT_VALUE_COUNT };
  const definitions = [valDef, countDef, ...(request.kind === "groupBy" && stat === "avg" ? [valueCountDef] : [])];
  const url = new URL(rows.url);
  for (const [key, value] of Object.entries({
    f: "json",
    returnGeometry: "false",
    outStatistics: JSON.stringify(stat === "count" || !target ? [countDef] : definitions),
    ...(request.kind === "groupBy" && request.field && { groupByFieldsForStatistics: request.field }),
  }))
    url.searchParams.set(key, value);
  return url.toString();
}

const answerOfNothing = ({ kind }: AggReq): AggRes => ({
  ...(kind === "groupBy" ? { groups: [] } : { value: statisticOfNothing(kind) }),
  count: 0,
  totalCount: 0,
});

function parseStatsResponse(body: Props, request: AggReq): AggRes | null {
  const rawRows = body.features as readonly unknown[];
  if (!rawRows.length) return answerOfNothing(request);
  const first = readRowAttrs(rawRows[0]);
  if (!first) return null;
  const numOf = (attrs: Props, key?: string) => (key ? (parseNumeric(attrs[key]) ?? 0) : 0);
  const statisticOf = (attrs: Props, stat: string) =>
    parseNumeric(readMoment(attrs[findAttrKey(attrs, STAT_VALUE) ?? ""])) ?? statisticOfNothing(stat);
  if (request.kind !== "groupBy") {
    const [valKey, cntKey] = [findAttrKey(first, STAT_VALUE), findAttrKey(first, STAT_COUNT)];
    if (!valKey && !cntKey) return null;
    const count = numOf(first, cntKey);
    return { value: statisticOf(first, request.kind), count, totalCount: count };
  }
  if (!findAttrKey(first, STAT_COUNT)) return null;
  const stat = request.stat ?? "count";
  const isDate = dateFieldsOf(body.fields).some((name) => name.toLowerCase() === request.field?.toLowerCase());
  const answers = rawRows
    .map(readRowAttrs)
    .filter((attrs) => attrs !== null)
    .map((attrs) => {
      const raw = attrs[findAttrKey(attrs, request.field ?? "") ?? ""];
      const stored = isDate && typeof raw === "number" ? instantText(raw) : raw;
      const count = numOf(attrs, findAttrKey(attrs, STAT_COUNT));
      const value = stat === "count" ? count : statisticOf(attrs, stat);
      const valueCount = parseNumeric(attrs[findAttrKey(attrs, STAT_VALUE_COUNT) ?? ""]) ?? count;
      return { stored, count, value, valueCount };
    });
  const groups = mergeAnswers(answers, stat);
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
  try {
    const url = await buildStatsUrl(source, request, config);
    const { headers, transport } = access;
    const { url: address, options } = await readRequest(url, source.protocol);
    const { retries } = transport;
    const body = await transport.json<Props | null>(address, { ...options, headers, signal: request.signal, retries });
    return body && typeof body === "object" && !body.error && Array.isArray(body.features) && !moreRowsRemain(body)
      ? parseStatsResponse(body, request)
      : null;
  } catch (error) {
    if (isReported(error)) throw error;
    return null;
  }
}

function computeGroupBy(features: readonly QueryFeature[], request: AggReq): AggRes {
  if (!request.field) return { groups: [], count: 0, totalCount: features.length };
  const { field, stat = "count", valueField } = request;
  const groups = summarizeGroups(features, { field, stat, valueField });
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
  const scope = buildScopeQuery(request, await searchIn(config, search));
  const reqOpts = request.signal ? { signal: request.signal } : undefined;
  if (request.kind === "count" && !clientSearch) {
    const total = await source.count(scope, reqOpts);
    return { value: total, count: total, totalCount: total };
  }
  if (!search && request.kind !== "histogram" && request.kind !== "timeseries") {
    if (!request.field) return answerOfNothing(request);
    const pushed = await tryServerStatistics(source, request, config);
    if (pushed) return pushed;
  }
  const projected = [request.field, request.valueField].filter((name): name is string => Boolean(name));
  const fieldsOpt = !clientSearch && projected.length ? { fields: [...new Set(projected)] } : {};
  const query: HonuaQuery = { ...scope, ...fieldsOpt, includeGeometry: false };
  const sampleOpts = { maxRows: config.maxSampleRows, capability: `aggregate:${request.kind}`, signal: request.signal };
  const queried = await fetchSampleFeatures(source, query, sampleOpts);
  const features = clientSearch ? filterFeaturesBySearch(queried, search) : queried;
  if (request.kind === "groupBy") return computeGroupBy(features, request);
  if (request.kind === "histogram") return computeHistogram(features, request);
  if (request.kind === "timeseries") return computeTimeseries(features, request);
  const value = aggregateMetric(features.map(withMoment(request)), request.kind, request.field);
  return { value, count: features.length, totalCount: features.length };
}

const withMoment =
  ({ kind, field = "" }: AggReq) =>
  (feature: QueryFeature<Props>): QueryFeature<Props> =>
    kind === "min" || kind === "max"
      ? { ...feature, properties: { [field]: readMoment(feature.properties?.[field]) } }
      : feature;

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
    const matched = filterFeaturesBySearch(await fetchSampleFeatures(source, query, sampleOpts), search);
    const features = matched.slice(offset, offset + limit).map((item) => projectRecord(item, request.fields));
    return { features, totalCount: matched.length, offset, limit };
  }
  const countQuery = buildScopeQuery(request, await searchIn(config, search));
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
    readFields: loadOnce(() => describeFields(source)),
    ...options,
    enableServerStatistics: options.enableServerStatistics ?? true,
    maxSampleRows: Math.max(1, Math.floor(options.maxSampleRows ?? DEFAULT_MAX_SAMPLE_ROWS)),
  };
  return {
    aggregate: (req) => executeAggregate(source, req, config),
    queryPage: (req) => executeQueryPage(source, req, config),
  };
}
