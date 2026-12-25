import type { BBox, Feature, Geometry } from "geojson";
import { CRS84, crsName, declaredCrs, requestedEpsg, resultCrs } from "./crs.js";
import { HonuaValidationError, isHonuaError } from "./errors.js";
import { computeFeaturesBBox } from "./filter.js";
import { readPartPages, splitLongList, splitMatches, sumParts, unionBBox } from "./list-parts.js";
import { answerInMemory } from "./memory-query.js";
import { splitObjectIds } from "./object-id-list.js";
import { rowToFeature } from "./odata/codec.js";
import { buildItemsRequest } from "./ogc-items.js";
import { firstCount, isMarked, linkHrefs, matchedRows, moreRowsRemain, nextPageHref } from "./page-signals.js";
import { loadOnce, trackPages } from "./page-tracker.js";
import { extractFeatures, makeQueryResult } from "./protocols-result.js";
import { type QueryContext, buildQueryUrl } from "./protocols.js";
import { onGlobe } from "./query/on-globe.js";
import { everyMatch, requirePageBounds } from "./query/page-bounds.js";
import type { HonuaQuery, MatchingExtent, QueryResult, SourceProtocol } from "./types.js";
import { HITS_ONLY, type WfsServer, buildWfsRequest, parseCount } from "./wfs-query.js";

interface Reply {
  readonly payload: Record<string, unknown>;
  readonly url: string;
  /** Coordinate system that the reply names in its headers. */
  readonly contentCrs?: string | null;
}

interface PageContext extends QueryContext {
  readonly objectIdField?: string;
  readonly wfsServer: WfsServer;
  readonly readObjectIdField: () => Promise<string | undefined>;
  readonly getJson: (url: string, signal?: AbortSignal, parse?: (text: string) => unknown) => Promise<Reply>;
  readonly signal?: AbortSignal;
}

interface PageState {
  readonly countOnly?: boolean;
  readonly link?: string;
  readonly seen?: Set<string>;
  readonly track?: ReturnType<typeof trackPages>;
  readonly matched?: number;
  /** Rows that earlier linked pages delivered towards the requested limit. */
  readonly delivered?: number;
}

async function pageFeatures<P extends Record<string, unknown>>(
  payload: Record<string, unknown>,
  url: string,
  ctx: PageContext,
): Promise<Feature<Geometry | null, P>[]> {
  if (ctx.protocol === "odata" && Array.isArray(payload.value)) {
    return payload.value.map((row) => rowToFeature<P>(row, ctx.geometryProperty, ctx.objectIdField));
  }
  const raw = extractFeatures<P>(payload);
  if (ctx.protocol !== "stac" || raw.length) return raw;
  const items = await Promise.all(
    linkHrefs(payload, "item").map((href) => ctx.getJson(new URL(href, url).toString(), ctx.signal)),
  );
  return items.flatMap(({ payload: it }) =>
    it?.type === "Feature" ? [it as unknown as Feature<Geometry | null, P>] : extractFeatures<P>(it),
  );
}

/** Parameters with which a server reports the number of matching rows without sending them. */
const COUNT_PARAMS: Partial<Record<SourceProtocol, Readonly<Record<string, string>>>> = {
  geoservices: { returnCountOnly: "true", f: "json" },
  odata: { $count: "true", $top: "0" },
  ogc: { limit: "1" },
  stac: { limit: "1" },
  wfs: HITS_ONLY,
};

function pageTarget(url: string, ctx: PageContext, state: PageState) {
  const target = new URL(state.link ?? url);
  const params = state.countOnly && COUNT_PARAMS[ctx.protocol];
  for (const [name, value] of Object.entries(params || {})) target.searchParams.set(name, value);
  const seen = state.seen ?? new Set<string>();
  if (seen.has(target.href)) throw new HonuaValidationError("Repeated pagination link");
  return { target, seen };
}

async function fetchPage(url: string, ctx: PageContext, state: PageState) {
  if (ctx.isStatic) {
    const { payload, url: effectiveUrl } = await ctx.getJson(url, ctx.signal);
    return { payload, effectiveUrl, contentCrs: null, seen: undefined, requested: url };
  }
  const { target, seen } = pageTarget(url, ctx, state);
  const {
    payload,
    url: effectiveUrl,
    contentCrs,
  } = await ctx.getJson(target.href, ctx.signal, state.countOnly && ctx.protocol === "wfs" ? parseCount : undefined);
  if (effectiveUrl !== target.href && seen.has(effectiveUrl))
    throw new HonuaValidationError("Repeated pagination link");
  return { payload, effectiveUrl, contentCrs, seen, requested: target.href };
}

