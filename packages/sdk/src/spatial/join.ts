import type { BBox, Feature, FeatureCollection, GeoJsonProperties, Geometry, Position } from "geojson";
import { bboxesIntersect } from "../bbox-geometry.js";
import { cellValue, comparableCell, compareCells } from "../cell-value.js";
import { computeGeometryBBox, geometryIntersects, geometryWithin } from "../filter.js";
import { computeGeometryCentroid, haversineDistanceMeters } from "../geometry/points.js";
import type { SpatialJoinAggregation, SpatialJoinLocalOptions } from "./types.js";

interface IndexedJoinFeature {
  readonly feature: Feature;
  readonly bbox: BBox | null;
  readonly center: Position | null;
}

function isFeatureCollection<G extends Geometry, P extends GeoJsonProperties>(
  input: readonly Feature<G, P>[] | FeatureCollection<G, P>,
): input is FeatureCollection<G, P> {
  return !Array.isArray(input);
}

function featurePoint(feature: Feature): Position | null {
  const geom = feature.geometry;
  if (!geom) return null;
  return geom.type === "Point" ? geom.coordinates : computeGeometryCentroid(geom);
}

/** A finite number, or the digits of a whole number too large for one. */
const isNumeric = (value: unknown): value is number | string =>
  typeof value === "number" ? Number.isFinite(value) : typeof comparableCell(value) === "bigint";

const isInt64 = (value: number): boolean => Number.isInteger(value) && value >= -(2 ** 63) && value < 2 ** 63;

function sumOf(values: readonly (number | string)[]): number | string {
  const isExact = values.every((value) => typeof value === "string" || isInt64(value));
  if (!isExact) return values.reduce<number>((sum, value) => sum + Number(value), 0);
  return cellValue(values.reduce((sum, value) => sum + BigInt(value), 0n)) as number | string;
}

function aggregateNumericValues(
  values: readonly (number | string)[],
  stat: SpatialJoinAggregation["stat"],
): number | string | null {
  if (values.length === 0) return null;
  if (stat === "sum") return sumOf(values);
  if (stat === "avg") return Number(sumOf(values)) / values.length;
  const isBetter = (order: number) => (stat === "min" ? order < 0 : order > 0);
  return values.reduce((best, value) => (isBetter(compareCells(value, best)) ? value : best));
}

function computeAggregations(
  matched: readonly Feature[],
  aggregations: readonly SpatialJoinAggregation[] | undefined,
): Record<string, number | string | null> {
  const out: Record<string, number | string | null> = {};
  if (!aggregations || aggregations.length === 0) return out;
  for (const agg of aggregations) {
    const key = agg.as ?? `${agg.stat}_${agg.field}`;
    const values: (number | string)[] = [];
    for (const f of matched) {
      const v = cellValue(f.properties?.[agg.field]);
      if (isNumeric(v)) values.push(v);
    }
    out[key] = aggregateNumericValues(values, agg.stat);
  }
  return out;
}

function findNearestJoin(
  target: Feature,
  indexed: readonly IndexedJoinFeature[],
  maxDistanceMeters?: number,
): Feature[] {
  const origin = featurePoint(target);
  if (!origin) return [];
  let bestFeature: Feature | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const item of indexed) {
    if (!item.center) continue;
    const d = haversineDistanceMeters(origin, item.center);
    if (d < bestDist) {
      bestDist = d;
      bestFeature = item.feature;
    }
  }
  if (!bestFeature) return [];
  if (maxDistanceMeters !== undefined && bestDist > maxDistanceMeters) return [];
  return [bestFeature];
}

function findJoinMatches(
  target: Feature,
  indexed: readonly IndexedJoinFeature[],
  options: SpatialJoinLocalOptions,
): Feature[] {
  const predicate = options.predicate ?? "intersects";
  if (predicate === "nearest") return findNearestJoin(target, indexed, options.maxDistanceMeters);
  const tBox = computeGeometryBBox(target.geometry);
  if (!tBox) return [];
  const matches: Feature[] = [];
  for (const item of indexed) {
    if (!item.bbox || !bboxesIntersect(tBox, item.bbox)) continue;
    const hit =
      predicate === "within"
        ? geometryWithin(target.geometry, item.feature.geometry)
        : geometryIntersects(target.geometry, item.feature.geometry);
    if (hit) matches.push(item.feature);
  }
  return matches;
}

/**
 * Perform a client-side spatial join enriching target features with match counts and numeric aggregations.
 */
export function spatialJoinLocal<P extends Record<string, unknown> = Record<string, unknown>>(
  targets: readonly Feature<Geometry, P>[] | FeatureCollection<Geometry, P>,
  joinFeatures: readonly Feature[] | FeatureCollection,
  options: SpatialJoinLocalOptions = {},
): Feature<Geometry, P & Record<string, unknown>>[] {
  const targetList = isFeatureCollection(targets) ? targets.features : targets;
  const joinList = isFeatureCollection(joinFeatures) ? joinFeatures.features : joinFeatures;
  const countField = options.countField ?? "join_count";
  const indexed: IndexedJoinFeature[] = joinList.map((feature) => ({
    feature,
    bbox: computeGeometryBBox(feature.geometry),
    center: featurePoint(feature),
  }));
  return targetList.map((target) => {
    const matched = findJoinMatches(target, indexed, options);
    const aggProps = computeAggregations(matched, options.aggregations);
    return {
      ...target,
      properties: {
        ...(target.properties ?? ({} as P)),
        [countField]: matched.length,
        ...aggProps,
      },
    };
  });
}
