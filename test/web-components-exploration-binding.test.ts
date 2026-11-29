// @vitest-environment jsdom

import { readFileSync } from "node:fs";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createHonuaAiMapKit } from "../src/agent-tools/index.js";
import type { Query, Result, Source } from "../src/contract/types.js";
import { createWidgetSource } from "../src/contract/widget-source.js";
import { HONUA_COMPONENT_CATALOG } from "../src/controls/catalog.js";
import { HONUA_EXPLORATION_BINDING_AUDIT } from "../src/controls/exploration-audit.js";
import { type HonuaFilterBuilderElement, defineHonuaFilterBuilder } from "../src/controls/filter-builder-element.js";
import { findImperativeCrossControlUpdates } from "../src/interactions/index.js";
import { explorationInteractionComponents } from "../src/web-components/exploration-interactions.js";
import {
  HONUA_EXPLORATION_CONTROL_ADAPTERS,
  type HonuaChartElement,
  type HonuaExplorationElement,
  type HonuaIndicatorElement,
  type HonuaWebComponentController,
  createHonuaWebComponentController,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";
import { explorationAuditTableLine } from "./helpers/exploration-audit-table.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const CHART_MODEL = {
  id: "zones",
  title: "Parcels by zone",
  kind: "bar" as const,
  status: "ready" as const,
  data: [
    { label: "Residential", key: "R1", value: 120 },
    { label: "Commercial", key: "C2", value: 45 },
  ],
};

function append<T extends HTMLElement>(tag: string, attributes: Record<string, string>): T {
  const element = document.createElement(tag) as T;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  return element;
}

interface Workspace {
  readonly exploration: HonuaExplorationElement;
  readonly controller: HonuaWebComponentController;
  readonly chart: HonuaChartElement;
  readonly builder: HonuaFilterBuilderElement;
  readonly slider: HTMLElement;
  readonly setFilter: ReturnType<typeof vi.fn>;
}

async function workspace(interactions?: unknown): Promise<Workspace> {
  const controller = createHonuaWebComponentController({
    layers: [{ id: "parcels", title: "Parcels", visible: true }],
  });
  const setFilter = vi.fn();
  const map = append<HTMLElement & { controller?: unknown }>("honua-map", {
    id: "map",
    exploration: "view",
    "exploration-layers": "parcels-fill",
  });
  const getLayer = () => ({ source: "parcels", sourceLayer: "lots" });
  Object.defineProperty(map, "map", { value: { setFilter, getLayer } });
  map.controller = controller;
  const table = append<HTMLElement & { controller?: unknown }>("honua-feature-table", { exploration: "view" });
  table.controller = controller;
  const chart = append<HonuaChartElement>("honua-chart", { id: "zones", exploration: "view", "filter-field": "zone" });
  chart.chartModel = CHART_MODEL;
  const builder = append<HonuaFilterBuilderElement>("honua-filter-builder", { id: "builder", exploration: "view" });
  builder.draft = {
    ownerId: "builder",
    sourceId: "parcels",
    fields: [{ name: "acres", type: "number" }],
    rows: [{ field: "acres", operator: "gte", value: "2" }],
  };
  const slider = append<HTMLElement>("honua-time-slider", { id: "time", exploration: "view", "time-field": "opened" });
  const exploration = document.createElement("honua-exploration") as HonuaExplorationElement;
  exploration.id = "view";
  exploration.setAttribute("sources", "parcels");
  if (interactions) exploration.interactions = interactions;
  document.body.append(exploration);
  await flush();
  return { exploration, controller, chart, builder, slider, setFilter };
}

function mark(chart: HonuaChartElement, index: number): HTMLButtonElement {
  return chart.shadowRoot?.querySelector<HTMLButtonElement>(`[data-chart-mark="${index}"]`) as HTMLButtonElement;
}

function timeChange(start: number, end: number): CustomEvent {
  return new CustomEvent("honua-time-change", { detail: { window: { start, end }, playing: false } });
}

let consoleErrors: ReturnType<typeof vi.spyOn>;
let consoleWarnings: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  defineHonuaWebComponents();
  defineHonuaFilterBuilder();
  document.body.replaceChildren();
  consoleErrors = vi.spyOn(console, "error");
  consoleWarnings = vi.spyOn(console, "warn");
});

