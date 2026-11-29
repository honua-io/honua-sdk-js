/**
 * The 3D symbology matrix on live Cesium objects, through the packed SDK.
 *
 * Points, a line, a polygon (extruded by a class-break rule) and their
 * availability come from `mountSourceToCesium` over a real feature layer; a
 * model entity is placed by the app, the way models are; a `.pnts` point cloud
 * and a glTF tileset are loaded with CesiumJS directly. Every style is applied
 * through the SDK's public symbology functions (`applyEntityStyleUpdate`,
 * `compile3DSymbologyToTilesetStyle`, `setTilesetStyle`), and every reading is
 * taken off the live Cesium object or the colour buffer.
 *
 * @module
 */

import { SCENE_ANCHOR } from "./cesium-scene-evidence-constants.mjs";
import {
  createHost,
  createViewer,
  errorSummary,
  loadPackedSdk,
  lookDown,
  pickedEntityIds,
  pixelAt,
  registerLane,
  renderFrames,
  renderUntil,
} from "./cesium-scene-evidence-page.mjs";
import {
  HOSTILE_SYMBOLOGY,
  SYMBOLOGY_ASSETS,
  SYMBOLOGY_LAYER_PATH,
  SYMBOLOGY_MATRIX,
  SYMBOLOGY_MODEL_POSITION,
  SYMBOLOGY_PROBES,
  SYMBOLOGY_TIMES,
} from "./cesium-symbology-fixtures.mjs";
import { describeTilesetStyles } from "./cesium-symbology-tilesets.mjs";

const CAMERA = { ...SCENE_ANCHOR, height: 1_500 };
const QUERY = { pagination: { limit: 50 }, returnGeometry: true, outSr: 4326 };

async function mountSymbologyScene() {
  const loaded = await loadPackedSdk();
  const { scene, sdk, planner, Cesium } = loaded;
  const viewer = createViewer(Cesium, createHost());
  viewer.clock.shouldAnimate = false;
  viewer.clock.currentTime = Cesium.JulianDate.fromIso8601(SYMBOLOGY_TIMES.day.inside);
  lookDown(Cesium, viewer, CAMERA);
  const honua = sdk.createHonua();
  const connection = await honua.connect({
    url: new URL(SYMBOLOGY_LAYER_PATH, location.origin).href,
    protocol: "geoservices-feature-service",
  });
  const source = connection.source();
  const plan = planner.explainQuery({ descriptor: source.descriptor, query: QUERY });
  const mounted = await scene.mountSourceToCesium(viewer.entities, source, plan, {
    featureIdField: "asset_id",
    verticalDatum: "ellipsoidal-wgs84",
    time: { startField: "observed_at", endField: "expires_at" },
  });
  const ids = Object.fromEntries(mounted.entityIds.map((id) => [id.slice(id.lastIndexOf(":") + 1), id]));
  ids["model-5"] = addModelEntity(Cesium, viewer).id;
  const close = async () => {
    mounted.dispose();
    await connection.dispose();
    await honua.dispose();
  };
  return { ...loaded, viewer, ids, close };
}

function addModelEntity(Cesium, viewer) {
  const { longitude, latitude, height } = SYMBOLOGY_MODEL_POSITION;
  return viewer.entities.add({
    id: "app:model-5",
    position: Cesium.Cartesian3.fromDegrees(longitude, latitude, height),
    model: { uri: SYMBOLOGY_ASSETS.model, minimumPixelSize: 48 },
    properties: { asset_id: "model-5", category: "pump", load: 95, label: "Model 5" },
  });
}

function hex(color) {
  return color?.toCssHexString?.();
}

function describeStyled(entity, time) {
  const value = (property) => property?.getValue?.(time);
  return {
    show: entity.show,
    pointColor: hex(value(entity.point?.color)),
    pointSize: value(entity.point?.pixelSize),
    lineColor: hex(value(entity.polyline?.material?.color)),
    lineWidth: value(entity.polyline?.width),
    polygonColor: hex(value(entity.polygon?.material?.color)),
    extrudedHeight: value(entity.polygon?.extrudedHeight),
    modelColor: hex(value(entity.model?.color)),
    modelScale: value(entity.model?.scale),
    label: value(entity.label?.text),
  };
}

function probeCartesian(Cesium, [longitude, latitude, height]) {
  return Cesium.Cartesian3.fromDegrees(longitude, latitude, height);
}

function applyRow(context, row) {
  const { scene, Cesium, viewer, ids } = context;
  return scene.applyEntityStyleUpdate({
    collection: viewer.entities,
    entityIds: Object.values(ids),
    symbology: row.symbology,
    selectedIds: new Set((row.selected ?? []).map((assetId) => ids[assetId])),
    cameraDistanceMeters: viewer.camera.positionCartographic.height,
    colorFactory: (css, opacity) => Cesium.Color.fromCssColorString(css).withAlpha(opacity),
  });
}

