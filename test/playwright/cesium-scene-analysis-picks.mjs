/**
 * Picking, known-answer measurement and the bookmark round trip on a live
 * Cesium viewer, through the packed SDK only.
 *
 * @module
 */

import {
  BOOKMARK_FRAME,
  BOOKMARK_VIEWS,
  MEASURED_SEGMENT,
  PICK_ENTITY,
  PICK_MODEL_ID,
  PICK_TARGETS,
} from "./cesium-scene-analysis-constants.mjs";
import { renderFrames, renderUntil } from "./cesium-scene-evidence-page.mjs";
import { SYMBOLOGY_ASSETS } from "./cesium-symbology-fixtures.mjs";

/** Screen rectangle, in CSS pixels, a pick sweeps around each target. */
const PICK_WINDOW_PX = 24;

function cartesian(Cesium, { longitude, latitude, height = 0 }) {
  return Cesium.Cartesian3.fromDegrees(longitude, latitude, height);
}

/** Add the four pickable primitive kinds; resolves once every one has drawn. */
export async function addPickTargets({ Cesium, viewer }) {
  viewer.entities.add({
    id: PICK_ENTITY.id,
    position: cartesian(Cesium, PICK_TARGETS.entity),
    point: { pixelSize: 16, color: Cesium.Color.ORANGE },
    properties: { asset_id: PICK_ENTITY.featureId, label: "Kiosk 1" },
  });
  const model = await Cesium.Model.fromGltfAsync({
    url: SYMBOLOGY_ASSETS.model,
    id: PICK_MODEL_ID,
    modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(cartesian(Cesium, PICK_TARGETS.model)),
    minimumPixelSize: 48,
  });
  viewer.scene.primitives.add(model);
  const pointCloud = viewer.scene.primitives.add(await Cesium.Cesium3DTileset.fromUrl(SYMBOLOGY_ASSETS.pointCloudTileset));
  const tileset = viewer.scene.primitives.add(await Cesium.Cesium3DTileset.fromUrl(SYMBOLOGY_ASSETS.tileset));
  const contentReady = (set) => set.statistics.numberOfTilesWithContentReady > 0;
  const ready = await renderUntil(viewer, () => model.ready && contentReady(pointCloud) && contentReady(tileset), 20_000);
  await renderFrames(viewer, 4);
  return ready;
}

function summarize(result) {
  if (!result.resolved) return { resolved: false, kind: result.kind, code: result.diagnostic.code };
  return {
    resolved: true,
    kind: result.kind,
    featureId: result.featureId,
    primitiveId: result.primitiveId,
    sourceId: result.sourceId,
    selectionTarget: result.selectionTarget,
    attributeKeys: Object.keys(result.attributes).sort(),
  };
}

/** Every raw pick in a window around the target, normalized; plus the timing of the GPU pick pass. */
function pickAround({ Cesium, viewer, scene }, target) {
  const windowPosition = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, cartesian(Cesium, target));
  const started = performance.now();
  const raw = viewer.scene.drillPick(windowPosition, 8, PICK_WINDOW_PX, PICK_WINDOW_PX);
  const pickMs = performance.now() - started;
  const options = { defaultSourceId: PICK_ENTITY.sourceId };
  const normalized = (raw.length === 0 ? [undefined] : raw).map((picked) => summarize(scene.normalizeCesiumPick(picked, options)));
  return { normalized, pickMs };
}

/** Pick each target and the empty ground, reporting what the SDK made of every raw pick. */
export function pickMatrix(context) {
  const rows = {};
  const pickMs = [];
  for (const [name, target] of Object.entries(PICK_TARGETS)) {
    const picked = pickAround(context, target);
    rows[name] = picked.normalized;
    pickMs.push(picked.pickMs);
  }
  return { rows, maxPickMs: Math.max(...pickMs) };
}

/** The SDK's slant distance against Cesium's own WGS84 chord between the same two positions. */
export function knownAnswerMeasurement({ Cesium, scene }) {
  const measurement = scene.measureScenePositions(MEASURED_SEGMENT, "distance");
  const [from, to] = MEASURED_SEGMENT.map((position) => cartesian(Cesium, position));
  return {
    sdkMeters: measurement.lengthMeters,
    cesiumChordMeters: Cesium.Cartesian3.distance(from, to),
    heightDeltaMeters: measurement.heightDeltaMeters,
    provenance: measurement.provenance,
  };
}

/** Bind a store's camera and timeline to the viewer the way an application does, through the SDK helpers. */
function bindStoreToViewer({ Cesium, viewer, scene }, store) {
  const toCartesian = (longitude, latitude, height) => Cesium.Cartesian3.fromDegrees(longitude, latitude, height);
  const releases = [
    store.subscribe("camera", () => scene.applyCameraStateToCesiumCamera(viewer.camera, store.state.camera, toCartesian)),
    store.subscribe("timeline", () => scene.applyCesiumSceneTime({ clock: viewer.clock }, store.state.timeline, Cesium)),
  ];
  return () => releases.forEach((release) => release());
}

function setViewerView({ Cesium, viewer }, view, instant) {
  viewer.camera.setView({
    destination: cartesian(Cesium, view),
    orientation: {
      heading: Cesium.Math.toRadians(view.heading),
      pitch: Cesium.Math.toRadians(view.pitch),
      roll: Cesium.Math.toRadians(view.roll),
    },
  });
  viewer.clock.currentTime = Cesium.JulianDate.fromIso8601(instant);
}

/** What the viewer itself shows: camera pose in degrees and the clock instant. */
export function viewerView({ Cesium, viewer, scene }) {
  return { camera: scene.cesiumCameraToSceneState(viewer.camera), time: Cesium.JulianDate.toIso8601(viewer.clock.currentTime, 0) };
}

/** Save a view off the live viewer, serialize it, move away, restore the parsed copy, and read the viewer back. */
export async function bookmarkRoundTrip(context) {
  const { scene, viewer } = context;
  const store = scene.createSceneStore();
  const release = bindStoreToViewer(context, store);
  setViewerView(context, BOOKMARK_VIEWS.saved, BOOKMARK_VIEWS.savedTime);
  const before = viewerView(context);
  store.dispatch({ kind: "set-camera", camera: before.camera, source: "scene" });
  store.dispatch({ kind: "set-timeline", timeline: { currentTime: before.time }, source: "scene" });
  const json = scene.serializeSceneBookmark(scene.captureSceneBookmark(store.state, { id: "harbour", label: "Harbour", ...BOOKMARK_FRAME }));
  setViewerView(context, BOOKMARK_VIEWS.elsewhere, BOOKMARK_VIEWS.elsewhereTime);
  const moved = viewerView(context);
  const started = performance.now();
  store.dispatch({ kind: "apply-bookmark", bookmark: scene.parseSceneBookmark(json), source: "workspace" });
  await renderFrames(viewer, 2);
  const restoreMs = performance.now() - started;
  release();
  return { saved: JSON.parse(json), before, moved, after: viewerView(context), restoreMs };
}
