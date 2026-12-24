import type { QueryFeature, SourceField } from "./types.js";

/** The fields of rows that come without a description of them. */
export function inferFields(features: readonly QueryFeature[]): SourceField[] {
  const seen = new Map<string, SourceField["type"]>();
  for (const f of features.slice(0, 20)) {
    for (const [k, v] of Object.entries(f.properties ?? {})) {
      if (seen.has(k) || v == null) continue;
      const t = typeof v;
      seen.set(k, t === "number" || t === "boolean" || t === "string" ? t : "json");
    }
  }
  return Array.from(seen, ([name, type]) => ({ name, type }));
}
