import type { BBox, Geometry, Position } from "geojson";

const boxRing = (minX: number, minY: number, maxX: number, maxY: number): Position[] => [
  [minX, minY],
  [maxX, minY],
  [maxX, maxY],
  [minX, maxY],
  [minX, minY],
];

/** The area of a box. One that crosses the antimeridian, with its west edge east of its east edge, has two parts. */
export function bboxToGeometry(bbox: BBox): Geometry {
  const [minX, minY] = bbox;
  const [maxX, maxY] = bbox.slice(bbox.length / 2);
  if (minX <= maxX) return { type: "Polygon", coordinates: [boxRing(minX, minY, maxX, maxY)] };
  return { type: "MultiPolygon", coordinates: [[boxRing(minX, minY, 180, maxY)], [boxRing(-180, minY, maxX, maxY)]] };
}
