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
