import { HonuaValidationError } from "./errors.js";
import type { FeatureEdits } from "./types.js";

const DEFAULT_ID_FIELD = "OBJECTID";

export function resolveUpdateIds<P extends Record<string, unknown>>(
  edits: FeatureEdits<P>,
  field = DEFAULT_ID_FIELD,
): FeatureEdits<P> {
  if (!edits.updates?.length) return edits;
  const updates = edits.updates.map((feature) => {
    let id = feature.id;
    for (const [key, value] of Object.entries(feature.properties ?? {})) {
      if (key.toLowerCase() !== field.toLowerCase()) continue;
      if (
        (typeof value !== "string" && typeof value !== "number") ||
        (id !== undefined && String(id) !== String(value))
      ) {
        throw new HonuaValidationError("Feature id disagrees with the object ID attribute");
      }
      id ??= value;
    }
    if (typeof id === "string" ? !id.trim() : !Number.isFinite(id)) {
      throw new HonuaValidationError("Update requires feature.id or an object ID attribute");
    }
    return id === feature.id ? feature : { ...feature, id };
  });
  return { ...edits, updates };
}
