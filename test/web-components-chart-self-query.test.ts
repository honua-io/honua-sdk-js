// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it } from "vitest";

import type { AnalyticsStatisticsMode } from "../src/analytics/index.js";
import { HonuaCapabilityNotSupportedError } from "../src/core/errors.js";
import {
  type HonuaChartElement,
  type HonuaExplorationElement,
  type HonuaIndicatorElement,
  defineHonuaWebComponents,
  panelSelectionFilterId,
} from "../src/web-components/index.js";
import { zoneSource } from "./helpers/zone-source.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const afterDebounce = () => new Promise((resolve) => setTimeout(resolve, 200));

function append<T extends HTMLElement>(tag: string, attributes: Record<string, string> = {}): T {
  const element = document.createElement(tag) as T;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  return element;
}

async function dashboard(mode: AnalyticsStatisticsMode = "whole-layer") {
  const source = zoneSource();
  const chart = append<HonuaChartElement>("honua-chart", { id: "zones", exploration: "view", "filter-field": "zone" });
  chart.statisticSource = {
    widgets: source.widgets,
    figure: { kind: "grouped-count", field: "zone" },
    figureId: "byZone",
    mode,
    kind: "pie",
  };
  const indicator = append<HonuaIndicatorElement>("honua-indicator", { exploration: "view" });
  indicator.statisticSource = { widgets: source.widgets, figure: { kind: "count" }, figureId: "parcels", mode };
  const slider = append<HTMLElement>("honua-time-slider", { id: "time", exploration: "view", "time-field": "opened" });
  const exploration = append<HonuaExplorationElement>("honua-exploration", { id: "view", sources: "parcels" });
  await flush();
  source.releaseAll();
  await flush();
  return { ...source, chart, indicator, slider, exploration };
}

function shownZones(chart: HonuaChartElement) {
  return chart.chartModel?.data?.map((datum) => [datum.label, datum.value]);
}

function setZone(exploration: HonuaExplorationElement, zone: string): void {
  exploration.context.dispatch({
    kind: "set-filter",
    id: "zone",
    clause: { field: "zone", operator: "=", value: zone },
  });
}

beforeEach(() => {
  defineHonuaWebComponents();
  document.body.replaceChildren();
});

afterEach(() => document.body.replaceChildren());

it("<honua-chart> self-query: draws its own figure and shares one batch with the indicator", async () => {
  const { chart, indicator, calls } = await dashboard();
  expect(calls).toHaveLength(2);
  expect(chart.chartModel).toMatchObject({ id: "zones", kind: "pie", status: "ready" });
  expect(shownZones(chart)).toEqual([
    ["R1", 2],
    ["C2", 1],
  ]);
  expect(indicator.state).toBe("ready");
});

it("<honua-chart> self-query: re-queries when a shared filter changes", async () => {
  const { chart, exploration, calls, releaseAll } = await dashboard();
  setZone(exploration, "C2");
  await flush();
  expect(calls).toHaveLength(4);
  releaseAll();
  await flush();
  expect(shownZones(chart)).toEqual([["C2", 1]]);
});

it("<honua-chart> self-query: re-queries when the time window changes", async () => {
  const { slider, calls } = await dashboard();
  const window = { start: Date.UTC(2026, 0, 1), end: Date.UTC(2026, 1, 1) };
  slider.dispatchEvent(new CustomEvent("honua-time-change", { detail: { window, playing: false } }));
  await flush();
  expect(calls).toHaveLength(4);
  expect(calls.slice(2).every((call) => JSON.stringify(call.query.filter ?? call.query.where).includes("opened"))).toBe(
    true,
  );
});

it("<honua-chart> self-query: in-view mode re-queries once the in-view extent settles", async () => {
  const { exploration, calls } = await dashboard("in-view");
  const extent = { xmin: -158, ymin: 21, xmax: -157, ymax: 22, spatialReference: { wkid: 4326 } };
  exploration.context.dispatch({ kind: "set-extent", extent });
  await flush();
  expect(calls).toHaveLength(2);
  await afterDebounce();
  expect(calls).toHaveLength(4);
  expect(calls.slice(2).every((call) => call.query.spatialFilter?.geometry.xmin === -158)).toBe(true);
});

it("<honua-chart> self-query: its own selection filters the other panels but not itself", async () => {
  const { chart, exploration, calls, releaseAll } = await dashboard();
  chart.shadowRoot?.querySelector<HTMLButtonElement>('[data-chart-mark="0"]')?.click();
  await flush();
  const filterId = panelSelectionFilterId({ figureId: "byZone" });
  expect(exploration.context.state.filters[filterId]).toEqual({ field: "zone", operator: "=", value: "R1" });
  expect(calls).toHaveLength(4);
  const latest = calls.slice(2).map((call) => call.query);
  const count = latest.find((query) => !query.aggregation?.groupBy?.length);
  const grouped = latest.find((query) => query.aggregation?.groupBy?.includes("zone"));
  expect(count?.where).toContain("R1");
  expect(grouped).toBeDefined();
  expect(grouped?.where ?? "").not.toContain("R1");
  releaseAll();
  await flush();
  expect(shownZones(chart)).toHaveLength(2);
  expect(chart.selection?.category).toBe("R1");
});

it("<honua-chart> self-query: an answer that arrives after a newer one is dropped", async () => {
  const { chart, exploration, calls } = await dashboard();
  setZone(exploration, "R1");
  await flush();
  setZone(exploration, "C2");
  await flush();
  for (const call of calls.slice(4)) call.release();
  await flush();
  for (const call of calls.slice(2, 4)) call.release();
  await flush();
  expect(shownZones(chart)).toEqual([["C2", 1]]);
});

it("<honua-chart> self-query: says in words when its source cannot apply the shared filter", async () => {
  const { chart, indicator, exploration, calls } = await dashboard();
  setZone(exploration, "R1");
  await flush();
  const refusal = new HonuaCapabilityNotSupportedError("filter.spatial.within-distance", "geoservices", "parcels");
  for (const call of calls.slice(2)) call.fail(refusal);
  await flush();
  const sentence =
    "This source cannot apply part of the shared filter (filter.spatial.within-distance), so the figure is not shown.";
  expect(chart.shadowRoot?.querySelector("[role=alert]")?.textContent).toBe(sentence);
  expect(indicator.shadowRoot?.querySelector("[role=alert]")?.textContent).toBe(sentence);
});

it("<honua-chart> self-query: keeps its selection and raw category values when another panel joins the batch", async () => {
  const { chart, exploration, widgets, releaseAll } = await dashboard();
  expect(chart.chartModel?.data?.map((datum) => datum.key)).toEqual(["R1", "C2"]);
  chart.shadowRoot?.querySelector<HTMLButtonElement>('[data-chart-mark="0"]')?.click();
  await flush();
  const late = append<HonuaIndicatorElement>("honua-indicator", { exploration: "view" });
  late.statisticSource = { widgets, figure: { kind: "sum", field: "parcels" }, figureId: "late" };
  late.setAttribute("exploration", "view");
  await flush();
  releaseAll();
  await flush();
  expect(chart.selection?.category).toBe("R1");
  expect(exploration.context.state.filters[panelSelectionFilterId({ figureId: "byZone" })]).toBeDefined();
});
