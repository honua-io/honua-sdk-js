/**
 * Real-Cesium 3D symbology matrix on the packed SDK.
 *
 * Each row of `SYMBOLOGY_MATRIX` applies one renderer-neutral descriptor to
 * live entities (points, a line, an extruded polygon, a model) through
 * `applyEntityStyleUpdate`, and the spec reads the result back off the live
 * Cesium objects and, for point rows, out of the colour buffer. Tilesets (a
 * `.pnts` point cloud and a glTF tileset) are styled through
 * `compile3DSymbologyToTilesetStyle` + `setTilesetStyle` and evaluated by
 * Cesium's own expression engine. Style-only updates must keep every live
 * `Entity` and the current selection; hostile descriptors must restyle nothing
 * and execute nothing.
 *
 * Time is not a symbology channel: availability comes from the source's time
 * binding, and the matrix asserts a style update leaves it intact.
 *
 * Run alone: `npm run build && npx playwright test test/playwright/cesium-scene-symbology.spec.mjs`.
 */

import { expect, test } from "@playwright/test";

import {
  consoleErrors,
  expectPackedSdkOnly,
  openEvidencePage,
  reportTimings,
  runLane,
} from "./cesium-scene-evidence-harness.mjs";
import { HOSTILE_SYMBOLOGY, SYMBOLOGY_MATRIX } from "./cesium-symbology-fixtures.mjs";
import { createSymbologyRoutes } from "./cesium-symbology-routes.mjs";

/** Software-rendered ceiling for the whole matrix; measured locally well below it. */
const MATRIX_BUDGET_MS = 60_000;

/** Per-channel colour tolerance for pixels read back from the software rasterizer. */
const PIXEL_TOLERANCE = 6;

function hexChannels(hex) {
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
}

function expectPixel(pixel, hex, label) {
  expect(pixel, `${label}: the probe must be on screen`).toBeDefined();
  const expected = hexChannels(hex);
  for (let channel = 0; channel < 3; channel += 1) {
    expect(Math.abs(pixel[channel] - expected[channel]), `${label}: channel ${channel} of ${pixel}`).toBeLessThanOrEqual(
      PIXEL_TOLERANCE,
    );
  }
}

function expectStyled(row, assetId, expected) {
  for (const [field, value] of Object.entries(expected)) {
    const label = `${row.id} ${assetId}.${field}`;
    if (typeof value === "number") expect(row.entities[assetId][field], label).toBeCloseTo(value, 5);
    else expect(row.entities[assetId][field], label).toBe(value);
  }
}

function expectMatrixRows(matrix) {
  expect(matrix.rows.map((row) => row.id)).toEqual(SYMBOLOGY_MATRIX.map((row) => row.id));
  for (const [index, row] of matrix.rows.entries()) {
    const declared = SYMBOLOGY_MATRIX[index];
    expect(row.diagnostics.filter((entry) => entry.severity === "error"), row.id).toEqual([]);
    for (const [assetId, expected] of Object.entries(declared.expect)) expectStyled(row, assetId, expected);
    if (declared.pixel) expectPixel(row.pixel, declared.pixel, `${row.id} pump pixel`);
    const drawn = row.id !== "scale-range-hidden";
    expect(row.rendered, `${row.id}: every entity is ${drawn ? "drawn" : "hidden"}`).toEqual(
      Object.fromEntries(Object.keys(row.rendered).map((assetId) => [assetId, drawn])),
    );
  }
  expect(matrix.repeatUpdated, "an identical style update touches nothing").toBe(0);
  expect(matrix.repeatUnchanged).toBe(Object.keys(matrix.rows[0].entities).length);
}

function expectFailClosed(hostile) {
  expect(hostile.rows.map((row) => row.id)).toEqual(HOSTILE_SYMBOLOGY.map((row) => row.id));
  for (const [index, row] of hostile.rows.entries()) {
    expect(row.updated, `${row.id} must restyle nothing`).toBe(0);
    expect(row.codes, row.id).toContain(HOSTILE_SYMBOLOGY[index].code);
  }
  expect(hostile.unchanged, "hostile descriptors leave the live entity as it was").toBe(true);
  expect(hostile.executed, "no hostile expression may execute").toBe(false);
}

function expectTimeAndIdentity(report) {
  expect(report.identity.sameObjects, "style-only updates keep every live Entity").toBe(true);
  expect(report.identity.countAfter).toBe(report.identity.countBefore);
  expect(report.selectionKept, "style-only updates keep viewer.selectedEntity").toBe(true);
  expect(report.time.day).toMatchObject({ pumpAvailable: true, valveAvailable: false, valvePicked: false });
  expect(report.time.night).toMatchObject({ pumpAvailable: false, valveAvailable: true, valvePicked: true });
  expect(report.time.night.valveColor, "the style survives into the valve's availability window").toBe("#0000ff");
}

function expectTilesetStyles(tilesets) {
  expect(tilesets.pointCloud.ready).toBe(true);
  expect(tilesets.pointCloud.diagnostics).toEqual([]);
  expect(tilesets.pointCloud.color).toBe("#ff8800");
  expect(tilesets.pointCloud.pointSize, "the compiled point size reaches the live style").toBe(6);
  expectPixel(tilesets.pointCloud.pixel, "#ff8800", "point-cloud pixel");
  expect(tilesets.uniqueValues).toMatchObject({
    ready: true,
    styleIsLive: true,
    pump: { color: "#00ff00", show: true },
    valve: { color: "#0000ff", show: false },
    other: { color: "#808080", show: true },
  });
  expect(tilesets.unrepresentable.compiled).toBe(true);
  expect(tilesets.unrepresentable.diagnostics).toEqual(
    Array.from({ length: 4 }, () => ({ code: "symbology-unsupported-channel", severity: "warning" })),
  );
  expect(tilesets.spliced).toEqual({
    compiled: false,
    diagnostics: [{ code: "symbology-invalid-rule", severity: "error" }],
  });
}

test.describe("3D symbology matrix on the packed SDK — real Cesium", () => {
  test.setTimeout(180_000);

  test("styles entities, models, point clouds and tilesets, keeps identity, and fails closed", async ({ page }) => {
    const harness = await openEvidencePage(page, () => [createSymbologyRoutes()]);
    try {
      const report = await runLane(page, "symbology");
      expect(report.failure, JSON.stringify(report.failure)).toBeUndefined();
      reportTimings("symbology", report.timings);
      expectPackedSdkOnly(harness.server);
      expect(report.sceneReady, "every styled geometry kind must reach the GPU pick pass").toBe(true);
      expectMatrixRows(report.matrix);
      expectFailClosed(report.hostile);
      expectTimeAndIdentity(report);
      expectTilesetStyles(report.tilesets);
      expect(report.timings.matrixMs).toBeLessThan(MATRIX_BUDGET_MS);
      expect(consoleErrors(harness.consoleMessages)).toEqual([]);
      expect(harness.pageErrors).toEqual([]);
      expect(harness.offOriginRequests).toEqual([]);
    } finally {
      await harness.server.close();
    }
  });
});
