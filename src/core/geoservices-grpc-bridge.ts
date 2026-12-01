import type { HonuaSpatialRel, QueryFeaturesRequest } from "./types.js";

const GEOSERVICES_TO_CANONICAL_SPATIAL_REL: Readonly<Record<string, HonuaSpatialRel>> = {
  esriSpatialRelIntersects: "intersects",
  esriSpatialRelContains: "contains",
  esriSpatialRelWithin: "within",
  esriSpatialRelEnvelopeIntersects: "envelope-intersects",
  esriSpatialRelIndexIntersects: "envelope-intersects",
  esriSpatialRelCrosses: "crosses",
  esriSpatialRelTouches: "touches",
  esriSpatialRelOverlaps: "overlaps",
  esriSpatialRelDisjoint: "disjoint",
};

const GEOSERVICES_TO_CANONICAL_DISTANCE_UNIT: Readonly<Record<string, string>> = {
  esrisrunit_meter: "meters",
  esrisrunit_foot: "feet",
  esrisrunit_usfoot: "feet",
  esrisrunit_kilometer: "kilometers",
  esrisrunit_statutemile: "miles",
};

/**
 * Translate GeoServices REST spatial-relation and distance-unit tokens into
 * canonical Honua tokens before invoking the Esri-free gRPC adapter.
 *
 * @internal
 */
export function normalizeGeoServicesGrpcRequest(request: QueryFeaturesRequest): QueryFeaturesRequest {
  const mappedRel = request.spatialRel ? GEOSERVICES_TO_CANONICAL_SPATIAL_REL[request.spatialRel] : undefined;
  const rawUnits = request.units?.trim().toLowerCase();
  const mappedUnits = rawUnits ? GEOSERVICES_TO_CANONICAL_DISTANCE_UNIT[rawUnits] : undefined;
  const rawExtraUnits =
    typeof request.extraParams?.units === "string" ? request.extraParams.units.trim().toLowerCase() : undefined;
  const mappedExtraUnits = rawExtraUnits ? GEOSERVICES_TO_CANONICAL_DISTANCE_UNIT[rawExtraUnits] : undefined;
  if (!mappedRel && !mappedUnits && !mappedExtraUnits) {
    return request;
  }
  return {
    ...request,
    ...(mappedRel ? { spatialRel: mappedRel } : {}),
    ...(mappedUnits ? { units: mappedUnits } : {}),
    ...(mappedExtraUnits && request.extraParams
      ? { extraParams: { ...request.extraParams, units: mappedExtraUnits } }
      : {}),
  };
}
