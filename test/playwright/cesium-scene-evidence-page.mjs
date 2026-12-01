/**
 * Browser-side helpers shared by the packed-SDK Cesium evidence lanes.
 *
 * Every SDK module is imported from `/sdk/dist/src/...`, which the evidence
 * server answers only out of the extracted `npm pack` tarball. CesiumJS is the
 * real package, resolved through the page's import map, rasterizing through the
 * browser's software WebGL implementation.
 *
 * @module
 */

/** Load the packed SDK surfaces and the real CesiumJS runtime. */
export async function loadPackedSdk() {
  const [scene, sdk, planner, Cesium] = await Promise.all([
    import("/sdk/dist/src/scene-workspace/index.js"),
    import("/sdk/dist/src/index.js"),
    import("/sdk/dist/src/query-planner/index.js"),
    import("cesium"),
  ]);
  return { scene, sdk, planner, Cesium };
}

export function createHost(className = "scene-host") {
  const container = document.createElement("div");
  container.className = className;
  document.getElementById("hosts").append(container);
  return container;
}

export function createViewer(Cesium, container) {
  return new Cesium.Viewer(container, {
    animation: false,
    baseLayer: false,
    baseLayerPicker: false,
    fullscreenButton: false,
    geocoder: false,
    homeButton: false,
    infoBox: false,
    navigationHelpButton: false,
    sceneModePicker: false,
    selectionIndicator: false,
    timeline: false,
    contextOptions: { webgl: { preserveDrawingBuffer: true } },
    terrainProvider: new Cesium.EllipsoidTerrainProvider(),
  });
}

export function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
}

/** Pump the render loop until `predicate` holds or the deadline passes. */
export async function renderUntil(viewer, predicate, timeoutMs) {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    viewer.scene.render();
    if (predicate()) return true;
    if (performance.now() >= deadline) return false;
    await nextFrame();
  }
}

export async function renderFrames(viewer, frames) {
  for (let frame = 0; frame < frames; frame += 1) {
    viewer.scene.render();
    await nextFrame();
  }
}

/** Look straight down at a geodetic position from `height` metres. */
export function lookDown(Cesium, viewer, { longitude, latitude, height }) {
  viewer.camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(longitude, latitude, height),
    orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 },
  });
}

/**
 * The RGBA pixel drawn at a world position, read back from the colour buffer.
 * `undefined` when the position is off screen.
 */
export function pixelAt(Cesium, viewer, cartesian) {
  const windowPosition = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, cartesian);
  if (!windowPosition) return undefined;
  const canvas = viewer.scene.canvas;
  const scale = canvas.width / canvas.clientWidth;
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  context.canvas.width = canvas.width;
  context.canvas.height = canvas.height;
  context.drawImage(canvas, 0, 0);
  const x = Math.round(windowPosition.x * scale);
  const y = Math.round(windowPosition.y * scale);
  return [...context.getImageData(x, y, 1, 1).data];
}

/** Entity ids the GPU pick pass resolves at a world position. */
export function pickedEntityIds(Cesium, viewer, cartesian) {
  const windowPosition = Cesium.SceneTransforms.worldToWindowCoordinates(viewer.scene, cartesian);
  if (!windowPosition) return [];
  return viewer.scene
    .drillPick(windowPosition, 8, 6, 6)
    .flatMap((picked) => (picked?.id instanceof Cesium.Entity ? [picked.id.id] : []));
}

export function errorSummary(error) {
  return { name: error?.name, code: error?.code, reason: error?.reason, message: String(error?.message ?? error) };
}

/** Run `action`, returning the error summary it rejected with, or `undefined`. */
export async function rejectionOf(action) {
  try {
    await action();
    return undefined;
  } catch (error) {
    return errorSummary(error);
  }
}

export async function postControl(path, body = {}) {
  const response = await fetch(path, { method: "POST", body: JSON.stringify(body), cache: "no-store" });
  if (!response.ok) throw new Error(`Fixture control ${path} answered ${response.status}.`);
  return response.json();
}

/** Register one lane's entry points on the page for the spec to drive. */
export function registerLane(name, entryPoints) {
  globalThis.__sceneEvidence[name] = entryPoints;
}
