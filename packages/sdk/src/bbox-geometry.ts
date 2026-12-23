import type { BBox, Geometry, Position } from "geojson";

const boxRing = ([minX, minY]: Position, [maxX, maxY]: Position): Position[] => [
  [minX, minY],
  [maxX, minY],
  [maxX, maxY],
  [minX, maxY],
  [minX, minY],
];

/** The west, south, east and north side of a box, which can also have heights. */
export function flatBBox(bbox: BBox): [number, number, number, number] {
  const upper = bbox.length / 2;
  return [bbox[0], bbox[1], bbox[upper], bbox[upper + 1]];
}

/** The area of a box. One that crosses the antimeridian, with its west edge east of its east edge, has two parts. */
export function bboxToGeometry(bbox: BBox): Geometry {
  const [minX, minY, maxX, maxY] = flatBBox(bbox);
  const [lower, upper] = [
    [minX, minY],
    [maxX, maxY],
  ];
  if (lower[0] <= upper[0]) return { type: "Polygon", coordinates: [boxRing(lower, upper)] };
  const [east, west] = [boxRing(lower, [180, upper[1]]), boxRing([-180, lower[1]], upper)];
  return { type: "MultiPolygon", coordinates: [[east], [west]] };
}
