import type { Feature, Geometry, MultiPolygon, Polygon, Position } from "geojson";
import { segmentsIntersect } from "../filter.js";
import { requireGeometryDepth } from "../geometry-depth.js";

interface Segment {
  readonly index: number;
  readonly from: Position;
  readonly to: Position;
}

type Axis = 0 | 1;

const lowest = ({ from, to }: Segment, axis: Axis): number => Math.min(from[axis], to[axis]);
const highest = ({ from, to }: Segment, axis: Axis): number => Math.max(from[axis], to[axis]);

/** The segments in the order in which a line across the axis meets them, each with the end of those it overlaps. */
function sweepAlong(axis: Axis, segments: readonly Segment[]) {
  const ordered = [...segments].sort((a, b) => lowest(a, axis) - lowest(b, axis));
  const starts = ordered.map((segment) => lowest(segment, axis));
  const ends = ordered.map((segment) => countUpTo(starts, highest(segment, axis)));
  const pairs = ends.reduce((sum, end, at) => sum + end - at - 1, 0);
  return { axis, ordered, ends, pairs };
}

/** How many of the ascending numbers are not above the limit. */
function countUpTo(ascending: readonly number[], limit: number): number {
  let [low, high] = [0, ascending.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ascending[middle] <= limit) low = middle + 1;
    else high = middle;
  }
  return low;
}

function segmentsOf(ring: readonly Position[]): Segment[] {
  const corners = ring.filter(([x, y], n) => n === 0 || x !== ring[n - 1][0] || y !== ring[n - 1][1]);
  return corners.slice(1).map((to, index) => ({ index, from: corners[index], to }));
}

/** Whether a ring meets itself anywhere but at the corners between two of its sides. */
function meetsItself(ring: readonly Position[]): boolean {
  const segments = segmentsOf(ring);
  const [eastward, northward] = [sweepAlong(0, segments), sweepAlong(1, segments)];
  const { axis, ordered, ends } = eastward.pairs <= northward.pairs ? eastward : northward;
  const across = axis === 0 ? 1 : 0;
  const areNeighbours = (a: Segment, b: Segment) => {
    const apart = Math.abs(a.index - b.index);
    return apart === 1 || apart === segments.length - 1;
  };
  const areApart = (a: Segment, b: Segment) =>
    lowest(a, across) > highest(b, across) || lowest(b, across) > highest(a, across);
  return ordered.some((segment, at) => {
    for (let next = at + 1; next < ends[at]; next += 1) {
      const other = ordered[next];
      if (areApart(segment, other) || areNeighbours(segment, other)) continue;
      if (segmentsIntersect(segment.from, segment.to, other.from, other.to)) return true;
    }
    return false;
  });
}

export type JoinPolygons = (parts: readonly Feature<Polygon>[]) => Feature<Polygon | MultiPolygon> | null;

/** The same area without a ring that crosses itself. Joining a polygon with itself takes its loops apart. */
function untangle(coordinates: Position[][], join: JoinPolygons): Position[][][] {
  if (!coordinates.some(meetsItself)) return [coordinates];
  const part = { type: "Feature", geometry: { type: "Polygon", coordinates }, properties: {} } as const;
  const joined = join([part, part])?.geometry;
  if (!joined) return [coordinates];
  return joined.type === "Polygon" ? [joined.coordinates] : joined.coordinates;
}

/** A polygon as parts that do not cross themselves, with its sides as lines, because some go around no area. */
function partsOf(rings: Position[][], join: JoinPolygons): Geometry[] {
  if (!rings.some(meetsItself)) return [{ type: "Polygon", coordinates: rings }];
  return [
    { type: "MultiPolygon", coordinates: untangle(rings, join) },
    { type: "MultiLineString", coordinates: rings },
  ];
}

const isTangled = (geometry: Geometry, depth = 1): boolean => {
  requireGeometryDepth(depth);
  if (geometry.type === "GeometryCollection") return geometry.geometries.some((child) => isTangled(child, depth + 1));
  if (geometry.type === "Polygon") return geometry.coordinates.some(meetsItself);
  return geometry.type === "MultiPolygon" && geometry.coordinates.some((rings) => rings.some(meetsItself));
};

function membersOf(geometry: Geometry, join: JoinPolygons, depth = 1): Geometry[] {
  requireGeometryDepth(depth);
  if (geometry.type === "GeometryCollection") {
    return geometry.geometries.flatMap((member) => membersOf(member, join, depth + 1));
  }
  if (geometry.type === "Polygon") return partsOf(geometry.coordinates, join);
  if (geometry.type === "MultiPolygon") return geometry.coordinates.flatMap((rings) => partsOf(rings, join));
  return [geometry];
}

/** The same shape, with every polygon that crosses itself as the areas and the sides that its line goes around. */
export const withoutCrossings = (geometry: Geometry, join: JoinPolygons): Geometry =>
  isTangled(geometry) ? { type: "GeometryCollection", geometries: membersOf(geometry, join) } : geometry;
