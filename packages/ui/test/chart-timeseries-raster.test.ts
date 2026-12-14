// @vitest-environment jsdom
import type { Feature } from "geojson";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createExplorationContext } from "../src/context.js";
import type { HonuaChartElement } from "../src/elements/chart.js";
import { defineHonuaElements } from "../src/elements/register.js";

const TS_FEATURES: Feature[] = [
  {
    type: "Feature",
    id: "t-1",
    geometry: { type: "Point", coordinates: [-156.5, 20.8] },
    properties: { observed_at: "2025-01-01", sales: 100, temp: 20 },
  },
  {
    type: "Feature",
    id: "t-2",
    geometry: { type: "Point", coordinates: [-156.4, 20.82] },
    properties: { observed_at: "2025-01-10", sales: 250, temp: 22 },
  },
  {
    type: "Feature",
    id: "t-3",
    geometry: { type: "Point", coordinates: [-156.3, 20.84] },
    properties: { observed_at: "2025-01-20", sales: 180, temp: 24 },
  },
  {
    type: "Feature",
    id: "t-4",
    geometry: { type: "Point", coordinates: [-156.2, 20.86] },
    properties: { observed_at: "2025-01-30", sales: 320, temp: 26 },
  },
];

async function flush(): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 10));
}

describe("<honua-chart> timeseries, raster histogram & aggregation provider", () => {
  beforeEach(() => {
    defineHonuaElements();
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("renders SVG line + area trend for type='timeseries' and filters via range brush and SVG pointer drag", async () => {
    const ctx = createExplorationContext({ features: TS_FEATURES, sourceId: "ts-test" });
    const chart = document.createElement("honua-chart") as HonuaChartElement;
    chart.setAttribute("type", "timeseries");
    chart.setAttribute("field", "observed_at");
    chart.setAttribute("metric", "sum");
    chart.setAttribute("value-field", "sales");
    chart.context = ctx;
    document.body.appendChild(chart);
    await vi.waitFor(() => {
      expect(chart.querySelector("svg.honua-ts-svg")).not.toBeNull();
    });

    const svg = chart.querySelector("svg.honua-ts-svg");
    expect(svg).not.toBeNull();
    expect(chart.querySelector("path.honua-ts-line")?.getAttribute("d")).toMatch(/^M/);
    expect(chart.querySelector("path.honua-ts-area")?.getAttribute("d")).toMatch(/Z$/);
    expect(chart.querySelectorAll("circle.honua-ts-pt")).toHaveLength(4);

    // Brush via dual-thumb time range slider
    const minThumb = chart.querySelector<HTMLInputElement>('input[data-ts-thumb="min"]')!;
    const maxThumb = chart.querySelector<HTMLInputElement>('input[data-ts-thumb="max"]')!;
    expect(minThumb).not.toBeNull();
    expect(maxThumb).not.toBeNull();

    minThumb.value = String(Date.parse("2025-01-08"));
    maxThumb.value = String(Date.parse("2025-01-22"));
    minThumb.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();

    // Only Jan 10 and Jan 20 fall within 2025-01-08..2025-01-22
    expect(ctx.getSnapshot().features.map((f) => f.id)).toEqual(["t-2", "t-3"]);
    const clearBtn = chart.querySelector<HTMLButtonElement>("[data-chart-reset]");
    expect(clearBtn).not.toBeNull();

    // Clear resets filter
    clearBtn!.click();
    await flush();
    expect(ctx.getSnapshot().features).toHaveLength(4);

    // Brush via pointer drag directly on the SVG plot area (x=36..230 -> middle 50%)
    const tsSvg = chart.querySelector<SVGSVGElement>("svg.honua-ts-svg")!;
    tsSvg.dispatchEvent(new MouseEvent("pointerdown", { clientX: 84, bubbles: true }));
    tsSvg.dispatchEvent(new MouseEvent("pointermove", { clientX: 180, bubbles: true }));
    tsSvg.dispatchEvent(new MouseEvent("pointerup", { clientX: 180, bubbles: true }));
    await flush();

    expect(Object.keys(ctx.getSnapshot().filterClauses)).toHaveLength(1);
    expect(ctx.getSnapshot().features.length).toBeGreaterThan(0);
    expect(ctx.getSnapshot().features.length).toBeLessThan(4);

    ctx.dispose();
  });

  it("renders COG raster band histograms for source-mode='raster' and field='raster'", async () => {
    const ctx = createExplorationContext({ sourceId: "cog-dem" });
    const chart = document.createElement("honua-chart") as HonuaChartElement;
    chart.setAttribute("source-mode", "raster");
    chart.context = ctx;
    document.body.appendChild(chart);
    await flush();

    expect(chart.textContent).toContain("No raster histogram stats");

    ctx.setRasterStats({
      min: 0,
      max: 1000,
      mean: 420,
      stdDev: 180,
      count: 50_000,
      histogram: [
        { min: 0, max: 250, count: 10_000 },
        { min: 250, max: 500, count: 22_000 },
        { min: 500, max: 750, count: 12_000 },
        { min: 750, max: 1000, count: 6_000 },
      ],
    });
    await flush();

    const cols = chart.querySelectorAll(".honua-hist-col");
    expect(cols).toHaveLength(4);
    expect(cols[1].querySelector(".honua-hist-count")?.textContent).toBe("22000");

    // Also works when field="raster" without source-mode
    const chart2 = document.createElement("honua-chart") as HonuaChartElement;
    chart2.setAttribute("type", "histogram");
    chart2.setAttribute("field", "raster");
    chart2.context = ctx;
    document.body.appendChild(chart2);
    await flush();
    expect(chart2.querySelectorAll(".honua-hist-col")).toHaveLength(4);

    ctx.dispose();
  });

  it("consumes pushed-down histogram and timeseries stats from WidgetAggregationProvider with 0 local features", async () => {
    const ctx = createExplorationContext({
      sourceId: "million-rows",
      aggregationProvider: {
        aggregate(req) {
          if (req.kind === "histogram") {
            return {
              bins: [
                { min: 0, max: 50, count: 400_000 },
                { min: 50, max: 100, count: 600_000 },
              ],
            };
          }
          if (req.kind === "timeseries") {
            return {
              points: [
                { time: Date.parse("2025-01-01"), label: "Jan", value: 120_000, count: 500_000 },
                { time: Date.parse("2025-02-01"), label: "Feb", value: 180_000, count: 500_000 },
              ],
            };
          }
          return null;
        },
      },
    });

    const hist = document.createElement("honua-chart") as HonuaChartElement;
    hist.setAttribute("type", "histogram");
    hist.setAttribute("field", "score");
    hist.context = ctx;
    document.body.appendChild(hist);

    const ts = document.createElement("honua-chart") as HonuaChartElement;
    ts.setAttribute("type", "timeseries");
    ts.setAttribute("field", "created_at");
    ts.setAttribute("metric", "sum");
    ts.setAttribute("value-field", "revenue");
    ts.context = ctx;
    document.body.appendChild(ts);
    await vi.waitFor(() => {
      expect(ts.querySelectorAll("circle.honua-ts-pt")).toHaveLength(2);
    });

    expect(hist.querySelectorAll(".honua-hist-col")).toHaveLength(2);
    expect(hist.textContent).toContain("600000");

    expect(ts.querySelectorAll("circle.honua-ts-pt")).toHaveLength(2);
    expect(ts.textContent).toContain("Jan");
    expect(ts.textContent).toContain("Feb");

    ctx.dispose();
  });

  it("cleans up SVG pointer brush on window pointerup outside SVG and on pointercancel", async () => {
    const ctx = createExplorationContext({ features: TS_FEATURES, sourceId: "ts-drag" });
    const chart = document.createElement("honua-chart") as HonuaChartElement;
    chart.setAttribute("type", "timeseries");
    chart.setAttribute("field", "observed_at");
    chart.setAttribute("metric", "sum");
    chart.setAttribute("value-field", "sales");
    chart.context = ctx;
    document.body.appendChild(chart);
    await vi.waitFor(() => {
      expect(chart.querySelector("svg.honua-ts-svg")).not.toBeNull();
    });

    const svg = chart.querySelector<SVGSVGElement>("svg.honua-ts-svg")!;
    const captureSpy = vi.fn();
    const releaseSpy = vi.fn();
    svg.setPointerCapture = captureSpy;
    svg.hasPointerCapture = () => true;
    svg.releasePointerCapture = releaseSpy;

    // Start drag inside SVG, cancel on window -> no filter applied & brush not stuck
    const down1 = new MouseEvent("pointerdown", { clientX: 80, bubbles: true });
    Object.defineProperty(down1, "pointerId", { value: 7 });
    svg.dispatchEvent(down1);
    expect(captureSpy).toHaveBeenCalledWith(7);
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 160 }));
    window.dispatchEvent(new Event("pointercancel"));
    expect(releaseSpy).toHaveBeenCalledWith(7);
    await flush();
    expect(Object.keys(ctx.getSnapshot().filterClauses)).toHaveLength(0);

    // Subsequent window pointermove must not modify brush width
    const brushRect = chart.querySelector<SVGRectElement>(".honua-ts-brush")!;
    expect(brushRect.getAttribute("width")).toBe("0");
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 200 }));
    expect(brushRect.getAttribute("width")).toBe("0");

    // Start drag inside SVG, release on window outside SVG -> commits filter & cleans up
    svg.dispatchEvent(new MouseEvent("pointerdown", { clientX: 84, bubbles: true }));
    window.dispatchEvent(new MouseEvent("pointermove", { clientX: 180 }));
    window.dispatchEvent(new MouseEvent("pointerup", { clientX: 180 }));
    await flush();
    expect(Object.keys(ctx.getSnapshot().filterClauses)).toHaveLength(1);
    expect(ctx.getSnapshot().features.length).toBeLessThan(4);

    ctx.dispose();
  });
});
