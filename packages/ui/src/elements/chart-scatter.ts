import { escapeHtml } from "@honua/sdk";
import {
  type ScatterModel,
  type ScatterModelOptions,
  type ScatterPointItem,
  buildScatterModel,
  formatMetricValue,
  formatTick,
} from "@honua/sdk/cartography";
import type { QueryFeature } from "@honua/sdk/query";
import type { ExplorationSnapshot } from "../types.js";

export interface ScatterView extends Pick<ScatterModelOptions, "getId"> {
  readonly snapshot: ExplorationSnapshot;
  readonly label: string;
  /** The formats of the horizontal and the vertical value. */
  readonly formats: readonly [string | undefined, string | undefined];
  /** The id that the source gave a row, or an empty text. */
  readonly storedIdOf: (row: QueryFeature) => string;
}

function describePoint({ feature, x, y }: ScatterPointItem, { formats, storedIdOf }: ScatterView): string {
  const id = storedIdOf(feature);
  const [across, up] = [x, y].map((value, axis) => formatMetricValue(value, { format: formats[axis] }));
  return `${id && `${id}: `}${across}, ${up}`;
}

function pointSvg(point: ScatterPointItem, index: number, view: ScatterView): string {
  const isSelected = view.snapshot.selectedFeatureId === point.id;
  const tip = escapeHtml(describePoint(point, view));
  return `<circle class="honua-scatter-pt${isSelected ? " is-selected" : ""}" data-scatter-idx="${index}" data-feature-id="${escapeHtml(point.id)}" cx="${point.cx}" cy="${point.cy}" r="${isSelected ? 5 : 3.5}" fill="${escapeHtml(point.color)}" tabindex="0" role="button" aria-label="${tip}"><title>${tip}</title></circle>`;
}

function scatterSvg(model: ScatterModel, view: ScatterView): string {
  const { minX, maxX, minY, maxY, points } = model;
  const tick = (place: string, value: number) =>
    `<text class="honua-scatter-tick" ${place}>${escapeHtml(formatTick(value))}</text>`;
  const ticks = [
    tick('x="32" y="15" text-anchor="end"', maxY),
    tick('x="32" y="104" text-anchor="end"', minY),
    tick('x="36" y="117"', minX),
    tick('x="133" y="117" text-anchor="middle"', (minX + maxX) / 2),
    tick('x="230" y="117" text-anchor="end"', maxX),
  ];
  return `<svg class="honua-scatter" viewBox="0 0 240 128" role="img" aria-label="${escapeHtml(view.label)}"><path class="honua-scatter-ax" d="M36 8V104H230" fill="none"/>${ticks.join("")}${points.map((point, index) => pointSvg(point, index, view)).join("")}</svg>`;
}

/** The points of the rows that have both values, and their picture, which is empty without points. */
export function drawScatter(
  rows: readonly QueryFeature[],
  axes: readonly [string, string],
  view: ScatterView,
): { readonly points: readonly ScatterPointItem[]; readonly svg: string } {
  const { colorField, visualization, categoryColors } = view.snapshot;
  const model = buildScatterModel(rows, axes, {
    colorField: colorField ?? (visualization && "field" in visualization ? visualization.field : null),
    categoryColors,
    getId: view.getId,
  });
  return model ? { points: model.points, svg: scatterSvg(model, view) } : { points: [], svg: "" };
}

/** The point that a click, or Enter or the space bar, chooses. */
export function pointOf(
  points: readonly ScatterPointItem[],
  element: Element,
  event: Event,
): ScatterPointItem | undefined {
  if (event.type === "keydown") {
    const { key } = event as KeyboardEvent;
    if (key !== "Enter" && key !== " ") return undefined;
    event.preventDefault();
  }
  return points[Number(element.getAttribute("data-scatter-idx"))];
}
