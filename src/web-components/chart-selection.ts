/**
 * The selection model and marks view behind `<honua-chart>`: which bar, slice
 * or point is active, the `honua-chart-select` event that reports it, the
 * exploration filter it projects to, and the accessible markup that shows it.
 *
 * Every mark is a native toggle button (`aria-pressed`), so pointer and
 * keyboard activation are the same click: Tab and Shift+Tab move between
 * marks, Enter or Space toggles one, and Escape clears the selection. The
 * selected mark is outlined, bold and labelled "Selected" rather than only
 * recoloured, and each change is announced through a polite live region.
 *
 * @module
 */

import { themedCss, withThemeTokenDefaults } from "../controls/theme-tokens.js";
import type { FilterClause } from "../exploration/types.js";
import { chartDrawsShape, chartMarkColor, chartShapeStyles, chartShapeSvg } from "./chart-shapes.js";
import type { HonuaChartDatum, HonuaChartMessages, HonuaChartModel } from "./types.js";

/** Name of the event `<honua-chart>` dispatches when its selection changes. */
export const HONUA_CHART_SELECT_EVENT = "honua-chart-select";

/** A numeric bin, for histogram bars. */
export interface HonuaChartBin {
  readonly min: number;
  readonly max: number;
}

/** The activated mark. */
export interface HonuaChartSelection {
  readonly chartId: string;
  readonly kind: HonuaChartModel["kind"];
  readonly index: number;
  /** The datum's `key`, or its label when it has none. */
  readonly category: string | number;
  readonly label: string;
  readonly bin?: HonuaChartBin;
  readonly value: number;
  /** The datum's `series`, or the chart id for a single-series chart. */
  readonly series: string;
}

/** Detail of `honua-chart-select`: the selected mark, or `selected: false` when the selection was cleared. */
export type HonuaChartSelectDetail =
  | (HonuaChartSelection & { readonly selected: true })
  | { readonly selected: false; readonly chartId: string };

/** Build the selection for the datum at `index`, or `undefined` when there is none. */
export function chartSelectionAt(model: HonuaChartModel, index: number): HonuaChartSelection | undefined {
  const datum: HonuaChartDatum | undefined = model.data?.[index];
  if (!datum) return undefined;
  return {
    chartId: model.id,
    kind: model.kind,
    index,
    category: datum.key ?? datum.label,
    label: datum.label,
    ...(datum.bin ? { bin: { min: datum.bin.min, max: datum.bin.max } } : {}),
    value: datum.value,
    series: datum.series ?? model.id,
  };
}

/** The event detail for a selection change. */
export function chartSelectDetail(chartId: string, selection: HonuaChartSelection | undefined): HonuaChartSelectDetail {
  return selection ? { ...selection, selected: true } : { selected: false, chartId };
}

/** The exploration filter a selection stands for: a `between` over a bin, otherwise equality on the category. */
export function chartSelectionFilterClause(
  selection: HonuaChartSelection,
  field: string,
  appliesTo?: ReadonlyArray<string>,
): FilterClause {
  const scope = appliesTo && appliesTo.length > 0 ? { appliesTo } : {};
  if (selection.bin) return { field, operator: "between", value: [selection.bin.min, selection.bin.max], ...scope };
  return { field, operator: "=", value: selection.category, ...scope };
}

/** Whether a selection still names the same mark in a (possibly replaced) model. */
export function chartSelectionMatches(model: HonuaChartModel | undefined, selection: HonuaChartSelection): boolean {
  const current = model ? chartSelectionAt(model, selection.index) : undefined;
  return current?.category === selection.category && current.series === selection.series;
}

/** The live-region text for a selection change. */
export function chartSelectionAnnouncement(
  messages: HonuaChartMessages,
  selection: HonuaChartSelection | undefined,
): string {
  if (!selection) return messages.selectionCleared ?? "Selection cleared.";
  return messages.selected?.(selection.label, selection.value) ?? `${selection.label} selected, ${selection.value}.`;
}

export interface ChartMarksView {
  readonly model: HonuaChartModel;
  readonly selection: HonuaChartSelection | undefined;
  readonly messages: HonuaChartMessages;
  readonly escape: (value: string) => string;
}

