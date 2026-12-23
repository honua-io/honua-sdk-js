import type { Feature, Geometry, MultiPolygon, Polygon, Position } from "geojson";
import { segmentsIntersect } from "../filter.js";

interface Segment {
  readonly index: number;
  readonly from: Position;
  readonly to: Position;
}

const west = ({ from, to }: Segment): number => Math.min(from[0], to[0]);
const east = ({ from, to }: Segment): number => Math.max(from[0], to[0]);

function segmentsOf(ring: readonly Position[]): Segment[] {
  const corners = ring.filter(([x, y], n) => n === 0 || x !== ring[n - 1][0] || y !== ring[n - 1][1]);
  return corners.slice(1).map((to, index) => ({ index, from: corners[index], to }));
}

/** Whether a ring meets itself anywhere but at the corners between two of its sides. */
function meetsItself(ring: readonly Position[]): boolean {
  const segments = segmentsOf(ring);
  const eastward = [...segments].sort((a, b) => west(a) - west(b));
  const areNeighbours = (a: Segment, b: Segment) => {
    const apart = Math.abs(a.index - b.index);
    return apart === 1 || apart === segments.length - 1;
  };
  return eastward.some((segment, at) => {
    for (let next = at + 1; next < eastward.length && west(eastward[next]) <= east(segment); next += 1) {
      const other = eastward[next];
      if (!areNeighbours(segment, other) && segmentsIntersect(segment.from, segment.to, other.from, other.to))
        return true;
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

/** The same shape, with every polygon that crosses itself as the areas that its line goes around. */
export function withoutCrossings(geometry: Geometry, join: JoinPolygons): Geometry {
  if (geometry.type === "GeometryCollection")
    return { ...geometry, geometries: geometry.geometries.map((member) => withoutCrossings(member, join)) };
  if (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon") return geometry;
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  if (!polygons.some((rings) => rings.some(meetsItself))) return geometry;
  return { type: "MultiPolygon", coordinates: polygons.flatMap((rings) => untangle(rings, join)) };
}
