/**
 * Scene-aware placement editing on the packed SDK, against a live Cesium
 * viewer, a live MapLibre map, and a real HTTP feature service with Z.
 *
 * One placement edit round-trips through review, apply, and cross-view
 * reconciliation; unsupported geometry, vertical references, Z flattening, and
 * a read-only source are refused with diagnostics and no mutation; a remote
 * deletion invalidates the active proposal and clears linked selection in every
 * view. The spec reads the server's own rows and the renderers' own state.
 *
 * Run alone: `npm run build && npx playwright test test/playwright/cesium-scene-edit.spec.mjs`.
 */

import { expect, test } from "@playwright/test";

import { EDIT_SERVICE, EDIT_TARGET_PLACEMENT } from "./cesium-scene-evidence-constants.mjs";
import {
  consoleErrors,
  expectPackedSdkOnly,
  openEvidencePage,
  reportTimings,
  runLane,
} from "./cesium-scene-evidence-harness.mjs";
import { createSceneEditRoutes } from "./cesium-scene-edit-routes.mjs";

/** Software-rendered ceiling for the whole lane; measured locally well below it. */
const LANE_BUDGET_MS = 60_000;

/** Degrees; about a centimetre at this latitude. */
const POSITION_TOLERANCE_DIGITS = 7;

function expectReviewedRoundTrip(roundTrip, evidence) {
  expect(roundTrip.pick).toMatchObject({ resolved: true, kind: "entity", featureId: EDIT_SERVICE.editedFeature });
  expect(roundTrip.statuses).toEqual({ created: "ready", afterRemoteUpdate: "review-required", approved: "ready" });
  expect(roundTrip.remoteDiagnostics).toContain("scene-edit-remote-version-conflict");
  expect(roundTrip.remoteSelectionCleared, "a remote update keeps the linked selection").toBe(false);
  expect(roundTrip.detailWhileInReview).toBe("stale");
  expect(roundTrip.unreviewedApply?.message).toMatch(/review-required/);
  expect(evidence.appliedEdits, "only the reviewed proposal reaches the server").toHaveLength(1);
  const [update] = evidence.appliedEdits[0].updates;
  expect(update.geometry.z, "the edit carries an explicit Z to the server").toBe(EDIT_TARGET_PLACEMENT.height);
  expect(roundTrip.receipt).toMatchObject({
    proposalId: "move-kiosk-1",
    operation: "update",
    sourceVersion: "r3",
    verticalContext: roundTrip.proposal.verticalContext,
    authorizationScope: roundTrip.proposal.authorizationScope,
    affectedSelectionTarget: { id: EDIT_SERVICE.editedFeature },
  });
  expect(roundTrip.proposal.sourceVersion).toBe("r1");
}

/**
 * Both the stored row and the globe entity keep the edited Z: GeoServices
 * queries against `hasZ: true` layers request `returnZ=true` so the
 * protocol-default fixture returns 3D coordinates on read.
 */
function expectReconciledViews(roundTrip, evidence) {
  const { globe, linked } = roundTrip;
  const stored = evidence.features.find((feature) => feature.attributes.placement_id === EDIT_SERVICE.editedFeature);
  expect(stored.geometry).toMatchObject({
    x: EDIT_TARGET_PLACEMENT.longitude,
    y: EDIT_TARGET_PLACEMENT.latitude,
    z: EDIT_TARGET_PLACEMENT.height,
  });
  expect(evidence.queries.length, "fixture queries ran").toBeGreaterThan(0);
  expect(evidence.queries.every((query) => query.returnZ), "hasZ layer queries request returnZ=true").toBe(true);
  expect(globe.longitude).toBeCloseTo(EDIT_TARGET_PLACEMENT.longitude, POSITION_TOLERANCE_DIGITS);
  expect(globe.latitude).toBeCloseTo(EDIT_TARGET_PLACEMENT.latitude, POSITION_TOLERANCE_DIGITS);
  expect(globe.height, "the moved entity renders at its edited height").toBeCloseTo(EDIT_TARGET_PLACEMENT.height, 2);
  expect(globe.picked, "the moved entity is drawn at its new position").toBe(true);
  expect(roundTrip.mapRendered, "the 2D map draws the moved feature at its new position").toContain(EDIT_SERVICE.editedFeature);
  expect(linked.selectedEntityId).toMatch(new RegExp(`:s:${EDIT_SERVICE.editedFeature}$`));
  expect(linked.mapFeatureState).toMatchObject({ selected: true });
  expect(linked.storeSelection).toEqual([expect.objectContaining({ id: EDIT_SERVICE.editedFeature })]);
  expect(linked.storeDetail).toMatchObject({ status: "ready", attributes: { label: "Kiosk 1 (moved)" } });
  expectOnlyDeclaredSyncOutcomes(linked.syncDiagnostics);
}

