// @vitest-environment jsdom
import { HonuaNetworkError, type HonuaSource, filter } from "@honua/sdk";
import { RowLoader } from "@honua/sdk/query";
import {
  ExplorationContext,
  type HonuaExplorationElement,
  type WidgetAggregationProvider,
  type WidgetAggregationResult,
  defineHonuaElements,
} from "@honua/ui";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { openPointLayer } from "../../sdk/test/support/point-layer.js";

beforeAll(() => defineHonuaElements());
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const LARGE = 12_000;
const settle = () => new Promise((done) => setTimeout(done, 30));
const textOf = (selector: string) => document.querySelector(selector)?.textContent ?? "";

function show(html: string, provider?: WidgetAggregationProvider): HonuaExplorationElement {
  document.body.innerHTML = `<honua-exploration>${html}</honua-exploration>`;
  const dashboard = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
  if (provider) dashboard.context.setAggregationProvider(provider);
  return dashboard;
}

const NUMBERS = `<honua-indicator stat="count"></honua-indicator>
  <honua-chart type="bar" group-by="zone"></honua-chart>
  <honua-chart type="histogram" field="amount"></honua-chart>`;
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

it("asks a layer for its description once, also when it has none to give", async () => {
  const { source } = openPointLayer(LARGE);
  const inspect = vi.spyOn(source, "inspect").mockRejectedValue(new Error("not public"));
  const context = new ExplorationContext();
  await context.attachSource(source);
  context.setExtent([-150, -40, -140, -30]);
  context.setExtent([-150, -40, -130, -30]);
  await settle();
  expect(context.getSnapshot().features.length).toBeGreaterThan(0);
  expect(inspect).toHaveBeenCalledTimes(1);
});

it("offers to read a page of the table again after a failure", async () => {
  let isOffline = true;
  show("<honua-feature-table></honua-feature-table>", {
    queryPage: async ({ offset, limit }) => {
      if (isOffline) throw new Error("offline");
      return {
        features: [{ type: "Feature", id: 1, geometry: null, properties: { name: "Mill" } }],
        totalCount: 1,
        offset,
        limit,
      };
    },
  });
  await vi.waitFor(() => expect(textOf("honua-feature-table")).toContain("could not be read"));
  isOffline = false;
  document.querySelector<HTMLElement>("[data-retry]")!.click();
  await vi.waitFor(() => expect(textOf("honua-feature-table")).toContain("Mill"));
});

it("shows in the layer list that a refresh failed, and what is missing when nothing can count the rows", async () => {
  const { source } = openPointLayer(LARGE);
  const dashboard = show("<honua-layer-list></honua-layer-list>");
  vi.spyOn(source, "count").mockResolvedValue(null as unknown as number);
  await dashboard.context.attachSource(source, { load: "page" });
  await settle();
  expect(textOf("honua-layer-list")).toContain("Partial: first 1,000 rows");
  failQueries(source);
  dashboard.context.setSearch("Mill");
  await settle();
  expect(textOf("honua-layer-list")).toContain("connection lost");
});

function failQueries(source: HonuaSource<any>): void {
  vi.spyOn(source, "query").mockRejectedValue(new HonuaNetworkError("connection lost"));
}

it("keeps the provider of the app when the dashboard is put back on the page", async () => {
  const dashboard = show(NUMBERS, { aggregate: ({ kind }) => (kind === "count" ? { value: 77 } : null) });
  await settle();
  dashboard.remove();
  document.body.append(dashboard);
  await settle();
  expect(textOf("honua-indicator .honua-kpi-value")).toBe("77");
});

it("shows no number while the source of an attribute opens, and an error when it does not open", async () => {
  let refuse = () => {};
  const reply = new Promise<never>((_, reject) => {
    refuse = () => reject(new TypeError("unreachable"));
  });
  vi.stubGlobal("fetch", () => reply);
  document.body.innerHTML = `<honua-exploration source="https://layers.test/rest/services/a/FeatureServer/0">${NUMBERS}</honua-exploration>`;
  await settle();
  expect(document.querySelector("honua-indicator [aria-busy=true]")).not.toBeNull();
  refuse();
  await vi.waitFor(() => expect(document.querySelectorAll("honua-indicator .honua-error")).toHaveLength(1), 9_000);
}, 10_000);

