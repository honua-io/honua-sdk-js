import { HonuaValidationError } from "./errors.js";
import type { QueryResult } from "./types.js";

/** Opaque server links can advance across empty pages. Validate only observable progress. */
export function trackPages(initialOffset: number) {
  let offset = initialOffset;
  const seen = new WeakSet<object>();
  const seenIds = new Set<string | number>();
  return (page: QueryResult) => {
    if (seen.has(page)) throw new HonuaValidationError("Repeated pagination result");
    seen.add(page);
    if (page.truncated || seenIds.size || page.receipt?.protocol === "wfs") {
      for (const { id } of page.features) {
        if (id == null) continue;
        if (seenIds.has(id)) throw new HonuaValidationError("Repeated feature IDs during pagination");
        seenIds.add(id);
      }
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
