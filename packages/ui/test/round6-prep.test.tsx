// @vitest-environment jsdom
import { filter } from "@honua/sdk";
import {
  HONUA_ELEMENT_ATTRIBUTES,
  HONUA_THEME_CSS,
  type HonuaExplorationElement,
  type HonuaMapElement,
  type HonuaTimeSliderElement,
  computeAutoBreaks,
  createExplorationContext,
  defineHonuaElements,
  registerHonuaSource,
  unregisterHonuaSource,
} from "@honua/ui";
import { ExplorationProvider, useFilters } from "@honua/ui/react";
import type { Feature, Point } from "geojson";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SAMPLE_ANOMALIES: Feature<Point, Record<string, unknown>>[] = [
  {
    type: "Feature",
    id: "st-1",
    geometry: { type: "Point", coordinates: [-156.52, 20.89] },
    properties: { name: "Station North", delta: -14.5, year: 2020 },
  },
  {
    type: "Feature",
    id: "st-2",
    geometry: { type: "Point", coordinates: [-156.45, 20.84] },
    properties: { name: "Station Central", delta: -2.1, year: 2022 },
  },
  {
    type: "Feature",
    id: "st-3",
    geometry: { type: "Point", coordinates: [-156.39, 20.78] },
    properties: { name: "Station East", delta: 6.4, year: 2024 },
  },
  {
    type: "Feature",
    id: "st-4",
    geometry: { type: "Point", coordinates: [-156.31, 20.74] },
    properties: { name: "Station South", delta: 38.2, year: 2026 },
  },
];

async function flush(ms = 25): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, ms));
}