it("takes the server statistics where the provider of the app has no answer", async () => {
  const dashboard = show(NUMBERS, { aggregate: ({ kind }) => (kind === "count" ? { value: 77 } : null) });
  await dashboard.context.attachSource(openPointLayer(LARGE).source);
  await vi.waitFor(() => expect(textOf("honua-chart")).toContain("3,000"));
  expect(textOf("honua-indicator .honua-kpi-value")).toBe("77");
});

it("reads the layer again for the next filter after a first load that failed", async () => {
  const { source } = openPointLayer(LARGE);
  const context = new ExplorationContext();
  vi.spyOn(source, "count").mockRejectedValueOnce(new HonuaNetworkError("connection lost"));
  await context.attachSource(source);
  expect(context.getSnapshot().error).toBe("connection lost");
  context.setSearch("Mill");
  await vi.waitFor(() => expect(context.getSnapshot().features.length).toBeGreaterThan(0));
  expect(context.getSnapshot().error).toBeNull();
});

it("keeps the error of a filter that cannot be asked for, whatever arrives later", async () => {
  const { source } = openPointLayer(LARGE);
  const context = new ExplorationContext();
  await context.attachSource(source);
  const area = {
    type: "Polygon" as const,
    coordinates: [
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
      ],
    ],
  };
  const query = source.query.bind(source);
  let answer = () => {};
  const isAnswered = new Promise<void>((done) => {
    answer = done;
  });
  vi.spyOn(source, "query").mockImplementation(async (request) => {
    const page = await query(request);
    await isAnswered;
    return page;
  });
  context.setFilter("rank", filter.eq("rank", 3));
  await settle();
  context.setSpatialFilter("first", area);
  context.setSpatialFilter("second", area);
  await settle();
  answer();
  await settle();
  expect(context.getSnapshot().error).toContain("two areas at once");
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

it("offers the dates of the whole layer as dates in the time slider", async () => {
  const dashboard = show('<honua-time-slider field="observed"></honua-time-slider>');
  await dashboard.context.attachSource(openPointLayer(LARGE).source);
  await vi.waitFor(() => expect(textOf("honua-time-slider")).toContain("2026-01-01T00:00:00.000Z"));
  expect(textOf("honua-time-slider")).toContain("2026-01-30T00:00:00.000Z");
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

it("opens a source again when the dashboard is put back before it was open", async () => {
  const { source } = openPointLayer(420);
  const open = vi
    .fn()
    .mockReturnValueOnce(new Promise(() => {}))
    .mockResolvedValue(source);
  const dashboard = show(NUMBERS);
  void dashboard.context.openSource(open);
  await settle();
  dashboard.remove();
  document.body.append(dashboard);
  await vi.waitFor(() => expect(textOf("honua-indicator .honua-kpi-value")).toBe("420"));
});

it("stops the requests of a source that another one replaces", async () => {
  const { source } = openPointLayer(LARGE);
  const signals: (AbortSignal | undefined)[] = [];
  vi.spyOn(source, "inspect").mockImplementation((options) => {
    signals.push(options?.signal);
    return new Promise(() => {});
  });
  const context = new ExplorationContext();
  void context.attachSource(source);
  await settle();
  context.setFeatures([]);
  expect(signals.map((signal) => signal?.aborted)).toEqual([true]);
});

it("does not let the failure of an overtaken load replace the rows of the newer one", async () => {
  const { source } = openPointLayer(LARGE);
  const context = new ExplorationContext();
  let failFirst = () => {};
  vi.spyOn(source, "count")
    .mockRejectedValueOnce(new HonuaNetworkError("connection lost"))
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          failFirst = () => reject(new HonuaNetworkError("late failure"));
        }),
    );
  await context.attachSource(source);
  context.setFilter("rank", filter.eq("rank", 1));
  await settle();
  context.setFilter("rank", filter.eq("rank", 2));
  await vi.waitFor(() => expect(context.getSnapshot().features.length).toBeGreaterThan(0));
  failFirst();
  await settle();
  expect(context.getSnapshot().error).toBeNull();
});

