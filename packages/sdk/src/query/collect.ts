import type { FeatureCollection, Geometry } from "geojson";
import { crsName, requestedEpsg } from "../crs.js";
import { HonuaValidationError, assertNotAborted } from "../errors.js";
import { trackPages } from "../page-tracker.js";
import type { HonuaQuery, HonuaSource, QueryFeature, QueryResult } from "../types.js";

export interface CollectedFeatures<P> extends FeatureCollection<Geometry | null, P> {
  /** True when the limit ended the collection and matching rows may remain unread. */
  readonly truncated: boolean;
  /** Coordinate system of the geometries; `null` when the file leaves it undefined. */
  readonly crs: string | null;
}

/** The page after this one. The last page asks only for the rows that are still wanted. */
function readNext<P extends Record<string, unknown>>(
  page: QueryResult<P>,
  wantedRows: number,
  readAt: (offset: number, limit: number) => Promise<QueryResult<P>>,
): Promise<QueryResult<P>> {
  if (page.nextOffset !== undefined && wantedRows < page.features.length) return readAt(page.nextOffset, wantedRows);
  if (!page.nextPage) throw new HonuaValidationError("Truncated query result has no continuation");
  return page.nextPage();
}

/** Collect pages up to a total limit. The initial offset is applied once, even with opaque continuations. */
export async function queryAll<P extends Record<string, unknown>>(
  source: HonuaSource<P>,
  query: HonuaQuery = {},
  options: { readonly signal?: AbortSignal } = {},
): Promise<CollectedFeatures<P>> {
  const { offset = 0, limit } = query;
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0))
  ) {
    throw new HonuaValidationError("Offset and limit must be non-negative safe integers");
  }
  const features: QueryFeature<P>[] = [];
  const collection = { type: "FeatureCollection" as const, features };
  assertNotAborted(options.signal);
  if (limit === 0) return { ...collection, truncated: true, crs: crsName(requestedEpsg(query)) };
  const track = trackPages(offset);
  let page = await source.query(query, options);
  const { crs } = page;
  for (;;) {
    assertNotAborted(options.signal);
    track(page);
    const wanted = page.features.slice(0, limit === undefined ? undefined : limit - features.length);
    for (const feature of wanted) features.push(feature);
    if (features.length === limit) {
      return { ...collection, crs, truncated: page.truncated || wanted.length < page.features.length };
    }
    if (!page.truncated) return { ...collection, crs, truncated: false };
    const wantedRows = (limit ?? Number.POSITIVE_INFINITY) - features.length;
    page = await readNext(page, wantedRows, (at, rows) => source.query({ ...query, offset: at, limit: rows }, options));
  }
}
