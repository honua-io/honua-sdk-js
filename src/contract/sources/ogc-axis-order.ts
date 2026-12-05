import { mapGeometryPositions } from "../../core/geometry-positions.js";
import type { HonuaOgcFeatureResponse } from "../../core/types.js";
import { WMS_LATLON_GEOGRAPHIC_EPSG, parseEpsgCode } from "../../core/wms-axis.js";

type QueryCrs = string | number | undefined;

function epsgCodeOf(crs: string | number): number | undefined {
  if (typeof crs === "number") return Number.isInteger(crs) ? crs : undefined;
  const trimmed = crs.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : parseEpsgCode(trimmed);
}

/**
 * OGC API Features Part 2 answers a geographic EPSG CRS in its authority axis
 * order (latitude first), while the contract `Result` always carries
 * longitude-first GeoJSON positions.
 */
function isLatitudeFirstCrs(crs: QueryCrs): boolean {
  if (crs === undefined) return false;
  const code = epsgCodeOf(crs);
  return code !== undefined && WMS_LATLON_GEOGRAPHIC_EPSG.has(code);
}

function swapLeadingAxes(position: readonly number[]): readonly number[] {
  const [first, second, ...rest] = position;
  return [second as number, first as number, ...rest];
}

const BBOX_AXIS_SWAP: Readonly<Record<number, readonly number[]>> = {
  4: [1, 0, 3, 2],
  6: [1, 0, 2, 4, 3, 5],
};

function withSwappedBbox<T extends object>(value: T): T {
  const bbox = (value as { bbox?: unknown }).bbox;
  const order = Array.isArray(bbox) ? BBOX_AXIS_SWAP[bbox.length] : undefined;
  if (!Array.isArray(bbox) || order === undefined) return value;
  return { ...value, bbox: order.map((index) => bbox[index]) };
}

function swapGeometryAxes<G>(geometry: G): G {
  if (typeof geometry !== "object" || geometry === null) return geometry;
  return withSwappedBbox({ ...geometry, ...(mapGeometryPositions(geometry, swapLeadingAxes) as object) });
}

/** Return `features` with longitude-first positions when `crs` was answered latitude-first. */
export function inLongitudeFirstOrder(
  features: readonly HonuaOgcFeatureResponse[],
  crs: QueryCrs,
): readonly HonuaOgcFeatureResponse[] {
  if (!isLatitudeFirstCrs(crs)) return features;
  return features.map((feature) => withSwappedBbox({ ...feature, geometry: swapGeometryAxes(feature.geometry) }));
}
