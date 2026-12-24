type Payload = Readonly<Record<string, unknown>>;

interface PageProgress {
  readonly offset?: number;
  readonly received?: number;
  readonly limit?: number;
  /** Match count from an earlier page, for servers that report it only once. */
  readonly knownMatches?: number;
}

const COMPLETE: PageProgress = {};
const isObject = (value: unknown): value is Payload => Boolean(value && typeof value === "object");

/** The first of these values that is a non-negative whole number. */
export function firstCount(...values: readonly unknown[]): number | undefined {
  for (const value of values) {
    const count = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
    if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0) return count;
  }
  return undefined;
}

export const matchedRows = (payload: Payload): number | undefined =>
  firstCount(payload.numberMatched, payload.totalFeatures, payload["@odata.count"]);

export function linkHrefs(payload: Payload, rel: string): string[] {
  if (!Array.isArray(payload.links)) return [];
  return payload.links.flatMap((link: unknown) =>
    isObject(link) && link.rel === rel && typeof link.href === "string" && link.href ? [link.href] : [],
  );
}

export function nextPageHref(payload: Payload): string | undefined {
  const odataNext = payload["@odata.nextLink"];
  return typeof odataNext === "string" && odataNext ? odataNext : linkHrefs(payload, "next")[0];
}

/** GeoServices REST puts the flag at the top level of a JSON reply and under `properties` in a GeoJSON one. */
function transferLimitFlags(payload: Payload): unknown[] {
  const nested = isObject(payload.properties) ? payload.properties.exceededTransferLimit : undefined;
  return [payload.truncated, payload.exceededTransferLimit, nested].filter((flag) => flag != null);
}

/** Whether a reply says in any way that rows remain, or that none do. */
export const isMarked = (payload: Payload): boolean =>
  transferLimitFlags(payload).length > 0 ||
  nextPageHref(payload) !== undefined ||
  typeof payload.nextOffset === "number" ||
  matchedRows(payload) !== undefined;

/** The one place that decides whether a reply left matching rows on the server. */
export function moreRowsRemain(payload: Payload, page: PageProgress = COMPLETE): boolean {
  const { offset = 0, received = 0, limit } = page;
  const flags = transferLimitFlags(payload);
  if (flags.some(Boolean) || nextPageHref(payload) !== undefined) return true;
  if (typeof payload.nextOffset === "number" && payload.nextOffset > offset) return true;
  const matched = matchedRows(payload) ?? page.knownMatches;
  if (matched !== undefined) return offset + received < matched;
  return flags.length === 0 && received > 0 && limit !== undefined && received >= limit;
}
