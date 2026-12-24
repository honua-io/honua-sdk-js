import type { HonuaExplorationElement } from "@honua/ui";
import type { BBox } from "geojson";
import { expect, it } from "vitest";
import { openPageForEachTest } from "./page-suite.js";
import type {} from "./page.js";

const opened = openPageForEachTest();

declare global {
  var queryCount: number;
}

async function showDashboard(rows: readonly Record<string, unknown>[], widgets: string): Promise<void> {
  await opened.page.evaluate(
    ([properties, html]) => {
      const geometry = { type: "Point" as const, coordinates: [0, 0] };
      const features = properties.map((row, id) => ({ type: "Feature" as const, id, geometry, properties: row }));
      honua.registerHonuaSource("places", { id: "places", features });
      document.body.innerHTML = `<honua-exploration source="places">${html}</honua-exploration>`;
    },
    [rows, widgets] as const,
  );
  await opened.page.waitForFunction(() => !document.querySelector("[aria-busy]"));
}

const selectedValues = (field: string) =>
  opened.page
    .locator("honua-exploration")
    .evaluate(
      (element, name) =>
        (element as HonuaExplorationElement).context.getSnapshot().features.map(({ properties }) => properties[name]),
      field,
    );

const YEARS = Array.from({ length: 12 }, (_, index) => 2000 + index);

it("shows every row in one window of a time slider with a step", async () => {
  const slider = '<honua-time-slider field="year" mode="window" min="2000" max="2011" step="5"></honua-time-slider>';
  await showDashboard(
    YEARS.map((year) => ({ year })),
    slider,
  );
  const range = opened.page.getByRole("slider");
  const readWindow = async (position: number) => {
    await range.fill(String(position));
    const text = await opened.page.locator("honua-time-slider .honua-panel-meta").innerText();
    return [text, await selectedValues("year")];
  };
  const windows = [];
  for (let position = 0; position <= Number(await range.getAttribute("max")); position += 1)
    windows.push(await readWindow(position));
  expect(windows).toEqual([
    ["2000 to before 2005", YEARS.slice(0, 5)],
    ["2005 to before 2010", YEARS.slice(5, 10)],
    ["2010", YEARS.slice(10, 11)],
    ["2011", YEARS.slice(11)],
  ]);
});

const ZONES = ["00123", "123", "00456"].map((zone) => ({ zone }));

it("counts the rows with the code that an indicator names", async () => {
  await showDashboard(
    ZONES,
    `<honua-indicator where="zone=00123"></honua-indicator><honua-indicator where="zone='123'"></honua-indicator>
     <honua-indicator where="zone=123"></honua-indicator>`,
  );
  expect(await opened.page.locator(".honua-kpi-value").allInnerTexts()).toEqual(["1", "1", "1"]);
});

it("shows an error in an indicator with a condition that cannot be read", async () => {
  await showDashboard(ZONES, '<honua-indicator where="zone=00123; zone is 5"></honua-indicator>');
  await expect.poll(() => opened.page.locator("honua-indicator .honua-error").allInnerTexts()).toHaveLength(1);
  expect(await opened.page.locator("honua-indicator").innerText()).toContain('"zone is 5" cannot be read');
  expect(await opened.page.locator(".honua-kpi-value").count()).toBe(0);
});

it("shows the rows of a story step, and an error in a step with a filter that cannot be read", async () => {
  await showDashboard(
    ZONES,
    `<honua-story><honua-story-step title="One" filter="zone=00456"></honua-story-step>
     <honua-story-step title="Two" filter="zone 5"></honua-story-step></honua-story>`,
  );
  await opened.page.locator('honua-story-step[title="One"]').click();
  await expect.poll(() => selectedValues("zone")).toEqual(["00456"]);
  const second = opened.page.locator('honua-story-step[title="Two"]');
  for (const _attempt of [1, 2]) await second.click();
  await expect.poll(() => second.locator(".honua-error").allInnerTexts()).toHaveLength(1);
  expect(await second.innerText()).toContain('"zone 5" cannot be read');
});

it("filters a table by a comparison with the code that the user types", async () => {
  await showDashboard(ZONES, '<honua-feature-table fields="zone" filterable></honua-feature-table>');
  const { page } = opened;
  await page.getByLabel("Filter column").selectOption("zone");
  await page.getByLabel("Filter rows").fill("=00123");
  await expect.poll(() => page.locator("honua-feature-table tbody tr").allInnerTexts()).toEqual(["00123"]);
});

