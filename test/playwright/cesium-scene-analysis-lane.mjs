/**
 * Scene analysis on a live Cesium viewer.
 *
 * `sceneAnalysis` runs on the packed SDK alone: picks on an entity, a glTF
 * model, a point cloud, a glTF tileset and empty ground normalize to an
 * identity or an explicit diagnostic; a measurement is checked against
 * Cesium's own WGS84 geometry; and a bookmark taken off the viewer survives
 * JSON and restores the camera pose and the clock.
 *
 * `sceneControls` mounts `<honua-scene-measurement>` and
 * `<honua-scene-bookmarks>` on a viewer for the spec to drive from the
 * keyboard; its steps are separate entry points because only the spec can
 * press real keys.
 *
 * @module
 */

import { MEASURED_SEGMENT, SCENE_CONTROLS_MODULE } from "./cesium-scene-analysis-constants.mjs";
import { addPickTargets, bookmarkRoundTrip, knownAnswerMeasurement, pickMatrix, viewerView } from "./cesium-scene-analysis-picks.mjs";
import { SCENE_ANCHOR } from "./cesium-scene-evidence-constants.mjs";
import { createHost, createViewer, errorSummary, loadPackedSdk, lookDown, registerLane, renderFrames, renderUntil } from "./cesium-scene-evidence-page.mjs";

const OVERVIEW_HEIGHT_M = 1_500;
const POINT_HEIGHT_M = 900;

async function openScene() {
  const loaded = await loadPackedSdk();
  const viewer = createViewer(loaded.Cesium, createHost());
  lookDown(loaded.Cesium, viewer, { ...SCENE_ANCHOR, height: OVERVIEW_HEIGHT_M });
  return { ...loaded, viewer };
}

async function runSceneAnalysis() {
  const context = await openScene();
  try {
    const started = performance.now();
    const ready = await addPickTargets(context);
    const picks = pickMatrix(context);
    const measurement = knownAnswerMeasurement(context);
    const bookmark = await bookmarkRoundTrip(context);
    return { ready, picks, measurement, bookmark, timings: { laneMs: performance.now() - started, maxPickMs: picks.maxPickMs, restoreMs: bookmark.restoreMs } };
  } catch (error) {
    return { failure: { ...errorSummary(error), stack: error?.stack } };
  } finally {
    context.viewer.destroy();
  }
}

let controls;

function mountPanel(tag) {
  const element = document.createElement(tag);
  document.getElementById("hosts").append(element);
  return element;
}

/** Mount both panels on a fresh viewer; the bookmark panel's store follows the viewer camera. */
async function setUpSceneControls() {
  const context = await openScene();
  await import(SCENE_CONTROLS_MODULE);
  const measurement = mountPanel("honua-scene-measurement");
  measurement.setAttribute("unit", "meters");
  measurement.viewer = context.viewer;
  const changes = [];
  measurement.addEventListener("honua-scene-measurement-change", (event) => changes.push({ at: performance.now(), detail: event.detail }));
  const store = context.scene.createSceneStore();
  const bookmarks = mountPanel("honua-scene-bookmarks");
  bookmarks.setAttribute("vertical-datum", "ellipsoidal-wgs84");
  bookmarks.store = store;
  controls = { ...context, measurement, changes, store, bookmarks };
  await renderFrames(context.viewer, 2);
  return true;
}

/** Look straight down at one end of the measured segment, and publish the camera to the store. */
async function lookAtSegmentEnd(index) {
  const { Cesium, viewer, scene, store } = controls;
  lookDown(Cesium, viewer, { ...MEASURED_SEGMENT[index], height: POINT_HEIGHT_M });
  await renderUntil(viewer, () => viewer.scene.globe.tilesLoaded, 20_000);
  store.dispatch({ kind: "set-camera", camera: scene.cesiumCameraToSceneState(viewer.camera), source: "scene" });
  controls.pressedAt = undefined;
  return viewerView(controls);
}

function markKeyPress() {
  controls.pressedAt = performance.now();
}

function chordMeters(Cesium, positions) {
  if (positions.length < 2) return undefined;
  const [from, to] = positions.map(({ longitude, latitude, height }) => Cesium.Cartesian3.fromDegrees(longitude, latitude, height));
  return Cesium.Cartesian3.distance(from, to);
}

function readSceneControls() {
  const { measurement, changes, bookmarks, viewer, Cesium } = controls;
  const reported = controls.pressedAt === undefined ? undefined : changes.find(({ at }) => at >= controls.pressedAt);
  return {
    positions: measurement.positions,
    measurement: measurement.measurement,
    status: measurement.shadowRoot.querySelector("[part=status]").textContent,
    provenance: measurement.shadowRoot.querySelector("[part=provenance]").textContent,
    drawnEntities: viewer.entities.values.map((entity) => entity.name),
    keyToResultMs: reported ? reported.at - controls.pressedAt : undefined,
    chordMeters: chordMeters(Cesium, measurement.positions),
    bookmarks: bookmarks.bookmarks,
    bookmarkStatus: bookmarks.shadowRoot.querySelector("[part=status]").textContent,
    view: viewerView(controls),
  };
}

/** Apply restored store camera to the viewer, the way the application binding does. */
async function followStoreCamera() {
  const { Cesium, viewer, scene, store } = controls;
  scene.applyCameraStateToCesiumCamera(viewer.camera, store.state.camera, (lon, lat, height) => Cesium.Cartesian3.fromDegrees(lon, lat, height));
  await renderFrames(viewer, 2);
  return viewerView(controls);
}

function tearDownSceneControls() {
  controls.measurement.remove();
  const leftover = controls.viewer.entities.values.length;
  controls.bookmarks.remove();
  controls.viewer.destroy();
  controls = undefined;
  return { leftoverEntities: leftover };
}

registerLane("sceneAnalysis", { run: runSceneAnalysis });
registerLane("sceneControls", {
  setUp: setUpSceneControls,
  lookAtSegmentEnd,
  markKeyPress,
  read: readSceneControls,
  followStoreCamera,
  tearDown: tearDownSceneControls,
});
