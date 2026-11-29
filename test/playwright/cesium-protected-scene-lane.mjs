/**
 * Protected nested scene through the packed SDK's public `SceneView`.
 *
 * The view is built over a real `HonuaClient` carrying the user's bearer
 * credential, so envelope acquisition rides the normal authenticated pipeline.
 * Cesium then streams a nested tileset — root content, a style sidecar, an
 * external child tileset, its glTF, and that glTF's external texture — through
 * the session's scoped resource. The lane drives every refresh path the session
 * declares (401 after a server-side rotation, concurrent 401s, explicit force,
 * `refreshAfter`, cancellation, 403, disposal) and hands back every surface a
 * credential could leak into, for the spec to search.
 *
 * @module
 */

import { PROTECTED_SCENE, PROTECTED_SCENE_CONTROL, SCENE_ANCHOR } from "./cesium-scene-evidence-constants.mjs";
import {
  createHost,
  createViewer,
  errorSummary,
  loadPackedSdk,
  lookDown,
  postControl,
  registerLane,
  rejectionOf,
  renderFrames,
  renderUntil,
} from "./cesium-scene-evidence-page.mjs";

const FAR_CAMERA = { ...SCENE_ANCHOR, height: 3_000 };
const NEAR_CAMERA = { longitude: SCENE_ANCHOR.longitude + 0.0002, latitude: SCENE_ANCHOR.latitude + 0.0002, height: 160 };
const SHORT_REFRESH_AFTER_MS = 1_200;
const SHORT_LIFETIME_MS = 1_000;

function assetUrl(relativePath) {
  return `${location.origin}${PROTECTED_SCENE.pathPrefix}${relativePath}`;
}

function findTileset(Cesium, viewer) {
  for (let index = 0; index < viewer.scene.primitives.length; index += 1) {
    const primitive = viewer.scene.primitives.get(index);
    if (primitive instanceof Cesium.Cesium3DTileset) return primitive;
  }
  return undefined;
}

async function openProtectedView() {
  const { scene, sdk, Cesium } = await loadPackedSdk();
  const viewer = createViewer(Cesium, createHost());
  const client = new sdk.HonuaClient({ baseUrl: location.origin, bearerToken: PROTECTED_SCENE.userCredential });
  const view = new scene.SceneView({ client, target: { camera: viewer.camera, scene: viewer.scene } });
  const events = [];
  view.on((event) => events.push(JSON.stringify(event)));
  lookDown(Cesium, viewer, FAR_CAMERA);
  return { Cesium, viewer, view, events, errors: [] };
}

async function streamNestedScene(context) {
  const { Cesium, viewer, view } = context;
  const loadStarted = performance.now();
  await view.loadScene(PROTECTED_SCENE.sceneId);
  const tileset = findTileset(Cesium, viewer);
  const rootReady = await renderUntil(
    viewer,
    () => tileset.statistics.numberOfTilesWithContentReady >= 1 && tileset.tilesLoaded,
    20_000,
  );
  const rootReadyMs = performance.now() - loadStarted;
  const rootContentReady = tileset.statistics.numberOfTilesWithContentReady;
  await postControl(PROTECTED_SCENE_CONTROL.revokeIssued);
  const nestedStarted = performance.now();
  lookDown(Cesium, viewer, NEAR_CAMERA);
  const nestedReady = await renderUntil(
    viewer,
    () => tileset.statistics.numberOfTilesWithContentReady > rootContentReady && tileset.tilesLoaded,
    30_000,
  );
  await renderFrames(viewer, 4);
  return {
    rootReady,
    nestedReady,
    rootContentReady,
    nestedContentReady: tileset.statistics.numberOfTilesWithContentReady,
    styleColor: tileset.style?.color?.evaluateColor?.(undefined)?.toCssHexString?.(),
    resource: JSON.stringify({ url: tileset.resource.url, headers: tileset.resource.headers }),
    timings: { rootReadyMs, nestedReadyMs: performance.now() - nestedStarted },
  };
}

/** The server holds the three 401s until all three requests are in flight, so they share one refresh. */
async function concurrentRefresh(session) {
  await postControl(PROTECTED_SCENE_CONTROL.revokeIssued);
  await postControl(PROTECTED_SCENE_CONTROL.holdRefusals, { count: 3 });
  const before = session.snapshot().refreshCount;
  const responses = await Promise.all(
    [PROTECTED_SCENE.rootTileset, PROTECTED_SCENE.nestedTileset, PROTECTED_SCENE.styleSidecar].map((path) =>
      session.fetchAsset({ url: assetUrl(path) }),
    ),
  );
  return { statuses: responses.map((response) => response.status), refreshes: session.snapshot().refreshCount - before };
}