function continuation(
  payload: Record<string, unknown>,
  query: HonuaQuery,
  { link, received, matched }: { link?: string; received: number; matched?: number },
) {
  const { offset = 0, limit } = query;
  const truncated = moreRowsRemain(payload, { offset, received, limit, knownMatches: matched });
  const inferredOffset = truncated && !link ? offset + received : undefined;
  const nextOffset = typeof payload.nextOffset === "number" ? payload.nextOffset : inferredOffset;
  return { offset, truncated, nextOffset };
}

async function buildLayerRequest(query: HonuaQuery, ctx: PageContext) {
  const { query: conditions, ids } = await splitObjectIds(query, ctx.readObjectIdField);
  return buildQueryUrl(conditions, { ...ctx, ids });
}

function buildRequest(query: HonuaQuery, ctx: PageContext, state: PageState) {
  if (ctx.isStatic) return buildQueryUrl(query, ctx);
  if (ctx.protocol === "geoservices") return buildLayerRequest(query, ctx);
  if (ctx.protocol === "wfs") return buildWfsRequest(query, ctx);
  if (ctx.protocol !== "ogc" && ctx.protocol !== "stac") return buildQueryUrl(query, ctx);
  return buildItemsRequest(state.link ? { ...query, offset: undefined } : query, { ...ctx, isNextPage: !!state.track });
}

/** Leave out what the caller did not ask for, where the server sent it all the same. */
function trimFeature<P extends Record<string, unknown>>(
  feature: Feature<Geometry | null, P>,
  { fields, includeGeometry }: Pick<HonuaQuery, "fields" | "includeGeometry">,
): Feature<Geometry | null, P> {
  const kept = fields && Object.entries(feature.properties ?? {}).filter(([name]) => fields.includes(name));
  return {
    ...feature,
    ...(includeGeometry === false && { geometry: null }),
    ...(kept && { properties: Object.fromEntries(kept) as P }),
  };
}

const requestedCrs = (query: HonuaQuery) => crsName(requestedEpsg(query));

interface NamedPage extends Pick<Reply, "payload" | "contentCrs"> {
  readonly rows: readonly Feature<Geometry | null>[];
}

/** The system that the server names in its payload, its headers or its first shape. */
function namedCrs({ payload, contentCrs, rows }: NamedPage): string | undefined {
  const inHeader = contentCrs ? crsName(contentCrs) : undefined;
  return declaredCrs(payload) ?? inHeader ?? declaredCrs(rows.find(({ geometry }) => geometry)?.geometry);
}

function nextLink(payload: Record<string, unknown>, base: string, seen?: ReadonlySet<string>): string | undefined {
  const href = nextPageHref(payload);
  const link = href && new URL(href, base).toString();
  if (link && seen?.has(link)) throw new HonuaValidationError("Repeated pagination link");
  return link || undefined;
}

/** A file has all its rows on one page, and names their coordinate system itself. */
function answerFromFile<P extends Record<string, unknown>>(
  {
    payload,
    rows,
    meta,
  }: {
    payload: Record<string, unknown>;
    rows: QueryResult<P>["features"];
    meta: Parameters<typeof makeQueryResult>[0];
  },
  query: HonuaQuery,
): QueryResult<P> {
  const { sourceId: id, protocol } = meta;
  const answer = answerInMemory({ id, protocol, rows, crs: declaredCrs(payload) }, query);
  return makeQueryResult({ ...meta, crs: answer.crs }, answer);
}

const pageWithoutRows = <P extends Record<string, unknown>>(
  meta: Parameters<typeof makeQueryResult>[0],
  query: HonuaQuery,
): QueryResult<P> => makeQueryResult<P>({ ...meta, crs: requestedCrs(query) }, { features: [], truncated: false });

interface EarlierPage extends Pick<PageState, "matched">, Pick<Reply, "payload"> {
  readonly query: HonuaQuery;
  readonly state: PageState;
  readonly ctx: PageContext;
  readonly received: number;
}

interface UncheckedPage extends Pick<NamedPage, "payload" | "rows"> {
  readonly state: PageState;
}

/**
 * How many rows match, for a first page that can be a part although nothing in it says so: a feature layer may send
 * fewer rows than it was asked for. Undefined for every other page, and when the server answers without a count.
 */
