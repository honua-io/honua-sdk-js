/**
 * Spec-side harness for the packed-SDK Cesium evidence lanes: bind the loopback
 * server with a lane's routes, open the evidence page, and capture every
 * console message (all levels), page error, and request to any other origin
 * (another loopback port included), with its headers.
 *
 * `HONUA_CESIUM_FIXTURE_REPORT=1` prints each lane's measured timings, which
 * are software-rendered (no GPU) and therefore regression ceilings, not
 * performance claims.
 *
 * @module
 */

import { expect } from "@playwright/test";

import { startSceneEvidenceServer } from "./cesium-scene-evidence-server.mjs";

export async function openEvidencePage(page, createRoutes) {
  const server = await startSceneEvidenceServer(createRoutes);
  const consoleMessages = [];
  const pageErrors = [];
  const offOriginRequests = [];
  page.on("console", (message) => consoleMessages.push({ type: message.type(), text: message.text() }));
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.route("**/*", async (route) => {
    const target = new URL(route.request().url());
    if (target.origin === server.origin) {
      await route.continue();
      return;
    }
    offOriginRequests.push({ url: target.href, headers: route.request().headers() });
    await route.abort();
  });
  await page.goto(server.url);
  await expect.poll(() => page.evaluate(() => globalThis.__sceneEvidenceReady === true), { timeout: 30_000 }).toBe(true);
  return { server, consoleMessages, pageErrors, offOriginRequests };
}

/** Run one registered lane in the page and return its report. */
export function runLane(page, laneName) {
  return page.evaluate((name) => globalThis.__sceneEvidence[name].run(), laneName);
}

export function reportTimings(laneName, timings) {
  if (process.env.HONUA_CESIUM_FIXTURE_REPORT !== "1") return;
  process.stdout.write(`${JSON.stringify({ lane: laneName, softwareRenderedTimingsMs: timings })}\n`);
}

/** Every request the page made reached the packed SDK, never the repository build. */
export function expectPackedSdkOnly(server) {
  const sdkRequests = server.requests.filter(({ url }) => new URL(url).pathname.startsWith("/sdk/dist/src/"));
  expect(sdkRequests.length, "the page must load the SDK from the packed tarball").toBeGreaterThan(0);
  expect(server.requests.some(({ url }) => new URL(url).pathname.startsWith("/dist/"))).toBe(false);
}

export function consoleErrors(consoleMessages) {
  return consoleMessages.filter((message) => message.type === "error").map((message) => message.text);
}
