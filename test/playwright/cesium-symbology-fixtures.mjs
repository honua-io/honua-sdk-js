/**
 * The symbology lane's feature layer and asset paths, shared by the Node routes
 * and the browser lane. Free of Node built-ins so both sides import one file.
 *
 * Layout, in degrees from the scene anchor, keeps every feature inside the
 * nadir frustum of a 1.5 km top-down camera with no two features overlapping on
 * screen, so a pick or a pixel read at one feature can only be that feature.
 *
 * @module
 */

import { SCENE_ANCHOR } from "./cesium-scene-evidence-constants.mjs";

export const SYMBOLOGY_LAYER_PATH = "/fixtures/symbology/rest/services/Assets/FeatureServer/0";

export const SYMBOLOGY_ASSETS = Object.freeze({
  model: "/fixtures/symbology/model.glb",
  pointCloudTileset: "/fixtures/symbology/point-cloud/tileset.json",
  pointCloudContent: "/fixtures/symbology/point-cloud/points.pnts",
  tileset: "/fixtures/symbology/tileset/tileset.json",
  tilesetContent: "/fixtures/symbology/tileset/content.glb",
});

export const SYMBOLOGY_TIMES = Object.freeze({
  day: Object.freeze({ start: "2026-03-01T06:00:00Z", end: "2026-03-01T18:00:00Z", inside: "2026-03-01T12:00:00Z" }),
  night: Object.freeze({ start: "2026-03-01T00:00:00Z", end: "2026-03-01T03:00:00Z", inside: "2026-03-01T01:00:00Z" }),
});

/** Where the app-placed model entity sits; models are not projected from a layer. */
export const SYMBOLOGY_MODEL_POSITION = Object.freeze({
  longitude: SCENE_ANCHOR.longitude + 0.004,
  latitude: SCENE_ANCHOR.latitude - 0.003,
  height: 20,
});

function at(longitudeOffset, latitudeOffset) {
  return [SCENE_ANCHOR.longitude + longitudeOffset, SCENE_ANCHOR.latitude + latitudeOffset];
}

function feature(attributes, geometry, window) {
  return { attributes: { ...attributes, observed_at: window.start, expires_at: window.end }, geometry };
}

const DAY = SYMBOLOGY_TIMES.day;
const NIGHT = SYMBOLOGY_TIMES.night;
const [pumpX, pumpY] = at(-0.003, 0.002);
const [valveX, valveY] = at(-0.003, -0.001);
const PARCEL_RING = [at(0.002, 0.001), at(0.002, 0.003), at(0.004, 0.003), at(0.004, 0.001), at(0.002, 0.001)];

export const SYMBOLOGY_FEATURES = Object.freeze([
  feature({ OBJECTID: 1, asset_id: "pump-1", category: "pump", load: 10, label: "Pump 1" }, { x: pumpX, y: pumpY, z: 50 }, DAY),
  feature(
    { OBJECTID: 2, asset_id: "valve-2", category: "valve", load: 55, label: "Valve 2" },
    { x: valveX, y: valveY, z: 50 },
    NIGHT,
  ),
  feature(
    { OBJECTID: 3, asset_id: "main-3", category: "main", load: 80, label: "Main 3" },
    { paths: [[at(-0.005, -0.004), at(0, -0.0045), at(0.002, -0.004)]] },
    DAY,
  ),
  feature({ OBJECTID: 4, asset_id: "parcel-4", category: "parcel", load: 30, label: "Parcel 4" }, { rings: [PARCEL_RING] }, DAY),
]);

/** Ground positions the lane reads pixels and picks at, as `[longitude, latitude, height]`. */
export const SYMBOLOGY_PROBES = Object.freeze({
  pump: Object.freeze([pumpX, pumpY, 50]),
  valve: Object.freeze([valveX, valveY, 50]),
  main: Object.freeze([...at(0, -0.0045), 0]),
  parcel: Object.freeze([...at(0.003, 0.002), 0]),
  pointCloud: Object.freeze([SCENE_ANCHOR.longitude, SCENE_ANCHOR.latitude, 0]),
});

const CONTRACT = Object.freeze({ kind: "honua.3d-symbology", version: "1.0" });

function simple(defaultSymbol, extra = {}) {
  return { ...CONTRACT, mode: "simple", defaultSymbol, ...extra };
}

const UNIQUE_BY_CATEGORY = Object.freeze({
  ...CONTRACT,
  mode: "unique-value",
  field: "category",
  defaultSymbol: { color: "#808080", pixelSize: 14 },
  uniqueValues: [
    { value: "pump", symbol: { color: "#00ff00" } },
    { value: "valve", symbol: { color: "#0000ff" } },
  ],
});

