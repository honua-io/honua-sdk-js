import type { HonuaExplorationElement, HonuaTimeSliderElement } from "@honua/ui";
import type { Locator, Page } from "@playwright/test";
import { beforeEach, expect, it } from "vitest";
import { openPageForEachTest } from "./page-suite.js";
import type {} from "./page.js";

const opened = openPageForEachTest();
let page: Page;
beforeEach(() => {
  ({ page } = opened);
});

/** Put the widgets on the page around twelve inspections, one for every month. */
const showWidgets = (html: string) =>
  page.evaluate((content) => {
    const features = Array.from({ length: 12 }, (_, index) => ({
      type: "Feature" as const,
      id: index + 1,
      geometry: { type: "Point" as const, coordinates: [10 + index / 10, 50] },
      properties: { month: index + 1, score: index * 10 },
    }));
    honua.registerHonuaSource("inspections", { id: "inspections", features });
    document.body.innerHTML = `<honua-exploration source="inspections">${content}</honua-exploration>`;
  }, html);

const inContext = <Result>(read: (context: HonuaExplorationElement["context"]) => Result): Promise<Result> =>
  page
    .locator("honua-exploration")
    .evaluate(
      (element, source) => new Function("context", `return (${source})(context)`)((element as any).context),
      read.toString(),
    );
const filters = () =>
  inContext((context) =>
    Object.values(context.getSnapshot().filterClauses).map(({ ownerId, expr }) => ({ ownerId, expr })),
  );
const matchingCount = () => inContext((context) => context.getSnapshot().features.length);

/** Every state that the context announces, until the end of the test. */
const recordStates = (field: "swipe" | "features") =>
  page.locator("honua-exploration").evaluate((element, name) => {
    const states: unknown[] = [];
    (element as HonuaExplorationElement).context.subscribe((snapshot) => states.push(snapshot[name]));
    Object.assign(globalThis, { states });
  }, field);
const recordedStates = () => page.evaluate(() => (globalThis as unknown as { states: any[] }).states);

/** Drag the handle of a slider from one part of its track to another with the mouse, in small moves. */
async function dragSlider(slider: Locator, from: number, to: number): Promise<void> {
  const box = (await slider.boundingBox())!;
  const at = (part: number) => 8 + (box.width - 16) * part;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + at(from), y);
  await page.mouse.down();
  for (let step = 1; step <= 10; step += 1) await page.mouse.move(box.x + at(from + ((to - from) * step) / 10), y);
  await page.mouse.up();
}

it("follows the time slider to where the drag ends", async () => {
  await showWidgets('<honua-time-slider field="month" style="display: block; width: 600px"></honua-time-slider>');
  const slider = page.locator("[data-time-range]");
  await dragSlider(slider, 1, 3 / 11);
  expect(await slider.inputValue()).toBe("3");
  expect(await filters()).toEqual([
    { ownerId: "time-slider", expr: { op: "between", field: "month", min: 1, max: 4 } },
  ]);
  expect(await matchingCount()).toBe(4);
  await dragSlider(slider, 3 / 11, 8 / 11);
  expect(await matchingCount()).toBe(9);
});

it("moves the time slider while it plays, after the user has moved it", async () => {
  await showWidgets(
    '<honua-time-slider field="month" interval="120" style="display: block; width: 600px"></honua-time-slider>',
  );
  const slider = page.locator("[data-time-range]");
  await dragSlider(slider, 1, 2 / 11);
  await page.locator("honua-time-slider").evaluate((element) => (element as HonuaTimeSliderElement).play());
  await expect.poll(() => slider.inputValue()).toBe("5");
});

it("follows the swipe slider to where the drag ends", async () => {
  await showWidgets('<honua-swipe before="old" after="new" style="display: block; width: 616px"></honua-swipe>');
  await recordStates("swipe");
  await dragSlider(page.locator("[data-swipe-range]"), 0.5, 0.8);
  expect(await page.locator("[data-swipe-range]").inputValue()).toBe("80");
  const positions = (await recordedStates()).map(({ position }) => position);
  expect(positions.length).toBeGreaterThan(3);
  expect(positions.at(-1)).toBe(80);
  expect(positions).toEqual([...positions].sort((left, right) => left - right));
});

it("drags one end of a range chart past the other", async () => {
  await showWidgets('<honua-chart type="range" field="score" style="display: block; width: 616px"></honua-chart>');
  await dragSlider(page.locator('[data-range-thumb="max"]'), 1, 0.5);
  await dragSlider(page.locator('[data-range-thumb="min"]'), 0, 0.8);
  const [{ expr }] = await filters();
  const [low, high] = (expr as { exprs: { value: number }[] }).exprs.map(({ value }) => value);
  expect(low).toBeGreaterThan(50);
  expect(low).toBeLessThan(60);
  expect(high).toBeGreaterThan(80);
  expect(high).toBeLessThan(95);
});

it("adds a filter with the keyboard while the data refreshes", async () => {
  await showWidgets("<honua-filter-builder></honua-filter-builder>");
  await page.getByLabel("Filter field").selectOption("score");
  await page.getByLabel("Filter operator").selectOption("gte");
  const value = page.locator("[data-fb-value]");
  await value.click();
  await page.keyboard.type("9");
  await inContext((context) => context.setSearch("1"));
  await inContext((context) => context.setSearch(""));
  await page.keyboard.type("0");
  expect(await value.inputValue()).toBe("90");
  await page.keyboard.press("Enter");
  expect((await filters()).map(({ expr }) => expr)).toEqual([{ op: "gte", field: "score", value: 90 }]);
  await page.getByRole("button", { name: "Remove filter" }).click();
  expect(await filters()).toEqual([]);
});
