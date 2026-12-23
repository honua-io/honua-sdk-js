// @vitest-environment jsdom
import { filter } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { storedValueFilter } from "@honua/sdk/cartography";
import { type HonuaExplorationElement, defineHonuaElements } from "@honua/ui";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { expected, storedCount, storedRows } from "../../../sdk/test/live/environment.js";
import { connect, openLayer } from "../../../sdk/test/live/sources.js";
import { settle, show, textOf } from "../support/dashboard.js";

const FIELD = "observed_at";
const client = connect();
let dashboard: HonuaExplorationElement;

beforeAll(async () => {
  defineHonuaElements();
  dashboard = show(`<honua-time-slider field="${FIELD}"></honua-time-slider><honua-indicator></honua-indicator>`);
  const source = await openLayer({ transport: "geoservices-rest", layer: "points_50k", client });
  await dashboard.context.attachSource(source);
});
afterAll(() => client.dispose());

const shownCount = () => Number(textOf("honua-indicator .honua-kpi-value").replaceAll(",", ""));

async function storedDate(objectId: number): Promise<string> {
  const [row] = await storedRows("points_50k", `objectid = ${objectId}`);
  return new Date(Number(row.attributes[FIELD])).toISOString();
}

it("spreads the dates of the whole layer over the slider", async () => {
  const { firstId, count } = expected.layers.points_50k;
  await vi.waitFor(() => expect(textOf("honua-time-slider")).toContain("→"), 10_000);
  expect(textOf("honua-time-slider .honua-time-bounds")).toContain(await storedDate(firstId));
  expect(textOf("honua-time-slider .honua-time-bounds")).toContain(await storedDate(firstId + count - 1));
});

it("leaves exactly the rows of the date range that the slider selects", async () => {
  const slider = document.querySelector<HTMLInputElement>("honua-time-slider [data-time-range]")!;
  slider.value = "3";
  slider.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  const [from, to] = textOf("honua-time-slider .honua-panel-meta").split(" → ");
  const stored = await storedCount("points_50k", `${FIELD} BETWEEN '${from}' AND '${to}'`);
  expect(stored).toBeGreaterThan(0);
  expect(stored).toBeLessThan(await storedCount("points_50k"));
  await vi.waitFor(() => expect(shownCount()).toBe(stored), 10_000);
});

it("counts no dates where no row matches, which tells an empty layer from one of 1970", async () => {
  const source = await openLayer({ transport: "geoservices-rest", layer: "points_50k", client });
  const filters = filter.eq("rank", 99);
  const answer = await createSourceAggregationProvider(source).aggregate({ kind: "min", field: FIELD, filters });
  expect(answer).toMatchObject({ count: 0 });
});

it("finds the rows of a date by the value that their group has", async () => {
  const source = await openLayer({ transport: "geoservices-rest", layer: "points_50k", client });
  const firstRows = filter.lt("objectid", expected.layers.points_50k.firstId + 3);
  const provider = createSourceAggregationProvider(source);
  const answer = await provider.aggregate({ kind: "groupBy", field: FIELD, where: firstRows });
  const { features } = await source.query({ filter: firstRows });
  const dates = new Set(features.map(({ properties }) => properties?.[FIELD]));
  expect(new Set(answer?.groups?.flatMap(({ storedValues }) => storedValues))).toEqual(dates);
  for (const { storedValues, count } of answer?.groups ?? []) {
    const ofGroup = await source.query({ filter: filter.and(firstRows, storedValueFilter(FIELD, storedValues)) });
    expect(ofGroup.features).toHaveLength(count);
  }
});