/**
 * One row per styling capability the contract declares. `expect` is keyed by
 * asset id and names only what the row decides; `pixel` rows are additionally
 * read back out of the colour buffer at the pump's projected position.
 */
export const SYMBOLOGY_MATRIX = Object.freeze([
  {
    id: "simple",
    symbology: simple({ color: "#ff0000", pixelSize: 14, lineWidth: 4 }),
    expect: {
      "pump-1": { pointColor: "#ff0000", pointSize: 14, show: true },
      "main-3": { lineColor: "#ff0000", lineWidth: 4 },
      "parcel-4": { polygonColor: "#ff0000" },
      "model-5": { modelColor: "#ff0000" },
    },
    pixel: "#ff0000",
  },
  {
    id: "unique-value",
    symbology: UNIQUE_BY_CATEGORY,
    expect: {
      "pump-1": { pointColor: "#00ff00" },
      "valve-2": { pointColor: "#0000ff" },
      "main-3": { lineColor: "#808080" },
      "model-5": { modelColor: "#00ff00" },
    },
    pixel: "#00ff00",
  },
  {
    id: "class-breaks",
    symbology: {
      ...CONTRACT,
      mode: "class-breaks",
      field: "load",
      defaultSymbol: { color: "#808080", pixelSize: 14 },
      classBreaks: [
        { minValue: 0, maxValue: 20, symbol: { color: "#ffff00" } },
        { minValue: 20, maxValue: 60, symbol: { color: "#ff00ff", extrudedHeight: 60 } },
        { minValue: 60, maxValue: 100, symbol: { color: "#00ffff" } },
      ],
    },
    expect: {
      "pump-1": { pointColor: "#ffff00" },
      "valve-2": { pointColor: "#ff00ff" },
      "parcel-4": { polygonColor: "#ff00ff", extrudedHeight: 60 },
      "main-3": { lineColor: "#00ffff" },
      "model-5": { modelColor: "#00ffff" },
    },
    pixel: "#ffff00",
  },
  {
    id: "visual-variables",
    symbology: simple(
      { color: "#808080", pixelSize: 10 },
      {
        visualVariables: [
          { channel: "color", field: "load", stops: [{ value: 0, color: "#000000" }, { value: 100, color: "#ffffff" }] },
          { channel: "size", field: "load", stops: [{ value: 0, size: 6 }, { value: 100, size: 26 }] },
          { channel: "scale", field: "load", stops: [{ value: 0, scale: 1 }, { value: 100, scale: 3 }] },
        ],
      },
    ),
    expect: {
      "pump-1": { pointColor: "#1a1a1a", pointSize: 8 },
      "valve-2": { pointColor: "#8c8c8c", pointSize: 17 },
      "model-5": { modelScale: 2.9 },
    },
  },
  {
    id: "label",
    symbology: simple({ color: "#ff0000", pixelSize: 14 }, { label: { field: "label" } }),
    expect: { "pump-1": { label: "Pump 1" }, "main-3": { label: "Main 3" }, "model-5": { label: "Model 5" } },
  },
  {
    id: "scale-range-hidden",
    symbology: simple({ color: "#ff0000", pixelSize: 14 }, { scaleRange: { maxDistanceMeters: 1_000 } }),
    expect: { "pump-1": { show: false }, "parcel-4": { show: false }, "model-5": { show: false } },
  },
  {
    id: "scale-range-visible",
    symbology: simple({ color: "#ff0000", pixelSize: 14 }, { scaleRange: { maxDistanceMeters: 5_000 } }),
    expect: { "pump-1": { show: true }, "parcel-4": { show: true }, "model-5": { show: true } },
  },
  {
    id: "selection",
    symbology: { ...UNIQUE_BY_CATEGORY, selectionStyle: { color: "#ffffff", scaleMultiplier: 2 } },
    selected: ["pump-1"],
    expect: { "pump-1": { pointColor: "#ffffff" }, "valve-2": { pointColor: "#0000ff" } },
    pixel: "#ffffff",
  },
]);

/** Descriptors that must fail closed: nothing is restyled and nothing executes. */
export const HOSTILE_SYMBOLOGY = Object.freeze([
  {
    id: "code-in-filter",
    symbology: simple({ color: "#ff0000" }, { filterExpression: "constructor.constructor('globalThis.__honuaPwned=1')()" }),
    code: "symbology-expression-rejected",
  },
  { id: "css-injection-color", symbology: simple({ color: "red; background:url(x)" }), code: "symbology-invalid-value" },
  {
    id: "expression-in-field",
    symbology: { ...UNIQUE_BY_CATEGORY, field: "load) || (true" },
    code: "symbology-invalid-rule",
  },
]);
