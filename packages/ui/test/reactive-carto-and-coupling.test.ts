// @vitest-environment jsdom
import { filter } from "@honua/sdk";
import {
  HONUA_ELEMENT_ATTRIBUTES,
  createExplorationContext,
  defineHonuaElements,
  ensureHonuaTheme,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import type { HonuaExplorationElement, HonuaStoryElement, HonuaTimeSliderElement } from "@honua/ui";
import type { Feature } from "geojson";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const WATERSHED_SITES: Feature[] = [
  {
    type: "Feature",
    id: "site-1",
    geometry: { type: "Point", coordinates: [-156.65, 20.92] }, // West Maui
    properties: { name: "Honolua", zone: "Watershed", risk: 85, acres: 420, year: 2020 },
  },
  {
    type: "Feature",
    id: "site-2",
    geometry: { type: "Point", coordinates: [-156.62, 20.89] }, // West Maui
    properties: { name: "Lahaina", zone: "Coastal", risk: 92, acres: 180, year: 2021 },
  },
  {
    type: "Feature",
    id: "site-3",
    geometry: { type: "Point", coordinates: [-156.32, 20.78] }, // Upcountry / East
    properties: { name: "Makawao", zone: "Watershed", risk: 40, acres: 610, year: 2022 },
  },
  {
    type: "Feature",
    id: "site-4",
    geometry: { type: "Point", coordinates: [-156.25, 20.72] }, // East Maui
    properties: { name: "Hana", zone: "Reef", risk: 25, acres: 310, year: 2023 },
  },
];

beforeAll(() => {
  ensureHonuaTheme();
  defineHonuaElements();
}, 15_000);

afterEach(() => {
  document.body.innerHTML = "";
  unregisterHonuaSource("reactive-sites");
  vi.useRealTimers();
});

describe("Reactive extent coupling, bidirectional controls, opt-in slices & story maps", () => {
  it("registers all new elements and coupling attributes in HONUA_ELEMENT_ATTRIBUTES", () => {
    for (const tag of [
      "honua-time-slider",
      "honua-swipe",
      "honua-basemap-switcher",
      "honua-story",
      "honua-story-step",
    ]) {
      expect(HONUA_ELEMENT_ATTRIBUTES[tag], `Missing ${tag}`).toBeDefined();
    }
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-indicator"]).toContain("follow-extent");
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-indicator"]).toContain("isolated");
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-chart"]).toContain("follow-extent");
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-feature-table"]).toContain("filterable");
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-feature-table"]).toContain("zoom-on-select");
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-legend"]).toContain("interactive");
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-export"]).toContain("follow-extent");
  });

  it("couples map extent reactively across follow-extent controls with actorId self-echo suppression", async () => {
    const ctx = createExplorationContext({ sourceId: "sites", features: WATERSHED_SITES, colorField: "zone" });
    const mapListener = vi.fn();
    const chartListener = vi.fn();
    ctx.subscribe(mapListener, { actorId: "map-1" });
    ctx.subscribe(chartListener, { actorId: "chart-1" });

    // West Maui bounding box: contains site-1 & site-2 only
    ctx.setExtent([-156.7, 20.85, -156.55, 20.96], "map-1");
    expect(ctx.getVisibleFeatures({ followExtent: true }).map((f) => f.id)).toEqual(["site-1", "site-2"]);
    expect(ctx.getVisibleFeatures({ followExtent: false })).toHaveLength(4);
    expect(ctx.computeMetric("count", undefined, { followExtent: true }).value).toBe(2);
    expect(ctx.computeMetric("sum", "acres", { followExtent: true }).value).toBe(600);

    await Promise.resolve();
    // Zero self-echo back to map-1; chart-1 receives update!
    expect(mapListener).toHaveBeenCalledTimes(0);
    expect(chartListener).toHaveBeenCalledTimes(1);

    // Enabling global viewportFilter filters snapshot.features too
    ctx.setViewportFilter(true);
    expect(ctx.getSnapshot().features).toHaveLength(2);
    ctx.dispose();
  });

  it("updates follow-extent indicator, chart, table, legend & export automatically while honoring isolated/follow/publish opt-in", async () => {
    registerHonuaSource("reactive-sites", { features: WATERSHED_SITES, colorField: "zone" });

    document.body.innerHTML = `
      <honua-exploration source="reactive-sites" color-field="zone">
        <honua-indicator id="kpi-view" stat="count" follow-extent label="In View"></honua-indicator>
        <honua-indicator id="kpi-fixed" stat="count" isolated label="Global Baseline"></honua-indicator>
        <honua-chart id="chart-view" group-by="zone" stat="count" follow-extent></honua-chart>
        <honua-chart id="chart-readonly" group-by="zone" stat="count" follow="extent" publish="none"></honua-chart>
        <honua-legend id="legend-view" interactive follow-extent></honua-legend>
        <honua-feature-table id="tbl-view" fields="name,zone,risk" filterable follow-extent zoom-on-select></honua-feature-table>
        <honua-export id="exp-view" format="csv" follow-extent></honua-export>
        <honua-map id="map-view"></honua-map>
      </honua-exploration>
    `;

    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    await Promise.resolve();
    await Promise.resolve();

    // Baseline: 4 features
    expect(document.querySelector("#kpi-view .honua-kpi-value")?.textContent).toBe("4");
    expect(document.querySelector("#kpi-fixed .honua-kpi-value")?.textContent).toBe("4");
    expect(document.querySelectorAll("#tbl-view tbody tr")).toHaveLength(4);

    // Pan/zoom map to West Maui bbox (site-1 & site-2)
    exp.context.setExtent([-156.7, 20.85, -156.55, 20.96], "external-pan");
    await Promise.resolve();
    await Promise.resolve();

    expect(document.querySelector("#kpi-view .honua-kpi-value")?.textContent).toBe("2");
    expect(document.querySelector("#kpi-fixed .honua-kpi-value")?.textContent).toBe("4"); // isolated!
    expect(document.querySelectorAll("#tbl-view tbody tr")).toHaveLength(2);
    expect(document.querySelector("#exp-view")?.textContent).toContain("(2)");

    // Clicking a bar in publish="none" chart does NOT mutate context filters
    const readonlyBtn = document.querySelector<HTMLButtonElement>("#chart-readonly button[data-category]");
    expect(readonlyBtn?.disabled).toBe(true);

    // Table inline filter -> publishes keyed `table-filter` clause filtering everything!
    const tableFilterInput = document.querySelector<HTMLInputElement>("#tbl-view [data-table-filter-input]")!;
    tableFilterInput.value = "Honolua";
    tableFilterInput.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
    await Promise.resolve();

    expect(exp.context.getSnapshot().filterClauses["table-filter"]).toBeDefined();
    expect(exp.context.getSnapshot().features.map((f) => f.id)).toEqual(["site-1"]);
    expect(document.querySelector("#kpi-view .honua-kpi-value")?.textContent).toBe("1");
    expect(document.querySelector("#kpi-fixed .honua-kpi-value")?.textContent).toBe("4");

    // Clear table filter
    tableFilterInput.value = "";
    tableFilterInput.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();

    // Clicking a table row with zoom-on-select selects feature AND updates context camera!
    const firstRow = document.querySelector<HTMLTableRowElement>("#tbl-view tbody tr")!;
    firstRow.click();
    await Promise.resolve();
    expect(exp.context.getSnapshot().selectedFeatureId).toBe("site-1");
    expect(exp.context.getSnapshot().camera?.center).toEqual([-156.65, 20.92]);

    // Interactive legend swatch click -> toggles keyed `legend` filter clause!
    exp.context.setExtent(null);
    await Promise.resolve();
    const watershedBtn = document.querySelector<HTMLButtonElement>(
      '#legend-view button[data-legend-key="cat:Watershed"]',
    )!;
    expect(watershedBtn.textContent).toContain("2");
    watershedBtn.click();
    await Promise.resolve();

    expect(exp.context.getSnapshot().filterClauses.legend).toBeDefined();
    expect(exp.context.getSnapshot().features.map((f) => f.id)).toEqual(["site-1", "site-3"]);

    // Clicking again clears the legend clause
    document.querySelector<HTMLButtonElement>('#legend-view button[data-legend-key="cat:Watershed"]')!.click();
    await Promise.resolve();
    expect(exp.context.getSnapshot().filterClauses.legend).toBeUndefined();
    expect(exp.context.getSnapshot().features).toHaveLength(4);
  });

  it("supports <honua-time-slider> pinned temporal filters, playback, and clean timer disposal", async () => {
    vi.useFakeTimers();
    registerHonuaSource("reactive-sites", { features: WATERSHED_SITES, colorField: "zone" });

    document.body.innerHTML = `
      <honua-exploration source="reactive-sites" color-field="zone">
        <honua-time-slider field="year" interval="200"></honua-time-slider>
        <honua-indicator stat="count" label="Active"></honua-indicator>
      </honua-exploration>
    `;

    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    const slider = document.querySelector("honua-time-slider") as HonuaTimeSliderElement;
    await Promise.resolve();
    await Promise.resolve();

    // Scrub slider to index 1 (year <= 2021 -> site-1, site-2)
    const range = slider.querySelector<HTMLInputElement>("[data-time-range]")!;
    range.value = "1";
    range.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();

    expect(exp.context.getSnapshot().filterClauses["time-slider"]?.pinned).toBe(true);
    expect(exp.context.getSnapshot().features.map((f) => f.id)).toEqual(["site-1", "site-2"]);

    // Resetting non-pinned filters preserves the pinned time-slider clause!
    exp.context.setFilter("chart:zone", filter.eq("zone", "Watershed"));
    exp.context.clearFilters({ keepBase: true, keepPinned: true });
    expect(exp.context.getSnapshot().filterClauses["time-slider"]).toBeDefined();
    expect(exp.context.getSnapshot().filterClauses["chart:zone"]).toBeUndefined();

    // Play advances cursor on interval and disconnect cleans up interval
    slider.play();
    vi.advanceTimersByTime(220);
    await Promise.resolve();
    expect(exp.context.getSnapshot().features).toHaveLength(3); // <= 2022

    slider.remove(); // disconnectedCallback must pause timer cleanly
    vi.advanceTimersByTime(1000);
    expect(exp.context.getSnapshot().features).toHaveLength(3);
  });

  it("syncs <honua-swipe> and <honua-basemap-switcher> reactively with <honua-map>", async () => {
    registerHonuaSource("reactive-sites", {
      features: WATERSHED_SITES,
      colorField: "zone",
      layers: [
        {
          id: "reef-2015",
          label: "Reef 2015",
          visible: true,
          kind: "overlay",
          color: "#2b8a6e",
          features: [WATERSHED_SITES[0]],
        },
        {
          id: "reef-2025",
          label: "Reef 2025",
          visible: true,
          kind: "overlay",
          color: "#c2416b",
          features: [WATERSHED_SITES[3]],
        },
      ],
    });

    document.body.innerHTML = `
      <honua-exploration source="reactive-sites" color-field="zone">
        <honua-basemap-switcher presets="daylight,dark,terrain,satellite"></honua-basemap-switcher>
        <honua-swipe before="reef-2015" after="reef-2025" position="40"></honua-swipe>
        <honua-map></honua-map>
      </honua-exploration>
    `;

    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    await Promise.resolve();
    await Promise.resolve();

    expect(exp.context.getSnapshot().swipe).toEqual({
      active: true,
      beforeLayerId: "reef-2015",
      afterLayerId: "reef-2025",
      position: 40,
    });
    expect(document.querySelector(".honua-swipe-divider")).not.toBeNull();
    expect(document.querySelector("honua-map svg clipPath#honua-clip-before")).not.toBeNull();

    // Drag swipe slider to 72%
    const swipeRange = document.querySelector<HTMLInputElement>("honua-swipe [data-swipe-range]")!;
    swipeRange.value = "72";
    swipeRange.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
    expect(exp.context.getSnapshot().swipe?.position).toBe(72);

    // Switch basemap to terrain
    document.querySelector<HTMLButtonElement>('honua-basemap-switcher button[data-basemap="terrain"]')!.click();
    await Promise.resolve();
    expect(exp.context.getSnapshot().basemap).toBe("terrain");
  });

  it("orchestrates <honua-story> + <honua-story-step> transitions across camera, presets, filters, swipe & highlight with 0 echo loops", async () => {
    registerHonuaSource("reactive-sites", {
      features: WATERSHED_SITES,
      colorField: "zone",
      layers: [
        {
          id: "reef-2015",
          label: "Reef 2015",
          visible: false,
          kind: "overlay",
          color: "#2b8a6e",
          features: [WATERSHED_SITES[0]],
        },
        {
          id: "reef-2025",
          label: "Reef 2025",
          visible: false,
          kind: "overlay",
          color: "#c2416b",
          features: [WATERSHED_SITES[3]],
        },
      ],
    });

    document.body.innerHTML = `
      <honua-exploration source="reactive-sites" color-field="zone">
        <honua-story mode="manual" label="Maui Watershed Story">
          <honua-story-step title="Overview" center="-156.45,20.82" zoom="10" preset="categorical" field="zone">
            <p>Island overview</p>
          </honua-story-step>
          <honua-story-step title="West Maui Risk" center="-156.64,20.90" zoom="12" preset="choropleth" field="risk" breaks="40,70" filter="risk>=70" highlight="site-1">
            <p>High risk focus</p>
          </honua-story-step>
          <honua-story-step title="Reef Change" center="-156.45,20.80" zoom="10" preset="proportional-symbol" field="acres" layers="reef-2015,reef-2025" swipe-before="reef-2015" swipe-after="reef-2025">
            <p>Before and after comparison</p>
          </honua-story-step>
        </honua-story>
        <honua-map></honua-map>
        <honua-indicator stat="count" follow-extent label="Visible Sites"></honua-indicator>
        <honua-legend interactive follow-extent></honua-legend>
      </honua-exploration>
    `;

    const exp = document.querySelector("honua-exploration") as HonuaExplorationElement;
    const story = document.querySelector("honua-story") as HonuaStoryElement;
    const notifyCounter = vi.fn();
    exp.context.subscribe(notifyCounter);

    await Promise.resolve();
    await Promise.resolve();

    // Chapter 1 active automatically
    expect(story.activeIndex).toBe(0);
    expect(exp.context.getSnapshot().visualization?.kind).toBe("categorical");
    expect(exp.context.getSnapshot().camera?.center).toEqual([-156.45, 20.82]);

    // Transition to Chapter 2 via Next button
    notifyCounter.mockClear();
    story.next();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    const snap2 = exp.context.getSnapshot();
    expect(story.activeIndex).toBe(1);
    expect(snap2.visualization?.kind).toBe("choropleth");
    expect(snap2.filterClauses.story).toBeDefined();
    expect(snap2.features.map((f) => f.id)).toEqual(["site-1", "site-2"]);
    expect(snap2.selectedFeatureId).toBe("site-1");
    expect(snap2.camera?.center).toEqual([-156.64, 20.9]);
    // Zero echo loops: at most 2 coalesced ticks (story commit + map extent publish)
    expect(notifyCounter.mock.calls.length).toBeLessThanOrEqual(2);
    // Choropleth legend renders interactive break buttons!
    expect(document.querySelectorAll("honua-legend button[data-legend-key]").length).toBe(3);

    // Transition to Chapter 3: activates swipe, swaps preset to proportional-symbol, clears story filter
    story.next();
    await Promise.resolve();
    await Promise.resolve();

    const snap3 = exp.context.getSnapshot();
    expect(story.activeIndex).toBe(2);
    expect(snap3.visualization?.kind).toBe("proportional-symbol");
    expect(snap3.filterClauses.story).toBeUndefined();
    expect(snap3.swipe?.active).toBe(true);
    expect(snap3.swipe?.beforeLayerId).toBe("reef-2015");
    expect(snap3.swipe?.afterLayerId).toBe("reef-2025");
    expect(snap3.layers.find((l) => l.id === "reef-2015")?.visible).toBe(true);
  });
});
