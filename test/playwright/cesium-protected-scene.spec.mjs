/**
 * Real-Cesium protected nested scene on the packed SDK.
 *
 * The page loads `@honua/sdk-js` only from its `npm pack` tarball and renders a
 * protected scene through the public `SceneView` over a real `HonuaClient`.
 * The fixture server is the access-envelope contract: discovery and envelope
 * acquisition require the user's credential, every scene asset requires a
 * short-lived scene token on `X-Honua-Token`, and tokens can be revoked or
 * refused mid-run. The spec asserts against what the server saw and what the
 * browser exposed, never against values the page kept for itself.
 *
 * The credential transport is the header the shipped envelope advertises; the
 * versioned transport-negotiation contract is still a server-side open item,
 * so this lane makes no claim about it.
 *
 * Run alone: `npm run build && npx playwright test test/playwright/cesium-protected-scene.spec.mjs`.
 */

import { expect, test } from "@playwright/test";

import { PROTECTED_SCENE } from "./cesium-scene-evidence-constants.mjs";
import {
  consoleErrors,
  expectPackedSdkOnly,
  openEvidencePage,
  reportTimings,
  runLane,
} from "./cesium-scene-evidence-harness.mjs";
import { createProtectedSceneRoutes } from "./cesium-protected-scene-routes.mjs";

/**
 * Software-rendered ceilings (no GPU). Measured locally: the root ready in
 * 4–5 s, including the first viewer's shader and worker start-up, and the
 * nested tree in about 6 s after the camera moves; the ceilings leave room for
 * a contended CI runner.
 */
const READY_BUDGET_MS = { root: 20_000, nested: 30_000 };

const NESTED_ASSETS = [
  PROTECTED_SCENE.rootTileset,
  PROTECTED_SCENE.styleSidecar,
  PROTECTED_SCENE.rootContent,
  PROTECTED_SCENE.nestedTileset,
  PROTECTED_SCENE.nestedContent,
  PROTECTED_SCENE.nestedTexture,
];

function servedPaths(assetRequests, generation) {
  return assetRequests.filter((entry) => entry.status === 200 && entry.tokenGeneration === generation).map((entry) => entry.path);
}

function expectNestedSceneStreamed(report, evidence) {
  expect(report.nested.rootReady, "root tileset content must become ready").toBe(true);
  expect(report.nested.nestedReady, "the nested tileset, its glTF and texture must become ready").toBe(true);
  expect(report.nested.nestedContentReady).toBeGreaterThan(report.nested.rootContentReady);
  const firstToken = servedPaths(evidence.assetRequests, 1);
  for (const asset of [PROTECTED_SCENE.rootTileset, PROTECTED_SCENE.styleSidecar, PROTECTED_SCENE.rootContent]) {
    expect(firstToken, `${asset} must load with the first scene token`).toContain(asset);
  }
  expect(firstToken).not.toContain(PROTECTED_SCENE.nestedTileset);
  const rotated = evidence.assetRequests.filter((entry) => entry.path === PROTECTED_SCENE.nestedTileset);
  expect(rotated[0], "the first nested request must hit the revoked token").toMatchObject({ status: 401, tokenGeneration: 1 });
  const afterRotation = servedPaths(evidence.assetRequests, 2);
  for (const asset of [PROTECTED_SCENE.nestedTileset, PROTECTED_SCENE.nestedContent, PROTECTED_SCENE.nestedTexture]) {
    expect(afterRotation, `${asset} must load with the refreshed token`).toContain(asset);
  }
  expect(report.nested.timings.rootReadyMs).toBeLessThan(READY_BUDGET_MS.root);
  expect(report.nested.timings.nestedReadyMs).toBeLessThan(READY_BUDGET_MS.nested);
}

function expectCredentialPipeline(evidence, server) {
  expect(evidence.envelopeRequests.every((entry) => entry.sceneTokenHeader === undefined)).toBe(true);
  const envelopePosts = server.requests.filter(({ method, url }) => method === "POST" && url.endsWith(PROTECTED_SCENE.envelopePath));
  expect(envelopePosts.length).toBe(evidence.issuedTokens.length + evidence.failedEnvelopeRequests);
  for (const post of envelopePosts) {
    expect(post.headers.authorization, "envelope POST rides the client's authenticated pipeline").toBe(
      `Bearer ${PROTECTED_SCENE.userCredential}`,
    );
  }
  expect(evidence.assetRequests.every((entry) => entry.userCredentialSent === false)).toBe(true);
  for (const asset of NESTED_ASSETS) {
    expect(evidence.assetRequests.some((entry) => entry.path === asset && entry.status === 200)).toBe(true);
  }
}

/** The server-side order around the held refusals: the three 401s, then whatever came next. */
function heldRefusalOrder(events) {
  const start = events.findIndex((event, index) => events.slice(index, index + 3).every((entry) => entry === "asset 401"));
  return start < 0 ? [] : events.slice(start, start + 4);
}

