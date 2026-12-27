import { escapeHtml } from "@honua/sdk";
import { aggregateMetric, formatLabel, formatMetricValue, formatTick } from "@honua/sdk/cartography";
import type { QueryFeature } from "@honua/sdk/query";
import type { WidgetAggregationResult } from "../context-aggregation.js";
import type { ExplorationContext } from "../context.js";
import type { PartHandler } from "../paint.js";
import type { ExplorationSnapshot, MetricStat } from "../types.js";
import { moveWithArrow, rangeFilter } from "./range-filter.js";

export interface TimeseriesChartCfg {
  readonly vf?: string;
  readonly st: MetricStat;
  readonly l: string;
  readonly f: string | undefined;
  readonly ow: string;
  readonly xo: boolean;
  readonly ig: boolean;
}

type ListenToParts = <Part extends Element>(selector: string, handler: PartHandler<Part>, type: string) => void;

export type TimeseriesRenderRuntime = readonly [
  el: HTMLElement,
  cx: ExplorationContext | null,
  snap: ExplorationSnapshot,
  field: string,
  bins: number,
  actorId: string,
  vis: readonly QueryFeature[],
  paint: (body: string, act: string) => void,
  answer: WidgetAggregationResult | null,
  on: ListenToParts,
];

interface TimeseriesRenderHost {
  readonly el: HTMLElement;
  readonly cx: ExplorationContext | null;
  readonly snap: ExplorationSnapshot;
  readonly field: string;
  readonly valueField?: string;
  readonly stat: MetricStat;
  readonly bins: number;
  readonly label: string;
  readonly format: string | undefined;
  readonly owner: string;
  readonly actorId: string;
  readonly crossFilter: boolean;
  readonly ignoreFilters: boolean;
  readonly vis: readonly QueryFeature[];
  readonly paint: (body: string, act: string) => void;
  readonly answer: WidgetAggregationResult | null;
  readonly on: ListenToParts;
}

type TsPoint = readonly [number, number, string?];

interface TimeFormatInfo {
  readonly numeric: boolean;
  readonly dateOnly: boolean;
}

interface TsPlotModel {
  readonly points: readonly TsPoint[];
  readonly minT: number;
  readonly maxT: number;
  readonly spanT: number;
  readonly minV: number;
  readonly maxV: number;
  readonly curLo: number;
  readonly curHi: number;
  readonly bx0: number;
  readonly bx1: number;
  readonly hasActive: boolean;
  /** Whether the field holds whole numbers only. A chosen end is then a whole number too. */
  readonly isWhole: boolean;
  readonly timeFormat: TimeFormatInfo;
  readonly formatTime: (t: number) => string;
  readonly coords: readonly (readonly [number, number, TsPoint])[];
}

const ONE_DAY = 86_400_000;

type ApplyRangeFn = (a: number, b: number) => void;

function parseTimeValue(raw: unknown): number {
  return typeof raw === "number" ? (Number.isFinite(raw) ? raw : Number.NaN) : Date.parse(String(raw ?? ""));
}

/** A moment at which no row has a valid value is left out. */
const pointOf = (time: number, value: number | null, label?: string): TsPoint[] =>
  value === null || !Number.isFinite(time) || !Number.isFinite(value) ? [] : [[time, value, label]];

function collectLocalPoints(host: TimeseriesRenderHost): TsPoint[] {
  const rows = host.vis
    .map((f) => [parseTimeValue((f.properties as Record<string, unknown> | null)?.[host.field]), f] as const)
    .filter(([t]) => Number.isFinite(t))
    .sort((a, b) => a[0] - b[0]);
  if (!rows.length) return [];
  const t0 = rows[0][0];
  const uniqueCount = new Set(rows.map(([t]) => t)).size;
  const step = uniqueCount > host.bins ? (rows.at(-1)![0] - t0) / host.bins || 1 : 0;
  const buckets = new Map<number, QueryFeature[]>();
  for (const [t, feat] of rows) {
    const key = step ? t0 + (Math.min(host.bins - 1, Math.floor((t - t0) / step)) + 0.5) * step : t;
    const list = buckets.get(key);
    if (list) list.push(feat);
    else buckets.set(key, [feat]);
  }
  return [...buckets].flatMap(([t, feats]) => pointOf(t, aggregateMetric(feats, host.stat, host.valueField)));
}

