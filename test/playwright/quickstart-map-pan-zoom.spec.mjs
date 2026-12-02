import { expect, test } from "@playwright/test";

import { startQuickstartFixtureServer } from "../../examples/maplibre-quickstart/mock-server.mjs";
import { assertPanZoomReliability } from "./pan-zoom-reliability.mjs";

test.setTimeout(90_000);

test("First Map handles pan, zoom, and viewport re-query cleanly", async ({ page }) => {
  const fixtureServer = await startQuickstartFixtureServer();
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(fixtureServer.url);
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_QUICKSTART_RUNTIME__?.journeyComplete === true))
      .toBe(true);

    await assertPanZoomReliability(page, {
      getCamera: (currentPage) => currentPage.evaluate(() => window.__HONUA_QUICKSTART_RUNTIME__?.getCamera?.()),
      assertPostPan: async (currentPage) => {
        await expect
          .poll(async () => currentPage.evaluate(() => window.__HONUA_QUICKSTART_RUNTIME__?.viewportQueryCount ?? 0))
          .toBeGreaterThan(0);
      },
    });
  } finally {
    if (!page.isClosed()) await page.evaluate(async () => await window.__HONUA_QUICKSTART_DISPOSE__?.());
    await fixtureServer.close();
  }
});
