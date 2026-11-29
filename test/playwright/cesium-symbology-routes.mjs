/**
 * Assets for the real-Cesium symbology matrix: a GeoServices layer whose
 * features carry the attributes the style rules key on (a category for unique
 * values, a numeric load for class breaks and continuous variables, a label,
 * and an availability window), a glTF model, a `.pnts` point cloud, and a
 * plain glTF tileset.
 *
 * @module
 */

import { SYMBOLOGY_ASSETS, SYMBOLOGY_FEATURES, SYMBOLOGY_LAYER_PATH } from "./cesium-symbology-fixtures.mjs";
import {
  buildPointCloudPnts,
  buildPointCloudTilesetJson,
  buildTilesetJson,
  buildTriangleGlb,
  eastNorthUpTransform,
} from "./cesium-scene-fixture-assets.mjs";
import { SCENE_ANCHOR } from "./cesium-scene-evidence-constants.mjs";

const FIELDS = [
  { name: "OBJECTID", type: "esriFieldTypeOID", alias: "OBJECTID" },
  { name: "asset_id", type: "esriFieldTypeString", alias: "Asset", length: 32 },
  { name: "category", type: "esriFieldTypeString", alias: "Category", length: 32 },
  { name: "load", type: "esriFieldTypeDouble", alias: "Load" },
  { name: "label", type: "esriFieldTypeString", alias: "Label", length: 64 },
  { name: "observed_at", type: "esriFieldTypeString", alias: "Observed", length: 32 },
  { name: "expires_at", type: "esriFieldTypeString", alias: "Expires", length: 32 },
];

function layerMetadata() {
  return {
    currentVersion: 11.2,
    id: 0,
    name: "Symbology assets",
    type: "Feature Layer",
    geometryType: "esriGeometryPoint",
    capabilities: "Query",
    supportedQueryFormats: "JSON",
    objectIdField: "OBJECTID",
    advancedQueryCapabilities: { supportsPagination: true },
    extent: { xmin: -157.95, ymin: 21.25, xmax: -157.75, ymax: 21.35, spatialReference: { wkid: 4326 } },
    fields: FIELDS,
  };
}

function queryResponse() {
  return {
    objectIdFieldName: "OBJECTID",
    geometryType: "esriGeometryPoint",
    spatialReference: { wkid: 4326 },
    fields: FIELDS,
    features: SYMBOLOGY_FEATURES,
    exceededTransferLimit: false,
  };
}

function placed(tileset, northOffsetDegrees) {
  const anchor = { ...SCENE_ANCHOR, latitude: SCENE_ANCHOR.latitude + northOffsetDegrees, height: 0 };
  return { ...tileset, root: { ...tileset.root, transform: eastNorthUpTransform(anchor) } };
}

function symbologyAssets() {
  const json = (body) => ({ body: Buffer.from(JSON.stringify(body), "utf8"), type: "application/json; charset=utf-8" });
  return new Map([
    [`${SYMBOLOGY_LAYER_PATH}`, json(layerMetadata())],
    [`${SYMBOLOGY_LAYER_PATH}/query`, json(queryResponse())],
    [SYMBOLOGY_ASSETS.model, { body: buildTriangleGlb(), type: "model/gltf-binary" }],
    [SYMBOLOGY_ASSETS.pointCloudTileset, json(placed(buildPointCloudTilesetJson(), 0))],
    [SYMBOLOGY_ASSETS.pointCloudContent, { body: buildPointCloudPnts(), type: "application/octet-stream" }],
    [SYMBOLOGY_ASSETS.tileset, json(placed(buildTilesetJson(), 0.0035))],
    [SYMBOLOGY_ASSETS.tilesetContent, { body: buildTriangleGlb(), type: "model/gltf-binary" }],
  ]);
}

export function createSymbologyRoutes() {
  const assets = symbologyAssets();
  return {
    handle(exchange) {
      const asset = assets.get(exchange.url.pathname);
      if (!asset) return false;
      exchange.send(200, asset.body, asset.type);
      return true;
    },
  };
}
