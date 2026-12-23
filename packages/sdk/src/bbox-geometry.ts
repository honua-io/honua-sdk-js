import type { BBox, Geometry, Position } from "geojson";

const boxRing = ([minX, minY]: Position, [maxX, maxY]: Position): Position[] => [
  [minX, minY],
  [maxX, minY],
  [maxX, maxY],
  [minX, maxY],
  [minX, minY],
];

/** The area of a box. One that crosses the antimeridian, with its west edge east of its east edge, has two parts. */
export function bboxToGeometry(bbox: BBox): Geometry {
  const lower = bbox.slice(0, 2);
  const upper = bbox.slice(bbox.length / 2);
  if (lower[0] <= upper[0]) return { type: "Polygon", coordinates: [boxRing(lower, upper)] };
  const [east, west] = [boxRing(lower, [180, upper[1]]), boxRing([-180, lower[1]], upper)];
  return { type: "MultiPolygon", coordinates: [[east], [west]] };
}
