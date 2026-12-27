import type { Geometry, Position } from "geojson";
import { HonuaValidationError } from "./errors.js";
import { requireGeometryDepth } from "./geometry-depth.js";

const pair = ([x, y]: Position): string => {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    throw new HonuaValidationError("WKT position must have at least two finite coordinates");
  }
  return `${x} ${y}`;
};
const path = (positions: readonly Position[]): string => `(${positions.map(pair).join(",")})`;
const paths = (parts: readonly Position[][]): string => `(${parts.map(path).join(",")})`;

function wktBody(geometry: Geometry, depth: number): string {
  switch (geometry.type) {
    case "Point":
      return path([geometry.coordinates]);
    case "MultiPoint":
      return paths(geometry.coordinates.map((position) => [position]));
    case "LineString":
      return path(geometry.coordinates);
    case "Polygon":
    case "MultiLineString":
      return paths(geometry.coordinates);
    case "MultiPolygon":
      return `(${geometry.coordinates.map(paths).join(",")})`;
    case "GeometryCollection":
      return `(${geometry.geometries.map((child) => formatWkt(child, depth + 1)).join(",")})`;
  }
}

function formatWkt(geometry: Geometry, depth: number): string {
  requireGeometryDepth(depth);
  const empty = geometry.type === "GeometryCollection" ? !geometry.geometries.length : !geometry.coordinates.length;
  return `${geometry.type.toUpperCase()}${empty ? " EMPTY" : wktBody(geometry, depth)}`;
}

/** Well-known text in two dimensions, for filter expressions. */
export const toWkt = (geometry: Geometry): string => formatWkt(geometry, 1);
