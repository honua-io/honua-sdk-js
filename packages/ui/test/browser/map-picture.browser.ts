import { expect, it } from "vitest";
import { openPageForEachTest } from "./page-suite.js";
import type {} from "./page.js";

const opened = openPageForEachTest();

it("saves a picture of the map with its title", async () => {
  const { page } = opened;
  await page.evaluate(() => {
    honua.registerHonuaSource("places", { id: "places", features: [] });
    document.body.innerHTML = `<honua-exploration source="places">
      <honua-map basemap="none" center="10,50" zoom="6" style="display: block; width: 800px; height: 500px"></honua-map>
      <honua-export formats="png" title="Places" filename="places"></honua-export>
    </honua-exploration>`;
  });
  const canvas = page.locator("honua-map canvas");
  await canvas.waitFor();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "PNG" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("places.png");
  const chunks = await (await file.createReadStream()).toArray();
  const picture = Buffer.concat(chunks);
  expect(picture.subarray(1, 4).toString()).toBe("PNG");
  const drawnSize = await canvas.evaluate((map) => [
    (map as HTMLCanvasElement).width,
    (map as HTMLCanvasElement).height,
  ]);
  expect([picture.readUInt32BE(16), picture.readUInt32BE(20)]).toEqual(drawnSize);
});