/** One caller aborts a shared refresh; a second caller waiting on the same refresh still receives it. */
async function cancelledRefresh(session) {
  const generationBefore = session.snapshot().generation;
  const controller = new AbortController();
  const cancelled = session.ensureAccess({ forceRefresh: true, signal: controller.signal });
  const waiting = session.ensureAccess({ forceRefresh: true });
  controller.abort();
  const rejection = await rejectionOf(() => cancelled);
  const statusWhileShared = session.snapshot().status;
  const waiter = await waiting;
  const settled = session.snapshot();
  return {
    rejection,
    statusWhileShared,
    waiterGeneration: waiter.generation - generationBefore,
    statusAfter: settled.status,
    generations: settled.generation - generationBefore,
  };
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function refreshAfterElapses(session) {
  await postControl(PROTECTED_SCENE_CONTROL.envelopeTiming, { refreshAfterMs: SHORT_REFRESH_AFTER_MS });
  const forced = await session.ensureAccess({ forceRefresh: true });
  await postControl(PROTECTED_SCENE_CONTROL.envelopeTiming);
  await wait(SHORT_REFRESH_AFTER_MS + 400);
  const response = await session.fetchAsset({ url: assetUrl(PROTECTED_SCENE.styleSidecar) });
  const after = session.snapshot();
  return {
    forcedGeneration: forced.generation,
    generationAfterElapsed: after.generation,
    status: response.status,
    refreshAfterWasBeforeExpiry: Date.parse(forced.refreshAfter) < Date.parse(forced.expiresAt),
  };
}

/** An envelope that expires while acquisition is failing leaves the session expired, not silently stale. */
async function expiryWithoutRefresh(session) {
  await postControl(PROTECTED_SCENE_CONTROL.envelopeTiming, { refreshAfterMs: SHORT_LIFETIME_MS / 2, lifetimeMs: SHORT_LIFETIME_MS });
  await session.ensureAccess({ forceRefresh: true });
  await postControl(PROTECTED_SCENE_CONTROL.failEnvelopes, { value: true });
  await wait(SHORT_LIFETIME_MS + 300);
  const statusAfterExpiry = session.snapshot().status;
  const rejection = await rejectionOf(() => session.fetchAsset({ url: assetUrl(PROTECTED_SCENE.rootTileset) }));
  await postControl(PROTECTED_SCENE_CONTROL.failEnvelopes, { value: false });
  await postControl(PROTECTED_SCENE_CONTROL.envelopeTiming);
  const recovered = await session.ensureAccess();
  return { statusAfterExpiry, rejection, statusAfterRecovery: recovered.status };
}

async function forbiddenAndDisposed(context) {
  const session = context.view.accessSession;
  await postControl(PROTECTED_SCENE_CONTROL.forbidAssets, { value: true });
  const forbidden = await rejectionOf(() => session.fetchAsset({ url: assetUrl(PROTECTED_SCENE.rootTileset) }));
  await postControl(PROTECTED_SCENE_CONTROL.forbidAssets, { value: false });
  const otherPort = `http://${location.hostname}:${Number(location.port) + 1}`;
  const crossOrigin = await rejectionOf(() =>
    session.fetchAsset({ url: `${otherPort}${PROTECTED_SCENE.pathPrefix}${PROTECTED_SCENE.rootTileset}` }),
  );
  const sceneBeforeDispose = sceneSurface(context.view);
  context.view.dispose();
  const disposed = await rejectionOf(() => session.fetchAsset({ url: assetUrl(PROTECTED_SCENE.rootTileset) }));
  return { forbidden, crossOrigin, disposed, statusAfterDispose: session.snapshot().status, sceneBeforeDispose };
}

async function persistedState() {
  const storage = (area) => Object.entries(area).map(([key, value]) => `${key}=${value}`);
  const databases = typeof indexedDB.databases === "function" ? await indexedDB.databases() : [];
  return {
    localStorage: storage(localStorage),
    sessionStorage: storage(sessionStorage),
    indexedDbDatabases: databases.map((database) => database.name),
    cacheStorageCaches: "caches" in globalThis ? await caches.keys() : [],
  };
}

function sceneSurface(view) {
  return JSON.stringify({ scene: view.scene, layers: view.layers, diagnostics: view.diagnostics });
}

async function credentialSurfaces(context, session, sceneBeforeDispose) {
  return {
    snapshot: JSON.stringify(session.snapshot()),
    json: JSON.stringify(session),
    text: String(session),
    events: context.events.join("\n"),
    scene: sceneBeforeDispose,
    errors: JSON.stringify(context.errors),
    resourceTimingUrls: performance.getEntriesByType("resource").map((entry) => entry.name),
    persisted: await persistedState(),
    documentHtml: document.documentElement.outerHTML,
  };
}

async function runProtectedScene() {
  const context = await openProtectedView();
  try {
    const nested = await streamNestedScene(context);
    const session = context.view.accessSession;
    const concurrent = await concurrentRefresh(session);
    const cancelled = await cancelledRefresh(session);
    const refreshAfter = await refreshAfterElapses(session);
    const expiry = await expiryWithoutRefresh(session);
    const terminal = await forbiddenAndDisposed(context);
    context.errors.push(terminal.forbidden, terminal.crossOrigin, terminal.disposed, cancelled.rejection, expiry.rejection);
    const surfaces = await credentialSurfaces(context, session, terminal.sceneBeforeDispose);
    return { nested, concurrent, cancelled, refreshAfter, expiry, terminal, surfaces };
  } catch (error) {
    return { failure: errorSummary(error) };
  } finally {
    context.viewer.destroy();
  }
}

registerLane("protectedScene", { run: runProtectedScene });
