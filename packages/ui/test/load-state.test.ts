// @vitest-environment jsdom
import { HonuaNetworkError, type HonuaSource } from "@honua/sdk";
import {
  ExplorationContext,
  type HonuaExplorationElement,
  type WidgetAggregationProvider,
  defineHonuaElements,
} from "@honua/ui";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { openPointLayer } from "../../sdk/test/support/point-layer.js";

beforeAll(() => defineHonuaElements());
afterEach(() => document.body.replaceChildren());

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
  vi.unstubAllGlobals();
}, 10_000);

it("takes the server statistics where the provider of the app has no answer", async () => {
  const dashboard = show(NUMBERS, { aggregate: ({ kind }) => (kind === "count" ? { value: 77 } : null) });
  await dashboard.context.attachSource(openPointLayer(LARGE).source);
  await vi.waitFor(() => expect(textOf("honua-chart")).toContain("zone-4"));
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