it("never shows the numbers of the source before as those of the next one", async () => {
  let isAnswering = true;
  const { context } = show("<honua-indicator></honua-indicator>", {
    aggregate: () => (isAnswering ? { value: 4321 } : new Promise<never>(() => {})),
  });
  await context.attachSource(openPointLayer(LARGE).source);
  await vi.waitFor(() => expect(textOf("honua-indicator")).toContain("4,321"));
  isAnswering = false;
  await context.attachSource(openPointLayer(LARGE + 500).source);
  await settle();
  expect(textOf("honua-indicator")).not.toContain("4,321");
  expect(document.querySelector("honua-indicator [aria-busy=true]")).not.toBeNull();
});

it("drops the rows of the filter before when they arrive while the newer load is getting ready", async () => {
  const { source } = openPointLayer(LARGE);
  const context = new ExplorationContext();
  await context.attachSource(source);
  const query = source.query.bind(source);
  const page = Promise.withResolvers<void>();
  const readiness = Promise.withResolvers<"viewport">();
  vi.spyOn(source, "query").mockImplementationOnce(async (request) => {
    const rows = await query(request);
    await page.promise;
    return rows;
  });
  const ranks = () => new Set(context.getSnapshot().features.map(({ properties }) => properties.rank));
  context.setFilter("rank", filter.eq("rank", 1));
  await settle();
  vi.spyOn(RowLoader.prototype, "settleMode").mockReturnValueOnce(readiness.promise);
  context.setFilter("rank", filter.eq("rank", 2));
  page.resolve();
  await settle();
  expect(context.getSnapshot().refreshing).toBe(true);
  readiness.resolve("viewport");
  await vi.waitFor(() => expect(ranks()).toEqual(new Set([2])));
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

it("shows the layer list as loading while the next source loads", async () => {
  const { context } = show("<honua-layer-list></honua-layer-list>");
  await context.attachSource(openPointLayer(420).source);
  expect(document.querySelector("honua-layer-list .honua-skeleton")).toBeNull();
  const { source } = openPointLayer(LARGE);
  vi.spyOn(source, "inspect").mockReturnValue(new Promise(() => {}));
  void context.attachSource(source);
  await settle();
  expect(document.querySelector("honua-layer-list .honua-skeleton")).not.toBeNull();
});

it("takes the layer of the source before out of the list when another source is attached", async () => {
  const context = new ExplorationContext();
  context.setFeatures([], { sourceId: "before" });
  expect(context.getSnapshot().layers.map(({ id }) => id)).toEqual(["before"]);
  const { source } = openPointLayer(420);
  await context.attachSource(source);
  expect(context.getSnapshot().layers.map(({ id }) => id)).toEqual([source.id]);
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

it("does not load rows inside a drawn area again when the map moves", async () => {
  const { source } = openPointLayer(LARGE);
  const context = new ExplorationContext();
  await context.attachSource(source);
  const area = {
    type: "Polygon" as const,
    coordinates: [
      [
        [-60, -60],
        [60, -60],
        [60, 60],
        [-60, -60],
      ],
    ],
  };
  context.setSpatialFilter("drawn", area);
  await vi.waitFor(() => expect(context.getSnapshot().refreshing).toBe(false));
  const query = vi.spyOn(source, "query");
  context.setExtent([-150, -40, -140, -30]);
  await settle();
  expect(query).not.toHaveBeenCalled();
  context.setSpatialFilter("drawn", null);
  await vi.waitFor(() => expect(query).toHaveBeenCalled());
});

it("stops asking for the totals of a source that was left", async () => {
  const { source } = openPointLayer(LARGE);
  const { context } = show("<honua-indicator></honua-indicator>");
  await context.attachSource(source);
  await settle();
  const signals: (AbortSignal | undefined)[] = [];
  vi.spyOn(source, "count").mockImplementation((_query, options) => {
    signals.push(options?.signal);
    return new Promise(() => {});
  });
  context.setFilter("rank", filter.eq("rank", 1));
  await settle();
  context.setFeatures([]);
  expect(signals.length).toBeGreaterThan(1);
  expect(signals.map((signal) => signal?.aborted)).not.toContain(false);
  expect(signals).not.toContain(undefined);
});

it("does not put a number from the loaded rows in place of an answer that is not a number", async () => {
  const value = "42" as unknown as number;
  const { context } = show("<honua-indicator></honua-indicator>", { aggregate: () => ({ value }) });
  await context.attachSource(openPointLayer(LARGE).source);
  await settle();
  expect(context.computeMetric("count").status).toBe("failed");
  expect(document.querySelector("honua-indicator .honua-error")).not.toBeNull();
});
