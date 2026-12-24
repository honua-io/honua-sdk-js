import type { HonuaExplorationElement } from "@honua/ui";
import { expect, it } from "vitest";
import { openPageForEachTest } from "./page-suite.js";
import type {} from "./page.js";

const opened = openPageForEachTest();

async function showMapWithExport(): Promise<void> {
  await opened.page.evaluate(() => {
    honua.registerHonuaSource("places", { id: "places", features: [] });
    document.body.innerHTML = `<honua-exploration source="places">
      <honua-map basemap="none" center="10,50" zoom="6" style="display: block; width: 800px; height: 500px"></honua-map>
      <honua-export formats="png" title="Places" filename="places"></honua-export>
    </honua-exploration>`;
  });
  await opened.page.locator("honua-map canvas").waitFor();
}

it("saves a picture of the whole map", async () => {
  await showMapWithExport();
  const { page } = opened;
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "PNG" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("places.png");
  const chunks = await (await file.createReadStream()).toArray();
  const picture = Buffer.concat(chunks);
  expect(picture.subarray(1, 4).toString()).toBe("PNG");
  const drawnSize = await page
    .locator("honua-map canvas")
    .evaluate((map) => [(map as HTMLCanvasElement).width, (map as HTMLCanvasElement).height]);
  expect([picture.readUInt32BE(16), picture.readUInt32BE(20)]).toEqual(drawnSize);
});

it("says so when the code that saves a picture cannot be loaded", async () => {
  await showMapWithExport();
  const { page } = opened;
  await page.route("**/map-picture*.js", (route) => route.abort());
  await page.getByRole("button", { name: "PNG" }).click();
  const alerts = () =>
    page
      .locator("honua-exploration")
      .evaluate((element) =>
        (element as HonuaExplorationElement).context.getSnapshot().alerts.map(({ title }) => title),
      );
  await expect.poll(alerts).toEqual(["The picture could not be saved"]);
  expect(opened.problems.splice(0)).toEqual([expect.stringContaining("ERR_FAILED")]);
});

it("says so when the code that draws a scatter chart cannot be loaded", async () => {
  const { page } = opened;
  await page.route("**/chart-scatter*.js", (route) => route.abort());
  await page.evaluate(() => {
    const features = [{ type: "Feature" as const, id: 1, geometry: null, properties: { x: 1, y: 2 } }];
    honua.registerHonuaSource("places", { id: "places", features });
    document.body.innerHTML = `<honua-exploration source="places">
      <honua-chart type="scatter" x-field="x" y-field="y"></honua-chart></honua-exploration>`;
  });
  await expect
    .poll(() => page.locator("honua-chart .honua-error").allInnerTexts())
    .toEqual(["The chart could not be loaded."]);
  expect(opened.problems.splice(0)).toEqual([expect.stringContaining("ERR_FAILED")]);
});
