import type { BBox, Feature, FeatureCollection, GeoJsonProperties, Geometry, Position } from "geojson";
import { bboxesIntersect, geometryWithin } from "../filter.js";
import {
  computeGeometryBBox,
  computeGeometryCentroid,
  geometryIntersects,
  haversineDistanceMeters,
} from "../geometry/index.js";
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

function aggregateNumericValues(values: readonly number[], stat: SpatialJoinAggregation["stat"]): number | null {
  if (values.length === 0) return null;
  if (stat === "sum" || stat === "avg") {
    let sum = 0;
    for (const value of values) sum += value;
    return stat === "sum" ? sum : sum / values.length;
  }
  let best = values[0];
  for (let i = 1; i < values.length; i += 1) {
    const value = values[i];
    if (stat === "min" ? value < best : value > best) best = value;
  }
  return best;
}

function computeAggregations(
  matched: readonly Feature[],
  aggregations: readonly SpatialJoinAggregation[] | undefined,
): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  if (!aggregations || aggregations.length === 0) return out;
  for (const agg of aggregations) {
    const key = agg.as ?? `${agg.stat}_${agg.field}`;
    const values: number[] = [];
    for (const f of matched) {
      const v = (f.properties as Record<string, unknown> | null)?.[agg.field];
      if (typeof v === "number" && Number.isFinite(v)) values.push(v);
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
