import type { FeatureCollection, Geometry } from "geojson";
import { HonuaValidationError, assertNotAborted } from "../errors.js";
import { trackPages } from "../page-tracker.js";
import type { HonuaQuery, HonuaSource, QueryFeature } from "../types.js";

export type { QueryFeature } from "../types.js";

/** Collect pages up to a total limit. The initial offset is applied once, even with opaque continuations. */
export async function queryAll<P extends Record<string, unknown>>(
  source: HonuaSource<P>,
  query: HonuaQuery = {},
  options: { readonly signal?: AbortSignal } = {},
): Promise<FeatureCollection<Geometry | null, P>> {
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
  if (limit === 0) return collection;
  const track = trackPages(offset);
  let page = await source.query(query, options);
  for (;;) {
    assertNotAborted(options.signal);
    track(page);
    for (const feature of page.features) {
      features.push(feature);
      if (features.length === limit) return collection;
    }
    if (!page.truncated) return collection;
    if (!page.nextPage) throw new HonuaValidationError("Truncated query result has no continuation");
    page = await page.nextPage();
  }
}
