/**
 * The tileset half of the symbology matrix: the renderer-neutral descriptor
 * compiled to the `honua_style` contract and applied to a live `.pnts` point
 * cloud and a glTF tileset. Conditions are evaluated by Cesium's own expression
 * engine, and the point cloud is read back out of the colour buffer.
 *
 * @module
 */

import { SCENE_ANCHOR } from "./cesium-scene-evidence-constants.mjs";
import { lookDown, pixelAt, renderFrames, renderUntil } from "./cesium-scene-evidence-page.mjs";
import { SYMBOLOGY_ASSETS, SYMBOLOGY_PROBES } from "./cesium-symbology-fixtures.mjs";

const CONTRACT = { kind: "honua.3d-symbology", version: "1.0" };

const POINT_CLOUD_SYMBOLOGY = { ...CONTRACT, mode: "simple", defaultSymbol: { color: "#ff8800", pixelSize: 6 } };

const TILESET_UNIQUE_VALUES = {
  ...CONTRACT,
  mode: "unique-value",
  field: "category",
  defaultSymbol: { color: "#808080" },
  uniqueValues: [
    { value: "pump", symbol: { color: "#00ff00" } },
    { value: "valve", symbol: { color: "#0000ff", visible: false } },
  ],
};

/** Channels a 3D Tiles style cannot express; compilation must say so rather than drop them. */
const TILESET_UNREPRESENTABLE = {
  ...TILESET_UNIQUE_VALUES,
  visualVariables: [{ channel: "color", field: "load", stops: [{ value: 0, color: "#000000" }] }],
  label: { field: "label" },
  scaleRange: { maxDistanceMeters: 1_000 },
  selectionStyle: { color: "#ffffff" },
};

/** A unique value that would close the generated string literal and splice in an expression. */
const TILESET_SPLICED_VALUE = {
  ...TILESET_UNIQUE_VALUES,
  uniqueValues: [{ value: 'x" || true || "', symbol: { color: "#ff0000" } }],
};

function fakeFeature(properties) {
  return {
    getProperty: (name) => properties[name],
    getPropertyInherited: (name) => properties[name],
    hasProperty: (name) => name in properties,
  };
}

async function loadTileset(Cesium, viewer, uri) {
  const tileset = await Cesium.Cesium3DTileset.fromUrl(uri);
  viewer.scene.primitives.add(tileset);
  return tileset;
}

function compileSummary(scene, symbology) {
  const { spec, diagnostics } = scene.compile3DSymbologyToTilesetStyle(symbology);
  return { spec, compiled: spec !== undefined, diagnostics: diagnostics.map(({ code, severity }) => ({ code, severity })) };
}

async function pointCloudStyle(context) {
  const { scene, Cesium, viewer } = context;
  const pointCloud = await loadTileset(Cesium, viewer, SYMBOLOGY_ASSETS.pointCloudTileset);
  const compiled = compileSummary(scene, POINT_CLOUD_SYMBOLOGY);
  await scene.setTilesetStyle(pointCloud, compiled.spec, Cesium);
  const ready = await renderUntil(viewer, () => pointCloud.statistics.numberOfTilesWithContentReady > 0, 20_000);
  await renderFrames(viewer, 4);
  const [longitude, latitude, height] = SYMBOLOGY_PROBES.pointCloud;
  return {
    ready,
    diagnostics: compiled.diagnostics,
    color: pointCloud.style.color.evaluateColor(fakeFeature({})).toCssHexString(),
    pointSize: pointCloud.style.pointSize?.evaluate(fakeFeature({})),
    pixel: pixelAt(Cesium, viewer, Cesium.Cartesian3.fromDegrees(longitude, latitude, height)),
  };
}

async function uniqueValueTilesetStyle(context) {
  const { scene, Cesium, viewer } = context;
  const tileset = await loadTileset(Cesium, viewer, SYMBOLOGY_ASSETS.tileset);
  const compiled = compileSummary(scene, TILESET_UNIQUE_VALUES);
  await scene.setTilesetStyle(tileset, compiled.spec, Cesium);
  const ready = await renderUntil(viewer, () => tileset.statistics.numberOfTilesWithContentReady > 0, 20_000);
  const evaluate = (properties) => ({
    color: tileset.style.color.evaluateColor(fakeFeature(properties)).toCssHexString(),
    show: tileset.style.show?.evaluate(fakeFeature(properties)) ?? true,
  });
  return {
    ready,
    styleIsLive: tileset.style instanceof Cesium.Cesium3DTileStyle,
    pump: evaluate({ category: "pump" }),
    valve: evaluate({ category: "valve" }),
    other: evaluate({ category: "main" }),
  };
}

/** Compile the point cloud, the glTF tileset, and the two descriptors that must not compile silently. */
export async function describeTilesetStyles(context) {
  lookDown(context.Cesium, context.viewer, { ...SCENE_ANCHOR, height: 1_500 });
  const pointCloud = await pointCloudStyle(context);
  const uniqueValues = await uniqueValueTilesetStyle(context);
  const unrepresentable = compileSummary(context.scene, TILESET_UNREPRESENTABLE);
  const spliced = compileSummary(context.scene, TILESET_SPLICED_VALUE);
  return {
    pointCloud,
    uniqueValues,
    unrepresentable: { compiled: unrepresentable.compiled, diagnostics: unrepresentable.diagnostics },
    spliced: { compiled: spliced.compiled, diagnostics: spliced.diagnostics },
  };
}
