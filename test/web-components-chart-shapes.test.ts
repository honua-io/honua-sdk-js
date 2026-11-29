// @vitest-environment jsdom

import { beforeEach, expect, it } from "vitest";

import {
  HONUA_CHART_SELECT_EVENT,
  type HonuaChartElement,
  type HonuaChartModel,
  type HonuaChartSelectDetail,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";

const TRIPS: HonuaChartModel = {
  id: "trips",
  title: "Trips by mode",
  kind: "pie",
  status: "ready",
  data: [
    { label: "Bus", value: 3 },
    { label: "Rail", value: 1 },
  ],
};

function mountChart(kind: HonuaChartModel["kind"]) {
  const chart = document.createElement("honua-chart") as HonuaChartElement;
  chart.chartModel = { ...TRIPS, kind };
  document.body.append(chart);
  const events: HonuaChartSelectDetail[] = [];
  chart.addEventListener(HONUA_CHART_SELECT_EVENT, (event) => events.push(event.detail));
  return { chart, events };
}

function shapes(chart: HonuaChartElement, selector: string): Element[] {
  return [...(chart.shadowRoot?.querySelectorAll(selector) ?? [])];
}

function pressEscape(chart: HonuaChartElement): void {
  const key = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true, cancelable: true });
  chart.shadowRoot?.querySelector('[data-chart-mark="0"]')?.dispatchEvent(key);
}

beforeEach(() => {
  defineHonuaWebComponents();
  document.body.replaceChildren();
});

it("<honua-chart> line: draws one line through a point per mark, beside the same mark buttons", () => {
  const { chart } = mountChart("line");
  const svg = chart.shadowRoot?.querySelector("svg.chart-plot");
  expect(svg?.getAttribute("aria-hidden")).toBe("true");
  expect(shapes(chart, "polyline.line-path")[0]?.getAttribute("points")).toBe("3,3 97,25.667");
  expect(shapes(chart, "circle.point").map((point) => point.getAttribute("data-chart-shape"))).toEqual(["0", "1"]);
  expect(shapes(chart, "[data-chart-mark]").map((mark) => mark.getAttribute("aria-pressed"))).toEqual([
    "false",
    "false",
  ]);
  expect(shapes(chart, ".bar")).toEqual([]);
});

it("<honua-chart> pie: draws a slice per mark sized by its share, clockwise from the top", () => {
  const { chart } = mountChart("pie");
  const slices = shapes(chart, "path.slice").map((slice) => slice.getAttribute("d"));
  expect(slices).toEqual(["M 0 0 L 0 -1 A 1 1 0 1 1 -1 0 Z", "M 0 0 L -1 0 A 1 1 0 0 1 0 -1 Z"]);
  expect(shapes(chart, "[data-chart-mark] .swatch")).toHaveLength(2);
});

it.each(["line", "pie"] as const)(
  "<honua-chart> %s: a clicked shape selects like its mark, and Escape clears",
  (kind) => {
    const { chart, events } = mountChart(kind);
    shapes(chart, '[data-chart-shape="1"]')[0]?.dispatchEvent(
      new MouseEvent("click", { bubbles: true, composed: true }),
    );
    expect(events).toEqual([
      { selected: true, chartId: "trips", kind, index: 1, category: "Rail", label: "Rail", value: 1, series: "trips" },
    ]);
    expect(shapes(chart, '[data-chart-mark="1"]')[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(
      shapes(chart, "[data-chart-shape][data-selected]").map((shape) => shape.getAttribute("data-chart-shape")),
    ).toEqual(["1"]);
    pressEscape(chart);
    expect(events.at(-1)).toEqual({ selected: false, chartId: "trips" });
    expect(shapes(chart, "[data-chart-shape][data-selected]")).toEqual([]);
  },
);

it("<honua-chart> pie: gives each slice its own series colour unless the datum names one", () => {
  const chart = document.createElement("honua-chart") as HonuaChartElement;
  chart.chartModel = { ...TRIPS, data: [...(TRIPS.data ?? []), { label: "Ferry", value: 1, color: "#123456" }] };
  document.body.append(chart);
  const styles = chart.shadowRoot?.querySelector("style")?.textContent ?? "";
  expect(styles).toContain(".bar-0 { --bar: 100%; --bar-color: var(--honua-chart-series-1, #0072b2); }");
  expect(styles).toContain("--bar-color: var(--honua-chart-series-2, #e69f00)");
  expect(styles).toContain("--bar-color: #123456");
});

it("<honua-chart> pie: keeps a visible wedge for a tiny share", () => {
  const chart = document.createElement("honua-chart") as HonuaChartElement;
  chart.chartModel = {
    ...TRIPS,
    data: [
      { label: "Bus", value: 99_999 },
      { label: "Ferry", value: 1 },
    ],
  };
  document.body.append(chart);
  const [, ferry] = shapes(chart, "path.slice").map((slice) => slice.getAttribute("d"));
  expect(ferry).toMatch(/^M 0 0 L /);
  expect(ferry).not.toBe("M 0 0 L 0 -1 A 1 1 0 0 1 0 -1 Z");
});
