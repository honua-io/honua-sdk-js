// @vitest-environment jsdom
import type { Feature } from "geojson";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type ExplorationContext, type WidgetAggregationProvider, createExplorationContext } from "../src/context.js";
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

async function mountTimeseriesChart(
  ctx: ExplorationContext,
  attrs: Readonly<Record<string, string>>,
): Promise<HonuaChartElement> {
  const chart = document.createElement("honua-chart") as HonuaChartElement;
  chart.setAttribute("type", "timeseries");
  for (const [k, v] of Object.entries(attrs)) chart.setAttribute(k, v);
  chart.context = ctx;
  document.body.appendChild(chart);
  await vi.waitFor(() => {
    expect(chart.querySelector("svg.honua-ts-svg")).not.toBeNull();
  });
  return chart;
}

function createProviderStub(): WidgetAggregationProvider {
  return {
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
  };
}

beforeEach(() => {
  defineHonuaElements();
  document.body.innerHTML = "";
});

afterEach(() => {
  document.body.innerHTML = "";
});

it("<honua-chart> renders timeseries SVG and filters via dual-thumb range slider", async () => {
  const ctx = createExplorationContext({ features: TS_FEATURES, sourceId: "ts-test" });
  const chart = await mountTimeseriesChart(ctx, { field: "observed_at", metric: "sum", "value-field": "sales" });

  expect(chart.querySelector("path.honua-ts-line")?.getAttribute("d")).toMatch(/^M/);
  expect(chart.querySelector("path.honua-ts-area")?.getAttribute("d")).toMatch(/Z$/);
  expect(chart.querySelectorAll("circle.honua-ts-pt")).toHaveLength(4);

  const minThumb = chart.querySelector<HTMLInputElement>('input[data-ts-thumb="min"]')!;
  const maxThumb = chart.querySelector<HTMLInputElement>('input[data-ts-thumb="max"]')!;
  minThumb.value = String(Date.parse("2025-01-08"));
  maxThumb.value = String(Date.parse("2025-01-22"));
  minThumb.dispatchEvent(new Event("change", { bubbles: true }));
  await flush();

  expect(ctx.getSnapshot().features.map((f) => f.id)).toEqual(["t-2", "t-3"]);
  chart.querySelector<HTMLButtonElement>("[data-chart-reset]")!.click();
  await flush();
  expect(ctx.getSnapshot().features).toHaveLength(4);
  ctx.dispose();
});

