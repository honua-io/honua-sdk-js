import type { Geometry, Position } from "geojson";
import { HonuaValidationError } from "./errors.js";

function positionsOf(geometry: Geometry): Position[] {
  switch (geometry.type) {
    case "GeometryCollection":
      return geometry.geometries.flatMap(positionsOf);
    case "Point":
      return [geometry.coordinates];
    case "LineString":
    case "MultiPoint":
      return geometry.coordinates;
    case "Polygon":
    case "MultiLineString":
      return geometry.coordinates.flat();
    case "MultiPolygon":
      return geometry.coordinates.flat(2);
  }
}

/** Whether the positions of a shape carry a height and a measure. A server reads them with one setting for the shape. */
export function heightAndMeasure(geometry: Geometry): { readonly hasZ: boolean; readonly hasM: boolean } {
  const sizes = new Set(positionsOf(geometry).map(({ length }) => length));
  if (sizes.size > 1 || Math.max(0, ...sizes) > 4)
    throw new HonuaValidationError(
      "Every position of a shape needs the same values: x and y, then a height and a measure",
    );
  return { hasZ: sizes.has(3) || sizes.has(4), hasM: sizes.has(4) };
}