function collectTimeseriesPoints(host: TimeseriesRenderHost): TsPoint[] {
  if (Array.isArray(host.answer?.points)) {
    return host.answer.points.flatMap((p) => pointOf(p.time, p.value, p.label)).sort((a, b) => a[0] - b[0]);
  }
  return collectLocalPoints(host);
}

function findSampleTimeValue(host: TimeseriesRenderHost): unknown {
  for (const list of [host.vis, host.snap.features, host.snap.allFeatures]) {
    for (const feat of list) {
      const raw = (feat.properties as Record<string, unknown> | null)?.[host.field];
      if (raw != null && raw !== "") return raw;
    }
  }
  return undefined;
}

function detectTimeFormat(host: TimeseriesRenderHost, points: readonly TsPoint[]): TimeFormatInfo {
  const sample = findSampleTimeValue(host);
  if (typeof sample === "number") return { numeric: true, dateOnly: false };
  if (typeof sample === "string") return { numeric: false, dateOnly: sample.trim().length === 10 };
  const fieldMeta = host.snap.fields.find((f) => f.name === host.field);
  if (fieldMeta?.type === "number") return { numeric: true, dateOnly: false };
  const allSmallNumeric = points.length > 0 && points.every((p) => Number.isFinite(p[0]) && Math.abs(p[0]) < 1e9);
  return { numeric: allSmallNumeric, dateOnly: false };
}

function readActiveBounds(host: TimeseriesRenderHost, minT: number, maxT: number): readonly [number, number, boolean] {
  const clause = host.ignoreFilters ? undefined : host.snap.filterClauses[host.owner];
  let curLo = minT;
  let curHi = maxT;
  if (clause?.expr.op === "and") {
    for (const expr of clause.expr.exprs) {
      const val = "value" in expr ? parseTimeValue(expr.value) : Number.NaN;
      if (!Number.isFinite(val)) continue;
      if (expr.op === "gte") curLo = val;
      else if (expr.op === "lte") curHi = val;
    }
  }
  return [curLo, curHi, Boolean(clause)];
}

function holdsWholeNumbers(host: TimeseriesRenderHost, points: readonly TsPoint[]): boolean {
  const stored = host.vis
    .map((f) => parseTimeValue((f.properties as Record<string, unknown> | null)?.[host.field]))
    .filter(Number.isFinite);
  return (stored.length ? stored : points.map(([time]) => time)).every(Number.isInteger);
}

function buildPlotModel(host: TimeseriesRenderHost, points: readonly TsPoint[]): TsPlotModel {
  const minT = points[0][0];
  const maxT = points.at(-1)![0];
  const spanT = maxT - minT || 1;
  const minV = Math.min(0, ...points.map((p) => p[1]));
  const maxV = Math.max(...points.map((p) => p[1]));
  const spanV = maxV - minV || 1;
  const toX = (t: number) => +(36 + ((t - minT) / spanT) * 194).toFixed(1);
  const toY = (v: number) => +(104 - ((v - minV) / spanV) * 94).toFixed(1);
  const timeFormat = detectTimeFormat(host, points);
  const formatTime = (t: number) => {
    if (timeFormat.numeric && Math.abs(maxT) < 1e9) return `${Math.round(t)}`;
    const d = new Date(t);
    return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : String(t);
  };
  const [curLo, curHi, hasActive] = readActiveBounds(host, minT, maxT);
  return {
    points,
    minT,
    maxT,
    spanT,
    minV,
    maxV,
    curLo,
    curHi,
    bx0: toX(Math.max(minT, curLo)),
    bx1: toX(Math.min(maxT, curHi)),
    hasActive,
    isWhole: holdsWholeNumbers(host, points),
    timeFormat,
    formatTime,
    coords: points.map((p) => [toX(p[0]), toY(p[1]), p] as const),
  };
}