afterEach(() => {
  expect(consoleErrors).not.toHaveBeenCalled();
  expect(consoleWarnings).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

it("<honua-exploration> attribute binding: binds every control that names it, and no other", async () => {
  const { exploration } = await workspace();
  append("honua-chart", { exploration: "elsewhere" });
  await flush();
  expect(exploration.boundControls.map((element) => element.localName)).toEqual([
    "honua-map",
    "honua-feature-table",
    "honua-chart",
    "honua-filter-builder",
    "honua-time-slider",
  ]);
});

it("<honua-exploration> attribute binding: keeps the map controller's selection and viewport in step with the context", async () => {
  const { exploration, controller } = await workspace();
  controller.selectFeature({ sourceId: "parcels", featureId: 7 });
  controller.setViewport({ bbox: [1, 2, 3, 4] });
  await flush();
  expect(exploration.context.state.selection).toEqual([{ sourceId: "parcels", id: 7 }]);
  expect(exploration.context.state.extent).toEqual({ xmin: 1, ymin: 2, xmax: 3, ymax: 4 });

  exploration.context.dispatch({ kind: "select", ids: [{ sourceId: "parcels", id: 9 }], replace: true });
  await flush();
  expect(controller.getState().selection).toMatchObject({ sourceId: "parcels", featureId: 9 });
});

it("<honua-exploration> attribute binding: publishes the filter builder's clauses and resets it when another view clears them", async () => {
  const { exploration, builder } = await workspace();
  await builder.apply();
  await flush();
  expect(exploration.context.state.filters["filter-builder:builder:0"]).toEqual({
    field: "acres",
    operator: ">=",
    value: 2,
    appliesTo: ["parcels"],
  });
  exploration.context.dispatch({ kind: "clear-filter", id: "filter-builder:builder:0" });
  await flush();
  expect(builder.draft?.rows).toEqual([]);
});

it("<honua-exploration> attribute binding: publishes the time window as a between filter on the time field", async () => {
  const { exploration, slider, setFilter } = await workspace();
  slider.dispatchEvent(timeChange(Date.UTC(2026, 5, 1), Date.UTC(2026, 5, 2)));
  await flush();
  const window = ["2026-06-01T00:00:00.000Z", "2026-06-02T00:00:00.000Z"];
  expect(exploration.context.state.filters.time).toEqual({ field: "opened", operator: "between", value: window });
  expect(setFilter).toHaveBeenLastCalledWith("parcels-fill", [
    "all",
    [">=", ["get", "opened"], window[0]],
    ["<=", ["get", "opened"], window[1]],
  ]);
});

it("<honua-exploration> attribute binding: moves the time slider to a window another view writes", async () => {
  const { exploration, slider } = await workspace();
  const scrub = vi.fn((time: number) => queueMicrotask(() => slider.dispatchEvent(timeChange(time, time + 1))));
  Object.defineProperty(slider, "playback", { value: { scrub } });
  const window = ["2026-07-01T00:00:00.000Z", "2026-07-03T00:00:00.000Z"];
  const clause = { field: "opened", operator: "between" as const, value: window, appliesTo: ["parcels"] };
  exploration.context.dispatch({ kind: "set-filter", id: "time", clause });
  await flush();
  const start = Date.parse(window[0] as string);
  expect(scrub).toHaveBeenCalledWith(start);
  expect(exploration.context.state.filters.time).toEqual({
    field: "opened",
    operator: "between",
    value: [new Date(start).toISOString(), new Date(start + 1).toISOString()],
    appliesTo: ["parcels"],
  });
});

it("<honua-exploration> attribute binding: lets two elements share one context", async () => {
  const { exploration } = await workspace();
  const second = document.createElement("honua-exploration") as HonuaExplorationElement;
  second.id = "second";
  second.context = exploration.context;
  append("honua-legend", { exploration: "second" });
  append("honua-legend", { exploration: "view" });
  document.body.append(second);
  await flush();
  expect(second.boundControls).toHaveLength(1);
  expect(exploration.boundControls.filter((element) => element.localName === "honua-legend")).toHaveLength(1);
});

it("<honua-exploration> attribute binding: binds every unnamed control of one kind and a map joining a populated context", async () => {
  const { exploration } = await workspace();
  exploration.context.dispatch({ kind: "select", ids: [{ sourceId: "parcels", id: 5 }], replace: true });
  await flush();
  const late = createHonuaWebComponentController({});
  for (let index = 0; index < 2; index += 1) {
    append<HTMLElement & { controller?: unknown }>("honua-legend", { exploration: "view" }).controller = late;
  }
  await flush();
  expect(exploration.boundControls.filter((element) => element.localName === "honua-legend")).toHaveLength(2);
  expect(late.getState().selection).toMatchObject({ sourceId: "parcels", featureId: 5 });
});

it("<honua-exploration> attribute binding: binds a control added later and releases one that is removed", async () => {
  const { exploration } = await workspace();
  const nearby = append<HTMLElement>("honua-nearby", { exploration: "view" });
  await flush();
  nearby.dispatchEvent(
    new CustomEvent("honua-nearby-select", { detail: { result: { layerId: "schools", featureId: 4, title: "A" } } }),
  );
  await flush();
  expect(exploration.context.state.selection).toEqual([{ sourceId: "schools", id: 4 }]);
  nearby.remove();
  await flush();
  expect(exploration.boundControls).not.toContain(nearby);
});

function countingSource(queries: Query[]): Source {
  const capabilities = new Set(["query", "queryAggregate"]);
  return {
    descriptor: { id: "parcels", protocol: "geoservices", locator: { url: "https://example.test/0" }, capabilities },
    capabilities,
    async queryAggregate(query: Query): Promise<Result> {
      queries.push(query);
      return { features: [], exceededTransferLimit: false, aggregateRows: [{ widget_count: 10 - queries.length }] };
    },
    supports: (capability: string) => capabilities.has(capability),
    protocol: () => undefined,
  } as unknown as Source;
}

it("<honua-exploration> attribute binding: watches the indicator's statistic against the shared filters", async () => {
  const { exploration } = await workspace();
  const queries: Query[] = [];
  const indicator = document.createElement("honua-indicator") as HonuaIndicatorElement;
  indicator.statisticSource = {
    widgets: createWidgetSource(countingSource(queries)),
    statistic: { kind: "aggregate" },
    artifactId: "parcel-count",
  };
  indicator.setAttribute("exploration", "view");
  document.body.append(indicator);
  await flush();
  expect(indicator.state).toBe("ready");
  exploration.context.dispatch({
    kind: "set-filter",
    id: "zone",
    clause: { field: "zone", operator: "=", value: "R1" },
  });
  await flush();
  expect(queries.length).toBeGreaterThan(1);
  expect(JSON.stringify(queries.at(-1))).toContain("R1");
  indicator.remove();
  await flush();
  expect(indicator.statistic).toBeUndefined();
});

it("<honua-exploration> attribute binding: turns a polygon sketch into the shared spatial filter", async () => {
  const { exploration } = await workspace();
  const sketch = append<HTMLElement>("honua-sketch-control", { exploration: "view" });
  await flush();
  const ring = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 0],
  ];
  const result = { mode: "polygon", geometry: { type: "Polygon", coordinates: [ring] } };
  sketch.dispatchEvent(
    new CustomEvent("honua-sketch-change", { detail: { mode: "polygon", status: "ready", result } }),
  );
  await flush();
  expect(exploration.context.state.spatialFilter).toMatchObject({
    geometryType: "esriGeometryPolygon",
    spatialRel: "esriSpatialRelIntersects",
  });
});

