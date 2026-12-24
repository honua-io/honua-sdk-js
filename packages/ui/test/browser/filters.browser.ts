import type { HonuaExplorationElement, HonuaTimeSliderElement } from "@honua/ui";
import type { Locator, Page } from "@playwright/test";
import { beforeEach, expect, it } from "vitest";
import { pointLayer } from "../../../sdk/test/support/point-layer.js";
import { numberIn, openDashboard } from "./dashboard-page.js";
import { trafficSettles } from "./open-page.js";
import { openPageForEachTest, serveLayer } from "./page-suite.js";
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
      properties: {
        month: index + 1,
        score: index * 10,
        depth: index / 7,
        day: `2026-${String(index + 1).padStart(2, "0")}-15`,
      },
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

it.each([
  ["range", "score", "data-range-thumb"],
  ["range", "depth", "data-range-thumb"],
  ["timeseries", "score", "data-ts-thumb"],
  ["timeseries", "day", "data-ts-thumb"],
])("moves the thumb of a %s chart of %s back when the filters are cleared", async (type, field, part) => {
  await showWidgets(
    `<honua-chart type="${type}" field="${field}" bins="5" style="display: block; width: 616px"></honua-chart>
     <honua-indicator stat="count"></honua-indicator>`,
  );
  const thumb = page.locator(`[${part}="max"]`);
  const atEnd = await thumb.inputValue();
  await dragSlider(thumb, 1, 0.43);
  expect(await matchingCount()).toBeLessThan(8);
  expect(await thumb.evaluate((input) => input === document.activeElement)).toBe(true);
  await inContext((context) => context.clearFilters());
  await expect.poll(() => thumb.inputValue()).toBe(atEnd);
});

const rangeOf = async () => (await filters()).map(({ expr }) => expr);

it.each([
  ["range", "score", "data-range-thumb"],
  ["range", "depth", "data-range-thumb"],
  ["timeseries", "score", "data-ts-thumb"],
  ["timeseries", "depth", "data-ts-thumb"],
  ["timeseries", "day", "data-ts-thumb"],
])("keeps the last rows when only the start of a %s chart of %s is moved", async (type, field, part) => {
  await showWidgets(
    `<honua-chart type="${type}" field="${field}" bins="5" style="display: block; width: 616px"></honua-chart>`,
  );
  const [start, end] = ["min", "max"].map((thumb) => page.locator(`[${part}="${thumb}"]`));
  const last = Number(await end.getAttribute("max"));
  expect(Number(await end.inputValue())).toBeCloseTo(last, 10);
  await dragSlider(start, 0, 0.5);
  expect(await rangeOf()).toEqual([{ op: "and", exprs: [expect.objectContaining({ op: "gte", field })] }]);
  const ids = () => inContext((context) => context.getSnapshot().features.map(({ id }) => id));
  expect(await ids()).toContain(12);
  expect(await ids()).not.toContain(1);
  await inContext((context) => context.clearFilters());

  await dragSlider(end, 1, 0.5);
  expect(await rangeOf()).toEqual([{ op: "and", exprs: [expect.objectContaining({ op: "lte", field })] }]);
  expect(await ids()).toContain(1);
  expect(await ids()).not.toContain(12);
  await end.press("End");
  expect(Number(await end.inputValue())).toBeCloseTo(last, 10);
  expect(await rangeOf()).toEqual([]);
});

it("moves the start of a time series by one whole step with an arrow key", async () => {
  await showWidgets('<honua-chart type="timeseries" field="month" style="display: block; width: 616px"></honua-chart>');
  await page.locator('[data-ts-thumb="min"]').press("ArrowRight");
  expect(await rangeOf()).toEqual([{ op: "and", exprs: [{ op: "gte", field: "month", value: 2 }] }]);
  expect(await matchingCount()).toBe(11);
});

