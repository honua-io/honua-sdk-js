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

const ARROW_WITHOUT_BRACES = `
const chart = document.querySelector("honua-chart");
const table = document.querySelector("honua-feature-table");
chart.addEventListener("honua-chart-select", () => table.refresh());
`;

const OUT_OF_SCOPE = `
const button = document.querySelector("button");
const chart = document.querySelector("honua-chart");
button.addEventListener("click", () => { chart.chartModel = undefined; });
window.addEventListener("honua-chart-select", () => { chart.clearSelection(); });
`;

const ALIAS = `
const chart = document.querySelector("honua-chart");
const table = document.querySelector("honua-feature-table");
const parcels = table;
chart.addEventListener("honua-chart-select", () => {
  parcels.refresh();
});
`;

const HELPERS = `
const chart = document.querySelector("honua-chart");
const map = document.querySelector("honua-map");
const table = document.querySelector("honua-feature-table");
function refreshTable() { table.refresh(); }
const focusOn = (view, value) => { view.selectedFeature = value; };
const zoomMap = function () { map.zoomTo(); };
chart.addEventListener("honua-chart-select", (event) => {
  refreshTable();
  focusOn(map, event.detail);
});
chart.addEventListener("honua-chart-change", zoomMap);
`;

const LOOKALIKES = `
const chart = document.querySelector("honua-chart");
const table = document.querySelector("honua-feature-table");
const sameChart = chart;
function describeTable(view) { return view.getAttribute("id"); }
function label(table) { table.textContent = "x"; }
chart.addEventListener("honua-chart-select", () => {
  sameChart.clearSelection();
  describeTable(table);
  label(document.body);
});
`;

const TYPED_AND_BARE_HELPERS = `
const chart = document.querySelector("honua-chart");
const map = document.querySelector("honua-map");
const table = document.querySelector("honua-feature-table");
function refresh(view: Table): void { view.refresh(); }
const zoom = view => view.zoomTo();
const onChange = () => { table.refresh(); };
chart.addEventListener("honua-chart-select", () => {
  refresh(table);
  zoom(map);
});
chart.addEventListener("honua-chart-change", onChange, { passive: true });
`;

const ARGUMENTS_THAT_ARE_NOT_CONTROLS = `
const chart = document.querySelector("honua-chart");
const table = document.querySelector("honua-feature-table");
function update(view) { view.refresh(); }
chart.addEventListener("honua-chart-select", () => {
  update(other.table);
  update("table");
});
`;

const ASYNC_HELPERS_AND_BRACKET_STRINGS = `
const chart = document.querySelector("honua-chart");
const table = document.querySelector("honua-feature-table");
const refresh = async () => { console.log("}"); table.refresh(); };
const reload = async function () { table.reload(); };
chart.addEventListener("honua-chart-select", () => { console.log("{"); reload(); });
chart.addEventListener("honua-chart-change", refresh);
table.clear();
`;

const COMMENTS = `
const chart = document.querySelector("honua-chart");
const table = document.querySelector("honua-feature-table");
// don't refresh the table from the chart here
/* the map isn't bound yet */
chart.addEventListener("honua-chart-select", () => {
  // table.refresh();
  table.clear();
});
`;

const CHAINED_ON_THE_NEXT_LINE = `
const chart = document.querySelector("honua-chart");
const table = document.querySelector("honua-feature-table");
const rows = table
  .getRows();
const view = table
chart.addEventListener("honua-chart-select", () => {
  rows.push(1);
  view.refresh();
});
`;

const CHART_SELECT = { event: "honua-chart-select", source: "chart" } as const;

