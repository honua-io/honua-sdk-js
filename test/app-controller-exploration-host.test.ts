// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";

import { createExplorationHostController, createHonuaWorkbench } from "../src/app-controller/index.js";
import {
  type HonuaChartElement,
  type HonuaExplorationElement,
  createHonuaWebComponentController,
  defineHonuaWebComponents,
} from "../src/web-components/index.js";
import { createRecordingAdapter } from "./helpers/workbench-adapter.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function append<T extends HTMLElement>(tag: string, attributes: Record<string, string>): T {
  const element = document.createElement(tag) as T;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  document.body.append(element);
  return element;
}

async function markupWorkspace() {
  const mapController = createHonuaWebComponentController({
    layers: [{ id: "parcels", title: "Parcels", visible: true }],
  });
  const map = append<HTMLElement & { controller?: unknown }>("honua-map", { id: "map", exploration: "view" });
  map.controller = mapController;
  const chart = append<HonuaChartElement>("honua-chart", { id: "zones", exploration: "view", "filter-field": "zone" });
  chart.chartModel = {
    id: "zones",
    title: "Parcels by zone",
    kind: "bar",
    status: "ready",
    data: [{ label: "Residential", key: "R1", value: 120 }],
  };
  const exploration = append<HonuaExplorationElement>("honua-exploration", { id: "view", sources: "parcels" });
  await flush();
  const controller = createExplorationHostController(exploration, { adapter: createRecordingAdapter() });
  const workbench = createHonuaWorkbench({ controller });
  return { exploration, mapController, chart, controller, workbench };
}

beforeEach(() => {
  defineHonuaWebComponents();
  document.body.replaceChildren();
});

it("a controller on a <honua-exploration> host shares its context rather than keeping a copy", async () => {
  const { exploration, controller } = await markupWorkspace();
  expect(controller.context).toBe(exploration.context);
});

it("a selection made in code reaches the controls bound in markup", async () => {
  const { mapController, controller } = await markupWorkspace();
  controller.selectFeature("parcels", 7);
  await flush();
  expect(mapController.getState().selection).toMatchObject({ sourceId: "parcels", featureId: 7 });
});

it("a filter a bound chart publishes reaches the workbench as a filter-change", async () => {
  const { chart, workbench } = await markupWorkspace();
  const changes: string[][] = [];
  workbench.on("filter-change", (event) => changes.push(Object.keys(event.filters)));
  chart.shadowRoot?.querySelector<HTMLButtonElement>('[data-chart-mark="0"]')?.click();
  await flush();
  expect(workbench.getFilters()).toEqual({ zones: expect.objectContaining({ field: "zone", value: "R1" }) });
  expect(changes).toEqual([["zones"]]);
});

it("disposing the controller leaves the host's context running", async () => {
  const { exploration, controller, workbench } = await markupWorkspace();
  workbench.dispose();
  controller.dispose();
  exploration.context.dispatch({
    kind: "set-filter",
    id: "open",
    clause: { field: "status", operator: "=", value: "open" },
  });
  expect(exploration.context.state.filters.open).toBeDefined();
});
