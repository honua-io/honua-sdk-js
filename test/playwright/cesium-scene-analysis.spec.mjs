/**
 * Scene picking, measurement and bookmarks on a live Cesium viewer.
 *
 * The first test runs on the packed SDK alone. The second drives the scene
 * panels from the keyboard on the same kind of viewer; the panels ship in the
 * app-platform web-components package, so the route bundles them from source.
 *
 * Timings are software-rendered (no GPU) and are regression ceilings, not
 * performance claims. `HONUA_CESIUM_FIXTURE_REPORT=1` prints the measurements.
 *
 * Run alone: `npm run build && npx playwright test test/playwright/cesium-scene-analysis.spec.mjs`.
 */

import { expect, test } from "@playwright/test";

import { BOOKMARK_FRAME, BOOKMARK_VIEWS, MEASURED_SEGMENT, PICK_ENTITY, PICK_MODEL_ID } from "./cesium-scene-analysis-constants.mjs";
import { createSceneAnalysisRoutes } from "./cesium-scene-analysis-routes.mjs";
import { consoleErrors, expectPackedSdkOnly, openEvidencePage, reportTimings, runLane } from "./cesium-scene-evidence-harness.mjs";

/** Software-rendered ceilings; each measured locally at well under half. */
const BUDGETS_MS = Object.freeze({ lane: 60_000, pick: 2_500, restore: 1_500, keyToResult: 1_500 });

/** The SDK measures on a sphere; against Cesium's WGS84 chord it stays within this fraction. */
const SPHERICAL_TOLERANCE = 0.001;

/** Degrees; about a centimetre at this latitude. */
const DEGREE_DIGITS = 7;

/** Metres of ground under a 900 m nadir view-centre pick; the pick lands on the rendered globe. */
const GROUND_DIGITS = 1;

function expectPickMatrix(rows) {
  const identity = { sourceId: PICK_ENTITY.sourceId };
  expect(rows.entity).toEqual([
    expect.objectContaining({ resolved: true, kind: "entity", featureId: PICK_ENTITY.featureId, primitiveId: PICK_ENTITY.id, ...identity }),
  ]);
  expect(rows.entity[0].selectionTarget).toEqual({ sourceId: PICK_ENTITY.sourceId, id: PICK_ENTITY.featureId });
  expect(rows.entity[0].attributeKeys).toEqual(["asset_id", "label"]);
  expect(rows.model).toEqual([expect.objectContaining({ resolved: true, kind: "model", featureId: PICK_MODEL_ID, primitiveId: PICK_MODEL_ID })]);
  for (const name of ["pointCloud", "tileset"]) {
    expect(rows[name], `${name}: content without feature ids has no stable identity`).toEqual([
      { resolved: false, kind: "unresolvable", code: "pick-missing-identity" },
    ]);
  }
  expect(rows.empty).toEqual([{ resolved: false, kind: "unresolvable", code: "pick-empty" }]);
}

function expectSamePose(actual, expected) {
  for (const key of ["longitude", "latitude"]) expect(actual[key], key).toBeCloseTo(expected[key], DEGREE_DIGITS);
  expect(actual.height).toBeCloseTo(expected.height, 3);
  for (const key of ["heading", "pitch", "roll"]) {
    const difference = (((actual[key] - expected[key]) % 360) + 540) % 360 - 180;
    expect(Math.abs(difference), key).toBeLessThan(1e-6);
  }
}

function expectBookmarkRoundTrip(bookmark) {
  expect(bookmark.saved).toMatchObject({ ...BOOKMARK_FRAME, time: { currentTime: BOOKMARK_VIEWS.savedTime } });
  expectSamePose(bookmark.saved.camera, BOOKMARK_VIEWS.saved);
  expect(bookmark.moved.time).toBe(BOOKMARK_VIEWS.elsewhereTime);
  expectSamePose(bookmark.after.camera, bookmark.before.camera);
  expect(bookmark.after.time).toBe(BOOKMARK_VIEWS.savedTime);
}

function expectCleanPage(harness) {
  expect(consoleErrors(harness.consoleMessages)).toEqual([]);
  expect(harness.pageErrors).toEqual([]);
  expect(harness.offOriginRequests).toEqual([]);
}

const controls = (page, step, argument) => page.evaluate(([name, value]) => globalThis.__sceneEvidence.sceneControls[name](value), [step, argument]);

async function pressOn(page, locator, key = "Enter") {
  await locator.focus();
  await controls(page, "markKeyPress");
  await page.keyboard.press(key);
}

async function measureFromViewCentre(page) {
  const viewCentre = page.locator("honua-scene-measurement").getByRole("button", { name: "Add point at view centre" });
  const keyToResultMs = [];
  for (const index of [0, 1]) {
    await controls(page, "lookAtSegmentEnd", index);
    await pressOn(page, viewCentre);
    await expect.poll(async () => (await controls(page, "read")).keyToResultMs).toBeDefined();
    keyToResultMs.push((await controls(page, "read")).keyToResultMs);
  }
  return keyToResultMs;
}