interface LargeLayerStory {
  readonly filter: string;
  readonly fieldTypes: "described" | "unknown";
  readonly firstArea?: BBox;
}

/** Show a story step for a layer that is not loaded whole and has the zones 100 to 149. Its server refuses a number. */
async function showStoryOfLargeLayer(story: LargeLayerStory): Promise<void> {
  await opened.page.evaluate(async ({ filter, fieldTypes, firstArea }) => {
    const features = Array.from({ length: 12_000 }, (_, id) => ({
      type: "Feature" as const,
      id,
      geometry: { type: "Point" as const, coordinates: [0, 0] },
      properties: { zone: String(100 + (id % 50)) },
    }));
    const rows = await honua.createHonua().open({ id: "places", features });
    const query: typeof rows.query = async (wanted, options) => {
      globalThis.queryCount += 1;
      if (/:\d/.test(JSON.stringify(wanted?.filter ?? null))) throw new Error("zone is a text");
      return rows.query(wanted, options);
    };
    const inspect: typeof rows.inspect = async (options) => {
      const described = await rows.inspect(options);
      return fieldTypes === "described" ? described : { ...described, fields: [] };
    };
    globalThis.queryCount = 0;
    honua.registerHonuaSource("places", { ...rows, query, inspect });
    document.body.innerHTML = `<honua-exploration source="places"><honua-story mode="manual">
        <honua-story-step title="One" filter="${filter}"></honua-story-step></honua-story></honua-exploration>`;
    if (firstArea) document.querySelector<HonuaExplorationElement>("honua-exploration")!.context.setExtent(firstArea);
  }, story);
}

it.each(["described", "unknown"] as const)(
  "starts a story with the rows of a code in a layer that is not loaded whole and has %s field types",
  async (fieldTypes) => {
    await showStoryOfLargeLayer({ filter: "zone=123", fieldTypes });
    const zones = async () => [...new Set(await selectedValues("zone"))];
    await expect.poll(zones).toEqual(["123"]);
  },
);

it("reads a large layer a few times when the filter of a story matches nothing", async () => {
  await showStoryOfLargeLayer({ filter: "zone=999", fieldTypes: "unknown" });
  await expect.poll(() => opened.page.evaluate(() => queryCount)).toBeGreaterThan(1);
  await opened.page.waitForTimeout(500);
  expect(await opened.page.evaluate(() => queryCount)).toBeLessThan(5);
  expect(await selectedValues("zone")).toEqual([]);
});

it("keeps the filter of a story when the first area on the map has no rows", async () => {
  await showStoryOfLargeLayer({ filter: "zone=123", fieldTypes: "described", firstArea: [10, 10, 11, 11] });
  const storyFilter = () =>
    opened.page
      .locator("honua-exploration")
      .evaluate((element) => (element as HonuaExplorationElement).context.getSnapshot().filterClauses.story?.expr);
  await expect.poll(storyFilter).toEqual({ op: "eq", field: "zone", value: "123" });
  expect(await selectedValues("zone")).toEqual([]);
});

it("reads the filter of a story again for the fields of another source", async () => {
  const { page } = opened;
  await page.evaluate(() => {
    const layerOf = (id: string, zoneOf: (row: number) => string | number) => {
      const geometry = { type: "Point" as const, coordinates: [0, 0] };
      const features = Array.from({ length: 200 }, (_, row) => ({
        type: "Feature" as const,
        id: row,
        geometry,
        properties: { zone: zoneOf(100 + (row % 50)) },
      }));
      honua.registerHonuaSource(id, { id, features });
    };
    layerOf("numbers", (zone) => zone);
    layerOf("codes", String);
    document.body.innerHTML = `<honua-exploration source="numbers"><honua-story mode="manual">
      <honua-story-step title="One" filter="zone=123"></honua-story-step></honua-story></honua-exploration>`;
  });
  await expect.poll(() => selectedValues("zone")).toEqual([123, 123, 123, 123]);
  await page.locator("honua-exploration").evaluate((element) => element.setAttribute("source", "codes"));
  await expect.poll(() => selectedValues("zone")).toEqual(["123", "123", "123", "123"]);
});
