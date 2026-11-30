/**
 * The Zarr server facade client from the packed SDK, in a browser, against a
 * loopback Honua facade. A scanned store yields one bounded tile request;
 * unsupported layouts fail before any tile request; an expired key, another
 * tenant's store, a store the layer does not serve and an oversized tile fail
 * closed with typed errors.
 *
 * Run alone: `npm run build && npx playwright test test/playwright/zarr-server-facade-packed.spec.mjs`.
 */

import { expect, test } from "@playwright/test";

import { consoleErrors, expectPackedSdkOnly, openEvidencePage, runLane } from "./cesium-scene-evidence-harness.mjs";
import { ZARR_CREDENTIALS, ZARR_LAYER_ID, ZARR_TILE_CEILING_BYTES } from "./zarr-facade-constants.mjs";
import { createZarrFacadeRoutes } from "./zarr-facade-routes.mjs";

const TILE_PATH = `/api/v1/datacubes/${ZARR_LAYER_ID}/tiles/WorldCRS84Quad`;

function tileCalls(routes) {
  return routes.calls.filter(({ pathname }) => pathname.startsWith(TILE_PATH));
}

test("the packed Zarr facade client tiles a scanned store and fails closed everywhere else", async ({ page }) => {
  const routes = createZarrFacadeRoutes();
  const harness = await openEvidencePage(page, () => [routes]);
  try {
    const report = await runLane(page, "zarrFacade");
    expectPackedSdkOnly(harness.server);
    expect(report.tile).toEqual({ resolved: true, status: 200, byteLength: 64, contentType: "image/png" });
    expect(report.unsupported).toEqual({
      blosc: expect.objectContaining({ resolved: false, code: "unsupported-codec" }),
      bigEndian: expect.objectContaining({ resolved: false, code: "unsupported-dtype" }),
      sharded: expect.objectContaining({ resolved: false, code: "unsupported-codec" }),
    });
    expect(report.expired).toMatchObject({ resolved: false, name: "HonuaZarrServiceError", code: "service-error", statusCode: 401 });
    expect(report.otherTenant).toMatchObject({ resolved: false, code: "service-error", statusCode: 403 });
    expect(report.shadowed).toMatchObject({ resolved: false, code: "registration-not-served", detail: { servedRegistrationId: 41 } });
    expect(report.oversized).toMatchObject({ resolved: false, code: "response-too-large", detail: { limit: ZARR_TILE_CEILING_BYTES } });
    const tiles = tileCalls(routes);
    expect(tiles.map(({ pathname }) => pathname), "only the served store reaches the tile endpoint").toEqual([
      `${TILE_PATH}/2/1/1`,
      `${TILE_PATH}/9/1/1`,
    ]);
    expect(tiles.map(({ key }) => key)).toEqual([ZARR_CREDENTIALS.valid, ZARR_CREDENTIALS.valid]);
    const expiredCalls = routes.calls.filter(({ key }) => key === ZARR_CREDENTIALS.expired);
    expect(expiredCalls.map(({ pathname }) => pathname), "the expired key stops at the registration list").toEqual([
      "/api/v1/admin/zarr-stores",
    ]);
    expect(routes.calls.every(({ method }) => method === "GET")).toBe(true);
    expect(consoleErrors(harness.consoleMessages).filter((text) => !/responded with a status of 40[13]/.test(text))).toEqual([]);
    expect(harness.pageErrors).toEqual([]);
    expect(harness.offOriginRequests).toEqual([]);
  } finally {
    await harness.server.close();
  }
});