it("moves the end of a range chart by a hundredth of its range with an arrow key", async () => {
  await showWidgets('<honua-chart type="range" field="depth" style="display: block; width: 616px"></honua-chart>');
  const end = page.locator('[data-range-thumb="max"]');
  await end.press("ArrowLeft");
  await end.press("ArrowLeft");
  expect(await rangeOf()).toEqual([
    { op: "and", exprs: [{ op: "lte", field: "depth", value: expect.closeTo((11 / 7) * 0.98, 10) }] },
  ]);
  await end.press("ArrowRight");
  await end.press("ArrowRight");
  expect(await rangeOf()).toEqual([]);
  await page.evaluate(() => {
    document.documentElement.dir = "rtl";
  });
  await end.press("ArrowRight");
  expect(await rangeOf()).toEqual([{ op: "and", exprs: [expect.objectContaining({ op: "lte" })] }]);
  await end.press("ArrowLeft");
  expect(await rangeOf()).toEqual([]);
});

it("leaves a thumb where the user drags it while the data refreshes", async () => {
  await showWidgets('<honua-chart type="timeseries" field="score" style="display: block; width: 616px"></honua-chart>');
  const thumb = page.locator('[data-ts-thumb="max"]');
  const { x, y, width, height } = (await thumb.boundingBox())!;
  await page.mouse.move(x + width - 8, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2, y + height / 2, { steps: 5 });
  const dragged = await thumb.inputValue();
  await inContext((context) => context.setSearch("1"));
  await inContext((context) => context.setSearch(""));
  expect(await thumb.inputValue()).toBe(dragged);
  await page.mouse.up();
  expect(await matchingCount()).toBeLessThan(8);
});

