// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  HONUA_CHART_SELECT_EVENT,
  type HonuaChartElement,
  type HonuaChartModel,
  type HonuaChartSelectDetail,
  type HonuaExplorationElement,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";

const ZONES: HonuaChartModel = {
  id: "zones",
  title: "Parcels by zone",
  kind: "bar",
  status: "ready",
  data: [
    { label: "Residential", key: "R1", value: 120 },
    { label: "Commercial", key: "C2", value: 45, series: "2026" },
  ],
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mountChart(model: HonuaChartModel = ZONES, attributes: Record<string, string> = {}) {
  const chart = document.createElement("honua-chart") as HonuaChartElement;
  for (const [name, value] of Object.entries(attributes)) chart.setAttribute(name, value);
  chart.chartModel = model;
  document.body.append(chart);
  const events: HonuaChartSelectDetail[] = [];
  chart.addEventListener(HONUA_CHART_SELECT_EVENT, (event) => events.push(event.detail));
  return { chart, events };
}

function mark(chart: HonuaChartElement, index: number): HTMLButtonElement {
  const button = chart.shadowRoot?.querySelector<HTMLButtonElement>(`[data-chart-mark="${index}"]`);
  if (!button) throw new Error(`no mark ${index}`);
  return button;
}

function announcement(chart: HonuaChartElement): string | null | undefined {
  return chart.shadowRoot?.querySelector("[data-chart-announcement]")?.textContent;
}

beforeEach(() => {
  defineHonuaWebComponents();
  document.body.replaceChildren();
});

afterEach(() => vi.restoreAllMocks());

it("<honua-chart> selection: emits the category, value and series when a mark is clicked", () => {
  const { chart, events } = mountChart();
  mark(chart, 1).click();
  expect(events).toEqual([
    {
      selected: true,
      chartId: "zones",
      kind: "bar",
      index: 1,
      category: "C2",
      label: "Commercial",
      value: 45,
      series: "2026",
    },
  ]);
  expect(chart.selection?.category).toBe("C2");
});

it("<honua-chart> selection: shows the selected mark with state and text, not colour alone, and announces it", () => {
  const { chart } = mountChart();
  mark(chart, 0).click();
  expect(mark(chart, 0).getAttribute("aria-pressed")).toBe("true");
  expect(mark(chart, 1).getAttribute("aria-pressed")).toBe("false");
  expect(mark(chart, 0).querySelector(".mark-selected")?.hasAttribute("hidden")).toBe(false);
  expect(mark(chart, 1).querySelector(".mark-selected")?.hasAttribute("hidden")).toBe(true);
  const live = chart.shadowRoot?.querySelector("[data-chart-announcement]");
  expect(live?.getAttribute("role")).toBe("status");
  expect(live?.getAttribute("aria-live")).toBe("polite");
  expect(announcement(chart)).toBe("Residential selected, 120.");
});

it("<honua-chart> selection: clears and emits the cleared state when the selected mark is activated again", () => {
  const { chart, events } = mountChart();
  mark(chart, 0).click();
  mark(chart, 0).click();
  expect(events.map((event) => event.selected)).toEqual([true, false]);
  expect(events[1]).toEqual({ selected: false, chartId: "zones" });
  expect(chart.selection).toBeUndefined();
  expect(announcement(chart)).toBe("Selection cleared.");
});

it("<honua-chart> selection: clears on Escape from the keyboard and leaves other keys alone", () => {
  const { chart, events } = mountChart();
  mark(chart, 1).click();
  mark(chart, 1).focus();
  const other = new KeyboardEvent("keydown", { key: "a", bubbles: true, composed: true, cancelable: true });
  mark(chart, 1).dispatchEvent(other);
  expect(other.defaultPrevented).toBe(false);
  const escapeKey = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true });
  mark(chart, 1).dispatchEvent(escapeKey);
  expect(escapeKey.defaultPrevented).toBe(true);
  expect(events.at(-1)).toEqual({ selected: false, chartId: "zones" });
  expect(chart.shadowRoot?.activeElement).toBe(mark(chart, 1));
});

it("<honua-chart> selection: reports a histogram bin as the selection's range", () => {
  const { chart, events } = mountChart({
    ...ZONES,
    data: [{ label: "0 to 10", value: 3, bin: { min: 0, max: 10 } }],
  });
  mark(chart, 0).click();
  expect(events[0]).toMatchObject({ category: "0 to 10", bin: { min: 0, max: 10 }, series: "zones" });
});

it("<honua-chart> selection: drops a selection the replaced model no longer contains", () => {
  const { chart, events } = mountChart();
  mark(chart, 1).click();
  chart.chartModel = { ...ZONES, data: [{ label: "Industrial", key: "I1", value: 9 }] };
  expect(events.at(-1)).toEqual({ selected: false, chartId: "zones" });
});

it("<honua-chart> selection: binds one click listener however often it re-renders, and none after disconnect", () => {
  const { chart, events } = mountChart();
  for (let index = 0; index < 5; index += 1) chart.chartModel = { ...ZONES };
  mark(chart, 0).click();
  expect(events).toHaveLength(1);
  const button = mark(chart, 0);
  chart.remove();
  button.click();
  expect(events).toHaveLength(1);
});

it("<honua-chart> selection: filters a bound map layer through the shared exploration context", async () => {
  const setFilter = vi.fn();
  const map = document.createElement("honua-map");
  map.setAttribute("exploration", "parcels-view");
  map.setAttribute("exploration-layers", "parcels-fill");
  Object.defineProperty(map, "map", { value: { setFilter, getLayer: () => ({ source: "parcels" }) } });
  document.body.append(map);
  const { chart } = mountChart(ZONES, { id: "zone-chart", exploration: "parcels-view", "filter-field": "zone" });
  const exploration = document.createElement("honua-exploration") as HonuaExplorationElement;
  exploration.id = "parcels-view";
  document.body.append(exploration);
  await flush();
  setFilter.mockClear();

  mark(chart, 0).click();
  await flush();
  expect(exploration.context.state.filters["zone-chart"]).toEqual({ field: "zone", operator: "=", value: "R1" });
  expect(setFilter).toHaveBeenLastCalledWith("parcels-fill", ["==", ["get", "zone"], "R1"]);

  exploration.context.dispatch({ kind: "clear-filter", id: "zone-chart" });
  await flush();
  expect(chart.selection).toBeUndefined();
  expect(setFilter).toHaveBeenLastCalledWith("parcels-fill", null);
});

it("<honua-chart> selection: keeps a selection across a refresh and reads the refreshed value", () => {
  const { chart, events } = mountChart();
  mark(chart, 0).click();
  chart.chartModel = { ...ZONES, data: [{ label: "Residential", key: "R1", value: 130 }] };
  expect(events).toHaveLength(1);
  expect(chart.selection?.value).toBe(130);
  expect(mark(chart, 0).getAttribute("aria-pressed")).toBe("true");
});

it("<honua-chart> selection: re-emits a kept selection whose bin moved", () => {
  const binned = { ...ZONES, data: [{ label: "Small", key: "small", value: 3, bin: { min: 0, max: 10 } }] };
  const { chart, events } = mountChart(binned);
  mark(chart, 0).click();
  chart.chartModel = { ...binned, data: [{ label: "Small", key: "small", value: 4, bin: { min: 0, max: 12 } }] };
  expect(events.at(-1)).toMatchObject({ selected: true, category: "small", bin: { min: 0, max: 12 } });
});