async function countBehind(
  { payload, rows, state }: UncheckedPage,
  query: HonuaQuery,
  ctx: PageContext,
): Promise<number | undefined> {
  if (ctx.protocol !== "geoservices" || state.countOnly || state.track) return undefined;
  const isFull = query.limit !== undefined && rows.length >= query.limit;
  if (isFull || !rows.length || isMarked(payload)) return undefined;
  const [matches] = splitMatches(query, ctx.protocol);
  return (await readPage(matches, ctx, { countOnly: true })).total;
}

/**
 * Whether an items server refused the first offset that it was sent, for a page that only the full page before it made
 * likely. One that took an offset before can refuse a larger one with rows still to come.
 */
const isFirstOffsetRefused = (error: unknown, { payload, matched, query, state, ctx }: EarlierPage): boolean =>
  isHonuaError(error) &&
  error.status === 400 &&
  (ctx.protocol === "ogc" || ctx.protocol === "stac") &&
  (state.link !== undefined || !query.offset) &&
  matched === undefined &&
  !isMarked(payload);

/** Whether the server links to the rows behind a part of the full page that it sent. */
async function linksToMoreRows({ query, received, ctx }: EarlierPage): Promise<boolean> {
  if (received < 2) return false;
  const { result } = await readPage({ ...query, limit: received - 1 }, ctx);
  // A page that goes on without an offset has a link.
  return result.truncated && result.nextOffset === undefined;
}

/**
 * A server that takes no offset has only links to lead to more rows. The full page without a link was the last one when
 * links led to it, or when the server gives a link behind a smaller page.
 */
const endAt =
  <P extends Record<string, unknown>>(result: QueryResult<P>, earlier: EarlierPage) =>
  async (error: unknown) => {
    if (!isFirstOffsetRefused(error, earlier)) throw error;
    if (earlier.state.link || (await linksToMoreRows(earlier))) return { result };
    throw new HonuaValidationError(
      "Rows may remain: the server filled the page, gave neither a count nor a link to the next one, and refused an offset. Read the rows in parts, with a filter or a box",
      { code: "honua.query.end_unknown", cause: error },
    );
  };

interface NextPage extends Pick<PageState, "link"> {
  readonly truncated: boolean;
  readonly received: number;
  /** The count that an earlier page gave. */
  readonly counted?: number;
}

function requireRowsAsCounted(payload: Reply["payload"], { truncated, received, link, counted }: NextPage): void {
  // The page goes by that count for want of a link or a mark of its own.
  const wasCountedBefore = counted !== undefined && !link && !isMarked(payload);
  if (truncated && !received && wasCountedBefore)
    throw new HonuaValidationError(
      "The matching rows changed during the read: fewer are left than were counted. Read them again",
      { code: "honua.query.rows_changed" },
    );
}

/** An OData limit counts the rows of all linked pages together. Elsewhere it is the size of each page. */
function withRestOfLimit(query: HonuaQuery, delivered: number, { protocol }: PageContext): HonuaQuery {
  const isSharedLimit = protocol === "odata" && query.limit !== undefined;
  return isSharedLimit ? { ...query, limit: Math.max(0, query.limit - delivered) } : query;
}

async function readPage<P extends Record<string, unknown>>(
  query: HonuaQuery,
  ctx: PageContext,
  state: PageState = {},
): Promise<{ result: QueryResult<P>; total?: number }> {
  const start = performance.now();
  const { url, pushdown } = await buildRequest(query, ctx, state);
  const meta = { sourceId: ctx.id, protocol: ctx.protocol, start, pushdown };
  if (url === undefined) return { result: pageWithoutRows<P>(meta, query), total: 0 };
  if (query.limit === 0 && !ctx.isStatic) return { result: pageWithoutRows<P>(meta, query) };
  const { payload, effectiveUrl, contentCrs, seen, requested } = await fetchPage(url, ctx, state);
  const rows = await pageFeatures<P>(payload, effectiveUrl, ctx);
  seen?.add(requested).add(effectiveUrl);
  if (ctx.isStatic) return { result: answerFromFile<P>({ payload, rows, meta }, query) };
  const fields = pushdown.includes("fields") ? undefined : query.fields;
  const features = rows.map((row) => trimFeature(row, { fields, includeGeometry: query.includeGeometry }));

  const link = nextLink(payload, effectiveUrl, seen);
  const reported = firstCount(matchedRows(payload), ctx.protocol === "wfs" && payload.count, state.matched);
  const total = reported ?? firstCount(payload.count);
  if (state.countOnly && total !== undefined)
    return { result: makeQueryResult(meta, { features, truncated: false }), total };
  const matched = reported ?? (await countBehind({ payload, rows, state }, query, ctx));
  const received = features.length;
  const { delivered = 0 } = state;
  const wanted = withRestOfLimit(query, delivered, ctx);
  const { offset, truncated, nextOffset } = continuation(payload, wanted, { link, received, matched });
  requireRowsAsCounted(payload, { truncated, received, link, counted: state.matched });
  const crs = resultCrs(query, ctx, namedCrs({ payload, contentCrs, rows }));
  const result = makeQueryResult({ ...meta, crs }, { features, truncated, nextOffset });
  const track = state.track ?? trackPages(offset);
  track(result);
  if (!truncated) return { result, total };

  const next = { ...query, offset: nextOffset ?? offset + received };
  const nextState = { link, seen, track, matched, delivered: link ? delivered + received : 0 };
  const endWhenRefused = endAt(pageWithoutRows<P>(meta, query), { payload, matched, query, state, ctx, received });
  const nextPage = loadOnce(async () => (await readPage<P>(next, ctx, nextState).catch(endWhenRefused)).result);
  return { result: { ...result, nextPage }, total };
}

