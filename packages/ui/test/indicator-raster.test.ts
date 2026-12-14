// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createExplorationContext } from "../src/context.js";
import type { HonuaIndicatorElement } from "../src/elements/indicator.js";
import { defineHonuaElements } from "../src/elements/register.js";

async function flush(): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 10));
}

describe("<honua-indicator> raster KPI mode & aggregation provider", () => {
  beforeEach(() => {
    defineHonuaElements();
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("renders rasterStats mean, min, max, stdDev, and count when source-mode='raster'", async () => {
    const ctx = createExplorationContext({ sourceId: "ndvi-cog" });
    const kpi = document.createElement("honua-indicator") as HonuaIndicatorElement;
    kpi.setAttribute("source-mode", "raster");
    kpi.setAttribute("stat", "mean");
    kpi.setAttribute("decimals", "2");
    kpi.setAttribute("unit", "m");
    kpi.context = ctx;
    document.body.appendChild(kpi);
    await flush();

    expect(kpi.querySelector(".honua-kpi-value")?.textContent).toBe("—");
    expect(kpi.textContent).toContain("No raster stats");

    ctx.setRasterStats({
      min: 12.5,
      max: 1450.25,
      mean: 384.62,
      stdDev: 95.4,
      count: 262_144,
    });
    await flush();

    expect(kpi.querySelector(".honua-kpi-value")?.textContent).toContain("384.62");
    expect(kpi.querySelector(".honua-kpi-value")?.textContent).toContain("m");
    expect(kpi.textContent).toContain("pixels");

    for (const [stat, expected] of [
      ["min", "12.50"],
      ["max", "1,450.25"],
      ["stdDev", "95.40"],
      ["count", "262,144"],
    ] as const) {
      kpi.setAttribute("stat", stat);
      if (stat === "count") kpi.removeAttribute("decimals");
      await flush();
      expect(kpi.querySelector(".honua-kpi-value")?.textContent).toContain(expected);
    }

    ctx.dispose();
  });

  it("renders pushed-down KPI metrics from async WidgetAggregationProvider", async () => {
    const ctx = createExplorationContext({ sourceId: "parquet-10m" });
    ctx.setAggregationProvider({
      async aggregate(req) {
        if (req.kind === "sum") {
          return { value: 12_500_000, baseline: 10_000_000, count: 2_000_000, totalCount: 10_000_000 };
        }
        return null;
      },
    });

    const kpi = document.createElement("honua-indicator") as HonuaIndicatorElement;
    kpi.setAttribute("stat", "sum");
    kpi.setAttribute("field", "value");
    kpi.setAttribute("format", "compact");
    kpi.context = ctx;
    document.body.appendChild(kpi);
    await flush();

    expect(kpi.querySelector(".honua-kpi-value")?.textContent).toBe("12.5M");
    expect(kpi.textContent).toContain("+25%");
    expect(kpi.textContent).toContain("2000000 of 10000000");

    ctx.dispose();
  });
});