describe("Round 6A UI capabilities: mobile canvas CSS, 3D globe, playback speeds & diverging breaks", () => {
  beforeEach(() => {
    defineHonuaElements();
    document.body.innerHTML = "";
    registerHonuaSource("r6-anomalies", { features: SAMPLE_ANOMALIES });
  });

  afterEach(() => {
    document.body.innerHTML = "";
    unregisterHonuaSource("r6-anomalies");
    vi.useRealTimers();
  });

  it("ships mobile <=900px canvas map visibility rules and desktop 112px dock clearance", () => {
    expect(HONUA_THEME_CSS).toContain("honua-map{display:block;min-height:340px}");
    expect(HONUA_THEME_CSS).toContain("max-height:calc(100vh - 112px)");
    expect(HONUA_THEME_CSS).toContain("@media (max-width:900px)");
    expect(HONUA_THEME_CSS).toContain(
      'honua-exploration:is([layout="canvas"],[layout="workbench"])>honua-map{position:relative;display:block;width:100%;height:52vh;min-height:360px;flex-shrink:0}',
    );
  });

  it("supports projection='globe|mercator' and setProjection() on <honua-map> with graceful no-op fallback", async () => {
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-map"]).toContain("projection");

    document.body.innerHTML = `
      <honua-exploration source="r6-anomalies" layout="canvas" surface="glass" theme="dark">
        <honua-map projection="globe" center="-156.45,20.82" zoom="2"></honua-map>
      </honua-exploration>
    `;
    await flush();

    const mapEl = document.querySelector<HonuaMapElement>("honua-map")!;
    expect(mapEl.projection).toBe("globe");

    // Attach a mock map supporting setProjection
    const setProjection = vi.fn();
    (mapEl as any).ml = { setProjection };
    (mapEl as any).apProj();
    expect(setProjection).toHaveBeenCalledWith({ type: "globe" });

    // Switching via setProjection() updates attribute and calls map.setProjection
    mapEl.setProjection("mercator");
    expect(mapEl.projection).toBe("mercator");
    expect(mapEl.getAttribute("projection")).toBe("mercator");
    expect(setProjection).toHaveBeenLastCalledWith({ type: "mercator" });

    // Switching via attribute updates projection & calls map.setProjection
    mapEl.setAttribute("projection", "globe");
    expect(mapEl.projection).toBe("globe");
    expect(setProjection).toHaveBeenLastCalledWith({ type: "globe" });

    // Gracefully no-ops when mock map lacks setProjection
    (mapEl as any).ml = {};
    expect(() => mapEl.setProjection("mercator")).not.toThrow();
    expect(() => mapEl.setProjection("globe")).not.toThrow();
  });

  it("cycles playback speeds via speeds='1,4,10' on <honua-time-slider> and accelerates timer interval", async () => {
    expect(HONUA_ELEMENT_ATTRIBUTES["honua-time-slider"]).toContain("speeds");

    document.body.innerHTML = `
      <honua-exploration source="r6-anomalies">
        <honua-time-slider field="year" interval="400" speeds="1,4,10" label="Timeline"></honua-time-slider>
      </honua-exploration>
    `;
    await flush();

    const slider = document.querySelector<HonuaTimeSliderElement>("honua-time-slider")!;
    const speedBtn = slider.querySelector<HTMLButtonElement>("[data-time-speed]");
    expect(speedBtn).not.toBeNull();
    expect(slider.playbackSpeed).toBe(1);
    expect(speedBtn?.textContent).toBe("1x");

    // Cycle 1x -> 4x -> 10x -> 1x
    speedBtn?.click();
    expect(slider.playbackSpeed).toBe(4);
    expect(slider.querySelector<HTMLButtonElement>("[data-time-speed]")?.textContent).toBe("4x");

    slider.querySelector<HTMLButtonElement>("[data-time-speed]")?.click();
    expect(slider.playbackSpeed).toBe(10);
    expect(slider.querySelector<HTMLButtonElement>("[data-time-speed]")?.textContent).toBe("10x");

    slider.querySelector<HTMLButtonElement>("[data-time-speed]")?.click();
    expect(slider.playbackSpeed).toBe(1);

    // Programmatic setSpeed() accelerates active playback
    vi.useFakeTimers();
    slider.setSpeed(10); // 400 / 10 = 40ms
    const playBtn = slider.querySelector<HTMLButtonElement>("[data-time-toggle]")!;
    playBtn.click();
    const initialInput = Number(slider.querySelector<HTMLInputElement>("input[type=range]")!.value);
    vi.advanceTimersByTime(125); // 3 ticks at 40ms
    const afterInput = Number(slider.querySelector<HTMLInputElement>("input[type=range]")!.value);
    expect(afterInput).not.toBe(initialInput);
    slider.pause();
  });

  it("centers computeAutoBreaks symmetrically around 0 for diverging blue-neutral-rust palette", async () => {
    const signedFeatures: Feature<Point, Record<string, unknown>>[] = [-14.5, -5.2, -2.1, 6.4, 38.2].map(
      (delta, i) => ({
        type: "Feature",
        id: `d-${i}`,
        geometry: { type: "Point", coordinates: [-156.5 + i * 0.02, 20.8] },
        properties: { delta },
      }),
    );

    // 5 buckets -> 4 symmetric thresholds around 0
    const evenBreaks = computeAutoBreaks(signedFeatures, "delta", {
      buckets: 5,
      method: "quantile",
      palette: "blue-neutral-rust",
    });
    expect(evenBreaks).toHaveLength(4);
    expect(evenBreaks[0]).toBe(-evenBreaks[3]);
    expect(evenBreaks[1]).toBe(-evenBreaks[2]);
    expect(evenBreaks[1]).toBeLessThan(0);
    expect(evenBreaks[2]).toBeGreaterThan(0);

    // 4 buckets -> 3 symmetric thresholds with 0 at center
    const oddBreaks = computeAutoBreaks(signedFeatures, "delta", {
      buckets: 4,
      method: "equal-interval",
      palette: "blue-neutral-rust",
    });
    expect(oddBreaks).toHaveLength(3);
    expect(oddBreaks[1]).toBe(0);
    expect(oddBreaks[0]).toBe(-oddBreaks[2]);

    // Non-diverging palette does NOT force symmetry around 0
    const seqBreaks = computeAutoBreaks(signedFeatures, "delta", {
      buckets: 4,
      method: "equal-interval",
      palette: "blues",
    });
    expect(seqBreaks[0]).not.toBe(-seqBreaks[2]);

    // Renders symmetric legend labels inside <honua-exploration>
    document.body.innerHTML = `
      <honua-exploration source="r6-anomalies">
        <honua-map preset="choropleth" field="delta" palette="blue-neutral-rust"></honua-map>
        <honua-legend title="Anomaly"></honua-legend>
      </honua-exploration>
    `;
    await flush();
    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const viz = exp.context.getSnapshot().visualization;
    expect(viz?.kind).toBe("choropleth");
    if (viz?.kind === "choropleth") {
      expect(viz.palette).toEqual(["#1f5a8a", "#6ba3c9", "#e2e5e9", "#d98254", "#a63a1e"]);
      expect(viz.breaks && viz.breaks.length >= 3).toBe(true);
      if (viz.breaks) {
        expect(viz.breaks[0]).toBe(-viz.breaks[viz.breaks.length - 1]);
      }
    }
    const legendText = document.querySelector("honua-legend")?.textContent ?? "";
    expect(legendText).toContain("Anomaly");
    expect(legendText).toContain("-");
  });

  it("accepts projection='globe' and speeds='1,4,10' in React 19 JSX IntrinsicElements", () => {
    const ctx = createExplorationContext({ sourceId: "r6-anomalies", features: SAMPLE_ANOMALIES });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        <ExplorationProvider context={ctx}>
          <honua-exploration source="r6-anomalies" layout="canvas" surface="glass">
            <honua-map projection="globe" center="-156.45,20.82" zoom={2} />
            <honua-time-slider field="year" speeds="1,4,10" interval={500} />
          </honua-exploration>
        </ExplorationProvider>,
      );
    });

    const mapEl = host.querySelector("honua-map");
    const sliderEl = host.querySelector("honua-time-slider");
    expect(mapEl?.getAttribute("projection")).toBe("globe");
    expect(sliderEl?.getAttribute("speeds")).toBe("1,4,10");

    act(() => root.unmount());
    ctx.dispose();
  });

  it("ships Round 6B theme polish: horizontal top/bottom pills, mobile top-right HUD, <=480px status & dark editorial tokens", () => {
    // No 720px/760px cap and horizontal row layout on top/bottom .honua-panel command pills
    expect(HONUA_THEME_CSS).not.toContain("min(720px");
    expect(HONUA_THEME_CSS).not.toContain("min(760px");
    expect(HONUA_THEME_CSS).toContain(
      'honua-exploration[layout="canvas"]>:is([slot="top"],[data-dock="top"],[slot="bottom"],[data-dock="bottom"]).honua-panel{flex-direction:row;align-items:center;gap:8px;flex-wrap:wrap}',
    );
    // Desktop right-dock HUD shift uses :where() so mobile <=900px right:10px wins cleanly
    expect(HONUA_THEME_CSS).toContain(
      'honua-exploration[layout="canvas"]:where(:not([data-collapsed-right]):not([presentation]):has(>:is([slot="right"],[data-dock="right"]))) .honua-map-hud{right:344px}',
    );
    expect(HONUA_THEME_CSS).toContain('honua-exploration[layout="canvas"] .honua-map-hud{right:10px;left:auto}');
    // Ultra-narrow <=480px status badge compaction
    expect(HONUA_THEME_CSS).toContain("@media (max-width:480px){.honua-map-status{font-size:10px;");
    expect(HONUA_THEME_CSS).toContain("max-width:52%");
    // Dark editorial surface-subtle & secondary ink tokens darken scope pills & histogram tracks
    expect(HONUA_THEME_CSS).toContain("--honua-surface-subtle:#26211c");
    expect(HONUA_THEME_CSS).toContain("--honua-ink-secondary:#c9bfb0");
    // Workbench rail excludes [slot] overlays and uses low-specificity :where()
    expect(HONUA_THEME_CSS).toContain(
      ':where(honua-exploration[layout="workbench"]>:not(honua-map):not(honua-feature-inspection):not([slot]))',
    );
  });

  it("colors proportional-symbol features & legend stops by palette when provided", async () => {
    document.body.innerHTML = `
      <honua-exploration source="r6-anomalies" layout="canvas">
        <honua-map preset="proportional-symbol" field="delta" palette="plasma"></honua-map>
        <honua-legend title="Magnitude"></honua-legend>
      </honua-exploration>
    `;
    await flush();

    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const viz = exp.context.getSnapshot().visualization;
    expect(viz?.kind).toBe("proportional-symbol");
    if (viz?.kind === "proportional-symbol") {
      expect(viz.palette).toEqual(["#3b0f70", "#8c2981", "#de4968", "#fe9f6d", "#fcfdbf"]);
    }

    const circles = [...document.querySelectorAll<SVGCircleElement>("honua-map svg circle[data-feature-id]")];
    expect(circles.length).toBe(4);
    const fills = new Set(circles.map((c) => c.getAttribute("fill")));
    expect(fills.size).toBeGreaterThanOrEqual(3);

    const legendDots = [...document.querySelectorAll<HTMLElement>("honua-legend .honua-prop-dot")];
    expect(legendDots).toHaveLength(3);
    expect(legendDots[0].style.background).not.toBe(legendDots[2].style.background);
  });

  it("suppresses redundant 0% delta pill on <honua-indicator where='...'> while keeping non-zero deltas", async () => {
    document.body.innerHTML = `
      <honua-exploration source="r6-anomalies">
        <honua-indicator id="kpi-pos" stat="count" where="delta>0" label="Positive"></honua-indicator>
      </honua-exploration>
    `;
    await flush();

    const exp = document.querySelector<HonuaExplorationElement>("honua-exploration")!;
    const kpi = document.querySelector("#kpi-pos")!;
    // 2 of 4 active match where="delta>0", baseline is also 2 (delta === 0) -> no noisy 0% badge
    expect(kpi.querySelector(".honua-kpi-value")?.textContent?.trim()).toBe("2");
    expect(kpi.querySelector(".honua-kpi-badge")).toBeNull();
    expect(kpi.querySelector(".honua-kpi-sub")?.textContent).toContain("2 of 4 active");

    // External context filter reduces positive subset from 2 to 1 (-50%) -> delta pill appears
    exp.context.setFilter("recent", filter.gte("year", 2025));
    await flush();
    expect(kpi.querySelector(".honua-kpi-value")?.textContent?.trim()).toBe("1");
    expect(kpi.querySelector(".honua-kpi-badge")?.textContent?.trim()).toBe("-50%");

    // clearFilter(ownerId) removes the keyed clause and restores baseline (no 0% pill)
    exp.context.clearFilter("recent");
    await flush();
    expect(kpi.querySelector(".honua-kpi-value")?.textContent?.trim()).toBe("2");
    expect(kpi.querySelector(".honua-kpi-badge")).toBeNull();
  });

  it("exposes clearFilter(ownerId) via useFilters() React hook", () => {
    const ctx = createExplorationContext({ sourceId: "r6-anomalies", features: SAMPLE_ANOMALIES });
    let clearOne: ((ownerId: string) => void) | null = null;
    function Probe() {
      const { clauses, clearFilter } = useFilters();
      clearOne = clearFilter;
      return <span data-count>{Object.keys(clauses).length}</span>;
    }
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        <ExplorationProvider context={ctx}>
          <Probe />
        </ExplorationProvider>,
      );
    });
    act(() => {
      ctx.setFilter("year-f", filter.gte("year", 2024));
    });
    expect(ctx.getSnapshot().features).toHaveLength(2);
    act(() => {
      clearOne?.("year-f");
    });
    expect(ctx.getSnapshot().features).toHaveLength(4);
    act(() => root.unmount());
    ctx.dispose();
  });
});
