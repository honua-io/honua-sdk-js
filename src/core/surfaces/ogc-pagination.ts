import { type HonuaPageLimitBehavior, HonuaResultTruncatedError, enforcePageLimit } from "../page-limit.js";
import type { HonuaOgcFeatureCollectionResponse, HonuaOgcFeatureResponse, HonuaOgcLink } from "../types.js";
import { isObject } from "./helpers.js";

const OGC_NEXT_LINK_RESERVED_PARAMS: ReadonlySet<string> = new Set(["f", "limit"]);
const OGC_OFFSET_PARAM_NAMES: ReadonlySet<string> = new Set(["offset", "startindex"]);
const OGC_CURSOR_PARAM_NAMES: ReadonlySet<string> = new Set([
  "token",
  "nexttoken",
  "pagetoken",
  "continuationtoken",
  "resumptiontoken",
  "cursor",
  "next",
  "page",
  "searchafter",
  "scroll",
  "scrollid",
]);
const OGC_NEXT_LINK_PARSE_BASE = "https://placeholder.test";

interface OgcItemsCursor {
  readonly key: string;
  readonly params: Record<string, string>;
}

export interface OgcItemsPageRequest {
  readonly limit: number;
  readonly offset: number | undefined;
  readonly cursorParams: Record<string, string> | undefined;
}

export interface OgcItemsDrainOptions {
  readonly pageSize: number;
  readonly maxPages: number;
  readonly startOffset: number;
  readonly totalLimit?: number;
  /** Trailing rows of `totalLimit` requested only to detect more data; a read that falls short of them is complete. */
  readonly lookaheadRows?: number;
  readonly onPageLimit?: HonuaPageLimitBehavior;
}

/** Where a drained `/items` read stopped, and how many items the server last reported matching. */
export interface OgcItemsReadEnd {
  readonly itemsRead: number;
  readonly numberMatched: number | undefined;
}

/**
 * Page `/items` following server-advertised `rel="next"` links, falling back
 * to `limit`/`offset` arithmetic when no usable next link is present. When an
 * offset-addressed page ends the read (for example at the server's offset cap or
 * after it shortened or emptied a page) while `numberMatched` reports more
 * items and the read still lacks rows it needs, it fails with
 * {@link HonuaResultTruncatedError} instead of returning a partial result.
 */
export async function* drainOgcItemPages(
  fetchPage: (page: OgcItemsPageRequest) => Promise<HonuaOgcFeatureCollectionResponse>,
  options: OgcItemsDrainOptions,
): AsyncGenerator<HonuaOgcFeatureResponse[], OgcItemsReadEnd, undefined> {
  const { pageSize, maxPages, startOffset, totalLimit } = options;
  const seenCursorKeys = new Set<string>();
  const isRepeatedPage = repeatedPageDetector();
  let cursor: OgcItemsCursor | undefined;
  let numberMatched: number | undefined;
  let emitted = 0;
  let page = 0;
  for (; page < maxPages; page += 1) {
    const limit = nextPageLimit(options, emitted);
    if (limit < 1) break;
    const sentOffset = cursor === undefined ? startOffset + page * pageSize : undefined;
    const response = await fetchPage({ limit, offset: sentOffset, cursorParams: cursor?.params });
    if (typeof response.numberMatched === "number") numberMatched = response.numberMatched;
    const pageFeatures = extractOgcFeatures(response);
    if (pageFeatures.length === 0 || isRepeatedPage(pageFeatures)) {
      assertNeededItemsRead({ numberMatched, cursor, sentOffset, itemsInPage: 0, emitted, options });
      break;
    }

    yield pageFeatures;
    emitted += pageFeatures.length;

    const next = ogcNextItemsCursor(response.links, sentOffset);
    if (next !== undefined && !seenCursorKeys.has(next.key)) {
      seenCursorKeys.add(next.key);
      cursor = next;
      continue;
    }
    if (next === undefined && cursor === undefined && pageFeatures.length >= limit) continue;
    assertNeededItemsRead({ numberMatched, cursor, sentOffset, itemsInPage: pageFeatures.length, emitted, options });
    break;
  }
  const budgetMet = totalLimit !== undefined && emitted >= totalLimit;
  enforcePageLimit({ pagesRead: page, maxPages, onPageLimit: options.onPageLimit, budgetMet });
  return { itemsRead: startOffset + emitted, numberMatched };
}

function nextPageLimit(options: OgcItemsDrainOptions, emitted: number): number {
  const { pageSize, totalLimit } = options;
  return totalLimit === undefined ? pageSize : Math.min(pageSize, Math.max(0, totalLimit - emitted));
}

function repeatedPageDetector(): (pageFeatures: readonly HonuaOgcFeatureResponse[]) => boolean {
  const seenPageKeys = new Set<string>();
  return (pageFeatures) => {
    const pageKey = ogcPageIdentityKey(pageFeatures);
    if (pageKey === undefined) return false;
    if (seenPageKeys.has(pageKey)) return true;
    seenPageKeys.add(pageKey);
    return false;
  };
}

