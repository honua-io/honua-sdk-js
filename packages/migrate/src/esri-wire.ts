import type { BBox, Feature, Geometry, Position } from "geojson";

/** Quarantined Esri geometry wire discriminators (never imported by @honua/sdk core). */
export type EsriGeometryType =
  | "esriGeometryPoint"
  | "esriGeometryMultipoint"
  | "esriGeometryPolyline"
  | "esriGeometryPolygon"
  | "esriGeometryEnvelope";

export type EsriSpatialRel =
  | "esriSpatialRelIntersects"
  | "esriSpatialRelContains"
  | "esriSpatialRelWithin"
  | "esriSpatialRelEnvelopeIntersects";

export type EsriFieldType =
  | "esriFieldTypeOID"
  | "esriFieldTypeString"
  | "esriFieldTypeInteger"
  | "esriFieldTypeDouble"
  | "esriFieldTypeDate";

export interface EsriPoint {
  readonly x: number;
  readonly y: number;
  readonly z?: number;
  readonly spatialReference?: { readonly wkid?: number; readonly latestWkid?: number };
}

export interface EsriMultipoint {
  readonly points: readonly Position[];
  readonly spatialReference?: { readonly wkid?: number; readonly latestWkid?: number };
}

export interface EsriPolyline {
  readonly paths: readonly (readonly Position[])[];
  readonly spatialReference?: { readonly wkid?: number; readonly latestWkid?: number };
}

export interface EsriPolygon {
  readonly rings: readonly (readonly Position[])[];
  readonly spatialReference?: { readonly wkid?: number; readonly latestWkid?: number };
}

export interface EsriEnvelope {
  readonly xmin: number;
  readonly ymin: number;
  readonly xmax: number;
  readonly ymax: number;
  readonly spatialReference?: { readonly wkid?: number; readonly latestWkid?: number };
}

export type EsriGeometry = EsriPoint | EsriMultipoint | EsriPolyline | EsriPolygon | EsriEnvelope;

export interface EsriQueryParams {
  readonly where?: string;
  readonly outFields?: string | readonly string[];
  readonly outSR?: number;
  readonly objectIds?: readonly number[];
  readonly resultRecordCount?: number;
  readonly resultOffset?: number;
  readonly returnGeometry?: boolean;
  readonly spatialRel?: EsriSpatialRel;
  readonly geometryType?: EsriGeometryType;
}

export function esriGeometryToGeoJson(geom: EsriGeometry): Geometry {
  if ("x" in geom && "y" in geom) {
    return {
      type: "Point",
      coordinates: geom.z !== undefined ? [geom.x, geom.y, geom.z] : [geom.x, geom.y],
    };
  }
  if ("points" in geom) {
    return {
      type: "MultiPoint",
      coordinates: geom.points.map((p) => [...p]),
    };
  }
  if ("paths" in geom) {
    return geom.paths.length === 1
      ? { type: "LineString", coordinates: geom.paths[0].map((p) => [...p]) }
      : { type: "MultiLineString", coordinates: geom.paths.map((path) => path.map((p) => [...p])) };
  }
  if ("rings" in geom) {
    return { type: "Polygon", coordinates: geom.rings.map((ring) => ring.map((p) => [...p])) };
  }
  return {
    type: "Polygon",
    coordinates: [
      [
        [geom.xmin, geom.ymin],
        [geom.xmax, geom.ymin],
        [geom.xmax, geom.ymax],
        [geom.xmin, geom.ymax],
        [geom.xmin, geom.ymin],
      ],
    ],
  };
}

export function geoJsonToEsriGeometry(geom: Geometry, wkid = 4326): EsriGeometry {
  const spatialReference = { wkid };
  switch (geom.type) {
    case "Point":
      return {
        x: geom.coordinates[0],
        y: geom.coordinates[1],
        ...(geom.coordinates[2] !== undefined ? { z: geom.coordinates[2] } : {}),
        spatialReference,
      };
    case "MultiPoint":
      return { points: geom.coordinates.map((p) => [...p]), spatialReference };
    case "LineString":
      return { paths: [geom.coordinates], spatialReference };
    case "MultiLineString":
      return { paths: geom.coordinates, spatialReference };
    case "Polygon":
      return { rings: geom.coordinates, spatialReference };
    case "MultiPolygon":
      return { rings: geom.coordinates.flat(), spatialReference };
    default: {
      throw new Error(
        `Unsupported GeoJSON geometry type for Esri wire conversion: ${(geom as { type?: string }).type ?? "unknown"}`,
      );
    }
  }
}

export function esriEnvelopeToBBox(env: EsriEnvelope): BBox {
  return [env.xmin, env.ymin, env.xmax, env.ymax];
}

export function esriFeatureToGeoJson(raw: {
  readonly attributes?: Record<string, unknown>;
  readonly geometry?: EsriGeometry;
}): Feature {
  const props = { ...(raw.attributes ?? {}) };
  const id = (props.OBJECTID ?? props.FID ?? props.id) as string | number | undefined;
  return {
    type: "Feature",
    ...(id !== undefined ? { id } : {}),
    geometry: raw.geometry ? esriGeometryToGeoJson(raw.geometry) : (null as unknown as Geometry),
    properties: props,
  };
}
