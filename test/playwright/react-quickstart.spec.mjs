import { expect, test } from "@playwright/test";

import { startReactQuickstartFixtureServer } from "../../examples/react-quickstart/mock-server.mjs";
import { assertPanZoomReliability } from "./pan-zoom-reliability.mjs";

test.setTimeout(90_000);

async function assertReactControlsAndSelection(page) {
  await expect(page.locator("honua-zoom")).toBeVisible();
  await expect(page.locator("honua-home")).toBeVisible();
  await expect(page.locator("honua-scale-bar")).toBeVisible();
  await expect(page.locator("honua-map-status")).toBeVisible();

  await expect(page.getByTestId("selection-count")).toHaveText("0 selected");
  await page.getByTestId("feature-list").locator("li button").first().click();
  await expect(page.getByTestId("selection-count")).toContainText("1 selected");
  await expect
    .poll(async () => page.evaluate(() => window.__HONUA_REACT_QUICKSTART__?.selectedCount))
    .toBe(1);
  await page.getByTestId("selection-clear").click();
  await expect(page.getByTestId("selection-count")).toHaveText("0 selected");
}

test("react quickstart renders external-map interop, Honua controls, shared selection, and pan/zoom re-query", async ({
  page,
}) => {
  const pageErrors = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  const fixtureServer = await startReactQuickstartFixtureServer();

  try {
    await page.goto(`${fixtureServer.url}?offline=1`);
    await expect
      .poll(async () => page.evaluate(() => window.__HONUA_REACT_QUICKSTART__?.mapReady === true))
      .toBe(true);

    await expect(page.getByTestId("query-state")).toHaveText("success");
    await expect(page.getByTestId("feature-count")).toHaveText("3");
    await expect(page.getByTestId("feature-list").locator("li")).toHaveCount(3);
    await expect(page.locator(".map-canvas canvas")).toBeVisible();

    const bridgeError = await page.evaluate(() => window.__HONUA_REACT_QUICKSTART__?.error ?? null);
    expect(bridgeError).toBeNull();

    await assertReactControlsAndSelection(page);
    await assertPanZoomReliability(page, {
      getCamera: (currentPage) => currentPage.evaluate(() => window.__HONUA_REACT_QUICKSTART__?.getCamera?.()),
      assertPostPan: async (currentPage) => {
        await expect
          .poll(async () => currentPage.evaluate(() => window.__HONUA_REACT_QUICKSTART__?.viewportQueryCount ?? 0))
          .toBeGreaterThan(0);
      },
    });

    expect(pageErrors).toEqual([]);
  } finally {
    await fixtureServer.close();
  }
});
