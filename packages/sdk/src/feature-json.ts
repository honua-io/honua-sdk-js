import { HonuaValidationError } from "./errors.js";

/** Beyond every 64-bit integer, so a number of that size is a double. */
const INT64_RANGE = 2 ** 64;

/** Retain integer tokens exactly when they cannot round-trip through a JS number. One with a point or an exponent is a double. */
export function parseFeatureJson(text: string): Record<string, unknown> {
  return JSON.parse(text, (_key, value, context?: { source?: string }) => {
    if (typeof value !== "number" || !Number.isInteger(value) || Number.isSafeInteger(value)) return value;
    if (context?.source) return /^-?\d+$/.test(context.source) ? context.source : value;
    if (Math.abs(value) >= INT64_RANGE) return value;
    throw new HonuaValidationError("Cannot represent this integer exactly. Request string-encoded Int64 values.");
  });
}