function expectRefreshLifecycle(report, evidence) {
  expect(report.concurrent.statuses).toEqual([200, 200, 200]);
  expect(heldRefusalOrder(evidence.events), "three refusals were in flight before the one refresh").toEqual([
    "asset 401",
    "asset 401",
    "asset 401",
    "envelope",
  ]);
  expect(report.concurrent.refreshes, "concurrent 401s share one envelope refresh").toBe(1);
  expect(report.cancelled.rejection?.name).toBe("AbortError");
  expect(report.cancelled.statusWhileShared, "a cancelled caller leaves the shared refresh running").toBe("refreshing");
  expect(report.cancelled.waiterGeneration, "the second waiter receives the shared refresh").toBe(1);
  expect(report.cancelled.statusAfter).toBe("active");
  expect(report.cancelled.generations).toBe(1);
  expect(report.refreshAfter.refreshAfterWasBeforeExpiry).toBe(true);
  expect(report.refreshAfter.status).toBe(200);
  expect(report.refreshAfter.generationAfterElapsed, "an elapsed refreshAfter refreshes before the request").toBe(
    report.refreshAfter.forcedGeneration + 1,
  );
  expect(report.expiry.statusAfterExpiry).toBe("expired");
  expect(report.expiry.rejection).toMatchObject({
    name: "HonuaSceneAccessSessionError",
    code: "runtime.scene.access-session",
    reason: "refresh-failed",
  });
  expect(report.expiry.statusAfterRecovery).toBe("active");
  expect(report.terminal.forbidden).toMatchObject({
    name: "HonuaSceneAccessSessionError",
    code: "runtime.scene.access-session",
    reason: "forbidden",
  });
  expect(report.terminal.crossOrigin).toMatchObject({
    code: "runtime.scene.access-session",
    reason: "cross-origin-denied",
  });
  expect(report.terminal.disposed).toMatchObject({
    code: "runtime.scene.access-session",
    reason: "disposed",
  });
  expect(report.terminal.statusAfterDispose).toBe("disposed");
}

/**
 * The browser logs its own line for every non-2xx response. Those lines are the
 * deliberate asset refusals (401/403) and envelope outage (503) and nothing
 * else: no SDK or Cesium error is logged.
 */
function expectOnlyDeliberateRefusalsLogged(consoleMessages, evidence) {
  const refusalLine = /^Failed to load resource: the server responded with a status of (?:401|403|503) /;
  const errors = consoleErrors(consoleMessages);
  expect(errors.filter((text) => !refusalLine.test(text))).toEqual([]);
  const refusals = evidence.assetRequests.filter((entry) => entry.status === 401 || entry.status === 403);
  expect(evidence.failedEnvelopeRequests).toBeGreaterThan(0);
  expect(errors.length).toBe(refusals.length + evidence.failedEnvelopeRequests);
}

function credentialLeaks(secrets, observed) {
  return Object.entries(observed).flatMap(([surface, value]) => {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    return secrets.filter((secret) => text.includes(secret)).map((secret) => `${surface} leaks ${secret.slice(0, 14)}…`);
  });
}

test.describe("Protected nested scene on the packed SDK — real Cesium", () => {
  test.setTimeout(180_000);

  test("renders nested protected assets, refreshes every way, and leaks no credential", async ({ page }) => {
    const routes = createProtectedSceneRoutes();
    const harness = await openEvidencePage(page, () => [routes]);
    try {
      const report = await runLane(page, "protectedScene");
      expect(report.failure, JSON.stringify(report.failure)).toBeUndefined();
      const evidence = routes.evidence();
      reportTimings("protected-scene", report.nested.timings);
      expectPackedSdkOnly(harness.server);
      expectNestedSceneStreamed(report, evidence);
      expectCredentialPipeline(evidence, harness.server);
      expectRefreshLifecycle(report, evidence);
      expect(report.surfaces.persisted).toMatchObject({ indexedDbDatabases: [], cacheStorageCaches: [] });
      const cookies = await page.context().cookies();
      expect(cookies, "no cookie, HttpOnly included, is set").toEqual([]);
      const secrets = [...evidence.issuedTokens, PROTECTED_SCENE.userCredential];
      const observedSurfaces = {
        ...report.surfaces,
        resource: report.nested.resource,
        requestUrls: harness.server.requests.map(({ url }) => url),
        consoleMessages: harness.consoleMessages,
        pageErrors: harness.pageErrors,
        offOriginRequests: harness.offOriginRequests,
      };
      expect(credentialLeaks(secrets, { probe: `x${secrets[0]}x` }), "the leak scan finds a planted token").toHaveLength(1);
      expect(credentialLeaks(secrets, observedSurfaces)).toEqual([]);
      expectOnlyDeliberateRefusalsLogged(harness.consoleMessages, evidence);
      expect(harness.offOriginRequests).toEqual([]);
    } finally {
      await harness.server.close();
    }
  });
});