async function readRow(context, row, result) {
  const { Cesium, viewer, ids } = context;
  await renderFrames(viewer, 4);
  const time = viewer.clock.currentTime;
  const entities = Object.fromEntries(
    Object.entries(ids).map(([assetId, id]) => [assetId, describeStyled(viewer.entities.getById(id), time)]),
  );
  const pixel = row.pixel ? pixelAt(Cesium, viewer, probeCartesian(Cesium, SYMBOLOGY_PROBES.pump)) : undefined;
  return {
    id: row.id,
    updated: result.updated.length,
    diagnostics: result.diagnostics.map(({ code, severity }) => ({ code, severity })),
    entities,
    pixel,
  };
}

/** Which styled entities the GPU pick pass resolves at their own positions. */
function renderedEntities({ Cesium, viewer, ids }) {
  const { longitude, latitude, height } = SYMBOLOGY_MODEL_POSITION;
  const probes = {
    "pump-1": SYMBOLOGY_PROBES.pump,
    "main-3": SYMBOLOGY_PROBES.main,
    "parcel-4": SYMBOLOGY_PROBES.parcel,
    "model-5": [longitude, latitude, height],
  };
  return Object.fromEntries(
    Object.entries(probes).map(([assetId, probe]) => [
      assetId,
      pickedEntityIds(Cesium, viewer, probeCartesian(Cesium, probe)).includes(ids[assetId]),
    ]),
  );
}

async function runMatrix(context) {
  const { viewer, ids } = context;
  const rows = [];
  for (const row of SYMBOLOGY_MATRIX) {
    if (row.selected) viewer.selectedEntity = viewer.entities.getById(ids[row.selected[0]]);
    rows.push(await readRow(context, row, applyRow(context, row)));
    rows.at(-1).rendered = renderedEntities(context);
  }
  const repeat = applyRow(context, SYMBOLOGY_MATRIX.at(-1));
  return { rows, repeatUnchanged: repeat.unchanged.length, repeatUpdated: repeat.updated.length };
}

function runHostile(context) {
  const before = describeStyled(context.viewer.entities.getById(context.ids["pump-1"]), context.viewer.clock.currentTime);
  const rows = HOSTILE_SYMBOLOGY.map((row) => {
    const result = applyRow(context, row);
    return { id: row.id, updated: result.updated.length, codes: result.diagnostics.map(({ code }) => code) };
  });
  const after = describeStyled(context.viewer.entities.getById(context.ids["pump-1"]), context.viewer.clock.currentTime);
  return { rows, unchanged: JSON.stringify(before) === JSON.stringify(after), executed: "__honuaPwned" in globalThis };
}

function liveIdentity(context) {
  const { viewer, ids } = context;
  return { entities: Object.values(ids).map((id) => viewer.entities.getById(id)), count: viewer.entities.values.length };
}

function identityPreserved(context, before) {
  const after = liveIdentity(context);
  return {
    sameObjects: before.entities.every((entity, index) => entity === after.entities[index]),
    countBefore: before.count,
    countAfter: after.count,
  };
}

async function timeAvailability(context) {
  const { Cesium, viewer, ids } = context;
  const readings = {};
  for (const window of ["day", "night"]) {
    const time = Cesium.JulianDate.fromIso8601(SYMBOLOGY_TIMES[window].inside);
    viewer.clock.currentTime = time;
    viewer.dataSourceDisplay.update(time);
    await renderFrames(viewer, 6);
    readings[window] = {
      valveAvailable: viewer.entities.getById(ids["valve-2"]).isAvailable(time),
      pumpAvailable: viewer.entities.getById(ids["pump-1"]).isAvailable(time),
      valvePicked: pickedEntityIds(Cesium, viewer, probeCartesian(Cesium, SYMBOLOGY_PROBES.valve)).includes(ids["valve-2"]),
      valveColor: describeStyled(viewer.entities.getById(ids["valve-2"]), time).pointColor,
    };
  }
  return readings;
}

async function runSymbologyMatrix() {
  const context = await mountSymbologyScene();
  try {
    const started = performance.now();
    const sceneReady = await renderUntil(
      context.viewer,
      () => Object.values(renderedEntities(context)).every(Boolean),
      20_000,
    );
    const identityBefore = liveIdentity(context);
    const selectedBefore = context.viewer.entities.getById(context.ids["pump-1"]);
    const matrix = await runMatrix(context);
    const hostile = runHostile(context);
    const identity = identityPreserved(context, identityBefore);
    const selectionKept = context.viewer.selectedEntity === selectedBefore;
    const time = await timeAvailability(context);
    const tilesets = await describeTilesetStyles(context);
    const timings = { matrixMs: performance.now() - started };
    return { sceneReady, matrix, hostile, identity, selectionKept, time, tilesets, timings };
  } catch (error) {
    return { failure: { ...errorSummary(error), stack: error?.stack } };
  } finally {
    await context.close();
    context.viewer.destroy();
  }
}

registerLane("symbology", { run: runSymbologyMatrix });
