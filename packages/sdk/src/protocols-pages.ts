import type { BBox, Feature, Geometry } from "geojson";
import { HonuaValidationError } from "./errors.js";
import { applyQueryInMemory, computeFeaturesBBox } from "./filter.js";
import { rowToFeature } from "./odata/codec.js";
import { firstCount, linkHrefs, matchedRows, moreRowsRemain, nextPageHref } from "./page-signals.js";
import { trackPages } from "./page-tracker.js";
import { extractFeatures, makeQueryResult } from "./protocols-result.js";
import { type QueryContext, buildQueryUrl } from "./protocols.js";
import type { HonuaQuery, QueryResult } from "./types.js";

interface PageContext extends QueryContext {
  readonly geometryProperty?: string;
  readonly objectIdField?: string;
  readonly getJson: (url: string, signal?: AbortSignal) => Promise<{ payload: Record<string, unknown>; url: string }>;
  readonly signal?: AbortSignal;
}

interface PageState {
  readonly countOnly?: boolean;
  readonly link?: string;
  readonly seen?: Set<string>;
  readonly track?: ReturnType<typeof trackPages>;
  readonly matched?: number;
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
  const { offset = 0, limit } = query;
  const truncated = moreRowsRemain(payload, { offset, received, limit, knownMatches: matched });
  const inferredOffset = truncated && !link ? offset + received : undefined;
  const nextOffset = typeof payload.nextOffset === "number" ? payload.nextOffset : inferredOffset;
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
    for (const feature of features) feature.geometry = null;
  }
  if (ctx.isStatic) return { result: makeQueryResult(meta, applyQueryInMemory(features, query)) };

  const nextHref = nextPageHref(payload);
  const link = nextHref && new URL(nextHref, effectiveUrl).toString();
  if (link && seen?.has(link)) throw new HonuaValidationError("Repeated pagination link");
  const wfsMatches = ctx.protocol === "wfs" ? firstCount(payload.count) : undefined;
  const matched = matchedRows(payload) ?? wfsMatches ?? state.matched;
  const total = matched ?? firstCount(payload.count);
  const { offset, truncated, nextOffset } = continuation(payload, query, { link, received: features.length, matched });
  const result = makeQueryResult(meta, { features, truncated, nextOffset });
  const track = state.track ?? trackPages(offset);
  track(result);
  if (!truncated) return { result, total };

  let pending: Promise<QueryResult<P>> | undefined;
  const nextPage = async (): Promise<QueryResult<P>> => {
    const next = nextOffset ?? offset + features.length;
    pending ??= readPage<P>({ ...query, offset: next }, ctx, {
      link,
      seen,
      track,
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
