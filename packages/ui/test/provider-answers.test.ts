// @vitest-environment jsdom
import { filter } from "@honua/sdk";
import { ExplorationContext, type WidgetAggregationResult, defineHonuaElements } from "@honua/ui";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { openPointLayer } from "../../sdk/test/support/point-layer.js";
import { LARGE, NUMBERS, settle, show, textOf } from "./support/dashboard.js";

beforeAll(() => defineHonuaElements());
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const chartTexts = () => [...document.querySelectorAll("honua-chart")].map((chart) => chart.textContent);

it("shows no value of a provider that has not answered, when the context has no rows", async () => {
  show(NUMBERS, { aggregate: () => new Promise(() => {}) });
  await settle();
  expect(document.querySelector("honua-indicator [aria-busy=true]")).not.toBeNull();
  for (const text of chartTexts()) expect(text).not.toMatch(/No matching|No numeric/);
});

it("shows an error when a provider fails and the context has no rows", async () => {
  show(NUMBERS, { aggregate: () => Promise.reject(new Error("offline")) });
  await settle();
  expect(document.querySelectorAll("honua-indicator .honua-error, honua-chart .honua-error")).toHaveLength(3);
});

it("says that a histogram of loaded rows is partial, also with a provider that has none to give", async () => {
  const dashboard = show('<honua-chart type="histogram" field="amount"></honua-chart>', { aggregate: () => null });
  await dashboard.context.attachSource(openPointLayer(LARGE).source);
  await settle();
  expect(textOf("honua-chart")).toContain("Partial: first 1,000 of 12,000 rows");
});

it("keeps the provider of the app when the dashboard is put back on the page", async () => {
  const dashboard = show(NUMBERS, { aggregate: ({ kind }) => (kind === "count" ? { value: 77 } : null) });
  await settle();
  dashboard.remove();
  document.body.append(dashboard);
  await settle();
  expect(textOf("honua-indicator .honua-kpi-value")).toBe("77");
});

it("takes the server statistics where the provider of the app has no answer", async () => {
  const dashboard = show(NUMBERS, { aggregate: ({ kind }) => (kind === "count" ? { value: 77 } : null) });
  await dashboard.context.attachSource(openPointLayer(LARGE).source);
  await vi.waitFor(() => expect(textOf("honua-chart")).toContain("3,000"));
  expect(textOf("honua-indicator .honua-kpi-value")).toBe("77");
});

it("shows an error, not the total of the loaded rows, when nothing gives the total of a larger layer", async () => {
  const dashboard = show(NUMBERS, { aggregate: () => ({}) });
  await dashboard.context.attachSource(openPointLayer(LARGE).source);
  await settle();
  expect(dashboard.context.getSnapshot().loadedRows).toMatchObject({ rowsLoaded: 1_000, rowsTotal: LARGE });
  expect(document.querySelector("honua-indicator .honua-error")).not.toBeNull();
  expect(document.querySelector("honua-chart[group-by] .honua-error")).not.toBeNull();
  expect(textOf("honua-indicator .honua-kpi-value")).not.toMatch(/\d/);
  expect(dashboard.context.computeMetric("count").value).toBeNaN();
  expect(textOf("honua-chart")).not.toContain("250");
});

it.each([
  ["at once", (answer: () => WidgetAggregationResult) => answer()],
  ["later", async (answer: () => WidgetAggregationResult) => answer()],
])("takes the warning about a failed total away when the provider answers %s", async (_when, reply) => {
  let isOffline = true;
  const answer = () => {
    if (isOffline) throw new Error("offline");
    return { value: 5, groups: [], bins: [] };
  };
  const { context } = show(NUMBERS, { aggregate: () => reply(answer) });
  await settle();
  expect(context.getSnapshot().alerts).toHaveLength(1);
  isOffline = false;
  context.setSearch("Mill");
  await settle();
  expect(context.getSnapshot().alerts).toEqual([]);
});

it("keeps the provider while the rows of the visible area change, so a table keeps its place", async () => {
  const context = new ExplorationContext({ aggregationProvider: { aggregate: () => null } });
  await context.attachSource(openPointLayer(LARGE).source);
  const provider = context.aggregationProvider;
  context.setExtent([-150, -40, -140, -30]);
  await vi.waitFor(() => expect(context.getSnapshot().loadedRows?.partialReason).toBe("viewport"));
  expect(context.aggregationProvider).toBe(provider);
});

