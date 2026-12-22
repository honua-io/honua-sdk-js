import type { BBox, Feature, Geometry } from "geojson";
import { HonuaValidationError } from "./errors.js";
import { applyQueryInMemory, computeFeaturesBBox } from "./filter.js";
import { rowToFeature } from "./odata/codec.js";
import { extractFeatures, makeQueryResult } from "./protocols-result.js";
import { type QueryContext, buildQueryUrl } from "./protocols.js";
import type { HonuaQuery, QueryResult } from "./types.js";

interface PageContext extends QueryContext {
  readonly geometryProperty?: string;
  readonly objectIdField?: string;
  readonly getJson: (url: string, signal?: AbortSignal) => Promise<{ payload: Record<string, unknown>; url: string }>;
  readonly signal?: AbortSignal;
}

const isStr = (v: unknown): v is string => typeof v === "string";
const isTruncated = (p: Record<string, unknown>) => Boolean(p.truncated ?? p.exceededTransferLimit);

function getLinkUrls(p: Record<string, unknown>, rel: string, baseUrl: string): string[] {
  if (!Array.isArray(p.links)) return [];
  return (p.links as Array<{ rel?: unknown; href?: unknown }>).flatMap((l) =>
    l?.rel === rel && isStr(l.href) && l.href ? [new URL(l.href, baseUrl).toString()] : [],
  );
}

function extractNextPageUrl(p: Record<string, unknown>, baseUrl: string): string | undefined {
  const odataNext = p["@odata.nextLink"];
  return isStr(odataNext) && odataNext ? new URL(odataNext, baseUrl).toString() : getLinkUrls(p, "next", baseUrl)[0];
}

interface PageState {
  readonly countOnly?: boolean;
  readonly link?: string;
  readonly seen?: Set<string>;
  readonly trackWfs?: (features: readonly Feature[]) => void;
  readonly matched?: number;
}

async function pageFeatures<P extends Record<string, unknown>>(
  payload: Record<string, unknown>,
  url: string,
  ctx: PageContext,
): Promise<Feature<Geometry, P>[]> {
  if (ctx.protocol === "odata" && Array.isArray(payload.value)) {
    return payload.value.map(
      (row) => rowToFeature<P>(row, ctx.geometryProperty, ctx.objectIdField) as Feature<Geometry, P>,
    );
  }
  const raw = extractFeatures<P>(payload);
  if (ctx.protocol !== "stac" || raw.length) return raw;
  const items = await Promise.all(getLinkUrls(payload, "item", url).map((href) => ctx.getJson(href, ctx.signal)));
  return items.flatMap(({ payload: it }) =>
    it?.type === "Feature" ? [it as unknown as Feature<Geometry, P>] : extractFeatures<P>(it),
  );
}

function pageTarget(url: string, ctx: PageContext, state: PageState) {
  const target = new URL(state.link ?? url);
  if (state.countOnly && ctx.protocol === "geoservices") {
    target.searchParams.set("returnCountOnly", "true");
    target.searchParams.set("f", "json");
  }
  const seen = state.seen ?? new Set<string>();
  if (seen.has(target.href)) throw new HonuaValidationError("Repeated pagination link");
  seen.add(target.href);
  return { target, seen };
}

function pageTotal(payload: Record<string, unknown>): number | undefined {
  for (const n of [payload.numberMatched, payload.totalFeatures, payload["@odata.count"], payload.count]) {
    const count = isStr(n) && /^\d+$/.test(n) ? Number(n) : n;
    if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0) return count;
  }
  return undefined;
}

function createWfsTracker() {
  const prior = new Set<string | number>();
  return (features: readonly Feature[]) => {
    for (const feature of features) {
      if (feature.id === undefined) continue;
      if (prior.has(feature.id)) throw new HonuaValidationError("WFS pagination repeated a feature ID");
      prior.add(feature.id);
    }
  };
}