/** A file is searched in memory and in its own coordinate system, which need not have degrees. */
const asSent = (query: HonuaQuery, ctx: PageContext): HonuaQuery => (ctx.isStatic ? query : onGlobe(query));

export async function readQuery<P extends Record<string, unknown>>(query: HonuaQuery, ctx: PageContext) {
  requirePageBounds(query);
  return readPartPages<P>(
    splitLongList(asSent(query, ctx), ctx.protocol),
    async (part) => (await readPage<P>(part, ctx)).result,
  );
}

export const readCount = (query: HonuaQuery, ctx: PageContext): Promise<number> =>
  sumParts(splitMatches(asSent(query, ctx), ctx.protocol), (part) => countRows(part, ctx));

async function countRows(query: HonuaQuery, ctx: PageContext): Promise<number> {
  const { result, total } = await readPage(query, ctx, { countOnly: true });
  if (total !== undefined) return total;
  const isProbe = !ctx.isStatic && ctx.protocol in COUNT_PARAMS;
  let page = isProbe ? (await readPage(query, ctx)).result : result;
  let count = 0;
  for (;;) {
    count += page.features.length;
    if (!page.nextPage) return count;
    page = await page.nextPage();
  }
}

/** Ask a feature layer for the extent of its matching rows. Undefined when the server does not say. */
async function askExtent(query: HonuaQuery, ctx: PageContext): Promise<BBox | null | undefined> {
  const { url } = await buildLayerRequest({ ...query, includeGeometry: undefined }, ctx);
  const target = new URL(url);
  target.searchParams.set("returnExtentOnly", "true");
  target.searchParams.set("f", "json");
  const { payload } = await ctx.getJson(target.href, ctx.signal);
  if (Array.isArray(payload.features)) return undefined;
  if (payload.count === 0) return null;
  const { xmin, ymin, xmax, ymax } = (payload.extent ?? {}) as Readonly<Record<string, unknown>>;
  const bbox = [xmin, ymin, xmax, ymax];
  const crs = declaredCrs(payload.extent) ?? declaredCrs(payload) ?? CRS84;
  const isUsable = bbox.every(Number.isFinite) && crs === requestedCrs(query);
  return isUsable ? (bbox as BBox) : undefined;
}

/** The mark is hidden from comparisons and copies of the four numbers. */
const markComputed = (bbox: BBox): MatchingExtent =>
  Object.defineProperty<MatchingExtent>(bbox, "isComputedByClient", { value: true });

async function extentOfRows(query: HonuaQuery, ctx: PageContext): Promise<MatchingExtent | null> {
  let bbox: BBox | null = null;
  let page = await readQuery(everyMatch(query), ctx);
  for (;;) {
    bbox = unionBBox(bbox, computeFeaturesBBox(page.features));
    if (!page.nextPage) return bbox && markComputed(bbox);
    page = await page.nextPage();
  }
}

export async function readExtent(query: HonuaQuery, ctx: PageContext): Promise<MatchingExtent | null> {
  const [matches] = splitMatches(asSent(query, ctx), ctx.protocol);
  const answer = ctx.protocol === "geoservices" ? await askExtent(matches, ctx) : undefined;
  return answer === undefined ? extentOfRows(query, ctx) : answer;
}
