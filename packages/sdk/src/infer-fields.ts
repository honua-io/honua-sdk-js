import { isInstantText } from "./cell-value.js";
import { isUuid } from "./text-search.js";
import type { QueryFeature, SourceField } from "./types.js";

function typeOf(value: unknown): SourceField["type"] {
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  if (typeof value !== "string") return "json";
  return isInstantText(value) ? "date" : isUuid(value) ? "guid" : "string";
}

/**
 * The fields of rows that come without a description of them, added to the ones that earlier rows showed. One with
 * values of several kinds is a text field.
 */
export function inferFields(features: readonly QueryFeature[], earlier: readonly SourceField[] = []): SourceField[] {
  const types = new Map(earlier.map(({ name, type }) => [name, type]));
  for (const { properties } of features) {
    for (const [name, value] of Object.entries(properties ?? {})) {
      const known = types.get(name);
      if (value == null || known === "string") continue;
      const type = typeOf(value);
      if (known !== type) types.set(name, known ? "string" : type);
    }
  }
  return Array.from(types, ([name, type]) => ({ name, type }));
}
