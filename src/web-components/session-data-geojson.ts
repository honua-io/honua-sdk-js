/** GeoJSON validation for session layers: WGS84 positions nested as each geometry type requires. */

import {
  type HonuaSessionFeature,
  type HonuaSessionFeatureCollection,
  invalidContent,
  tooManyFeatures,
} from "./session-data-types.js";
import { isWgs84Position } from "./wgs84.js";

/** How deeply each geometry type nests its positions (a Point is a single position). */
const COORDINATE_DEPTHS: Readonly<Record<string, number>> = {
  Point: 0,
  MultiPoint: 1,
  LineString: 1,
  MultiLineString: 2,
  Polygon: 2,
  MultiPolygon: 3,
};

const GEOMETRY_TYPES = new Set([...Object.keys(COORDINATE_DEPTHS), "GeometryCollection"]);

export function parseGeoJsonFeatures(name: string, text: string, maxFeatures: number): HonuaSessionFeatureCollection {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw invalidContent(`"${name}" is not valid JSON.`, { cause });
  }
  const value = parsed as { type?: unknown; features?: unknown };
  const features =
    value?.type === "FeatureCollection" && Array.isArray(value.features)
      ? value.features
      : value?.type === "Feature"
        ? [value]
        : GEOMETRY_TYPES.has(String(value?.type))
          ? [{ type: "Feature", geometry: value, properties: {} }]
          : undefined;
  if (!features) throw invalidContent(`"${name}" is not GeoJSON.`);
  return validatedCollection(name, { features }, maxFeatures);
}

/** Validate features read by any reader against the feature limit and WGS84. */
export function validatedCollection(
  name: string,
  collection: { readonly features: readonly unknown[] },
  maxFeatures: number,
): HonuaSessionFeatureCollection {
  if (collection.features.length > maxFeatures) throw tooManyFeatures(name, maxFeatures, "features");
  const features = collection.features.map((feature, index) => validatedFeature(name, feature, index));
  if (features.length === 0) throw invalidContent(`"${name}" contains no features.`);
  return { type: "FeatureCollection", features };
}

function validatedFeature(name: string, value: unknown, index: number): HonuaSessionFeature {
  const feature = value as { type?: unknown; geometry?: unknown; properties?: unknown } | null;
  const geometry = feature?.geometry as HonuaSessionFeature["geometry"] | undefined;
  if (feature?.type !== "Feature" || (geometry !== null && !isWgs84Geometry(geometry))) {
    throw invalidContent(
      `Feature ${index + 1} of "${name}" is not a GeoJSON feature with WGS84 longitude/latitude coordinates.`,
    );
  }
  const properties =
    feature.properties && typeof feature.properties === "object" ? (feature.properties as Record<string, unknown>) : {};
  return { type: "Feature", geometry: geometry ?? null, properties };
}

function isWgs84Geometry(geometry: HonuaSessionFeature["geometry"] | undefined): boolean {
  if (!geometry || !GEOMETRY_TYPES.has(geometry.type)) return false;
  if (geometry.type === "GeometryCollection") {
    return (
      Array.isArray(geometry.geometries) &&
      geometry.geometries.every((member) => isWgs84Geometry(member as HonuaSessionFeature["geometry"]))
    );
  }
  return (
    positionsAreWgs84(geometry.coordinates, COORDINATE_DEPTHS[geometry.type] ?? 0) &&
    hasEnoughPositions(geometry.type, geometry.coordinates as readonly unknown[])
  );
}

const MIN_LINE_POSITIONS = 2;
const MIN_RING_POSITIONS = 4;

type Line = readonly (readonly number[])[];

/** Lines need two positions; polygon rings need four and must close on their first position. */
function hasEnoughPositions(type: string, coordinates: readonly unknown[]): boolean {
  switch (type) {
    case "LineString":
      return coordinates.length >= MIN_LINE_POSITIONS;
    case "MultiLineString":
      return (coordinates as readonly Line[]).every((line) => line.length >= MIN_LINE_POSITIONS);
    case "Polygon":
      return (coordinates as readonly Line[]).every(isClosedRing);
    case "MultiPolygon":
      return (coordinates as readonly (readonly Line[])[]).every((polygon) => polygon.every(isClosedRing));
    default:
      return true;
  }
}

function isClosedRing(ring: Line): boolean {
  const first = ring[0];
  const last = ring[ring.length - 1];
  return ring.length >= MIN_RING_POSITIONS && first?.[0] === last?.[0] && first?.[1] === last?.[1];
}

/** True when `value` nests non-empty arrays `depth` deep down to WGS84 positions. */
function positionsAreWgs84(value: unknown, depth: number): boolean {
  if (depth === 0) return isWgs84Position(value);
  return Array.isArray(value) && value.length > 0 && value.every((child) => positionsAreWgs84(child, depth - 1));
}