it("keeps the part of a search text that is selected while the data refreshes", async () => {
  await showWidgets("<honua-layer-list searchable></honua-layer-list>");
  const search = page.getByLabel("Filter layers");
  await search.pressSequentially("map");
  await search.evaluate((input) => (input as HTMLInputElement).setSelectionRange(1, 2));
  await inContext((context) => context.setSearch("1"));
  const selected = await search.evaluate((input) => {
    const { value, selectionStart, selectionEnd } = input as HTMLInputElement;
    return { value, given: input.getAttribute("value"), selectionStart, selectionEnd };
  });
  expect(selected).toEqual({ value: "map", given: "map", selectionStart: 1, selectionEnd: 2 });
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

const INDICATOR = '<honua-indicator id="count" stat="count" format="number"></honua-indicator>';

/** Fields of each type, with the test that a row passes when it belongs to the group of the label. */
const CATEGORIES = [
  { field: "zone", label: "zone-2", belongs: ({ zone }) => zone === "zone-2" },
  { field: "rank", label: "3", belongs: ({ rank }) => rank === 3 },
  { field: "surveyed", label: "true", belongs: ({ surveyed }) => surveyed === true },
  { field: "surveyed", label: "false", belongs: ({ surveyed }) => surveyed === false },
  { field: "condition", label: "good", belongs: ({ condition }) => condition === "good" },
  { field: "condition", label: "Unknown", belongs: ({ condition }) => condition === null || condition === "" },
] satisfies { field: string; label: string; belongs: (row: Record<string, unknown>) => boolean }[];

const LAYERS = [
  { place: "in memory", rowCount: 840 },
  { place: "on the server", rowCount: 25_200 },
];
const CHOICES = LAYERS.flatMap((layer) => CATEGORIES.map((category) => ({ ...layer, ...category })));

it.each(CHOICES)("filters by $field $label with a click in the chart, $place", async (choice) => {
  const layer = pointLayer(choice.rowCount);
  await serveLayer(page, layer);
  await openDashboard(page, `<honua-chart type="bar" group-by="${choice.field}"></honua-chart>${INDICATOR}`);
  const expected = layer.select(choice.belongs).length;
  // A few rows have the text "Unknown". Their bar comes after the one of the rows without a value.
  const bar = page.locator(`button[data-category="${choice.label}"]`).first();
  await trafficSettles(page, () => bar.click());
  expect(await numberIn(page, "count")).toBe(expected);
  expect(await page.locator('button[aria-pressed="true"]').count()).toBe(1);
  await trafficSettles(page, () => page.locator('button[aria-pressed="true"]').click());
  expect(await numberIn(page, "count")).toBe(choice.rowCount);
});

it.each(CHOICES.filter(({ label }) => label !== "Unknown"))(
  "filters by $field $label with a click in the legend, $place",
  async (choice) => {
    const layer = pointLayer(choice.rowCount);
    await serveLayer(page, layer);
    await openDashboard(page, `<honua-legend interactive field="${choice.field}"></honua-legend>${INDICATOR}`);
    await trafficSettles(page, () => page.locator(`[data-legend-key="cat:${choice.label}"]`).click());
    expect(await numberIn(page, "count")).toBe(layer.select(choice.belongs).length);
    expect(await page.locator('honua-legend [aria-pressed="true"]').count()).toBe(1);
  },
);

it.each(LAYERS)("filters by what has no value with a click in the legend, $place", async ({ rowCount }) => {
  const layer = pointLayer(rowCount);
  await serveLayer(page, layer);
  await openDashboard(page, `<honua-legend interactive field="condition"></honua-legend>${INDICATOR}`);
  await trafficSettles(page, () => page.getByRole("button", { name: "No data" }).click());
  expect(await numberIn(page, "count")).toBe(layer.select(({ condition }) => !condition).length);
});

it("filters by the stored code of a category that a provider gives a name", async () => {
  await showWidgets('<honua-chart type="bar" group-by="month"></honua-chart>');
  await inContext((context) =>
    context.setAggregationProvider({
      aggregate: ({ kind }) =>
        kind === "groupBy" ? { groups: [{ category: "March", storedValues: [3], value: 1, count: 1 }] } : null,
    }),
  );
  await page.locator('button[data-category="March"]').click();
  expect((await filters()).map(({ expr }) => expr)).toEqual([{ op: "eq", field: "month", value: 3 }]);
  expect(await matchingCount()).toBe(1);
});

it("filters by a stored value through a rule of another widget", async () => {
  await showWidgets('<honua-chart type="bar" group-by="month"></honua-chart>');
  await inContext((context) =>
    context.addRules([{ on: "chart.selected", action: "setFilter", field: "month", value: "$event.category" }]),
  );
  await page.locator('button[data-category="3"]').click();
  const chosen = (await filters()).map(({ expr }) => expr);
  expect(chosen).toEqual(Array(2).fill({ op: "eq", field: "month", value: 3 }));
});

/** A table on a large layer loads no more than this. */
const FIRST_PAGE_ROWS = 1000;
const TABLE = '<honua-feature-table filterable fields="name,zone,rank,observed"></honua-feature-table>';
const tableFilter = () => page.locator("[data-table-filter-input]");
const contextState = () => inContext((context) => context.getSnapshot());

it.each([
  ["300", 300],
  ["12,000", 12_000],
])(
  "filters a table of %s rows by a text in any column, with numbers and dates among them",
  async (_label, rowCount) => {
    const layer = pointLayer(rowCount);
    await serveLayer(page, layer);
    await openDashboard(page, TABLE);
    for (const text of ["mill 77", "7"]) {
      await trafficSettles(page, () => tableFilter().fill(text));
      const expected = layer.select(
        ({ name, zone, rank }) => `${name}\n${zone}`.toLowerCase().includes(text) || String(rank) === text,
      );
      const { error, features } = await contextState();
      expect(error).toBeNull();
      expect(features.length).toBe(Math.min(expected.length, FIRST_PAGE_ROWS));
      expect(features.map(({ id }) => id)).toEqual(
        expected.slice(0, FIRST_PAGE_ROWS).map(({ attributes }) => attributes.OBJECTID),
      );
    }
  },
);

it("keeps the filter box of a table when the server refuses its filter, so that it can be emptied", async () => {
  const served = await serveLayer(page, pointLayer(12_000));
  await openDashboard(page, TABLE);
  served.intercept((route, address) =>
    address.searchParams.get("where")?.includes("LIKE")
      ? route.fulfill({ json: { error: { code: 500, message: "Refused" } } })
      : undefined,
  );
  await trafficSettles(page, () => tableFilter().fill("mill"));
  expect((await contextState()).error).not.toBeNull();
  expect(await page.locator("honua-feature-table .honua-error").count()).toBe(1);
  expect(await tableFilter().count()).toBe(1);
  expect(await tableFilter().inputValue()).toBe("mill");
  expect(await tableFilter().isEnabled()).toBe(true);
  await trafficSettles(page, () => tableFilter().fill(""));
  expect((await contextState()).error).toBeNull();
  expect(await page.locator("honua-feature-table tr[data-row-id]").count()).toBeGreaterThan(0);
});
