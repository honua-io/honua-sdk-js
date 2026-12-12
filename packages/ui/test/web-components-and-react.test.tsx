// @vitest-environment jsdom
import { filter } from "@honua/sdk";
import {
  HONUA_ELEMENT_ATTRIBUTES,
  type HonuaExplorationElement,
  createExplorationContext,
  defineHonuaElements,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import { ExplorationProvider, useExploration, useFilters, useMetric, useSelection } from "@honua/ui/react";
import type { Feature } from "geojson";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const DEMO_FEATURES: Feature[] = [
  {
    type: "Feature",
    id: "m-1",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-156.48, 20.88],
          [-156.44, 20.88],
          [-156.44, 20.91],
          [-156.48, 20.91],
          [-156.48, 20.88],
        ],
      ],
    },
    properties: { tmk: "2-3-001", zone: "Residential", assessed_value: 850_000, acres: 0.35 },
  },
  {
    type: "Feature",
    id: "m-2",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-156.43, 20.85],
          [-156.39, 20.85],
          [-156.39, 20.89],
          [-156.43, 20.89],
          [-156.43, 20.85],
        ],
      ],
    },
    properties: { tmk: "2-3-002", zone: "Agricultural", assessed_value: 1_900_000, acres: 6.2 },
  },
  {
    type: "Feature",
    id: "m-3",
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-156.38, 20.82],
          [-156.34, 20.82],
          [-156.34, 20.86],
          [-156.38, 20.86],
          [-156.38, 20.82],
        ],
      ],
    },
    properties: { tmk: "2-3-003", zone: "Residential", assessed_value: 1_150_000, acres: 0.5 },
  },
];

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("@honua/ui Web Components & React hooks", () => {
  beforeEach(() => {
    defineHonuaElements();
    document.body.innerHTML = "";
    registerHonuaSource("test-maui", {
      id: "test-maui",
      features: DEMO_FEATURES,
      colorField: "zone",
    });
  });

  afterEach(() => {
    document.body.innerHTML = "";
    unregisterHonuaSource("test-maui");
  });

  it("auto-hydrates <honua-exploration> via W3C context-request, cross-filters, opens drawer, and disposes cleanly on disconnect", async () => {
    const container = document.createElement("div");
    container.innerHTML = `
      <honua-exploration source="test-maui" layout="grid" color-field="zone">
        <honua-indicator stat="count" label="Parcels"></honua-indicator>
        <honua-indicator stat="sum" field="assessed_value" format="currency" label="Assessed Value"></honua-indicator>
        <honua-map basemap="light" popup-fields="tmk,zone,assessed_value" color-field="zone"></honua-map>
        <honua-chart group-by="zone" stat="count" label="By Zone" cross-filter="true"></honua-chart>
        <honua-feature-table fields="tmk,zone,assessed_value"></honua-feature-table>
        <honua-feature-inspection title="Parcel {tmk}" fields="zone,assessed_value,acres"></honua-feature-inspection>
        <honua-filter-builder fields="zone,assessed_value"></honua-filter-builder>
        <honua-layer-list></honua-layer-list>
        <honua-legend></honua-legend>
        <honua-search></honua-search>
        <honua-export format="csv" fields="tmk,zone,assessed_value"></honua-export>
        <honua-alert-banner show-nominal></honua-alert-banner>
      </honua-exploration>
    `;
    document.body.appendChild(container);
    await flushMicrotasks();

    const exploration = container.querySelector("honua-exploration") as HonuaExplorationElement;
    expect(exploration.context.getSnapshot().features).toHaveLength(3);
    expect(exploration.context.subscriberCount).toBe(12);

    // Check KPI rendered initial count
    const countKpi = container.querySelector("honua-indicator[stat='count']")!;
    expect(countKpi.textContent).toContain("3");

    // Click "Residential" bar in chart -> cross-filters KPI, table, and export!
    const resBar = container.querySelector<HTMLButtonElement>("honua-chart button[data-category='Residential']")!;
    expect(resBar).toBeTruthy();
    resBar.click();
    await flushMicrotasks();

    expect(exploration.context.getSnapshot().features).toHaveLength(2);
    expect(countKpi.textContent).toContain("2");
    expect(container.querySelectorAll("honua-feature-table tbody tr")).toHaveLength(2);

    // Click row in feature table -> selects feature and opens slide-over drawer
    const firstRow = container.querySelector<HTMLTableRowElement>("honua-feature-table tbody tr")!;
    firstRow.click();
    await flushMicrotasks();

    const drawer = container.querySelector("honua-feature-inspection .honua-drawer")!;
    expect(drawer.classList.contains("is-open")).toBe(true);
    expect(drawer.textContent).toContain("Parcel 2-3-001");

    // Export emits filtered CSV payload
    let exportedCsv = "";
    container.addEventListener("honua:export", (ev) => {
      exportedCsv = (ev as CustomEvent).detail.content;
    });
    container.querySelector<HTMLButtonElement>("honua-export button[data-export-btn]")!.click();
    expect(exportedCsv.split("\n")).toHaveLength(3);

    // Unmount -> automatic disposal on disconnectedCallback() with ZERO leaked subscribers
    const ctxRef = exploration.context;
    container.remove();
    expect(ctxRef.isDisposed).toBe(true);
    expect(ctxRef.subscriberCount).toBe(0);
  });

  it("adapts controls gracefully when capabilities are restricted", async () => {
    registerHonuaSource("readonly-src", {
      id: "readonly-src",
      features: DEMO_FEATURES,
      capabilities: { filter: false, query: false },
    });
    const el = document.createElement("div");
    el.innerHTML = `
      <honua-exploration source="readonly-src">
        <honua-filter-builder fields="zone"></honua-filter-builder>
        <honua-chart group-by="zone" cross-filter="true"></honua-chart>
        <honua-export format="csv"></honua-export>
      </honua-exploration>
    `;
    document.body.appendChild(el);
    await flushMicrotasks();

    expect(el.querySelector<HTMLButtonElement>("honua-filter-builder [data-fb-apply]")?.disabled).toBe(true);
    expect(el.querySelector<HTMLButtonElement>("honua-chart button[data-category]")?.disabled).toBe(true);
    expect(el.querySelector<HTMLButtonElement>("honua-export [data-export-btn]")?.disabled).toBe(true);
    unregisterHonuaSource("readonly-src");
  });

  it("exposes all 18 custom elements with observedAttributes metadata", () => {
    expect(Object.keys(HONUA_ELEMENT_ATTRIBUTES)).toHaveLength(18);
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-exploration"]).toContain("layout");
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-map"]).toContain("popup-fields");
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-chart"]).toContain("cross-filter");
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-scale-bar"]).toContain("unit");
  });

  it("backs React useExploration/useSelection/useFilters/useMetric directly by ExplorationContext via useSyncExternalStore", async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const ctx = createExplorationContext({ features: DEMO_FEATURES, sourceId: "react-maui" });

    function DashboardProbe() {
      const [snap] = useExploration();
      const selection = useSelection();
      const filters = useFilters();
      const totalVal = useMetric("sum", "assessed_value");
      return createElement(
        "div",
        null,
        createElement("span", { "data-testid": "count" }, String(snap.features.length)),
        createElement("span", { "data-testid": "sum" }, String(totalVal.value)),
        createElement("span", { "data-testid": "selected" }, selection.featureId ?? "none"),
        createElement(
          "button",
          {
            type: "button",
            "data-testid": "filter-res",
            onClick: () => filters.setFilter("react-btn", filter.eq("zone", "Residential")),
          },
          "Filter Residential",
        ),
      );
    }

    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const root = createRoot(mount);

    await act(async () => {
      root.render(createElement(ExplorationProvider, { context: ctx }, createElement(DashboardProbe)));
    });

    expect(mount.querySelector("[data-testid='count']")?.textContent).toBe("3");
    expect(mount.querySelector("[data-testid='sum']")?.textContent).toBe("3900000");

    // Trigger filter from React hook
    await act(async () => {
      mount.querySelector<HTMLButtonElement>("[data-testid='filter-res']")!.click();
      await flushMicrotasks();
    });
    expect(mount.querySelector("[data-testid='count']")?.textContent).toBe("2");
    expect(mount.querySelector("[data-testid='sum']")?.textContent).toBe("2000000");

    // Mutate selection directly on ExplorationContext -> React updates automatically (ONE store!)
    await act(async () => {
      ctx.selectFeature(DEMO_FEATURES[0]);
      await flushMicrotasks();
    });
    expect(mount.querySelector("[data-testid='selected']")?.textContent).toBe("m-1");

    await act(async () => {
      root.unmount();
    });
    expect(ctx.subscriberCount).toBe(0);
    ctx.dispose();
  });

  it("renders interactive overlay Points/Lines, emits honua:layer-click, and supports alert acknowledgement", async () => {
    registerHonuaSource("dispatch-test", { features: DEMO_FEATURES, colorField: "zone" });

    document.body.innerHTML = `
      <honua-exploration source="dispatch-test" theme="light">
        <honua-alert-banner allow-acknowledge></honua-alert-banner>
        <honua-map></honua-map>
      </honua-exploration>
    `;
    await flushMicrotasks();

    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    const mapEl = document.querySelector("honua-map")!;
    const ctx = exp.context;

    ctx.registerLayer({
      id: "incidents",
      label: "Active Incidents",
      visible: true,
      kind: "overlay",
      color: "#f59e0b",
      interactive: true,
      features: [
        {
          type: "Feature",
          id: "inc-1",
          geometry: { type: "Point", coordinates: [-156.45, 20.88] },
          properties: { code: "INC-401" },
        },
      ],
    });
    ctx.registerLayer({
      id: "route",
      label: "Dispatch Route",
      visible: true,
      kind: "overlay",
      color: "#38bdf8",
      features: [
        {
          type: "Feature",
          id: "rt-1",
          geometry: {
            type: "LineString",
            coordinates: [
              [-156.45, 20.88],
              [-156.44, 20.89],
            ],
          },
          properties: {},
        },
      ],
    });
    ctx.notify({ severity: "critical", title: "Breach", detail: "Airport zone" });
    await flushMicrotasks();

    // Overlay Point renders <circle> and LineString renders fill="none"
    const overlayCircle = mapEl.querySelector('circle[data-layer-id="incidents"]') as SVGElement | null;
    expect(overlayCircle).not.toBeNull();
    expect(mapEl.innerHTML).toContain('fill="none"');

    // Interactive overlay click emits honua:layer-click
    let clickedLayerId = "";
    mapEl.addEventListener("honua:layer-click", (ev) => {
      clickedLayerId = (ev as CustomEvent<{ layerId: string }>).detail.layerId;
    });
    overlayCircle?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(clickedLayerId).toBe("incidents");

    // Alert banner renders critical alert with Acknowledge button
    const ackBtn = document.querySelector<HTMLButtonElement>("[data-ack-alert]");
    expect(ackBtn).not.toBeNull();
    ackBtn!.click();
    await flushMicrotasks();
    expect(ctx.getSnapshot().alerts[0]?.acknowledged).toBe(true);
    expect(document.querySelector(".honua-alert-acknowledged")).not.toBeNull();
  });
});
