/**
 * The packed SDK's workbench in a browser: create a point, select it, style
 * it, comment on it, save the draft, reload the page and reopen it, then lose
 * a save to a concurrent writer. The page reaches the controller only through
 * the extracted `@honua/app-platform` `npm pack` tarball, and its workbench controls pass the
 * accessibility scan.
 *
 * Run alone: `npm run build && npx playwright test test/playwright/app-workbench-journey.spec.mjs`
 * (the split packages are written from `dist/` when they are missing).
 */

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { startWorkbenchJourneyServer } from "./app-workbench-journey-server.mjs";

async function openWorkbench(page, url) {
  await page.goto(url);
  await expect.poll(() => page.evaluate(() => globalThis.__workbenchJourneyReady === true)).toBe(true);
}

async function authorPermitPoint(page) {
  await page.getByRole("button", { name: "Draw point" }).click();
  await expect(page.getByRole("button", { name: "Draw point" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Place point at map centre" }).click();
  await page.getByRole("button", { name: "Element BP-1" }).click();
  await expect(page.getByRole("button", { name: "Element BP-1" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Highlight selected" }).click();
  await page.getByRole("button", { name: "Comments" }).click();
  await page.getByLabel("New comment").fill("Check the setback.");
  await page.getByRole("button", { name: "Add comment" }).click();
}

function workbenchState(page) {
  return page.evaluate(() => {
    const { workbench, renderer } = globalThis.__workbenchJourney;
    return {
      elements: workbench.getElements().map((item) => ({ permit: item.properties?.permit, style: item.style })),
      selected: workbench.getSelectedElements().length,
      comments: workbench.getComments().map((comment) => comment.text),
      activeTool: workbench.getActiveTool()?.id,
      fill: renderer.style.layers[0].paint["fill-color"],
      overlays: renderer.overlays.size,
      notes: renderer.annotations.size,
    };
  });
}

const AUTHORED = {
  elements: [{ permit: "BP-1", style: { pointColor: "#b3261e", pointRadius: 9 } }],
  selected: 1,
  comments: ["Check the setback."],
  activeTool: "point",
  fill: "#1b4f8a",
  overlays: 1,
  notes: 1,
};

test("the packed workbench creates, selects, styles, comments, saves and reopens a draft", async ({ page }) => {
  const server = await startWorkbenchJourneyServer();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  try {
    await openWorkbench(page, `${server.origin}/`);
    await authorPermitPoint(page);
    expect(await workbenchState(page)).toEqual(AUTHORED);
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByTestId("status")).toHaveText("Saved version 1.");

    await openWorkbench(page, `${server.origin}/?draft=permit-review`);
    await expect(page.getByTestId("status")).toHaveText("Reopened version 1.");
    expect(await workbenchState(page)).toEqual(AUTHORED);
    await expect(page.getByRole("button", { name: "Comments" })).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText("Check the setback.")).toBeVisible();

    const scan = await new AxeBuilder({ page }).include("#workbench").analyze();
    expect(scan.violations.map((violation) => violation.id)).toEqual([]);

    const packedModules = server.requests.filter(({ pathname }) => pathname.startsWith("/app-platform/app-controller/"));
    expect(packedModules.length, "the page loads the controller from the packed tarball").toBeGreaterThan(0);
    expect(server.requests.some(({ pathname }) => pathname.startsWith("/dist/"))).toBe(false);
    expect(pageErrors).toEqual([]);
  } finally {
    await server.close();
  }
});

test("a save against a draft another session already advanced is a conflict that keeps local work", async ({ page, browser }) => {
  const server = await startWorkbenchJourneyServer();
  const other = await browser.newPage();
  try {
    await openWorkbench(page, `${server.origin}/`);
    await openWorkbench(other, `${server.origin}/`);
    await authorPermitPoint(page);
    await authorPermitPoint(other);
    await other.getByRole("button", { name: "Save draft" }).click();
    await expect(other.getByTestId("status")).toHaveText("Saved version 1.");

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(page.getByTestId("status")).toHaveText("Another session saved first. Reopen the draft to continue.");
    expect(await workbenchState(page)).toEqual(AUTHORED);
    const puts = server.requests.filter(({ method }) => method === "PUT");
    expect(puts).toHaveLength(2);
  } finally {
    await other.close();
    await server.close();
  }
});
