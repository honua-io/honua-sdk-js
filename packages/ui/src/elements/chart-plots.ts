import { escapeHtml, filter } from "@honua/sdk";
import type { FilterExpr } from "@honua/sdk";
import { type NumericBinsModel, type ScatterPointItem, buildScatterModel } from "@honua/sdk/cartography";
import { storedIdOf } from "../context-aggregation.js";
import { getFeatureId } from "../context.js";
import { emptyHtml, formatLabel, formatMetricValue, formatTick, metaHtml } from "../format.js";
import type { ExplorationSnapshot } from "../types.js";

/** The chart that shows a plot. */
export interface PlotHost {
  readonly el: HTMLElement;
  readonly label: string;
  readonly formatOf: (field: string) => string | undefined;
  readonly paint: (body: string, action: string) => void;
  readonly on: (selector: string, handler: (el: Element, event: Event) => void, type?: string) => void;
}

export interface ScatterPlot {
  readonly snap: ExplorationSnapshot;
  readonly rows: Parameters<typeof buildScatterModel>[0];
  readonly fields: readonly [string, string];
  readonly pick: (point: ScatterPointItem) => void;
}

function bindScatter({ on }: PlotHost, points: readonly ScatterPointItem[], pick: ScatterPlot["pick"]): void {
  const pickAt = (el: Element) => {
    const point = points[Number(el.getAttribute("data-scatter-idx"))];
    if (point) pick(point);
  };
  on("[data-scatter-idx]", pickAt);
  on(
    "[data-scatter-idx]",
    (el, event) => {
      const { key } = event as KeyboardEvent;
      if (key !== "Enter" && key !== " ") return;
      event.preventDefault();
      pickAt(el);
    },
    "keydown",
  );
}

function scatterPointHtml(point: ScatterPointItem, index: number, look: { isSelected: boolean; values: string }) {
  const id = storedIdOf(point.feature);
  const tip = escapeHtml(`${id && `${id}: `}${look.values}`);
  return `<circle class="honua-scatter-pt${look.isSelected ? " is-selected" : ""}" data-scatter-idx="${index}" data-feature-id="${escapeHtml(point.id)}" cx="${point.cx}" cy="${point.cy}" r="${look.isSelected ? 5 : 3.5}" fill="${escapeHtml(point.color)}" tabindex="0" role="button" aria-label="${tip}"><title>${tip}</title></circle>`;
}

export function renderScatter(host: PlotHost, { snap, rows, fields, pick }: ScatterPlot): void {
  const { visualization, categoryColors, selectedFeatureId } = snap;
  const colorField = snap.colorField ?? (visualization && "field" in visualization ? visualization.field : null);
  const model = buildScatterModel(rows, fields, { colorField, categoryColors, getId: getFeatureId });
  if (!model) {
    const [x, y] = fields.map((field) => escapeHtml(formatLabel(field)));
    host.paint(emptyHtml(`No numeric pairs for ${x} & ${y}.`), metaHtml("0 pts"));
    return;
  }
  const [xFormat, yFormat] = fields.map(host.formatOf);
  const tick = (n: number) => escapeHtml(formatTick(n));
  const points = model.points.map((point, index) => {
    const values = `${formatMetricValue(point.x, { format: xFormat })}, ${formatMetricValue(point.y, { format: yFormat })}`;
    return scatterPointHtml(point, index, { isSelected: selectedFeatureId === point.id, values });
  });
  host.paint(
    `<svg class="honua-scatter" viewBox="0 0 240 128" role="img" aria-label="${escapeHtml(host.label)}"><path class="honua-scatter-ax" d="M36 8V104H230" fill="none"/><text class="honua-scatter-tick" x="32" y="15" text-anchor="end">${tick(model.maxY)}</text><text class="honua-scatter-tick" x="32" y="104" text-anchor="end">${tick(model.minY)}</text><text class="honua-scatter-tick" x="36" y="117">${tick(model.minX)}</text><text class="honua-scatter-tick" x="133" y="117" text-anchor="middle">${tick((model.minX + model.maxX) / 2)}</text><text class="honua-scatter-tick" x="230" y="117" text-anchor="end">${tick(model.maxX)}</text>${points.join("")}</svg>`,
    metaHtml(`${points.length} pts`),
  );
  bindScatter(host, model.points, pick);
}

export interface RangePlot {
  readonly model: NumericBinsModel;
  readonly field: string;
  readonly isEnabled: boolean;
  readonly action: string;
  readonly choose: (expr: FilterExpr | null, label: string) => void;
}

const thumbValues = (el: HTMLElement): number[] =>
  [...el.querySelectorAll<HTMLInputElement>("[data-range-thumb]")].map(({ value }) => Number(value));

export function renderRange(host: PlotHost, { model, field, isEnabled, action, choose }: RangePlot): void {
  const { min, max, curLo, curHi, loPct, hiPct, items, sliderStep } = model;
  const label = escapeHtml(formatLabel(field));
  const format = host.formatOf(field);
  const text = (value: number) => formatMetricValue(value, { format });
  const thumbs = thumbValues(host.el);
  // Each thumb keeps its place when the user has dragged one past the other.
  const isShown = Math.min(...thumbs) === curLo && Math.max(...thumbs) === curHi;
  const [first, second] = isShown ? thumbs : [curLo, curHi];
  const thumb = (end: string, name: string, value: number) =>
    `<input type="range" class="honua-range-in" data-range-thumb="${end}" min="${min}" max="${max}" step="${sliderStep}" value="${value}" aria-label="${name} ${label}"${isEnabled ? "" : " disabled"}/>`;
  const bars = items.map(
    ({ mid, pct }) =>
      `<span class="honua-range-bar${mid >= curLo && mid <= curHi ? " is-in" : ""}" style="height:${pct}%"></span>`,
  );
  host.paint(
    `<div class="honua-range-wrap"><div class="honua-range-hist" aria-hidden="true">${bars.join("")}</div><div class="honua-range-sliders"><span class="honua-range-track"><span class="honua-range-fill" style="left:${loPct.toFixed(1)}%;width:${Math.max(0, hiPct - loPct).toFixed(1)}%"></span></span>${thumb("min", "Minimum", first)}${thumb("max", "Maximum", second)}</div><div class="honua-range-readout"><span data-range-lo>${escapeHtml(text(curLo))}</span><span>–</span><span data-range-hi>${escapeHtml(text(curHi))}</span></div></div>`,
    action,
  );
  const applyThumbs = () => {
    const [lo, hi] = thumbValues(host.el).sort((a, b) => a - b);
    const expr = lo <= min && hi >= max ? null : filter.and(filter.gte(field, lo), filter.lte(field, hi));
    choose(expr, `${formatLabel(field)}: ${text(lo)}–${text(hi)}`);
  };
  host.on("[data-range-thumb]", applyThumbs, "input");
}