/**
 * The synchronizer may only report what the ports declare: the globe refusing
 * a detail chosen elsewhere (it has one focus channel, owned by selection) and
 * echo suppression. A stale update, failed apply, or detached port is a defect.
 */
function expectOnlyDeclaredSyncOutcomes(syncDiagnostics) {
  const declared = /^(?:unsupported-target globe-3d detail|loop-suppressed globe-3d selection) /;
  expect(syncDiagnostics.filter((line) => !declared.test(line))).toEqual([]);
}

function expectUnsupportedRefused(unsupported, evidence) {
  expect(unsupported.readOnlyCanEdit).toBe(false);
  for (const row of unsupported.rows) {
    expect(row.status, row.id).toBe("rejected");
    expect(row.codes, row.id).toContain(row.expected);
    expect(row.apply?.message, row.id).toMatch(/Refusing to apply/);
  }
  expect(unsupported.rows.map((row) => row.id)).toEqual([
    "geometry",
    "vertical-datum",
    "altitude-reference",
    "z-flattening",
    "read-only-source",
  ]);
  expect(evidence.appliedEdits, "refused proposals never reach the server").toHaveLength(1);
  expect(unsupported.placementAfter).toEqual(unsupported.placementBefore);
}

function expectDeletionCleared(deletion) {
  expect(deletion.selectedBefore.selectedEntityId).toMatch(new RegExp(`:s:${EDIT_SERVICE.neighbourFeature}$`));
  expect(deletion.selectedBefore.mapFeatureState).toMatchObject({ selected: true });
  expect(deletion.status).toBe("invalidated");
  expect(deletion.clearSelection).toBe(true);
  expect(deletion.codes).toContain("scene-edit-remote-deleted");
  expect(deletion.linkedAfter.selectedEntityId).toBeNull();
  expect(deletion.linkedAfter.mapFeatureState.selected ?? false).toBe(false);
  expect(deletion.linkedAfter.storeSelection).toEqual([]);
  expect(deletion.linkedAfter.storeDetail.status).toBe("stale");
  expect(deletion.entityAfter, "the deleted feature leaves the globe").toBe(false);
  expect(deletion.apply?.message).toMatch(/invalidated/);
  expectOnlyDeclaredSyncOutcomes(deletion.linkedAfter.syncDiagnostics);
}

test.describe("Scene-aware placement editing on the packed SDK — real Cesium + MapLibre", () => {
  test.setTimeout(180_000);

  test("round-trips a reviewed placement edit and fails closed on unsupported and deleted edits", async ({ page }) => {
    const routes = createSceneEditRoutes();
    const harness = await openEvidencePage(page, () => [routes]);
    try {
      const report = await runLane(page, "sceneEdit");
      expect(report.failure, JSON.stringify(report.failure)).toBeUndefined();
      const evidence = routes.evidence();
      reportTimings("scene-edit", report.timings);
      expectPackedSdkOnly(harness.server);
      expect(report.ready).toBe(true);
      expectReviewedRoundTrip(report.roundTrip, evidence);
      expectReconciledViews(report.roundTrip, evidence);
      expectUnsupportedRefused(report.unsupported, evidence);
      expectDeletionCleared(report.deletion);
      expect(evidence.features.map((feature) => feature.attributes.placement_id)).toEqual([EDIT_SERVICE.editedFeature]);
      expect(report.timings.laneMs).toBeLessThan(LANE_BUDGET_MS);
      expect(consoleErrors(harness.consoleMessages)).toEqual([]);
      expect(harness.pageErrors).toEqual([]);
      expect(harness.offOriginRequests).toEqual([]);
    } finally {
      await harness.server.close();
    }
  });
});