it("shows the failure of a histogram that had an answer for the filter before", async () => {
  const aggregate = vi
    .fn()
    .mockResolvedValueOnce({ bins: [{ min: 0, max: 10, count: 7 }] })
    .mockRejectedValue(new Error("offline"));
  const { context } = show('<honua-chart type="histogram" field="amount"></honua-chart>', { aggregate });
  await vi.waitFor(() => expect(textOf("honua-chart")).toContain("7"));
  context.setSearch("Mill");
  await vi.waitFor(() => expect(document.querySelector("honua-chart .honua-error")).not.toBeNull());
});

it("takes the warning about a failed total away with the provider that failed", async () => {
  const aggregate = async () => {
    throw new Error("offline");
  };
  const { context } = show(NUMBERS, { aggregate });
  await settle();
  expect(context.getSnapshot().alerts).toHaveLength(1);
  context.setAggregationProvider(null);
  expect(context.getSnapshot().alerts).toEqual([]);
});

it("shows no count of rows that the provider of the app did not give", async () => {
  show(`${NUMBERS}<honua-indicator stat="sum" field="amount"></honua-indicator>`, {
    aggregate: ({ kind }) => (kind === "count" || kind === "sum" ? { value: 77 } : null),
  });
  await settle();
  const [count, sum] = document.querySelectorAll("honua-indicator .honua-kpi-sub");
  expect(count?.textContent).toBe("77 total records");
  expect(sum?.textContent).toBe("");
});

describe.each(["42" as unknown as number, Number.NaN, Number.POSITIVE_INFINITY])("the answer %s", (value) => {
  it.each([0, 420, LARGE])(
    "is an error for a layer of %d rows, not a number from the loaded rows",
    async (rowCount) => {
      const { context } = show("<honua-indicator></honua-indicator>", { aggregate: () => ({ value }) });
      if (rowCount > 0) await context.attachSource(openPointLayer(rowCount).source);
      await settle();
      expect(document.querySelector("honua-indicator .honua-error")).not.toBeNull();
    },
  );
});

it("compares no numbers of rows when the provider gives only one of them", async () => {
  show('<honua-indicator stat="sum" field="amount"></honua-indicator>', {
    aggregate: () => ({ value: 500, totalCount: 1_000 }),
  });
  await settle();
  expect(textOf("honua-indicator .honua-kpi-value")).toBe("500");
  expect(textOf("honua-indicator")).not.toContain("NaN");
});

it.each([4_000, LARGE])(
  "compares a condition with the rows of the filter, for a layer of %d rows",
  async (rowCount) => {
    const { layer, source } = openPointLayer(rowCount);
    const context = new ExplorationContext();
    await context.attachSource(source);
    context.setFilter("zone", filter.eq("zone", "zone-1"));
    const readMetric = () => context.computeMetric("count", undefined, { where: filter.eq("rank", 1) });
    await vi.waitFor(() => expect(readMetric().status).toBe("ready"));
    const inZone = layer.select(({ zone }) => zone === "zone-1");
    expect(readMetric()).toMatchObject({
      count: inZone.filter(({ attributes }) => attributes.rank === 1).length,
      totalCount: inZone.length,
      baseline: layer.select(({ rank }) => rank === 1).length,
    });
  },
);

const EMPTY_STATISTICS = `<honua-indicator stat="min" field="amount"></honua-indicator>
  <honua-chart type="bar" group-by="zone" stat="max" value-field="amount"></honua-chart>
  <honua-chart type="timeseries" field="seen" stat="avg" value-field="amount"></honua-chart>`;

function expectNoValues(): void {
  expect(document.querySelector(".honua-skeleton, .honua-error")).toBeNull();
  expect(textOf("honua-indicator .honua-kpi-value")).toBe("—");
  expect(textOf("honua-chart[group-by] .honua-chart-val")).toBe("—");
  const [, timeseries] = document.querySelectorAll("honua-chart");
  expect(timeseries.querySelectorAll(".honua-ts-pt")).toHaveLength(0);
}

it("shows a dash, not zero, where loaded rows have no value", async () => {
  const dashboard = show(EMPTY_STATISTICS);
  const properties = { zone: "North", amount: null, seen: "2026-01-05T00:00:00Z" };
  dashboard.context.setFeatures([{ type: "Feature", geometry: null, properties }]);
  await settle();
  expectNoValues();
});

it("shows a dash, not zero, where a provider answers that no row has a value", async () => {
  show(EMPTY_STATISTICS, {
    aggregate: ({ kind }) => {
      if (kind === "groupBy") {
        return { groups: [{ category: "North", storedValues: ["North"], value: null, count: 1 }] };
      }
      if (kind === "timeseries") return { points: [{ time: Date.UTC(2026, 0, 5), value: null, count: 1 }] };
      return { value: null, count: 0, totalCount: 1 };
    },
  });
  await settle();
  expectNoValues();
});
