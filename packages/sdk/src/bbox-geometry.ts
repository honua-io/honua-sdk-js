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

type Sides = ReturnType<typeof flatBBox>;

/** Whether a box can be in degrees, also one around a whole map whose center is near 180°. */
const canBeInDegrees = ([west, south, east, north]: Sides): boolean =>
  Math.max(Math.abs(west), Math.abs(east)) <= 540 &&
  Math.abs(west + east) / 2 <= 360 &&
  Math.max(Math.abs(south), Math.abs(north)) <= 90;

/** Whether a box in degrees has a side beyond 180° of longitude, as the area of a map over the Pacific has. */
export function reachesOver180(bbox: BBox): boolean {
  const box = flatBBox(bbox);
  return canBeInDegrees(box) && (Math.min(box[0], box[2]) < -180 || Math.max(box[0], box[2]) > 180);
}

const turnPositions = <T>(positions: T, degrees: number): T =>
  (positions as readonly unknown[]).map((one, index) =>
    Array.isArray(one) ? turnPositions(one, degrees) : index === 0 ? Number(one) + degrees : one,
  ) as T;

/** The same shape with other longitudes. A turn of 360 degrees leaves it at the same place on the globe. */
export function turnGeometry<G extends Geometry>(geometry: G, degrees: number): G {
  if (geometry.type === "GeometryCollection")
    return { ...geometry, geometries: geometry.geometries.map((part) => turnGeometry(part, degrees)) };
  return { ...geometry, coordinates: turnPositions(geometry.coordinates, degrees) };
}

/** The sides of a box, and those of the same box once around the world when it reaches over 180° of longitude. */
export function boxesAround(bbox: BBox): Sides[] {
  const box = flatBBox(bbox);
  const [west, south, east, north] = box;
  if (!canBeInDegrees(box) || (west >= -180 && west <= east && east <= 180)) return [box];
  if (west > east)
    return [
      [west, south, east + 360, north],
      [west - 360, south, east, north],
    ];
  const turn = west < -180 ? 360 : -360;
  return [box, [west + turn, south, east + turn, north]];
}

/** Whether the sides of two boxes meet, in any coordinate system. Heights are not compared. */
export function sidesMeet(a: BBox, b: BBox): boolean {
  const [[west, south, east, north], other] = [flatBBox(a), flatBBox(b)];
  return west <= other[2] && east >= other[0] && south <= other[3] && north >= other[1];
}

/**
 * Whether two boxes in longitude and latitude meet, also on the other side of 180°. Either can have heights, which are
 * not compared.
 */
export function bboxesIntersect(a: BBox, b: BBox): boolean {
  const others = boxesAround(b);
  return boxesAround(a).some((box) => others.some((other) => sidesMeet(box, other)));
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

export function visitPositions(geometry: Geometry, fn: (pos: Position) => void): void {
  switch (geometry.type) {
    case "Point":
      fn(geometry.coordinates);
      break;
    case "MultiPoint":
    case "LineString":
      for (const p of geometry.coordinates) fn(p);
      break;
    case "MultiLineString":
    case "Polygon":
      for (const ring of geometry.coordinates) {
        for (const p of ring) fn(p);
      }
      break;
    case "MultiPolygon":
      for (const poly of geometry.coordinates) {
        for (const ring of poly) {
          for (const p of ring) fn(p);
        }
      }
      break;
    case "GeometryCollection":
      for (const child of geometry.geometries) visitPositions(child, fn);
      break;
  }
}

export function computeGeometryBBox(geometry: Geometry | null | undefined): BBox | null {
  if (!geometry) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let seen = false;
  visitPositions(geometry, (pos) => {
    const x = pos[0];
    const y = pos[1];
    if (typeof x !== "number" || typeof y !== "number") return;
    seen = true;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  });
  return seen ? [minX, minY, maxX, maxY] : null;
}