const BLOCK = [
  {
    id: "zone-filters-parcels",
    on: { ref: "widget:zones", event: "selection" },
    do: { ref: "layer:parcels-fill", verb: "setFilter", args: { field: "zone_code", value: "$event.category" } },
  },
  {
    id: "time-filters-parcels",
    on: { ref: "control:time", event: "change" },
    do: {
      ref: "layer:parcels-fill",
      verb: "setFilter",
      args: { field: "opened", operator: ">=", value: "$event.start" },
    },
  },
];

it("<honua-exploration> interactions block: compiles against the bound controls and runs on a chart selection", async () => {
  const { exploration, chart } = await workspace(BLOCK);
  expect(exploration.compiledInteractions?.ok).toBe(true);
  mark(chart, 1).click();
  await flush();
  expect(exploration.context.state.filters["parcels-fill"]).toEqual({
    field: "zone_code",
    operator: "=",
    value: "C2",
    appliesTo: ["parcels"],
  });
  mark(chart, 1).click();
  await flush();
  expect(exploration.context.state.filters["parcels-fill"]).toBeUndefined();
});

it("<honua-exploration> interactions block: names layers by their style source and admits only real event sources", async () => {
  const { exploration } = await workspace();
  const view = exploration.context.connectView({ id: "probe", role: "custom" });
  const components = explorationInteractionComponents(exploration.boundControls, view);
  expect(components.layers?.["parcels-fill"]).toMatchObject({ sourceId: "parcels", sourceLayer: "lots" });
  expect(Object.keys(components.widgets ?? {})).toEqual(["zones"]);
  expect(Object.keys(components.controls ?? {})).toEqual(["builder", "time"]);
});