function markHtml(view: ChartMarksView, datum: HonuaChartDatum, index: number): string {
  const selected = view.selection?.index === index;
  const marker = `<span class="mark-selected"${selected ? "" : " hidden"}>${view.escape(view.messages.selectedLabel ?? "Selected")}</span>`;
  const glyph = chartDrawsShape(view.model.kind) ? "swatch" : "bar";
  return `<li class="bar-row"><button type="button" class="mark" data-chart-mark="${index}" aria-pressed="${String(selected)}"><span class="mark-label">${view.escape(datum.label)}</span><span class="${glyph} bar-${index}" aria-hidden="true"></span><strong>${view.escape(String(datum.value))}</strong>${marker}</button></li>`;
}

/** The marks list, or the empty notice when the model has no data. */
export function chartMarksHtml(view: ChartMarksView): string {
  const data = view.model.data ?? [];
  if (data.length === 0) {
    const text = view.messages.noData ?? view.model.message ?? "No chart data";
    const role = view.model.status === "error" ? "alert" : "status";
    return `<p class="empty" role="${role}">${view.escape(text)}</p>`;
  }
  const hint = view.messages.selectionHint ?? "Press Enter or Space to filter by a mark, Escape to clear.";
  return `<p class="hint" id="honua-chart-hint">${view.escape(hint)}</p>${chartShapeSvg(view.model)}<ul class="bars" aria-describedby="honua-chart-hint">${data.map((datum, index) => markHtml(view, datum, index)).join("")}</ul>`;
}

const PERCENT = 100;

/** Per-mark bar lengths and colours, as class rules so the markup stays free of inline styles. */
export function chartBarStyles(model: HonuaChartModel, escapeColor: (value: string) => string): string {
  const data = model.data ?? [];
  const max = Math.max(1, ...data.map((datum) => datum.value));
  return data
    .map(
      (datum, index) =>
        `.bar-${index} { --bar: ${(datum.value / max) * PERCENT}%; --bar-color: ${escapeColor(withThemeTokenDefaults(chartMarkColor(model.kind, datum, index)))}; }`,
    )
    .join("\n");
}

function chartLayoutStyles(): string {
  return themedCss`
    :host { direction: inherit; }
    :host([dir="rtl"]) { direction: rtl; }
    .chart {
      border: 1px solid var(--honua-ui-border);
      border-radius: 8px;
      padding-block: 10px;
      padding-inline: 10px;
    }
    .hint { color: var(--honua-ui-muted); font-size: 12px; margin-block: 6px 0; }
    .bars { display: grid; gap: 6px; list-style: none; margin-block: 8px 0; padding: 0; }
    .mark {
      align-items: center;
      background: var(--honua-ui-bg);
      display: grid;
      gap: 8px;
      grid-template-columns: minmax(70px, 1fr) 3fr auto;
      inline-size: 100%;
      text-align: start;
    }
    @media (max-width: 320px) {
      .chart { min-width: 0; }
      .bar-row { grid-template-columns: minmax(0, 1fr); }
      .mark { grid-template-columns: minmax(0, 1fr); }
      .bar { min-width: 0; width: 100%; }
    }
  `;
}

function chartMarkStyles(): string {
  return themedCss`
    .mark:focus-visible { outline: 2px solid var(--honua-ui-accent); outline-offset: 2px; }
    .mark[aria-pressed="true"] { border-width: 2px; font-weight: 700; outline: 2px solid var(--honua-ui-fg); }
    .mark-selected { grid-column: 1 / -1; font-size: 12px; }
    .bar { background: var(--honua-ui-surface); border: 1px solid var(--honua-ui-border); border-radius: 999px; height: 10px; overflow: hidden; position: relative; }
    .bar::before {
      background: var(--bar-color);
      border-radius: inherit;
      content: "";
      inset-block: 0;
      inset-inline-end: auto;
      inset-inline-start: 0;
      position: absolute;
      width: var(--bar);
    }
    @media (forced-colors: active), (prefers-contrast: more) {
      .chart {
        background: Canvas;
        border-color: CanvasText;
        color: CanvasText;
      }
      .bar { background: ButtonFace; outline: 1px solid ButtonText; }
      .bar::before { background: Highlight; }
      .mark[aria-pressed="true"] { outline-color: Highlight; }
    }
  `;
}

export function chartStyles(): string {
  return chartLayoutStyles() + chartMarkStyles() + chartShapeStyles();
}
