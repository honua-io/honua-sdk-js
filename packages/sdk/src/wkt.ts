import type { Geometry, Position } from "geojson";

const pair = ([x, y]: Position): string => `${x} ${y}`;
const path = (positions: readonly Position[]): string => `(${positions.map(pair).join(",")})`;
const paths = (parts: readonly Position[][]): string => `(${parts.map(path).join(",")})`;

function wktBody(geometry: Geometry): string {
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
      return `(${geometry.geometries.map(toWkt).join(",")})`;
  }
}

/** Well-known text in two dimensions, for filter expressions. */
export const toWkt = (geometry: Geometry): string => {
  const empty = geometry.type === "GeometryCollection" ? !geometry.geometries.length : !geometry.coordinates.length;
  return `${geometry.type.toUpperCase()}${empty ? " EMPTY" : wktBody(geometry)}`;
};
