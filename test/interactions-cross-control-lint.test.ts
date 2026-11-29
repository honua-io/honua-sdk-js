import { describe, expect, it } from "vitest";

import { findImperativeCrossControlUpdates } from "../src/interactions/index.js";

const GLUE = `
const chart = document.querySelector("honua-chart");
const table = document.getElementById("parcels-table");
const map = document.querySelector("honua-map");
chart.addEventListener("honua-chart-select", (event) => {
  table.filter = { field: "zone", value: event.detail.category };
  map.controller.setFilter({ expression: "zone = 'R1'" });
  console.log(chart.getAttribute("id"));
});
`;

const DECLARATIVE = `
const chart = document.querySelector("honua-chart");
const exploration = document.querySelector("honua-exploration");
chart.addEventListener("honua-chart-select", (event) => {
  console.log(event.detail.category, exploration.getAttribute("id"));
});
`;

describe("findImperativeCrossControlUpdates", () => {
  it("reports each write a control's handler makes to another control", () => {
    expect(findImperativeCrossControlUpdates(GLUE)).toEqual([
      { line: 6, event: "honua-chart-select", source: "chart", target: "table", member: "filter" },
      { line: 7, event: "honua-chart-select", source: "chart", target: "map", member: "controller" },
    ]);
  });

  it("reports a write from an arrow handler without braces", () => {
    const source = `
const chart = document.querySelector("honua-chart");
const table = document.querySelector("honua-feature-table");
chart.addEventListener("honua-chart-select", () => table.refresh());
`;
    expect(findImperativeCrossControlUpdates(source)).toEqual([
      { line: 4, event: "honua-chart-select", source: "chart", target: "table", member: "refresh" },
    ]);
  });

  it("reports nothing for an app wired by context binding and reads only", () => {
    expect(findImperativeCrossControlUpdates(DECLARATIVE)).toEqual([]);
  });

  it("ignores handlers on non-Honua events and on elements it cannot see", () => {
    const source = `
const button = document.querySelector("button");
const chart = document.querySelector("honua-chart");
button.addEventListener("click", () => { chart.chartModel = undefined; });
window.addEventListener("honua-chart-select", () => { chart.clearSelection(); });
`;
    expect(findImperativeCrossControlUpdates(source)).toEqual([]);
  });

  it("scans adversarial input in linear time", () => {
    const started = Date.now();
    findImperativeCrossControlUpdates(`let\t$=$.createElement${"\t".repeat(50_000)}`);
    findImperativeCrossControlUpdates("$".repeat(50_000));
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
