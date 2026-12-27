import { HonuaValidationError } from "./errors.js";

/** Real shapes have a few levels. More would exhaust the call stack of whatever reads them. */
const MAX_GEOMETRY_DEPTH = 32;

export function requireGeometryDepth(depth: number): void {
  if (depth <= MAX_GEOMETRY_DEPTH) return;
  const code = "honua.geometry.too_deep";
  throw new HonuaValidationError(`A geometry has more than ${MAX_GEOMETRY_DEPTH} levels of collections`, { code });
}
