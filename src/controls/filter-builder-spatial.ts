import { queryFilter } from "../contract/query-filter.js";
import type { QueryFilterGeometryOperand, QueryFilterSpatialNode } from "../contract/query-filter.js";
import { HonuaCapabilityNotSupportedError } from "../core/errors.js";

export type HonuaFilterBuilderSpatialOperator = "intersects" | "within" | "within-distance";

/** Where a spatial clause takes its geometry from. */
export type HonuaFilterBuilderGeometrySource = "sketch" | "view" | "selection";

export type HonuaFilterBuilderDistanceUnit = "feet" | "meters" | "kilometers" | "miles";

/** A geometry the host offers to spatial clauses, in the canonical `envelope()` / `point()` / `polygon()` shape. */
export interface HonuaFilterBuilderReferenceGeometry extends QueryFilterGeometryOperand {
  /** Words for the geometry in clause descriptions, for example "the selected parcel". */
  readonly label?: string;
}

export type HonuaFilterBuilderReferences = Readonly<
  Partial<Record<HonuaFilterBuilderGeometrySource, HonuaFilterBuilderReferenceGeometry>>
>;

export interface HonuaFilterBuilderSpatialRow {
  readonly operator: HonuaFilterBuilderSpatialOperator;
  readonly geometry: HonuaFilterBuilderGeometrySource;
  /** Required by `within-distance`, in `unit`. */
  readonly distance?: number;
  /** @default "meters" */
  readonly unit?: HonuaFilterBuilderDistanceUnit;
}

export const FILTER_BUILDER_SPATIAL_OPERATORS: readonly HonuaFilterBuilderSpatialOperator[] = Object.freeze([
  "intersects",
  "within",
  "within-distance",
]);
export const FILTER_BUILDER_GEOMETRY_SOURCES: readonly HonuaFilterBuilderGeometrySource[] = Object.freeze([
  "sketch",
  "view",
  "selection",
]);
export const FILTER_BUILDER_DISTANCE_UNITS: readonly HonuaFilterBuilderDistanceUnit[] = Object.freeze([
  "feet",
  "meters",
  "kilometers",
  "miles",
]);
export const FILTER_BUILDER_MAX_DISTANCE_METERS = 1_000_000;

const METERS_PER_UNIT: Readonly<Record<HonuaFilterBuilderDistanceUnit, number>> = {
  feet: 0.3048,
  meters: 1,
  kilometers: 1000,
  miles: 1609.344,
};
const CQL2_CONFORMANCE_PATH = "/spec/cql2/1.0/conf/";
/** The vendor class a server lists when it evaluates `S_DWITHIN` with a distance in meters on the ellipsoid. */
export const FILTER_BUILDER_DISTANCE_CONFORMANCE_CLASS =
  "http://honua.dev/spec/ogcapi-features/1.0/conf/cql2-s-dwithin";
const WGS84_WKIDS = new Set([4326, 4979]);

/** Distance in meters, rounded to the micrometre so unit conversions round-trip. */
export function filterBuilderDistanceMeters(distance: number, unit: HonuaFilterBuilderDistanceUnit): number {
  return roundMicrometres(distance * METERS_PER_UNIT[unit]);
}

export function filterBuilderDistanceInUnit(meters: number, unit: HonuaFilterBuilderDistanceUnit): number {
  return roundMicrometres(meters / METERS_PER_UNIT[unit]);
}

