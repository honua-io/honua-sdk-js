/**
 * Internal GeoServices REST geometry -> GeoJSON conversion helpers used by the
 * unified MapLibre projection engine.
 *
 * @module
 */

import { geoServicesGeometryToGeoJSON } from "../core/geoservices-geojson.js";
import type { GeoServicesGeometryType, HonuaLayerMetadata } from "../core/types.js";

/** A GeoJSON geometry produced by the internal projection helpers. */
export interface AdapterGeoJsonGeometry {
  type: string;
  coordinates: unknown;
}

/** A GeoJSON feature produced by the internal projection helpers. */
export interface AdapterGeoJsonFeature {
  type: "Feature";
  id?: string | number;
  geometry: AdapterGeoJsonGeometry | null;
  properties: Record<string, unknown>;
}

/** A GeoJSON feature collection produced by the internal projection helpers. */
export interface AdapterGeoJsonFeatureCollection {
  type: "FeatureCollection";
  features: AdapterGeoJsonFeature[];
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asPosition(value: unknown): [number, number, ...number[]] | undefined {
  if (!Array.isArray(value) || value.length < 2) return undefined;
  return asFiniteNumber(value[0]) !== undefined && asFiniteNumber(value[1]) !== undefined
    ? (value as [number, number, ...number[]])
    : undefined;
}

function isValidPart(part: unknown, minPoints: number, requireClosed: "closed" | "open"): boolean {
  if (!Array.isArray(part) || part.length < minPoints) return false;
  if (!part.every((point) => asPosition(point) !== undefined)) return false;
  if (requireClosed === "open") return true;
  const first = asPosition(part[0])!;
  const last = asPosition(part[part.length - 1])!;
  return first[0] === last[0] && first[1] === last[1];
}

function isValidGenericGeometry(geometry: Record<string, unknown>): boolean {
  const shapes = [
    "x" in geometry || "y" in geometry,
    "points" in geometry,
    "paths" in geometry,
    "rings" in geometry,
    ["xmin", "ymin", "xmax", "ymax"].some((key) => key in geometry),
  ];
  if (shapes.filter(Boolean).length !== 1) return false;
  if (shapes[0]) return asFiniteNumber(geometry.x) !== undefined && asFiniteNumber(geometry.y) !== undefined;
  if (shapes[1]) {
    return (
      Array.isArray(geometry.points) &&
      geometry.points.length > 0 &&
      geometry.points.every((point) => asPosition(point) !== undefined)
    );
  }
  if (shapes[2]) {
    return (
      Array.isArray(geometry.paths) &&
      geometry.paths.length > 0 &&
      geometry.paths.every((part) => isValidPart(part, 2, "open"))
    );
  }
  if (shapes[3]) {
    return (
      Array.isArray(geometry.rings) &&
      geometry.rings.length > 0 &&
      geometry.rings.every((part) => isValidPart(part, 4, "closed"))
    );
  }
  const bounds = [geometry.xmin, geometry.ymin, geometry.xmax, geometry.ymax].map(asFiniteNumber);
  return bounds.every((value) => value !== undefined) && bounds[0]! <= bounds[2]! && bounds[1]! <= bounds[3]!;
}

function selectGeometryShape(
  geometry: Record<string, unknown>,
  geometryType: GeoServicesGeometryType | undefined,
): Record<string, unknown> | null {
  if (geometryType === undefined || geometryType === null || geometryType === "esriGeometryNull") return geometry;
  if (geometryType === "esriGeometryPoint" || (geometry.x !== undefined && geometry.y !== undefined)) {
    return { x: geometry.x, y: geometry.y, z: geometry.z };
  }
  if (geometryType === "esriGeometryMultipoint") return { points: geometry.points };
  if (geometryType === "esriGeometryPolyline") return { paths: geometry.paths };
  if (geometryType === "esriGeometryPolygon") return { rings: geometry.rings };
  if (geometryType === "esriGeometryEnvelope") {
    return { xmin: geometry.xmin, ymin: geometry.ymin, xmax: geometry.xmax, ymax: geometry.ymax };
  }
  return null;
}

function projectCoordinates(coordinates: unknown, mode: "xyz" | "xy"): unknown {
  if (!Array.isArray(coordinates)) return coordinates;
  if (Array.isArray(coordinates[0])) return coordinates.map((part) => projectCoordinates(part, mode));
  return coordinates.slice(0, mode === "xyz" && asFiniteNumber(coordinates[2]) !== undefined ? 3 : 2);
}

function closeRingOrdinates(ring: number[][]): number[][] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (!first || !last) return ring;
  const matches = first.length === last.length && first.every((value, index) => value === last[index]);
  return matches ? ring : [...ring, [...first]];
}

function closeConvertedPolygons(type: string, coordinates: unknown): unknown {
  if (type === "Polygon") {
    return (coordinates as number[][][]).map(closeRingOrdinates);
  }
  if (type === "MultiPolygon") {
    return (coordinates as number[][][][]).map((poly) => poly.map(closeRingOrdinates));
  }
  return coordinates;
}

/**
 * Convert a single GeoServices REST geometry into a GeoJSON geometry.
 *
 * Returns `null` when the geometry is absent or unrecognised so the feature
 * still renders attribute-only.
 */
export function featureServiceGeometryToGeoJson(
  geometry: Record<string, unknown> | null | undefined,
  geometryType: GeoServicesGeometryType | undefined,
  dimensions?: Pick<HonuaLayerMetadata, "hasZ" | "hasM">,
): AdapterGeoJsonGeometry | null {
  if (!geometry || typeof geometry !== "object" || Array.isArray(geometry)) return null;
  const shape = selectGeometryShape(geometry, geometryType);
  if (!shape || !isValidGenericGeometry(shape)) return null;
  const converted = geoServicesGeometryToGeoJSON({ ...shape, z: asFiniteNumber(shape.z) });
  if (!converted || !("coordinates" in converted)) return null;
  const retainZ = asFiniteNumber(shape.z) !== undefined || (geometry.hasZ ?? dimensions?.hasZ) === true;
  const projected = projectCoordinates(converted.coordinates, retainZ ? "xyz" : "xy");
  return { type: converted.type, coordinates: closeConvertedPolygons(converted.type, projected) };
}
