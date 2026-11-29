/**
 * Ground shadows of extruded buildings as polygons. Each footprint is projected away from the sun by its
 * height divided by the tangent of the sun's altitude, and the shadow is the convex hull of the projected
 * base and roof outlines. That is exact for convex footprints on flat ground; for a concave footprint (an L or
 * a courtyard) the hull also fills the inside corner, and terrain relief is not taken into account.
 *
 * @module
 */

import type { SunPosition } from "./sun-position.js";

type Position = readonly [number, number];

/** GeoJSON features with Polygon or MultiPolygon footprints and a height in metres. */
export interface ShadowBuildingCollection {
  readonly type: "FeatureCollection";
  readonly features: readonly {
    readonly geometry: { readonly type: string; readonly coordinates?: unknown } | null;
    readonly properties?: Readonly<Record<string, unknown>> | null;
  }[];
}

export interface BuildingShadowOptions {
  /** Property holding each building's roof height in metres. @default "height" */
  readonly heightProperty?: string;
  /** Property holding the height its extrusion starts at, in metres. @default "min_height" */
  readonly baseProperty?: string;
}

export interface ShadowFeatureCollection {
  readonly type: "FeatureCollection";
  readonly features: readonly {
    readonly type: "Feature";
    readonly properties: { readonly heightMeters: number };
    readonly geometry: { readonly type: "Polygon"; readonly coordinates: readonly (readonly Position[])[] };
  }[];
}

/** Shadows stop lengthening below this altitude, so a sun on the horizon does not cast shadows to infinity. */
export const MIN_SHADOW_ALTITUDE_DEGREES = 2;
const METERS_PER_DEGREE_LATITUDE = 111_320;
const HALF_TURN = 180;
const radians = (degrees: number) => (degrees * Math.PI) / HALF_TURN;

/** Ground shadow polygons for `buildings` under `sun`; none when the sun is below the horizon. */
export function buildingShadows(
  buildings: ShadowBuildingCollection,
  sun: SunPosition,
  options: BuildingShadowOptions = {},
): ShadowFeatureCollection {
  if (!sun.aboveHorizon) return { type: "FeatureCollection", features: [] };
  const lengthPerMeter = 1 / Math.tan(radians(Math.max(sun.altitudeDegrees, MIN_SHADOW_ALTITUDE_DEGREES)));
  const away = radians(sun.azimuthDegrees + HALF_TURN);
  const shadowDirection = { east: Math.sin(away) * lengthPerMeter, north: Math.cos(away) * lengthPerMeter };
  const features = buildings.features.flatMap((building) => {
    const heights = buildingHeights(building.properties ?? {}, options);
    if (!heights) return [];
    return outerRings(building.geometry).map((ring) => ({
      type: "Feature" as const,
      properties: { heightMeters: heights.roof },
      geometry: { type: "Polygon" as const, coordinates: [shadowOutline(ring, heights, shadowDirection)] },
    }));
  });
  return { type: "FeatureCollection", features };
}

interface BuildingHeights {
  readonly base: number;
  readonly roof: number;
}

function buildingHeights(
  properties: Readonly<Record<string, unknown>>,
  { heightProperty = "height", baseProperty = "min_height" }: BuildingShadowOptions,
): BuildingHeights | undefined {
  const roof = Number(properties[heightProperty]);
  const base = properties[baseProperty] === undefined ? 0 : Number(properties[baseProperty]);
  if (!Number.isFinite(roof) || !Number.isFinite(base) || roof <= Math.max(base, 0)) return undefined;
  return { base: Math.max(base, 0), roof };
}

function outerRings(geometry: ShadowBuildingCollection["features"][number]["geometry"]): Position[][] {
  if (!geometry || !Array.isArray(geometry.coordinates)) return [];
  const polygons =
    geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
  return polygons
    .map((polygon: unknown) => (Array.isArray(polygon) ? polygon[0] : undefined))
    .filter((ring: unknown): ring is unknown[] => Array.isArray(ring) && ring.length >= 3)
    .map((ring) => ring.filter(isPosition));
}

function isPosition(value: unknown): value is Position {
  return Array.isArray(value) && Number.isFinite(value[0]) && Number.isFinite(value[1]);
}

function shadowOutline(
  ring: readonly Position[],
  { base, roof }: BuildingHeights,
  direction: { readonly east: number; readonly north: number },
): Position[] {
  const latitude = ring.reduce((sum, [, lat]) => sum + lat, 0) / ring.length;
  const metersPerDegreeLongitude = METERS_PER_DEGREE_LATITUDE * Math.cos(radians(latitude));
  const shifted = (height: number) =>
    ring.map(
      ([lon, lat]): Position => [
        lon + (direction.east * height) / metersPerDegreeLongitude,
        lat + (direction.north * height) / METERS_PER_DEGREE_LATITUDE,
      ],
    );
  const hull = convexHull([...shifted(base), ...shifted(roof)]);
  return [...hull, hull[0] as Position];
}

/** Andrew's monotone chain; counter-clockwise, without the closing position. */
function convexHull(points: readonly Position[]): Position[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Position, a: Position, b: Position) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chain = (input: readonly Position[]) => {
    const hull: Position[] = [];
    for (const point of input) {
      while (
        hull.length >= 2 &&
        cross(hull[hull.length - 2] as Position, hull[hull.length - 1] as Position, point) <= 0
      ) {
        hull.pop();
      }
      hull.push(point);
    }
    return hull;
  };
  const lower = chain(sorted);
  const upper = chain([...sorted].reverse());
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}