it("<honua-chart> filters timeseries via SVG pointer drag", async () => {
  const ctx = createExplorationContext({ features: TS_FEATURES, sourceId: "ts-brush" });
  const chart = await mountTimeseriesChart(ctx, { field: "observed_at", metric: "sum", "value-field": "sales" });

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

it("<honua-chart> leaves the end of a binned timeseries open when only the start is moved", async () => {
  const features: Feature[] = Array.from({ length: 30 }, (_, index) => ({
    type: "Feature",
    id: index + 1,
    geometry: null as never,
    properties: { observed_at: new Date(Date.UTC(2025, 0, index + 1)).toISOString() },
  }));
  const ctx = createExplorationContext({ features, sourceId: "ts-binned" });
  const chart = await mountTimeseriesChart(ctx, { field: "observed_at", bins: "5" });
  const thumb = (end: string) => chart.querySelector<HTMLInputElement>(`input[data-ts-thumb="${end}"]`)!;
  const move = async (end: string, day: number) => {
    thumb(end).value = String(Date.UTC(2025, 0, day));
    thumb(end).dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
  };
  const shownIds = () => ctx.getSnapshot().features.map(({ id }) => id);
  const labels = () => Object.values(ctx.getSnapshot().filterClauses).map(({ label }) => label);

  await move("min", 20);
  expect(shownIds()).toEqual([20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30]);
  expect(labels()).toEqual(["Observed At: from 2025-01-20"]);
  await move("max", 25);
  expect(shownIds()).toEqual([20, 21, 22, 23, 24, 25]);
  expect(labels()).toEqual(["Observed At: 2025-01-20–2025-01-25"]);
  chart.querySelector<HTMLButtonElement>("[data-chart-reset]")!.click();
  await flush();
  await move("max", 12);
  expect(shownIds()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  expect(labels()).toEqual(["Observed At: up to 2025-01-12"]);
  chart.querySelector<HTMLButtonElement>("[data-chart-reset]")!.click();
  await flush();

  const svg = chart.querySelector<SVGSVGElement>("svg.honua-ts-svg")!;
  svg.dispatchEvent(new MouseEvent("pointerdown", { clientX: 130, bubbles: true }));
  svg.dispatchEvent(new MouseEvent("pointerup", { clientX: 239, bubbles: true }));
  await flush();
  expect(shownIds()).toContain(30);
  expect(shownIds()).not.toContain(1);
  ctx.dispose();
});

async function mountNumericTimeseries(values: readonly number[], bins: string) {
  const features: Feature[] = values.map((moment, index) => ({
    type: "Feature",
    id: index + 1,
    geometry: null as never,
    properties: { moment },
  }));
  const ctx = createExplorationContext({ features, sourceId: "ts-numbers" });
  const chart = await mountTimeseriesChart(ctx, { field: "moment", bins });
  const start = chart.querySelector<HTMLInputElement>('input[data-ts-thumb="min"]')!;
  const clause = () => Object.values(ctx.getSnapshot().filterClauses)[0];
  const moveStart = async (value: number) => {
    start.value = String(value);
    start.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
  };
  const press = async (init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
    start.dispatchEvent(event);
    await flush();
    return event.defaultPrevented;
  };
  return { ctx, clause, moveStart, press };
}

it("<honua-chart> keeps fractions between the whole ends of a timeseries", async () => {
  const { ctx, clause, moveStart } = await mountNumericTimeseries([0, 1.2, 1.6, 2.4, 3], "12");
  await moveStart(1.55);
  expect(clause()).toMatchObject({ expr: { exprs: [{ op: "gte", value: 1.55 }] }, label: "Moment: from 1.55" });
  expect(ctx.getSnapshot().features.map(({ id }) => id)).toEqual([3, 4, 5]);
  ctx.dispose();
});

it("<honua-chart> selects the whole number that the label of a binned timeseries names", async () => {
  const years = Array.from({ length: 30 }, (_, index) => 1990 + index);
  const { ctx, clause, moveStart, press } = await mountNumericTimeseries(years, "5");
  await moveStart(2000.4);
  expect(clause()).toMatchObject({ expr: { exprs: [{ op: "gte", value: 2000 }] }, label: "Moment: from 2000" });
  expect(await press({ key: "ArrowRight" })).toBe(true);
  expect(clause()).toMatchObject({ expr: { exprs: [{ op: "gte", value: 2001 }] } });
  expect(await press({ key: "ArrowLeft", altKey: true })).toBe(false);
  expect(clause()).toMatchObject({ expr: { exprs: [{ op: "gte", value: 2001 }] } });
  ctx.dispose();
});

it("<honua-chart> moves the start of a timeseries by a hundredth of its range with an arrow key", async () => {
  const { ctx, clause, press } = await mountNumericTimeseries([0.5, 1, 2.5], "12");
  await press({ key: "ArrowUp" });
  expect(clause()).toMatchObject({ expr: { exprs: [{ op: "gte", value: 0.52 }] } });
  ctx.dispose();
});

it("<honua-chart> moves both ends of a timeseries of days by one day with the arrow keys, and back", async () => {
  const features: Feature[] = Array.from({ length: 20 }, (_, index) => ({
    type: "Feature",
    id: index + 1,
    geometry: null as never,
    properties: { day: `2025-01-${String(index + 1).padStart(2, "0")}` },
  }));
  const ctx = createExplorationContext({ features, sourceId: "ts-days" });
  const chart = await mountTimeseriesChart(ctx, { field: "day", bins: "24" });
  const press = async (end: string, key: string) => {
    const thumb = chart.querySelector<HTMLInputElement>(`input[data-ts-thumb="${end}"]`)!;
    thumb.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    await flush();
    return Object.values(ctx.getSnapshot().filterClauses).map(({ label }) => label);
  };
  expect(await press("min", "ArrowRight")).toEqual(["Day: from 2025-01-02"]);
  expect(await press("min", "ArrowRight")).toEqual(["Day: from 2025-01-03"]);
  await press("min", "ArrowLeft");
  expect(await press("min", "ArrowLeft")).toEqual([]);
  expect(await press("max", "ArrowLeft")).toEqual(["Day: up to 2025-01-19"]);
  expect(await press("max", "ArrowLeft")).toEqual(["Day: up to 2025-01-18"]);
  await press("max", "ArrowRight");
  expect(await press("max", "ArrowRight")).toEqual([]);
  ctx.dispose();
});

it("<honua-chart> renders COG raster band histograms for source-mode='raster' and field='raster'", async () => {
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

  const chart2 = document.createElement("honua-chart") as HonuaChartElement;
  chart2.setAttribute("type", "histogram");
  chart2.setAttribute("field", "raster");
  chart2.context = ctx;
  document.body.appendChild(chart2);
  await flush();
  expect(chart2.querySelectorAll(".honua-hist-col")).toHaveLength(4);
  ctx.dispose();
});

it("<honua-chart> consumes pushed-down histogram and timeseries stats with 0 local features", async () => {
  const ctx = createExplorationContext({ sourceId: "million-rows", aggregationProvider: createProviderStub() });
  const hist = document.createElement("honua-chart") as HonuaChartElement;
  hist.setAttribute("type", "histogram");
  hist.setAttribute("field", "score");
  hist.context = ctx;
  document.body.appendChild(hist);

  const ts = await mountTimeseriesChart(ctx, { field: "created_at", metric: "sum", "value-field": "revenue" });
  expect(hist.querySelectorAll(".honua-hist-col")).toHaveLength(2);
  expect(hist.textContent).toContain("600000");
  expect(ts.querySelectorAll("circle.honua-ts-pt")).toHaveLength(2);
  expect(ts.textContent).toContain("Jan");
  expect(ts.textContent).toContain("Feb");
  ctx.dispose();
});

const NUMERIC_TS_DATES = [
  Date.parse("2025-01-01T00:00:00Z"),
  Date.parse("2025-01-15T00:00:00Z"),
  Date.parse("2025-01-30T00:00:00Z"),
] as const;

function createNumericTimeseriesContext() {
  const [t1, t2, t3] = NUMERIC_TS_DATES;
  const rows: readonly (readonly [string, number, number])[] = [
    ["n-1", t1, 10],
    ["n-2", t2, 20],
    ["n-3", t3, 30],
  ];
  const features: Feature[] = rows.map(([id, epoch_ms, sales]) => ({
    type: "Feature",
    id,
    geometry: { type: "Point", coordinates: [0, 0] },
    properties: { epoch_ms, sales },
  }));
  const points = rows.map(([, time, value]) => ({ time, value, count: 1 }));
  const ctx = createExplorationContext({
    sourceId: "numeric-ts",
    features,
    aggregationProvider: { aggregate: (req) => (req.kind === "timeseries" ? { points } : null) },
  });
  return { ctx, t1, t3 };
}

it("<honua-chart> preserves numeric time values in provider-backed timeseries brush filters", async () => {
  const { ctx, t1, t3 } = createNumericTimeseriesContext();
  const chart = await mountTimeseriesChart(ctx, { field: "epoch_ms", metric: "sum", "value-field": "sales" });
  const minThumb = chart.querySelector<HTMLInputElement>('input[data-ts-thumb="min"]')!;
  const maxThumb = chart.querySelector<HTMLInputElement>('input[data-ts-thumb="max"]')!;
  minThumb.value = String(t1 + 86_400_000);
  maxThumb.value = String(t3 - 86_400_000);
  minThumb.dispatchEvent(new Event("change", { bubbles: true }));
  await flush();

  const clause = Object.values(ctx.getSnapshot().filterClauses)[0];
  expect(clause?.expr.op).toBe("and");
  if (clause?.expr.op === "and") {
    expect(typeof (clause.expr.exprs[0] as { value: unknown }).value).toBe("number");
    expect(typeof (clause.expr.exprs[1] as { value: unknown }).value).toBe("number");
  }
  expect(ctx.getSnapshot().features.map((f) => f.id)).toEqual(["n-2"]);
  ctx.dispose();
});

it("<honua-chart> takes no drag or click once the page switches that off", async () => {
  const ctx = createExplorationContext({ features: TS_FEATURES, sourceId: "ts-off" });
  const chart = await mountTimeseriesChart(ctx, { field: "observed_at", metric: "sum", "value-field": "sales" });
  chart.setAttribute("cross-filter", "false");
  const svg = chart.querySelector<SVGSVGElement>("svg.honua-ts-svg")!;
  svg.dispatchEvent(new MouseEvent("pointerdown", { clientX: 84, bubbles: true }));
  window.dispatchEvent(new MouseEvent("pointerup", { clientX: 180 }));
  await flush();
  expect(Object.keys(ctx.getSnapshot().filterClauses)).toHaveLength(0);

  for (const [name, value] of [
    ["type", "scatter"],
    ["x-field", "sales"],
    ["y-field", "temp"],
  ])
    chart.setAttribute(name, value);
  chart.setAttribute("publish", "none");
  await vi.waitFor(() => expect(chart.querySelector("[data-scatter-idx]")).not.toBeNull());
  chart.querySelector("[data-scatter-idx]")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await flush();
  expect(ctx.getSnapshot().selectedFeatureId).toBeNull();
  ctx.dispose();
});

it("<honua-chart> cleans up SVG pointer brush on window pointercancel and outside pointerup", async () => {
  const ctx = createExplorationContext({ features: TS_FEATURES, sourceId: "ts-drag" });
  const chart = await mountTimeseriesChart(ctx, { field: "observed_at", metric: "sum", "value-field": "sales" });
  const svg = chart.querySelector<SVGSVGElement>("svg.honua-ts-svg")!;
  const [captureSpy, releaseSpy] = [vi.fn(), vi.fn()];
  Object.assign(svg, {
    setPointerCapture: captureSpy,
    hasPointerCapture: () => true,
    releasePointerCapture: releaseSpy,
  });

  const down = new MouseEvent("pointerdown", { clientX: 80, bubbles: true });
  Object.defineProperty(down, "pointerId", { value: 7 });
  svg.dispatchEvent(down);
  expect(captureSpy).toHaveBeenCalledWith(7);
  window.dispatchEvent(new MouseEvent("pointermove", { clientX: 160 }));
  window.dispatchEvent(new Event("pointercancel"));
  expect(releaseSpy).toHaveBeenCalledWith(7);
  await flush();
  expect(Object.keys(ctx.getSnapshot().filterClauses)).toHaveLength(0);

  const brushRect = chart.querySelector<SVGRectElement>(".honua-ts-brush")!;
  window.dispatchEvent(new MouseEvent("pointermove", { clientX: 200 }));
  expect(brushRect.getAttribute("width")).toBe("0");

  svg.dispatchEvent(new MouseEvent("pointerdown", { clientX: 84, bubbles: true }));
  window.dispatchEvent(new MouseEvent("pointermove", { clientX: 180 }));
  window.dispatchEvent(new MouseEvent("pointerup", { clientX: 180 }));
  await flush();
  expect(Object.keys(ctx.getSnapshot().filterClauses)).toHaveLength(1);
  expect(ctx.getSnapshot().features.length).toBeLessThan(4);
  ctx.dispose();
});

it("<honua-chart> renders empty state for explicit empty provider points and bins even with local features", async () => {
  const emptyProvider: WidgetAggregationProvider = {
    aggregate(req) {
      if (req.kind === "timeseries") return { points: [] };
      if (req.kind === "histogram") return { bins: [] };
      return null;
    },
  };
  const ctx = createExplorationContext({
    sourceId: "empty-agg",
    features: TS_FEATURES,
    aggregationProvider: emptyProvider,
  });

  const hist = document.createElement("honua-chart") as HonuaChartElement;
  hist.setAttribute("type", "histogram");
  hist.setAttribute("field", "sales");
  hist.context = ctx;
  document.body.appendChild(hist);
  await flush();
  expect(hist.querySelectorAll(".honua-hist-col")).toHaveLength(0);
  expect(hist.querySelector(".honua-empty")?.textContent).toContain("No numeric values");
  expect(hist.textContent).toContain("0 bins");

  const ts = document.createElement("honua-chart") as HonuaChartElement;
  ts.setAttribute("type", "timeseries");
  ts.setAttribute("field", "observed_at");
  ts.setAttribute("metric", "sum");
  ts.setAttribute("value-field", "sales");
  ts.context = ctx;
  document.body.appendChild(ts);
  await vi.waitFor(() => {
    expect(ts.querySelector(".honua-empty")?.textContent).toContain("No time values");
  });
  expect(ts.querySelector("svg.honua-ts-svg")).toBeNull();
  expect(ts.textContent).toContain("0 pts");
  ctx.dispose();
});