async function fetchPage(url: string, ctx: PageContext, state: PageState) {
  if (ctx.isStatic) {
    const { payload, url: effectiveUrl } = await ctx.getJson(url, ctx.signal);
    return { payload, effectiveUrl, seen: undefined };
  }
  const { target, seen } = pageTarget(url, ctx, state);
  const { payload, url: effectiveUrl } = await ctx.getJson(target.href, ctx.signal);
  if (effectiveUrl !== target.href && seen.has(effectiveUrl))
    throw new HonuaValidationError("Repeated pagination link");
  seen.add(effectiveUrl);
  return { payload, effectiveUrl, seen };
}

function continuation(
  payload: Record<string, unknown>,
  query: HonuaQuery,
  { link, received, matched }: { link?: string; received: number; matched?: number },
) {
  const offset = query.offset ?? 0;
  const moreMatches = matched !== undefined && offset + received < matched;
  const truncated =
    !!link ||
    moreMatches ||
    isTruncated(payload) ||
    (typeof payload.nextOffset === "number" && payload.nextOffset > offset);
  const nextOffset =
    typeof payload.nextOffset === "number"
      ? payload.nextOffset
      : !link && (truncated || (query.limit !== undefined && received >= query.limit))
        ? offset + received
        : undefined;
  return { offset, truncated, nextOffset };
}

export async function readPage<P extends Record<string, unknown>>(
  query: HonuaQuery,
  ctx: PageContext,
  state: PageState = {},
): Promise<{ result: QueryResult<P>; total?: number }> {
  const start = performance.now();
  const { url, pushdown } = buildQueryUrl(query, ctx);
  const meta = { sourceId: ctx.id, protocol: ctx.protocol, start, pushdown };
  if (query.limit === 0) return { result: makeQueryResult<P>(meta, { features: [], truncated: false }) };
  const { payload, effectiveUrl, seen } = await fetchPage(url, ctx, state);
  const features = await pageFeatures<P>(payload, effectiveUrl, ctx);
  if (ctx.protocol === "odata" && query.includeGeometry === false) {
    for (const feature of features) feature.geometry = null as unknown as Geometry;
  }
  if (ctx.isStatic) return { result: makeQueryResult(meta, applyQueryInMemory(features, query)) };

  const link = extractNextPageUrl(payload, effectiveUrl);
  const wfs = ctx.protocol === "wfs";
  const total = pageTotal(payload) ?? state.matched;
  const trackWfs = wfs ? (state.trackWfs ?? createWfsTracker()) : undefined;
  trackWfs?.(features);
  const matched = wfs ? total : undefined;
  const { offset, truncated, nextOffset } = continuation(payload, query, { link, received: features.length, matched });
  const result = makeQueryResult(meta, { features, truncated, nextOffset });
  if (!truncated) return { result, total };

  let pending: Promise<QueryResult<P>> | undefined;
  const nextPage = async (): Promise<QueryResult<P>> => {
    const next = nextOffset ?? offset + features.length;
    if (!link && next <= offset) throw new HonuaValidationError("Pagination did not advance");
    pending ??= readPage<P>({ ...query, offset: next }, ctx, {
      link,
      seen,
      trackWfs,
      matched,
    }).then((page) => page.result);
    return pending;
  };
  return { result: { ...result, nextPage }, total };
}

export async function readCount(query: HonuaQuery, ctx: PageContext): Promise<number> {
  const { result, total } = await readPage({ ...query, includeGeometry: false }, ctx, { countOnly: true });
  if (total !== undefined) return total;
  let count = 0;
  let page = result;
  for (;;) {
    count += page.features.length;
    if (!page.nextPage) return count;
    page = await page.nextPage();
  }
}

export async function readExtent(query: HonuaQuery, ctx: PageContext): Promise<BBox | null> {
  let bbox: BBox | null = null;
  let { result: page } = await readPage(query, ctx);
  for (;;) {
    const b = computeFeaturesBBox(page.features);
    if (b)
      bbox = bbox
        ? [Math.min(bbox[0], b[0]), Math.min(bbox[1], b[1]), Math.max(bbox[2], b[2]), Math.max(bbox[3], b[3])]
        : b;
    if (!page.nextPage) return bbox;
    page = await page.nextPage();
  }
}