function buildTimeseriesSvg(host: TimeseriesRenderHost, model: TsPlotModel): string {
  const lineD = model.coords.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");
  const startLabel = model.points[0][2] ?? model.formatTime(model.minT);
  const endLabel = model.points.at(-1)![2] ?? model.formatTime(model.maxT);
  const brushW = model.hasActive ? Math.max(2, model.bx1 - model.bx0) : 0;
  const circles = model.coords
    .map(
      ([x, y, p]) =>
        `<circle class="honua-ts-pt" cx="${x}" cy="${y}" r="2.8" stroke="none"><title>${escapeHtml(`${p[2] ?? model.formatTime(p[0])}: ${formatMetricValue(p[1], { format: host.format })}`)}</title></circle>`,
    )
    .join("");
  return `<svg class="honua-scatter honua-ts-svg"${canBrush(host, model) ? " data-ts-brush" : ""} viewBox="0 0 240 128" role="img" aria-label="${escapeHtml(host.label)}"><path class="honua-scatter-ax" d="M36 8V104H230" fill="none"/><text class="honua-scatter-tick" x="32" y="15" text-anchor="end">${escapeHtml(formatTick(model.maxV))}</text><text class="honua-scatter-tick" x="32" y="104" text-anchor="end">${escapeHtml(formatTick(model.minV))}</text><text class="honua-scatter-tick" x="36" y="117">${escapeHtml(startLabel)}</text><text class="honua-scatter-tick" x="230" y="117" text-anchor="end">${escapeHtml(endLabel)}</text><g style="color:var(--honua-accent)" fill="currentColor" stroke="currentColor"><path class="honua-ts-area" d="${lineD} L${model.coords.at(-1)![0]} 104 L${model.coords[0][0]} 104 Z" fill-opacity=".18" stroke="none"/><path class="honua-ts-line" d="${lineD}" fill="none" stroke-width="1.8"/><rect class="honua-ts-brush" x="${model.bx0}" y="10" width="${brushW}" height="94" fill-opacity=".22"/>${circles}</g></svg>`;
}

function buildRangeSliders(host: TimeseriesRenderHost, model: TsPlotModel): string {
  if (model.maxT <= model.minT) return "";
  const lp = ((model.curLo - model.minT) / model.spanT) * 100;
  const hp = ((model.curHi - model.minT) / model.spanT) * 100;
  const dis = host.crossFilter ? "" : " disabled";
  // Only steps of one between whole numbers surely end at the maximum.
  const step = model.isWhole && [model.minT, model.maxT].every(Number.isInteger) && model.spanT <= 100 ? 1 : "any";
  const fieldLabel = escapeHtml(formatLabel(host.field));
  return `<div class="honua-range-sliders"><span class="honua-range-track"><span class="honua-range-fill" style="left:${lp.toFixed(1)}%;width:${Math.max(0, hp - lp).toFixed(1)}%"></span></span><input type="range" class="honua-range-in" data-ts-thumb="min" min="${model.minT}" max="${model.maxT}" step="${step}" value="${model.curLo}" aria-label="Minimum ${fieldLabel}"${dis}/><input type="range" class="honua-range-in" data-ts-thumb="max" min="${model.minT}" max="${model.maxT}" step="${step}" value="${model.curHi}" aria-label="Maximum ${fieldLabel}"${dis}/></div>`;
}

/** The moment at a place in the plot. The right edge is the last moment itself, without a rounding error. */
const timeAt = (x: number, { minT, maxT, spanT }: TsPlotModel): number =>
  x >= 230 ? maxT : minT + ((x - 36) / 194) * spanT;

const canBrush = (host: TimeseriesRenderHost, { minT, maxT }: TsPlotModel): boolean => host.crossFilter && maxT > minT;

function bindSliderEvents(host: TimeseriesRenderHost, model: TsPlotModel, apply: ApplyRangeFn): void {
  const read = (end: "min" | "max") =>
    Number(host.el.querySelector<HTMLInputElement>(`input[data-ts-thumb="${end}"]`)?.value);
  host.on("input[data-ts-thumb]", () => apply(read("min"), read("max")), "change");
  const leastMove = model.timeFormat.dateOnly ? ONE_DAY : model.isWhole ? 1 : 0;
  host.on("input[data-ts-thumb]", (_slider, event) => moveWithArrow(event, leastMove), "keydown");
}

function releaseCapture(svgEl: SVGSVGElement, pointerId: number | null): void {
  if (pointerId === null) return;
  try {
    if (svgEl.hasPointerCapture?.(pointerId)) svgEl.releasePointerCapture?.(pointerId);
  } catch {}
}

function toPlotSvgX(svgEl: SVGSVGElement, ev: PointerEvent): number {
  const r = svgEl.getBoundingClientRect();
  return Math.max(36, Math.min(230, r.width > 0 ? ((ev.clientX - r.left) / r.width) * 240 : ev.clientX));
}

function capturePointer(svgEl: SVGSVGElement, ev: PointerEvent): number | null {
  if (typeof ev.pointerId !== "number") return null;
  try {
    svgEl.setPointerCapture?.(ev.pointerId);
    return ev.pointerId;
  } catch {
    return null;
  }
}

