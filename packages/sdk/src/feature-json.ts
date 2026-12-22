import { HonuaValidationError } from "./errors.js";

/** Retain integer tokens exactly when they cannot round-trip through a JS number. */
export function parseFeatureJson(text: string): Record<string, unknown> {
  return JSON.parse(text, (_key, value, context?: { source?: string }) => {
    if (typeof value !== "number" || !Number.isInteger(value) || Number.isSafeInteger(value)) return value;
    if (context?.source && /^-?\d+$/.test(context.source)) return context.source;
    throw new HonuaValidationError("Cannot represent this integer exactly. Request string-encoded Int64 values.");
  });
}

export async function readFeatureJson(response: Response): Promise<Record<string, unknown>> {
  return parseFeatureJson(await response.text());
}
