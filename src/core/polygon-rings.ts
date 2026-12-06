/** Group clockwise Esri exteriors and assign counter-clockwise holes by containment, independent of order. */
export function groupGeoServicesPolygonRings(rings: unknown[][][]): unknown[][][][] {
  const parts: unknown[][][][] = [];
  const outerAreas: number[] = [];
  const holes: Array<{ ring: unknown[][]; area: number }> = [];
  for (const ring of rings) {
    if (ring.length === 0) continue;
    const area = doubledSignedArea(ring);
    if (area < 0) {
      parts.push([ring]);
      outerAreas.push(Math.abs(area));
    } else holes.push({ ring, area: Math.abs(area) });
  }
  for (const { ring: hole, area } of holes) {
    let containing = -1;
    let smallestArea = Number.POSITIVE_INFINITY;
    for (let index = 0; index < parts.length; index++) {
      if (outerAreas[index] < smallestArea && hole.some((point) => ringContainsPoint(parts[index][0], point))) {
        containing = index;
        smallestArea = outerAreas[index];
      }
    }
    if (containing >= 0) parts[containing].push(hole);
    // Preserve standalone rings with non-Esri winding, as the GeoJSON converter does.
    else {
      parts.push([hole]);
      outerAreas.push(area);
    }
  }
  return parts;
}

/**
 * Rewind one polygon's rings to the Esri convention its ring order implies:
 * the first ring clockwise as the exterior, every later ring counter-clockwise
 * as a hole, so a later regrouping by winding keeps the same parts.
 */
export function windGeoServicesPolygonRings<P extends ArrayLike<unknown>>(rings: P[][]): P[][] {
  return rings.map((ring, index) => {
    const area = doubledSignedArea(ring);
    return area === 0 || area < 0 === (index === 0) ? ring : [...ring].reverse();
  });
}

/** Negative for a clockwise ring in a y-up coordinate system. */
function doubledSignedArea(ring: readonly unknown[]): number {
  return ring.reduce<number>((sum, point, index) => {
    const next = ring[(index + 1) % ring.length];
    if (!Array.isArray(point) || !Array.isArray(next)) return sum;
    return sum + Number(point[0]) * Number(next[1]) - Number(next[0]) * Number(point[1]);
  }, 0);
}

function ringContainsPoint(ring: unknown[][], point: unknown): boolean {
  if (!Array.isArray(point)) return false;
  const x = Number(point[0]);
  const y = Number(point[1]);
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const xi = Number(ring[index][0]);
    const yi = Number(ring[index][1]);
    const xj = Number(ring[previous][0]);
    const yj = Number(ring[previous][1]);
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