function resetBrushRect(rectEl: SVGRectElement, model: TsPlotModel): void {
  rectEl.setAttribute("x", String(model.bx0));
  rectEl.setAttribute("width", String(model.hasActive ? Math.max(2, model.bx1 - model.bx0) : 0));
}

function bindSvgBrushEvents(host: TimeseriesRenderHost, model: TsPlotModel, apply: ApplyRangeFn): void {
  const winEvents = ["pointermove", "pointerup", "pointercancel"] as const;
  const svgEl = host.el.querySelector<SVGSVGElement>(".honua-ts-svg")!;
  const rectEl = svgEl.querySelector<SVGRectElement>(".honua-ts-brush")!;
  let startX: number | null = null;
  let pointerId: number | null = null;
  const cleanup = () => {
    releaseCapture(svgEl, pointerId);
    pointerId = null;
    for (const type of winEvents) window.removeEventListener(type, onWin);
  };
  const onWin = (ev: PointerEvent) => {
    if (startX === null || !svgEl.isConnected || ev.type === "pointercancel") {
      startX = null;
      if (ev.type === "pointercancel") resetBrushRect(rectEl, model);
      return cleanup();
    }
    const x = toPlotSvgX(svgEl, ev);
    rectEl.setAttribute("x", String(Math.min(startX, x)));
    rectEl.setAttribute("width", String(Math.abs(x - startX)));
    if (ev.type !== "pointerup") return;
    const origin = startX;
    startX = null;
    cleanup();
    if (Math.abs(x - origin) >= 3) {
      apply(timeAt(origin, model), timeAt(x, model));
    }
  };
  const onDown = (ev: PointerEvent) => {
    if (ev.button !== 0) return;
    startX = toPlotSvgX(svgEl, ev);
    pointerId = capturePointer(svgEl, ev);
    rectEl.setAttribute("x", String(startX));
    rectEl.setAttribute("width", "0");
    for (const type of winEvents) window.addEventListener(type, onWin);
  };
  host.on("[data-ts-brush]", (_svg, ev) => onDown(ev as PointerEvent), "pointerdown");
}

function toRenderHost(cfg: TimeseriesChartCfg, rt: TimeseriesRenderRuntime): TimeseriesRenderHost {
  return {
    el: rt[0],
    cx: rt[1],
    snap: rt[2],
    field: rt[3],
    bins: rt[4],
    actorId: rt[5],
    vis: rt[6],
    paint: rt[7],
    answer: rt[8],
    on: rt[9],
    valueField: cfg.vf,
    stat: cfg.st,
    label: cfg.l,
    format: cfg.f,
    owner: cfg.ow,
    crossFilter: cfg.xo,
    ignoreFilters: cfg.ig,
  };
}

export function renderTimeseriesChart(cfg: TimeseriesChartCfg, rt: TimeseriesRenderRuntime): void {
  const host = toRenderHost(cfg, rt);
  const fieldLabel = formatLabel(host.field);
  const points = collectTimeseriesPoints(host);
  if (!points.length) {
    host.paint(
      `<div class="honua-empty">No time values for ${escapeHtml(fieldLabel)}.</div>`,
      '<span class="honua-panel-meta">0 pts</span>',
    );
    return;
  }
  const model = buildPlotModel(host, points);
  const resetBtn =
    '<button type="button" class="honua-btn honua-btn-ghost honua-btn-sm" data-chart-reset>Clear</button>';
  host.paint(
    `${buildTimeseriesSvg(host, model)}${buildRangeSliders(host, model)}`,
    model.hasActive ? resetBtn : `<span class="honua-panel-meta">${points.length} pts</span>`,
  );
  if (!canBrush(host, model)) return;
  const { isWhole, formatTime } = model;
  const { numeric, dateOnly } = model.timeFormat;
  const encodeTime = (t: number) => {
    if (numeric) return isWhole ? Math.round(t) : t;
    return new Date(t).toISOString().slice(0, dateOnly ? 10 : 24);
  };
  const isFraction = numeric && !isWhole && Math.abs(model.maxT) < 1e9;
  const apply: ApplyRangeFn = (a, b) => {
    const { expr, label } = rangeFilter({
      field: host.field,
      chosen: a <= b ? [a, b] : [b, a],
      limits: [model.minT, model.maxT],
      encode: encodeTime,
      textOf: (t) => (isFraction ? `${Number(t.toPrecision(6))}` : formatTime(t)),
    });
    host.cx?.setFilter(host.owner, expr, { actorId: host.actorId, label });
  };
  bindSliderEvents(host, model, apply);
  bindSvgBrushEvents(host, model, apply);
}
