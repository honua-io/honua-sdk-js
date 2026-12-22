import type { Feature, FeatureCollection, Geometry } from "geojson";
import { HonuaValidationError } from "../errors.js";
import type { HonuaQuery, HonuaSource, QueryResult } from "../types.js";

/** Opaque server links can advance across empty pages. Validate only observable progress. */
function trackPages(initialOffset: number) {
  let offset = initialOffset;
  const seen = new WeakSet<object>();
  const idPages = new Set<string>();
  return (page: QueryResult) => {
    if (seen.has(page)) throw new HonuaValidationError("Repeated pagination result");
    seen.add(page);
    if (page.features.length && page.features.every((f) => f.id != null)) {
      const ids = JSON.stringify(page.features.map((f) => f.id));
      if (idPages.has(ids)) throw new HonuaValidationError("Repeated feature IDs across pages");
      idPages.add(ids);
    }
    if (!page.truncated) return;
    if (page.nextOffset !== undefined) {
      if (!Number.isSafeInteger(page.nextOffset) || page.nextOffset <= offset)
        throw new HonuaValidationError("Pagination did not advance");
      offset = page.nextOffset;
    } else if (page.nextPage) {
      if (seen.has(page.nextPage)) throw new HonuaValidationError("Repeated pagination continuation");
      seen.add(page.nextPage);
    }
  };
}

/** Collect pages up to a total limit. The initial offset is applied once, even with opaque continuations. */
export async function queryAll<P extends Record<string, unknown>>(
  source: HonuaSource<P>,
  query: HonuaQuery = {},
  options: { readonly signal?: AbortSignal } = {},
): Promise<FeatureCollection<Geometry, P>> {
  const { offset = 0, limit } = query;
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0))
  ) {
    throw new HonuaValidationError("Offset and limit must be non-negative safe integers");
  }
  const features: Feature<Geometry, P>[] = [];
  const collection = { type: "FeatureCollection" as const, features };
  options.signal?.throwIfAborted();
  if (limit === 0) return collection;
  const track = trackPages(offset);
  let page = await source.query(query, options);
  for (;;) {
    options.signal?.throwIfAborted();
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
