import type { BBox } from "geojson";
import { sidesMeet } from "../bbox-geometry.js";
import { epsgCode } from "../crs.js";
import { HonuaCapabilityNotSupportedError } from "../errors.js";
import { computeGeometryBBox } from "../filter.js";
import type { HonuaQuery } from "../types.js";
import { fitsDegrees, isLonLat } from "./degrees.js";

/** The box around everything that can match, or null when the query looks everywhere. */
export const queryBox = ({ bbox, intersects, within, contains }: HonuaQuery): BBox | null =>
  bbox ?? computeGeometryBBox(intersects ?? within ?? contains);

interface StoredRows {
  readonly crs?: string | null;
  /** Finds where the rows are, when that is known. */
  readonly locate: () => BBox | null | undefined;
}

/** Whether a query looks in degrees for rows that do not say to be in degrees. */
export function asksInDegrees(query: HonuaQuery, crs?: string | null): boolean {
  const area = queryBox(query);
  return area !== null && fitsDegrees(area) && !(crs && isLonLat(crs));
}

/**
 * Refuse an area in degrees over rows that are not in degrees, where it would match nothing or the wrong rows. An area
 * that touches rows in a system without a code can be in their own unit, so it is accepted.
 */
export function requireAreaInRowUnits(
  query: HonuaQuery,
  { protocol, id }: { readonly protocol: string; readonly id: string },
  { crs, locate }: StoredRows,
): void {
  const area = queryBox(query);
  const bbox = asksInDegrees(query, crs) ? locate() : null;
  if (!area || !bbox || fitsDegrees(bbox)) return;
  if (!(crs && epsgCode(crs)) && sidesMeet(area, bbox)) return;
  throw new HonuaCapabilityNotSupportedError(`an area in degrees over ${crs ?? "undefined"} coordinates`, protocol, id);
}
