import { isInstantText, isLongWholeNumber, looksLikeInstant } from "./cell-value.js";
import { isUuid } from "./text-search.js";
import type { QueryFeature, SourceField } from "./types.js";

/** A source gives a whole number that is too long for a number as its digits, which can also be the code of a text field. */
type InferredType = SourceField["type"] | "digits";

function typeOf(value: unknown): InferredType {
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  if (typeof value !== "string") return "json";
  if (isLongWholeNumber(value)) return "digits";
  return isInstantText(value) ? "date" : isUuid(value) ? "guid" : "string";
}

function commonType(known: InferredType | undefined, type: InferredType): InferredType {
  if (!known || known === type) return type;
  return [known, type].every((one) => one === "number" || one === "digits") ? "number" : "string";
}

/**
 * The fields of rows that come without a description of them, added to the ones that earlier rows showed. One with
 * values of several kinds is a text field.
 */
export function inferFields(features: readonly QueryFeature[], earlier: readonly SourceField[] = []): SourceField[] {
  const types = new Map<string, InferredType>(earlier.map(({ name, type }) => [name, type]));
  for (const { properties } of features) {
    for (const [name, value] of Object.entries(properties ?? {})) {
      const known = types.get(name);
      if (value == null || known === "string" || (known === "date" && looksLikeInstant(value))) continue;
      types.set(name, commonType(known, typeOf(value)));
    }
  }
  return Array.from(types, ([name, type]) => ({ name, type: type === "digits" ? "string" : type }));
}
