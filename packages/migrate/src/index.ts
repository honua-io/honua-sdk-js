export { FeatureLayerCompat, MapViewCompat } from "./client-compat.js";
export type { FeatureLayerCompatOptions, MapViewCompatOptions } from "./client-compat.js";
export {
  esriEnvelopeToBBox,
  esriFeatureToGeoJson,
  esriGeometryToGeoJson,
  geoJsonToEsriGeometry,
} from "./esri-wire.js";
export type {
  EsriEnvelope,
  EsriFieldType,
  EsriGeometry,
  EsriGeometryType,
  EsriMultipoint,
  EsriPoint,
  EsriPolygon,
  EsriPolyline,
  EsriQueryParams,
  EsriSpatialRel,
} from "./esri-wire.js";
export { migrateToHonuaV1, scanArcGisUsage } from "./migration.js";
export type { MigrationFinding } from "./migration.js";
export { convertWebMapToHonua } from "./webmap.js";
export type { ConvertedHonuaMap, WebMapJson, WebMapOperationalLayer } from "./webmap.js";
