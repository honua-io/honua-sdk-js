// @vitest-environment jsdom
import { filter } from "@honua/sdk";
import {
  HONUA_ELEMENT_ATTRIBUTES,
  defineHonuaElements,
  ensureHonuaTheme,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import type { HonuaExplorationElement, HonuaMapElement, HonuaStoryElement } from "@honua/ui";
import type { Feature } from "geojson";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { applyMapCamera } from "../src/elements/map.js";

const MIXED_FEATURES: Feature[] = [
  {
    type: "Feature",
    id: "p-1",
    geometry: { type: "Point", coordinates: [-156.66, 20.92] },
    properties: { name: "Lahaina", zone: "Coastal", risk: 85, acres: 12.45 },
  },
  {
    type: "Feature",
    id: "p-2",
    geometry: { type: "Point", coordinates: [-156.63, 20.89] },
    properties: { name: "Kaanapali", zone: "Resort", risk: 62, acres: 8.2 },
  },
  {
    type: "Feature",
    id: "p-3",
    geometry: { type: "Point", coordinates: [-156.34, 20.79] },
    properties: { name: "Makawao", zone: "Agriculture", risk: null, acres: 25.0 },
  },
  {
    type: "Feature",
    id: "p-4",
    geometry: { type: "Point", coordinates: [-156.25, 20.73] },
    properties: { name: "Hana", zone: null, risk: 28, acres: 19.8 },
  },
];

const MANY_CATEGORY_FEATURES: Feature[] = Array.from({ length: 12 }, (_, idx) => ({
  type: "Feature",
  id: `c-${idx + 1}`,
  geometry: { type: "Point", coordinates: [-156.5 + idx * 0.03, 20.8] },
  properties: {
    name: `Site ${idx + 1}`,
    zone: idx === 11 ? null : `Zone-${idx + 1}`,
    risk: idx === 11 ? null : (idx + 1) * 10,
  },
}));

beforeAll(() => {
  ensureHonuaTheme();
  defineHonuaElements();
}, 15_000);

afterEach(() => {
  document.body.innerHTML = "";
  unregisterHonuaSource("cartography-defaults-mixed");
  unregisterHonuaSource("cartography-defaults-many");
  vi.restoreAllMocks();
});

describe("Cartographic information design defaults & Round 2 empirical fixes", () => {
  it("renders ghost-context dimming by default (filter-mode=dim) and removes ghosts when filter-mode=hide", async () => {
    registerHonuaSource("cartography-defaults-mixed", { features: MIXED_FEATURES, colorField: "zone" });

    document.body.innerHTML = `
      <honua-exploration source="cartography-defaults-mixed" color-field="zone">
        <honua-map id="map-dim"></honua-map>
        <honua-map id="map-hide" filter-mode="hide"></honua-map>
      </honua-exploration>
    `;

    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    const mapDim = document.querySelector("#map-dim") as HonuaMapElement;
    const mapHide = document.querySelector("#map-hide") as HonuaMapElement;
    await Promise.resolve();
    await Promise.resolve();

    expect(HONUA_ELEMENT_ATTRIBUTES["honua-map"]).toContain("filter-mode");
    expect(mapDim.filterMode).toBe("dim");
    expect(mapHide.filterMode).toBe("hide");

    // Apply filter matching only 1 of 4 features
    exp.context.setFilter("test", filter.eq("zone", "Coastal"));
    await Promise.resolve();
    await Promise.resolve();

    // Default filter-mode="dim" renders 1 active feature + 3 muted ghost-context features (0.16 opacity)
    const dimActive = mapDim.querySelectorAll("[data-feature-id]");
    const dimGhosts = mapDim.querySelectorAll('[data-ghost="true"]');
    expect(dimActive).toHaveLength(1);
    expect(dimGhosts).toHaveLength(3);
    expect(dimGhosts[0].getAttribute("fill-opacity")).toBe("0.16");

    // Opt-out filter-mode="hide" renders only the 1 matched feature and 0 ghosts
    const hideActive = mapHide.querySelectorAll("[data-feature-id]");
    const hideGhosts = mapHide.querySelectorAll('[data-ghost="true"]');
    expect(hideActive).toHaveLength(1);
    expect(hideGhosts).toHaveLength(0);
  });

  it("displays explicit 'in view' scope badges on follow-extent indicator, chart, legend, and table + decimals/unit attrs", async () => {
    registerHonuaSource("cartography-defaults-mixed", { features: MIXED_FEATURES, colorField: "zone" });

    document.body.innerHTML = `
      <honua-exploration source="cartography-defaults-mixed" color-field="zone">
        <honua-indicator id="kpi-view" stat="sum" field="acres" unit="ac" decimals="1" follow-extent label="Visible Acres"></honua-indicator>
        <honua-indicator id="kpi-global" stat="count" isolated label="Global"></honua-indicator>
        <honua-chart id="chart-view" group-by="zone" stat="count" follow-extent></honua-chart>
        <honua-legend id="legend-view" interactive follow-extent></honua-legend>
        <honua-feature-table id="table-view" fields="name,zone,risk" follow-extent></honua-feature-table>
      </honua-exploration>
    `;

    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    await Promise.resolve();
    await Promise.resolve();

    // Zoom to West Maui bbox containing 2 of 4 features (p-1, p-2)
    exp.context.setExtent([-156.7, 20.85, -156.55, 20.96], "test-zoom");
    await Promise.resolve();
    await Promise.resolve();

    expect(document.querySelector("#kpi-view .honua-kpi-value")?.textContent).toBe("20.7 ac");
    expect(document.querySelector('#kpi-view [data-scope-badge="in-view"]')?.textContent).toContain("2 of 4 in view");
    expect(document.querySelector('#kpi-global [data-scope-badge="in-view"]')).toBeNull();
    expect(document.querySelector('#chart-view [data-scope-badge="in-view"]')?.textContent).toContain("2 of 4 in view");
    expect(document.querySelector('#legend-view [data-scope-badge="in-view"]')?.textContent).toContain(
      "2 of 4 in view",
    );
    expect(document.querySelector('#table-view [data-scope-badge="in-view"]')?.textContent).toContain("2 of 4 in view");
  });

  it("renders explicit 'No data' swatch and collapses > 9 categories into neutral 'Other' in <honua-legend>", async () => {
    registerHonuaSource("cartography-defaults-many", { features: MANY_CATEGORY_FEATURES, colorField: "zone" });

    document.body.innerHTML = `
      <honua-exploration source="cartography-defaults-many" color-field="zone">
        <honua-legend id="leg" interactive></honua-legend>
      </honua-exploration>
    `;

    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    await Promise.resolve();
    await Promise.resolve();

    // 11 non-null categories + 1 null -> 9 primary categories + 1 "Other (+2)" + 1 "No data" = 11 buttons
    const allButtons = document.querySelectorAll("#leg button[data-legend-key]");
    expect(allButtons).toHaveLength(11);
    const otherBtn = document.querySelector<HTMLButtonElement>('#leg [data-legend-other="true"]');
    expect(otherBtn).not.toBeNull();
    expect(otherBtn?.textContent).toContain("Other (+2)");
    expect(otherBtn?.textContent).toContain("2");

    const noDataBtn = document.querySelector<HTMLButtonElement>('#leg [data-legend-nodata="true"]');
    expect(noDataBtn).not.toBeNull();
    expect(noDataBtn?.textContent).toContain("No data");
    expect(noDataBtn?.textContent).toContain("1");

    // Switching to choropleth also renders explicit "No data" swatch for null risk values
    exp.context.setVisualization({
      kind: "choropleth",
      field: "risk",
      breaks: [30, 60],
      palette: "blues",
      unit: "pts",
    });
    await Promise.resolve();
    await Promise.resolve();

    const choroNoData = document.querySelector('#leg [data-legend-nodata="true"]');
    expect(choroNoData).not.toBeNull();
    expect(choroNoData?.textContent).toContain("No data");
    expect(document.querySelector("#leg")?.textContent).toContain("pts");
  });

  it("respects prefers-reduced-motion: reduce in camera transitions (jumpTo instead of flyTo) and story steps", async () => {
    const flyTo = vi.fn();
    const jumpTo = vi.fn();
    const fitBounds = vi.fn();
    const mockMap = { flyTo, jumpTo, fitBounds };

    // Reduced motion enabled -> jumpTo (not flyTo), fitBounds duration 0
    applyMapCamera(mockMap, { center: [-156.45, 20.82], zoom: 11, duration: 650 }, true);
    expect(jumpTo).toHaveBeenCalledTimes(1);
    expect(flyTo).toHaveBeenCalledTimes(0);

    applyMapCamera(mockMap, { bounds: [-156.7, 20.6, -156.0, 21.0], duration: 650 }, true);
    expect(fitBounds).toHaveBeenCalledWith(
      [
        [-156.7, 20.6],
        [-156.0, 21.0],
      ],
      expect.objectContaining({ duration: 0 }),
    );

    // Normal motion -> animated flyTo
    applyMapCamera(mockMap, { center: [-156.5, 20.85], zoom: 12, duration: 650 }, false);
    expect(flyTo).toHaveBeenCalledTimes(1);

    // Story step sets duration: 0 when prefers-reduced-motion: reduce matches
    const origMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: (query: string) => ({
        matches: query === "(prefers-reduced-motion: reduce)",
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });

    try {
      registerHonuaSource("cartography-defaults-mixed", { features: MIXED_FEATURES, colorField: "zone" });
      document.body.innerHTML = `
        <honua-exploration source="cartography-defaults-mixed" color-field="zone">
          <honua-story mode="manual">
            <honua-story-step title="Step 1" center="-156.45,20.82" zoom="10"></honua-story-step>
            <honua-story-step title="Step 2" center="-156.63,20.89" zoom="12"></honua-story-step>
          </honua-story>
        </honua-exploration>
      `;
      const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
      const story = document.querySelector("honua-story") as HonuaStoryElement;
      await Promise.resolve();
      await Promise.resolve();

      story.next();
      await Promise.resolve();
      expect(exp.context.getSnapshot().camera?.duration).toBe(0);
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: origMatchMedia,
      });
    }
  });

  it("keeps <honua-swipe> toggle synced to Split Off when context swipe is cleared by a story chapter", async () => {
    registerHonuaSource("cartography-defaults-mixed", {
      features: MIXED_FEATURES,
      colorField: "zone",
      layers: [
        {
          id: "before-l",
          label: "2015",
          visible: true,
          kind: "overlay",
          color: "#009e73",
          features: [MIXED_FEATURES[0]],
        },
        {
          id: "after-l",
          label: "2025",
          visible: true,
          kind: "overlay",
          color: "#d55e00",
          features: [MIXED_FEATURES[1]],
        },
      ],
    });

    document.body.innerHTML = `
      <honua-exploration source="cartography-defaults-mixed" color-field="zone">
        <honua-story mode="manual">
          <honua-story-step title="Overview" center="-156.45,20.82" zoom="10"></honua-story-step>
          <honua-story-step title="Compare" center="-156.55,20.84" zoom="11" swipe-before="before-l" swipe-after="after-l"></honua-story-step>
        </honua-story>
        <honua-swipe before="before-l" after="after-l"></honua-swipe>
      </honua-exploration>
    `;

    const story = document.querySelector("honua-story") as HonuaStoryElement;
    await Promise.resolve();
    await Promise.resolve();

    // Chapter 1 has no swipe -> swipe button reflects Split Off
    expect(document.querySelector("honua-swipe [data-swipe-toggle]")?.textContent?.trim()).toBe("Split Off");

    // Chapter 2 activates swipe -> swipe button flips to Split On
    story.next();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.querySelector("honua-swipe [data-swipe-toggle]")?.textContent?.trim()).toBe("Split On");

    // Returning to Chapter 1 clears swipe -> swipe button flips back to Split Off
    story.prev();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.querySelector("honua-swipe [data-swipe-toggle]")?.textContent?.trim()).toBe("Split Off");
  });
});