it("<honua-exploration> interactions block: reads the block from a JSON script child", async () => {
  const script = document.createElement("script");
  script.type = "application/json";
  script.textContent = JSON.stringify(BLOCK);
  const exploration = document.createElement("honua-exploration") as HonuaExplorationElement;
  exploration.id = "view";
  exploration.append(script);
  append<HonuaChartElement>("honua-chart", { id: "zones", exploration: "view" }).chartModel = CHART_MODEL;
  append("honua-time-slider", { id: "time", exploration: "view" }).dispatchEvent(timeChange(0, 1));
  append<HTMLElement>("honua-map", { exploration: "view", "exploration-layers": "parcels-fill" });
  document.body.append(exploration);
  await flush();
  expect(exploration.compiledInteractions?.bindings.map((binding) => binding.pair)).toEqual([
    "selection -> setFilter",
    "change -> setFilter",
  ]);
});

it("agent tools on the same context: lets an agent filter and select the state the controls follow", async () => {
  const { exploration, chart, controller, setFilter } = await workspace();
  mark(chart, 0).click();
  await flush();
  const kit = createHonuaAiMapKit({
    controller: { context: exploration.context },
    policy: { actor: "agent", allowActions: true },
  });
  await kit.execute({ name: "setFilter", args: { id: "zones" } });
  await kit.execute({ name: "selectFeature", args: { sourceId: "parcels", id: 3 } });
  await kit.execute({ name: "setViewport", args: { bbox: [5, 6, 7, 8] } });
  await flush();
  expect(chart.selection).toBeUndefined();
  expect(setFilter).toHaveBeenLastCalledWith("parcels-fill", null);
  expect(controller.getState().selection).toMatchObject({ sourceId: "parcels", featureId: 3 });
  expect(controller.getState().viewport.bbox).toEqual([5, 6, 7, 8]);
});

it("binding audit: has one row per catalog entry and an adapter for every row that claims binding", () => {
  expect(HONUA_EXPLORATION_BINDING_AUDIT.map((row) => row.id).sort()).toEqual(
    HONUA_COMPONENT_CATALOG.map((entry) => entry.id).sort(),
  );
  for (const row of HONUA_EXPLORATION_BINDING_AUDIT) {
    const tag = HONUA_COMPONENT_CATALOG.find((entry) => entry.id === row.id)?.tag ?? "";
    const canonical = HONUA_COMPONENT_CATALOG.find((entry) => entry.id === row.id)?.canonical;
    expect(HONUA_EXPLORATION_CONTROL_ADAPTERS.has(tag) && canonical === true, row.id).toBe(row.attributeBinding);
  }
});

const GUIDE = readFileSync("docs/exploration-binding.md", "utf8");

function documentedExample(): { readonly markup: string; readonly script: string } {
  const block = GUIDE.split("## Example: a dashboard with no glue code")[1]?.split("```html")[1]?.split("```")[0] ?? "";
  const [markup = "", script = ""] = block.split('<script type="module">');
  return { markup, script: script.replace("</script>", "") };
}

it("documented example app: binds every control and compiles its interactions block", async () => {
  document.body.innerHTML = documentedExample().markup;
  const exploration = document.querySelector("honua-exploration") as HonuaExplorationElement;
  await flush();
  expect(exploration.boundControls.map((element) => element.id)).toEqual([
    "map",
    "parcel-table",
    "zone-chart",
    "parcel-filters",
    "permit-time",
  ]);
  expect(exploration.compiledInteractions?.issues).toEqual([]);
  expect(exploration.compiledInteractions?.bindings.map((binding) => binding.pair)).toEqual(["selection -> setFilter"]);
  expect(exploration.compiledInteractions?.unsupported.map((entry) => entry.interactionId)).toEqual([
    "parcel-click-selects",
  ]);
});

it("documented example app: has no handler that updates another control", () => {
  expect(documentedExample().script).toContain("chartModel");
  expect(findImperativeCrossControlUpdates(documentedExample().script)).toEqual([]);
});

it("documented example app: carries the audit table the metadata holds", () => {
  for (const row of HONUA_EXPLORATION_BINDING_AUDIT) expect(GUIDE).toContain(explorationAuditTableLine(row));
});
