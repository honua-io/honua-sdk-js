import { expect, test } from "@playwright/test";
import { createServer } from "vite";

import { assertPanZoomReliability } from "./pan-zoom-reliability.mjs";

test.setTimeout(90_000);

async function startWaikikiServer() {
  const server = await createServer({
    configFile: "examples/waikiki-3d-scene/vite.config.ts",
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0 },
  });
  await server.listen();
  const url = server.resolvedUrls?.local[0];
  if (!url) throw new Error("Waikiki 3D Vite server did not expose a local URL.");
  return { server, url };
}

test("Waikiki and Diamond Head 3D scene renders solar shadows, bookmarks, studio widgets, and pan/zoom", async ({ page }) => {
  const { server, url } = await startWaikikiServer();
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${url}?offline=1`);
    await expect
      .poll(() => page.evaluate(() => window.__HONUA_WAIKIKI_3D__?.ready === true), { timeout: 30_000 })
      .toBe(true);
    for (const tag of ["honua-zoom", "honua-home", "honua-scale-bar", "honua-map-status"]) {
      await expect(page.locator(tag)).toBeVisible();
    }
    await page.locator('[data-sun-time="08:00"]').click();
    await expect(page.locator("#sun-readout")).toContainText("08:00 HST");
    await page.locator('[data-view-id="diamond-head"]').click();
    await expect(page.locator('[data-view-id="diamond-head"]')).toHaveAttribute("aria-pressed", "true");
    await page.locator("#toggle-studio").click();
    for (const tag of ["honua-sun-study", "honua-scene-bookmarks", "honua-basemap-control", "honua-layer-list", "honua-legend"]) {
      await expect(page.locator(tag)).toBeVisible();
    }
    await page.locator("#close-studio").click();
    await assertPanZoomReliability(page, {
      getCamera: (currentPage) => currentPage.evaluate(() => window.__HONUA_WAIKIKI_3D__?.getCamera?.()),
    });
  } finally {
    await server.close();
  }
});