function expectViewCentreMeasurement(read) {
  read.positions.forEach((position, index) => {
    expect(position.longitude).toBeCloseTo(MEASURED_SEGMENT[index].longitude, 5);
    expect(position.latitude).toBeCloseTo(MEASURED_SEGMENT[index].latitude, 5);
    expect(position.height).toBeCloseTo(0, GROUND_DIGITS);
  });
  expect(Math.abs(read.measurement.lengthMeters - read.chordMeters) / read.chordMeters).toBeLessThan(SPHERICAL_TOLERANCE);
  expect(read.status).toBe(`${read.measurement.lengthMeters.toFixed(1)} m over 2 points`);
  expect(read.provenance).toBe("Measured in the browser on EPSG:4326, heights ellipsoidal-wgs84 (assumed).");
  expect(read.drawnEntities).toEqual(["measurement-line", "measurement-label"]);
}

async function bookmarkFromKeyboard(page) {
  const panel = page.locator("honua-scene-bookmarks");
  const saved = await controls(page, "lookAtSegmentEnd", 0);
  await panel.getByRole("textbox", { name: "Bookmark name" }).fill("Kiosk");
  await pressOn(page, panel.getByRole("button", { name: "Save current view" }));
  await controls(page, "lookAtSegmentEnd", 1);
  await pressOn(page, panel.getByRole("button", { name: "Go to Kiosk" }));
  return { saved, restored: await controls(page, "followStoreCamera"), read: await controls(page, "read") };
}

function expectSceneAnalysis(report) {
  expect(report.ready).toBe(true);
  expectPickMatrix(report.picks.rows);
  const { sdkMeters, cesiumChordMeters, heightDeltaMeters, provenance } = report.measurement;
  expect(Math.abs(sdkMeters - cesiumChordMeters) / cesiumChordMeters).toBeLessThan(SPHERICAL_TOLERANCE);
  expect(heightDeltaMeters).toBe(30);
  expect(provenance).toMatchObject({ executionPath: "client", crs: "EPSG:4326", verticalDatumAssumed: true, degraded: false });
  expectBookmarkRoundTrip(report.bookmark);
  expect(report.timings.laneMs).toBeLessThan(BUDGETS_MS.lane);
  expect(report.timings.maxPickMs).toBeLessThan(BUDGETS_MS.pick);
  expect(report.timings.restoreMs).toBeLessThan(BUDGETS_MS.restore);
}

async function packedSceneAnalysis(page, harness) {
  const report = await runLane(page, "sceneAnalysis");
  expect(report.failure, JSON.stringify(report.failure)).toBeUndefined();
  const { sdkMeters, cesiumChordMeters } = report.measurement;
  reportTimings("scene-analysis", { ...report.timings, sdkMeters, cesiumChordMeters });
  expectPackedSdkOnly(harness.server);
  expectSceneAnalysis(report);
}

async function scenePanelsFromKeyboard(page) {
  expect(await controls(page, "setUp")).toBe(true);
  const keyToResultMs = await measureFromViewCentre(page);
  expectViewCentreMeasurement(await controls(page, "read"));
  const bookmark = await bookmarkFromKeyboard(page);
  expect(bookmark.read.bookmarks).toEqual([expect.objectContaining({ id: "kiosk", label: "Kiosk", verticalDatum: "ellipsoidal-wgs84" })]);
  expect(bookmark.read.bookmarkStatus).toBe("Restored Kiosk.");
  expectSamePose(bookmark.restored.camera, bookmark.saved.camera);
  reportTimings("scene-controls", { keyToResultMs });
  for (const elapsed of keyToResultMs) expect(elapsed).toBeLessThan(BUDGETS_MS.keyToResult);
  expect(await controls(page, "tearDown")).toEqual({ leftoverEntities: 0 });
}

/** Open the evidence page with the scene analysis routes, run `check`, and require a clean page. */
async function onScenePage(page, check) {
  const routes = await createSceneAnalysisRoutes();
  const harness = await openEvidencePage(page, () => routes);
  try {
    await check(page, harness);
    expectCleanPage(harness);
  } finally {
    await harness.server.close();
  }
}

test.describe("Scene picking, measurement and bookmarks — real Cesium", () => {
  test.setTimeout(180_000);

  test("picks resolve to an identity or a diagnostic, measurements match Cesium, bookmarks restore pose and time", async ({ page }) => {
    await onScenePage(page, packedSceneAnalysis);
  });

  test("the scene panels measure from the view centre and save and restore a view from the keyboard", async ({ page }) => {
    await onScenePage(page, scenePanelsFromKeyboard);
  });
});
