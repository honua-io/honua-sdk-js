/**
 * The drawn line and pie of `<honua-chart>`. The drawing is decoration
 * (`aria-hidden`): the mark buttons beside it carry the labels, values,
 * selection state and keyboard access, exactly as they do for bars. A shape
 * can still be clicked, and the selected one is outlined and set apart, not
 * only recoloured.
 *
 * @module
 */

import { themedCss } from "../controls/theme-tokens.js";
import type { HonuaChartDatum, HonuaChartModel } from "./types.js";

/** Series colours when a datum names none; each can be themed with `--honua-chart-series-<n>`. */
const SERIES_COLORS = ["#0072b2", "#e69f00", "#009e73", "#cc79a7", "#56b4e9", "#d55e00"] as const;

const LINE_WIDTH = 100;
const LINE_HEIGHT = 40;
const LINE_INSET = 3;
const FULL_SLICE = 0.9999;
const MIN_DRAWN_SHARE = 0.02;
const FULL_TURN = 2 * Math.PI;

/** Whether `kind` draws a shape beside its marks rather than a bar inside each. */
export function chartDrawsShape(kind: HonuaChartModel["kind"]): kind is "line" | "pie" {
  return kind === "line" || kind === "pie";
}

/** The colour of the mark at `index`: the datum's own, the accent for bars and lines, a series colour for slices. */
export function chartMarkColor(kind: HonuaChartModel["kind"], datum: HonuaChartDatum, index: number): string {
  if (datum.color) return datum.color;
  if (kind !== "pie") return "var(--honua-ui-accent)";
  const slot = index % SERIES_COLORS.length;
  return `var(--honua-chart-series-${slot + 1}, ${SERIES_COLORS[slot]})`;
}

/** The drawn line or pie for `model`, or an empty string for bars. */
export function chartShapeSvg(model: HonuaChartModel): string {
  const data = model.data ?? [];
  if (model.kind === "line") return svg(`0 0 ${LINE_WIDTH} ${LINE_HEIGHT}`, lineShapes(data));
  if (model.kind === "pie") return svg("-1.1 -1.1 2.2 2.2", pieShapes(data));
  return "";
}

function svg(viewBox: string, shapes: string): string {
  return `<svg class="chart-plot" viewBox="${viewBox}" aria-hidden="true" focusable="false">${shapes}</svg>`;
}

function linePoints(data: readonly HonuaChartDatum[]): readonly (readonly [number, number])[] {
  const values = data.map((datum) => datum.value);
  const low = Math.min(0, ...values);
  const span = Math.max(...values, low + 1) - low;
  const step = data.length > 1 ? (LINE_WIDTH - 2 * LINE_INSET) / (data.length - 1) : 0;
  return values.map((value, index) => {
    const x = data.length > 1 ? LINE_INSET + index * step : LINE_WIDTH / 2;
    const y = LINE_HEIGHT - LINE_INSET - ((value - low) / span) * (LINE_HEIGHT - 2 * LINE_INSET);
    return [round(x), round(y)] as const;
  });
}

function lineShapes(data: readonly HonuaChartDatum[]): string {
  const points = linePoints(data);
  const path = `<polyline class="line-path" points="${points.map(([x, y]) => `${x},${y}`).join(" ")}"></polyline>`;
  const dots = points
    .map(
      ([x, y], index) =>
        `<circle class="point bar-${index}" data-chart-shape="${index}" cx="${x}" cy="${y}" r="2"></circle>`,
    )
    .join("");
  return path + dots;
}

/** Each positive value's share of the turn, with a visible minimum so a tiny slice keeps a wedge to click. */
function drawnShares(data: readonly HonuaChartDatum[]): readonly number[] {
  const values = data.map((datum) => Math.max(0, datum.value));
  const total = values.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return values.map(() => 0);
  const widened = values.map((value) => (value > 0 ? Math.max(value / total, MIN_DRAWN_SHARE) : 0));
  const widenedTotal = widened.reduce((sum, share) => sum + share, 0);
  return widened.map((share) => share / widenedTotal);
}

function pieShapes(data: readonly HonuaChartDatum[]): string {
  let start = 0;
  return drawnShares(data)
    .map((share, index) => {
      const d = slicePath(start, share);
      start += share;
      return share > 0 ? `<path class="slice bar-${index}" data-chart-shape="${index}" d="${d}"></path>` : "";
    })
    .join("");
}

/** An SVG path for the slice that starts at `start` and covers `share` of a unit circle, clockwise from the top. */
function slicePath(start: number, share: number): string {
  if (share >= FULL_SLICE) return "M 0 -1 A 1 1 0 1 1 0 1 A 1 1 0 1 1 0 -1 Z";
  const [x1, y1] = onCircle(start);
  const [x2, y2] = onCircle(start + share);
  const large = share > 0.5 ? 1 : 0;
  return `M 0 0 L ${x1} ${y1} A 1 1 0 ${large} 1 ${x2} ${y2} Z`;
}

function onCircle(turns: number): readonly [number, number] {
  const angle = turns * FULL_TURN;
  return [round(Math.sin(angle)), round(-Math.cos(angle))];
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Layout and selection styles for the drawn shapes and the swatches in their mark list. */
export function chartShapeStyles(): string {
  return themedCss`
    .chart-plot { block-size: auto; display: block; inline-size: 100%; margin-block: 8px 0; max-block-size: 160px; overflow: visible; }
    .line-path { fill: none; stroke: var(--honua-ui-accent); stroke-width: 1.2; vector-effect: non-scaling-stroke; }
    .point, .slice { cursor: pointer; fill: var(--bar-color); stroke: var(--honua-ui-bg); stroke-width: 1; vector-effect: non-scaling-stroke; }
    .point[data-selected], .slice[data-selected] { stroke: var(--honua-ui-fg); stroke-width: 3; }
    .slice[data-selected] { transform: scale(1.06); }
    .swatch { background: var(--bar-color); border: 1px solid var(--honua-ui-fg); block-size: 12px; border-radius: 3px; inline-size: 12px; }
    @media (forced-colors: active), (prefers-contrast: more) {
      .line-path { stroke: CanvasText; }
      .point, .slice { stroke: Canvas; }
      .point[data-selected], .slice[data-selected] { stroke: Highlight; }
      .swatch { border-color: CanvasText; }
    }
  `;
}