function roundMicrometres(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function normalizedConformance(uri: string): string {
  return uri.toLowerCase().replace(/\/+$/, "");
}

function advertises(conformsTo: readonly string[], conformanceClass: string): boolean {
  const suffix = `${CQL2_CONFORMANCE_PATH}${conformanceClass}`;
  return conformsTo.some((uri) => normalizedConformance(uri).endsWith(suffix));
}

function advertisesDistance(conformsTo: readonly string[]): boolean {
  return conformsTo.some((uri) => normalizedConformance(uri) === FILTER_BUILDER_DISTANCE_CONFORMANCE_CLASS);
}

/**
 * Whether a server's `conformsTo` list admits a spatial clause. `S_INTERSECTS` on a point needs
 * basic-spatial-functions, on other geometry (the text output writes a box as a polygon)
 * basic-spatial-functions-plus; `S_WITHIN` needs spatial-functions.
 * `S_DWITHIN` is outside CQL2 1.0: it needs {@link FILTER_BUILDER_DISTANCE_CONFORMANCE_CLASS}, which fixes its
 * distance as meters on the ellipsoid.
 */
export function filterBuilderSupportsSpatial(
  conformsTo: readonly string[],
  operator: HonuaFilterBuilderSpatialOperator,
  geometryType: string,
): boolean {
  if (operator === "within-distance") return advertisesDistance(conformsTo);
  if (advertises(conformsTo, "spatial-functions")) return true;
  if (operator !== "intersects") return false;
  if (advertises(conformsTo, "basic-spatial-functions-plus")) return true;
  return geometryType === "esriGeometryPoint" && advertises(conformsTo, "basic-spatial-functions");
}

/** Spatial operators a draft can offer: every operator when the host gave no conformance evidence. */
export function filterBuilderSpatialOperatorsFor(
  conformsTo: readonly string[] | undefined,
): readonly HonuaFilterBuilderSpatialOperator[] {
  if (!conformsTo) return FILTER_BUILDER_SPATIAL_OPERATORS;
  return FILTER_BUILDER_SPATIAL_OPERATORS.filter((operator) =>
    filterBuilderSupportsSpatial(conformsTo, operator, "esriGeometryPoint"),
  );
}

/** The first operator and geometry pair the server can evaluate, or `undefined` when none is on offer. */
export function firstSupportedSpatialRow(
  references: HonuaFilterBuilderReferences | undefined,
  conformsTo: readonly string[] | undefined,
): HonuaFilterBuilderSpatialRow | undefined {
  for (const geometry of FILTER_BUILDER_GEOMETRY_SOURCES) {
    const reference = references?.[geometry];
    if (!reference) continue;
    const operator = FILTER_BUILDER_SPATIAL_OPERATORS.find(
      (candidate) => !conformsTo || filterBuilderSupportsSpatial(conformsTo, candidate, reference.geometryType),
    );
    if (operator) return { operator, geometry };
  }
  return undefined;
}

export function findFilterBuilderReference(
  row: HonuaFilterBuilderSpatialRow,
  references: HonuaFilterBuilderReferences | undefined,
): HonuaFilterBuilderReferenceGeometry {
  const reference = FILTER_BUILDER_GEOMETRY_SOURCES.includes(row.geometry) ? references?.[row.geometry] : undefined;
  if (!reference) throw new Error("Choose a geometry the map provides.");
  return reference;
}

/**
 * CQL2 output carries no filter CRS, so a reference must already be in WGS84 longitude/latitude:
 * either no spatial reference (the `envelope()` / `point()` default) or a WGS84 WKID.
 */
function assertWgs84(reference: HonuaFilterBuilderReferenceGeometry): void {
  const spatialReference = reference.geometry.spatialReference as
    | { readonly wkid?: number; readonly latestWkid?: number }
    | undefined;
  const wkid = spatialReference?.latestWkid ?? spatialReference?.wkid;
  if (spatialReference !== undefined && (wkid === undefined || !WGS84_WKIDS.has(wkid)))
    throw new Error("Spatial filters need a WGS84 geometry; project the sketch, view or selection first.");
}

export interface FilterBuilderSpatialScope {
  readonly references?: HonuaFilterBuilderReferences;
  readonly conformsTo?: readonly string[];
  readonly protocol: string;
}

export function compileFilterBuilderSpatialRow(
  row: HonuaFilterBuilderSpatialRow,
  scope: FilterBuilderSpatialScope,
): QueryFilterSpatialNode {
  if (!FILTER_BUILDER_SPATIAL_OPERATORS.includes(row.operator)) throw new Error("Choose a spatial operator.");
  const reference = findFilterBuilderReference(row, scope.references);
  assertWgs84(reference);
  if (scope.conformsTo && !filterBuilderSupportsSpatial(scope.conformsTo, row.operator, reference.geometryType))
    throw new HonuaCapabilityNotSupportedError(`filter.spatial.${row.operator}`, scope.protocol);
  const geometry = { geometry: reference.geometry, geometryType: reference.geometryType };
  if (row.operator !== "within-distance") return queryFilter.spatial(row.operator, geometry);
  return queryFilter.spatial("within-distance", geometry, { distanceMeters: validDistanceMeters(row) });
}

function validDistanceMeters(row: HonuaFilterBuilderSpatialRow): number {
  const unit = row.unit ?? "meters";
  if (!FILTER_BUILDER_DISTANCE_UNITS.includes(unit)) throw new Error("Choose a distance unit.");
  const distance = row.distance;
  if (typeof distance !== "number" || !Number.isFinite(distance) || distance <= 0)
    throw new Error("Enter a distance greater than zero.");
  const meters = filterBuilderDistanceMeters(distance, unit);
  if (meters > FILTER_BUILDER_MAX_DISTANCE_METERS) throw new Error("Enter a distance of at most 1,000 km.");
  return meters;
}
