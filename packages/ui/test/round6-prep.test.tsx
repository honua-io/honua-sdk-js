// @vitest-environment jsdom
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
import { ExplorationProvider } from "@honua/ui/react";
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
    const evenBreaks = computeAutoBreaks(signedFeatures, "delta", 5, "quantile", undefined, "blue-neutral-rust");
    expect(evenBreaks).toHaveLength(4);
    expect(evenBreaks[0]).toBe(-evenBreaks[3]);
    expect(evenBreaks[1]).toBe(-evenBreaks[2]);
    expect(evenBreaks[1]).toBeLessThan(0);
    expect(evenBreaks[2]).toBeGreaterThan(0);

    // 4 buckets -> 3 symmetric thresholds with 0 at center
    const oddBreaks = computeAutoBreaks(signedFeatures, "delta", 4, "equal-interval", undefined, "blue-neutral-rust");
    expect(oddBreaks).toHaveLength(3);
    expect(oddBreaks[1]).toBe(0);
    expect(oddBreaks[0]).toBe(-oddBreaks[2]);

    // Non-diverging palette does NOT force symmetry around 0
    const seqBreaks = computeAutoBreaks(signedFeatures, "delta", 4, "equal-interval", undefined, "blues");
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
});
