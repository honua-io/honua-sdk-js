import { expect, test } from "@playwright/test";

import { startServiceExplorerFixtureServer } from "../../examples/service-explorer/mock-server.mjs";
import { assertPanZoomReliability } from "./pan-zoom-reliability.mjs";

test.setTimeout(90_000);

test("service explorer mounts Honua controls and handles pan/zoom cleanly", async ({ page }) => {
  const fixtureServer = await startServiceExplorerFixtureServer();
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(fixtureServer.url);
    await expect.poll(async () => page.evaluate(() => window.__HONUA_SERVICE_EXPLORER_RUNTIME__?.ready)).toBe(true);
    await page.locator("#run-query-button").click();
    await expect.poll(async () => page.evaluate(() => window.__HONUA_SERVICE_EXPLORER_RUNTIME__?.resultCount)).toBe(3);

    for (const tag of ["honua-zoom", "honua-home", "honua-scale-bar", "honua-map-status"]) {
      await expect(page.locator(tag)).toBeVisible();
    }
    await assertPanZoomReliability(page, {
      getCamera: (currentPage) => currentPage.evaluate(() => window.__HONUA_SERVICE_EXPLORER_RUNTIME__?.getCamera?.()),
      assertPostPan: async (currentPage) => {
        await expect
          .poll(async () => currentPage.evaluate(() => window.__HONUA_SERVICE_EXPLORER_RUNTIME__?.viewportQueryCount ?? 0))
          .toBeGreaterThan(0);
      },
    });
  } finally {
    await fixtureServer.close();
  }
});
