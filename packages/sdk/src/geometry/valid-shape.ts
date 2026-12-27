import type { Geometry } from "geojson";
import { HonuaValidationError } from "../errors.js";
import { requireGeometryDepth } from "../geometry-depth.js";

type Check = (coordinates: unknown) => string | undefined;

const MIN_RING_POSITIONS = 4;
const MAX_LATITUDE = 90;

const isEmpty = (coordinates: unknown) => Array.isArray(coordinates) && coordinates.length === 0;

const checkPosition: Check = (position) => {
  const [longitude, latitude] = Array.isArray(position) ? position : [];
  const isInDegrees = Number.isFinite(longitude) && Number.isFinite(latitude) && Math.abs(latitude) <= MAX_LATITUDE;
  if (isInDegrees) return;
  return `${Array.isArray(position) ? `[${position}]` : position} is not a position in degrees`;
};

const checkPoint: Check = (position) => (isEmpty(position) ? undefined : checkPosition(position));

const checkEach =
  (check: Check): Check =>
  (parts) => {
    if (!Array.isArray(parts)) return `${parts} is not a list of coordinates`;
    for (const part of parts) {
      const problem = check(part);
      if (problem) return problem;
    }
  };

const checkLine: Check = (line) =>
  checkEach(checkPosition)(line) ?? ((line as unknown[]).length === 1 ? "a line has only one position" : undefined);

const checkRing: Check = (ring) => {
  const problem = checkEach(checkPosition)(ring);
  if (problem || isEmpty(ring)) return problem;
  const positions = ring as readonly (readonly number[])[];
  const [first, last] = [positions[0], positions[positions.length - 1]];
  const isClosed = first[0] === last[0] && first[1] === last[1];
  if (positions.length < MIN_RING_POSITIONS || !isClosed)
    return "a ring needs four positions or more, and the last one must repeat the first";
};

const checkPolygon: Check = (rings) => {
  const problem = checkEach(checkRing)(rings);
  if (problem) return problem;
  const [outer, ...holes] = rings as readonly unknown[];
  if (isEmpty(outer) && !holes.every(isEmpty)) return "a hole has no ring around it";
};

const CHECKS: Readonly<Record<string, Check>> = {
  Point: checkPoint,
  MultiPoint: checkEach(checkPoint),
  LineString: checkLine,
  MultiLineString: checkEach(checkLine),
  Polygon: checkPolygon,
  MultiPolygon: checkEach(checkPolygon),
};

function problemOf(geometry: Geometry | null | undefined, depth = 1): string | undefined {
  requireGeometryDepth(depth);
  if (!geometry) return `${geometry} is not a geometry`;
  if (geometry.type === "GeometryCollection") {
    if (!Array.isArray(geometry.geometries)) return "a collection has no `geometries`";
    return geometry.geometries.map((child) => problemOf(child, depth + 1)).find(Boolean);
  }
  const check = Object.hasOwn(CHECKS, geometry.type) ? CHECKS[geometry.type] : undefined;
  return check ? check(geometry.coordinates) : `"${geometry.type}" is not a type of geometry`;
}

/** Refuse a shape that a geometry library cannot measure. A shape without positions is valid. */
export function requireValidShape(geometry: Geometry | null | undefined): asserts geometry {
  const problem = problemOf(geometry);
  if (problem) throw new HonuaValidationError(`Invalid shape: ${problem}`);
}