describe("findImperativeCrossControlUpdates", () => {
  it("reports each write a control's handler makes to another control", () => {
    expect(findImperativeCrossControlUpdates(GLUE)).toEqual([
      { line: 6, ...CHART_SELECT, target: "table", control: "#parcels-table", member: "filter" },
      { line: 7, ...CHART_SELECT, target: "map", control: "honua-map", member: "controller" },
    ]);
  });

  it("reports a write from an arrow handler without braces", () => {
    expect(findImperativeCrossControlUpdates(ARROW_WITHOUT_BRACES)).toEqual([
      { line: 4, ...CHART_SELECT, target: "table", control: "honua-feature-table", member: "refresh" },
    ]);
  });

  it("reports nothing for an app wired by context binding and reads only", () => {
    expect(findImperativeCrossControlUpdates(DECLARATIVE)).toEqual([]);
  });

  it("ignores handlers on non-Honua events and on elements it cannot see", () => {
    expect(findImperativeCrossControlUpdates(OUT_OF_SCOPE)).toEqual([]);
  });

  it("scans adversarial input in linear time", () => {
    const started = Date.now();
    findImperativeCrossControlUpdates(`let\t$=$.createElement${"\t".repeat(50_000)}`);
    findImperativeCrossControlUpdates("$".repeat(50_000));
    findImperativeCrossControlUpdates(`${"(".repeat(25_000)}${"a.b(".repeat(5_000)}`);
    findImperativeCrossControlUpdates("const f = () => a.b\n".repeat(10_000));
    findImperativeCrossControlUpdates(`${"x ".repeat(100_000)}`);
    const busyHelper = `function h() { ${"a.b(); ".repeat(3_000)} }\n`;
    findImperativeCrossControlUpdates(
      `${busyHelper}c.addEventListener("honua-x", () => { ${"h(); ".repeat(3_000)} });`,
    );
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe("findImperativeCrossControlUpdates through aliases and helpers", () => {
  it("follows a control through an alias and names the file", () => {
    expect(findImperativeCrossControlUpdates(ALIAS, { file: "src/dashboard.ts" })).toEqual([
      {
        file: "src/dashboard.ts",
        line: 6,
        ...CHART_SELECT,
        target: "parcels",
        control: "honua-feature-table",
        member: "refresh",
      },
    ]);
  });

  it("follows one level of helper, named directly, by argument or as the handler", () => {
    const found = findImperativeCrossControlUpdates(HELPERS).map(({ line, target, control, member, via }) => ({
      line,
      target,
      control,
      member,
      via,
    }));
    expect(found).toEqual([
      { line: 9, target: "table", control: "honua-feature-table", member: "refresh", via: "refreshTable" },
      { line: 10, target: "view", control: "honua-map", member: "selectedFeature", via: "focusOn" },
      { line: 12, target: "map", control: "honua-map", member: "zoomTo", via: "zoomMap" },
    ]);
  });
});

describe("findImperativeCrossControlUpdates helper forms and look-alikes", () => {
  it("follows typed, bare-parameter and option-taking helper forms", () => {
    const found = findImperativeCrossControlUpdates(TYPED_AND_BARE_HELPERS).map(({ line, member, via }) => ({
      line,
      member,
      via,
    }));
    expect(found).toEqual([
      { line: 9, member: "refresh", via: "refresh" },
      { line: 10, member: "zoomTo", via: "zoom" },
      { line: 12, member: "refresh", via: "onChange" },
    ]);
  });

  it("follows async helpers and ignores brackets inside strings", () => {
    const found = findImperativeCrossControlUpdates(ASYNC_HELPERS_AND_BRACKET_STRINGS).map(({ line, member }) => ({
      line,
      member,
    }));
    expect(found).toEqual([
      { line: 6, member: "reload" },
      { line: 7, member: "refresh" },
    ]);
  });
});

describe("findImperativeCrossControlUpdates source layout", () => {
  it("treats a value chained on the next line as a result, not an alias", () => {
    expect(
      findImperativeCrossControlUpdates(CHAINED_ON_THE_NEXT_LINE).map(({ target, member }) => ({ target, member })),
    ).toEqual([{ target: "view", member: "refresh" }]);
  });

  it("skips comments, including apostrophes and commented-out writes", () => {
    expect(findImperativeCrossControlUpdates(COMMENTS).map(({ line, member }) => ({ line, member }))).toEqual([
      { line: 8, member: "clear" },
    ]);
  });

  it("binds a helper parameter only to an argument that is a control variable on its own", () => {
    expect(findImperativeCrossControlUpdates(ARGUMENTS_THAT_ARE_NOT_CONTROLS)).toEqual([]);
  });

  it("does not report a control updating itself through an alias, or a helper that only reads", () => {
    expect(findImperativeCrossControlUpdates(LOOKALIKES)).toEqual([]);
  });
});