function cursorOffset(cursor: OgcItemsCursor): number | undefined {
  let offset: number | undefined;
  for (const [key, value] of Object.entries(cursor.params)) {
    const folded = ogcParamKey(key);
    if (OGC_CURSOR_PARAM_NAMES.has(folded)) return undefined;
    if (OGC_OFFSET_PARAM_NAMES.has(folded)) offset = Number(value);
  }
  return offset !== undefined && Number.isSafeInteger(offset) && offset >= 0 ? offset : undefined;
}

interface ReadEnd {
  readonly numberMatched: number | undefined;
  readonly cursor: OgcItemsCursor | undefined;
  readonly sentOffset: number | undefined;
  readonly itemsInPage: number;
  readonly emitted: number;
  readonly options: OgcItemsDrainOptions;
}

function assertNeededItemsRead(end: ReadEnd): void {
  const { totalLimit, lookaheadRows = 0 } = end.options;
  if (totalLimit !== undefined && end.emitted >= totalLimit - lookaheadRows) return;
  const pageOffset = end.cursor === undefined ? end.sentOffset : cursorOffset(end.cursor);
  const matched = end.numberMatched;
  if (pageOffset === undefined || matched === undefined) return;
  const itemsRead = pageOffset + end.itemsInPage;
  if (matched > itemsRead) throw new HonuaResultTruncatedError({ itemsRead, itemsMatched: matched });
}

export function withOgcItemsPage<T extends { extraParams?: Record<string, string | number | boolean> }>(
  request: T,
  page: OgcItemsPageRequest,
): T & { limit: number; offset: number | undefined } {
  return {
    ...request,
    limit: page.limit,
    offset: page.offset,
    ...(page.cursorParams ? { extraParams: { ...request.extraParams, ...page.cursorParams } } : {}),
  };
}

function ogcNextItemsCursor(
  links: readonly HonuaOgcLink[] | undefined,
  sentOffset: number | undefined,
): OgcItemsCursor | undefined {
  if (!links) return undefined;
  for (const link of links) {
    if (link.rel !== "next" || typeof link.href !== "string") continue;
    if (typeof link.type === "string" && link.type.includes("html")) continue;
    const cursor = ogcCursorFromHref(link.href, sentOffset);
    if (cursor !== undefined) return cursor;
  }
  return undefined;
}

function ogcParamKey(name: string): string {
  let folded = "";
  for (const char of name) {
    if (char === "-" || char === "_") continue;
    folded += char.toLowerCase();
  }
  return folded;
}

function ogcCursorFromHref(href: string, sentOffset: number | undefined): OgcItemsCursor | undefined {
  let url: URL;
  try {
    url = new URL(href, OGC_NEXT_LINK_PARSE_BASE);
  } catch {
    return undefined;
  }
  const { candidates, hasOpaqueCursor } = collectCursorCandidates(url.searchParams);
  const { params, hasPagingState } = filterCursorParams(candidates, { hasOpaqueCursor, sentOffset });
  if (!hasPagingState) return undefined;
  const entries = Object.entries(params).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { key: entries.map(([key, value]) => `${key}=${value}`).join("&"), params };
}

function collectCursorCandidates(searchParams: URLSearchParams): {
  candidates: Array<[string, string]>;
  hasOpaqueCursor: boolean;
} {
  const candidates: Array<[string, string]> = [];
  let hasOpaqueCursor = false;
  for (const [key, value] of searchParams) {
    if (OGC_NEXT_LINK_RESERVED_PARAMS.has(key)) continue;
    if (OGC_CURSOR_PARAM_NAMES.has(ogcParamKey(key))) hasOpaqueCursor = true;
    candidates.push([key, value]);
  }
  return { candidates, hasOpaqueCursor };
}

function filterCursorParams(
  candidates: readonly [string, string][],
  context: { readonly hasOpaqueCursor: boolean; readonly sentOffset: number | undefined },
): { params: Record<string, string>; hasPagingState: boolean } {
  const { hasOpaqueCursor, sentOffset } = context;
  const params: Record<string, string> = {};
  let hasPagingState = false;
  for (const [key, value] of candidates) {
    const folded = ogcParamKey(key);
    const isOffset = OGC_OFFSET_PARAM_NAMES.has(folded);
    if (isOffset && (hasOpaqueCursor || (sentOffset !== undefined && Number(value) === sentOffset))) continue;
    if (isOffset || OGC_CURSOR_PARAM_NAMES.has(folded)) hasPagingState = true;
    params[key] = value;
  }
  return { params, hasPagingState };
}

function ogcPageIdentityKey(features: readonly HonuaOgcFeatureResponse[]): string | undefined {
  const ids: string[] = [];
  for (const feature of features) {
    const id = feature?.id;
    if (typeof id !== "string" && typeof id !== "number") return undefined;
    ids.push(String(id));
  }
  return JSON.stringify(ids);
}

function extractOgcFeatures(response: unknown): HonuaOgcFeatureResponse[] {
  if (!isObject(response) || !Array.isArray(response.features)) return [];
  return response.features as HonuaOgcFeatureResponse[];
}
