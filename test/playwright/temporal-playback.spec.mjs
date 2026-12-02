import { expect, test } from "@playwright/test";
import { createServer } from "vite";

import { assertPanZoomReliability } from "./pan-zoom-reliability.mjs";

test.setTimeout(90_000);

async function startTemporalServer() {
  const server = await createServer({
    configFile: "examples/temporal-playback/vite.config.ts",
    logLevel: "error",
  });
  await server.listen(0);
  const address = server.httpServer.address();
  return { server, url: `http://127.0.0.1:${address.port}/` };
}

test("Lahaina Satellite Imagery Story Map steps through chapters, swipe, metrics, and pan/zoom", async ({ page }) => {
  const { server, url } = await startTemporalServer();
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${url}?offline=1`);
    await expect
      .poll(() => page.evaluate(() => window.__temporalPlaybackState?.ready === true), { timeout: 30_000 })
      .toBe(true);

    await expect(page.locator("#chapter-title")).toContainText("Lahaina Baseline");
    for (const tag of ["honua-time-slider", "honua-zoom", "honua-home", "honua-scale-bar", "honua-map-status"]) {
      await expect(page.locator(tag)).toBeVisible();
    }

    await page.locator("#chapter-next").click();
    await expect(page.locator("#chapter-title")).toContainText("Multi-Date Satellite Timeline");
    await page.locator("#chapter-next").click();
    await expect(page.locator("#chapter-title")).toContainText("Before / After Imagery Swipe");
    await expect(page.locator("#swipe-overlay")).toBeVisible();
    await page.locator("#chapter-next").click();
    await expect(page.locator("#metrics-drawer")).toBeVisible();
    await expect(page.locator('honua-indicator [part="value"]')).toHaveText(/0\.\d+/);
    await expect(page.locator("honua-chart")).toBeVisible();
    await expect(page.locator("honua-layer-list")).toBeVisible();

    await page.locator("#close-inspector").click();
    await assertPanZoomReliability(page, {
      getCamera: (currentPage) => currentPage.evaluate(() => window.__temporalPlaybackState?.getCamera?.()),
    });
  } finally {
    await server.close();
  }
});
