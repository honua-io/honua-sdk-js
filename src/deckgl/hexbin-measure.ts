import { HonuaDeckGlAdapterError } from "./types.js";

/** Integer RGBA bytes. */
export type DeckGlRgba = readonly [number, number, number, number];

/**
 * What a hexbin cell reports. `sum` and `mean` read one packed value per input row (NaN is a missing
 * value and leaves the cell's denominator); `share` counts the rows a predicate matches.
 */
export type DeckGlHexbinMeasure =
  | { readonly kind: "count"; readonly label?: string }
  | { readonly kind: "sum" | "mean"; readonly values: Float32Array | Float64Array; readonly label: string }
  | { readonly kind: "share"; readonly matches: (rowIndex: number) => boolean; readonly label: string };

export type DeckGlHexbinMeasureKind = DeckGlHexbinMeasure["kind"];

/** Explicit class breaks: `colors[i]` fills values below `breaks[i]`, and the last color fills the rest. */
export interface DeckGlHexbinClasses {
  readonly breaks: readonly number[];
  readonly colors: readonly DeckGlRgba[];
}

export interface DeckGlHexbinLegendClass {
  readonly min: number;
  readonly max: number;
  readonly color: DeckGlRgba;
  readonly label: string;
}

export interface DeckGlHexbinLegend {
  /** The measure in words, for example "Share of parcels over plan density". */
  readonly measure: string;
  readonly kind: DeckGlHexbinMeasureKind;
  /** Empty when a `color` callback colors the cells instead of classes. */
  readonly classes: readonly DeckGlHexbinLegendClass[];
  readonly lowConfidence?: {
    readonly minCount: number;
    readonly treatment: "hide" | "flag";
    readonly label: string;
    readonly color?: DeckGlRgba;
  };
}

/** A cell's numerator and denominator: features and features for `count`, value sum and valued features for `sum`/`mean`, matches and features for `share`. */
export interface DeckGlHexbinTally {
  readonly numerators: Float64Array;
  readonly denominators: Float64Array;
}

export const DEFAULT_HEXBIN_CLASS_COLORS: readonly DeckGlRgba[] = Object.freeze([
  [222, 235, 247, 210],
  [158, 202, 225, 210],
  [107, 174, 214, 210],
  [49, 130, 189, 210],
  [8, 81, 156, 210],
]);
export const DEFAULT_LOW_CONFIDENCE_COLOR: DeckGlRgba = Object.freeze([170, 170, 170, 140]);
const DEFAULT_MEASURE_LABEL = "Feature count";

export function tallyHexbinMeasure(
  measure: DeckGlHexbinMeasure,
  assignments: Uint32Array,
  binCount: number,
): DeckGlHexbinTally {
  const numerators = new Float64Array(binCount);
  const denominators = new Float64Array(binCount);
  if (measure.kind !== "count" && measure.kind !== "share" && measure.values.length !== assignments.length)
    throw invalid("Hexbin measure values must hold one value per input row.");
  for (let row = 0; row < assignments.length; row++) {
    const bin = assignments[row];
    const contribution = rowContribution(measure, row);
    if (contribution === undefined) continue;
    numerators[bin] += contribution;
    denominators[bin] += 1;
  }
  return { numerators, denominators };
}

function rowContribution(measure: DeckGlHexbinMeasure, row: number): number | undefined {
  switch (measure.kind) {
    case "count":
      return 1;
    case "share":
      return measure.matches(row) ? 1 : 0;
    default: {
      const value = measure.values[row];
      return Number.isFinite(value) ? value : undefined;
    }
  }
}

/** `null` when a mean or share has no denominator. */
export function hexbinMeasureValue(
  kind: DeckGlHexbinMeasureKind,
  numerator: number,
  denominator: number,
): number | null {
  if (kind === "count" || kind === "sum") return numerator;
  return denominator > 0 ? numerator / denominator : null;
}

export function hexbinMeasureLabel(measure: DeckGlHexbinMeasure): string {
  return measure.label ?? DEFAULT_MEASURE_LABEL;
}

/** Lowest and highest value in one pass; spreading a large bin array into Math.min overflows the stack. */
function valueRange(values: readonly number[]): { readonly min: number; readonly max: number } {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return { min, max };
}

/** Equal-interval breaks over the shown values, one class per default color. */
export function defaultHexbinClasses(values: readonly number[]): DeckGlHexbinClasses {
  const colors = DEFAULT_HEXBIN_CLASS_COLORS;
  if (values.length === 0) return { breaks: [], colors: colors.slice(0, 1) };
  const { min, max } = valueRange(values);
  if (min === max) return { breaks: [], colors: colors.slice(-1) };
  const step = (max - min) / colors.length;
  return { breaks: colors.slice(1).map((_, index) => min + step * (index + 1)), colors };
}

/** A share is a 0..1 fraction, so its breaks must fall inside that range. */
export function validateHexbinClasses(classes: DeckGlHexbinClasses, kind: DeckGlHexbinMeasureKind): void {
  const ascending = classes.breaks.every(
    (value, index) => Number.isFinite(value) && (index === 0 || value > classes.breaks[index - 1]),
  );
  if (!ascending || classes.colors.length !== classes.breaks.length + 1)
    throw invalid("Hexbin class breaks must ascend, with one more color than breaks.");
  if (kind === "share" && classes.breaks.some((value) => value <= 0 || value >= 1))
    throw invalid("Share class breaks must lie between 0 and 1.");
  for (const color of classes.colors) assertRgba(color);
}

export function hexbinClassColor(value: number, classes: DeckGlHexbinClasses): DeckGlRgba {
  const index = classes.breaks.findIndex((upper) => value < upper);
  return classes.colors[index === -1 ? classes.breaks.length : index];
}

/** Class ranges over the observed values; a share spans 0 to 100 percent whatever the cells hold. */
export function hexbinLegendClasses(
  classes: DeckGlHexbinClasses,
  { kind, values }: { readonly kind: DeckGlHexbinMeasureKind; readonly values: readonly number[] },
): readonly DeckGlHexbinLegendClass[] {
  const observed = values.length ? values : [0];
  const range = valueRange([...observed, ...classes.breaks]);
  const low = kind === "share" ? 0 : range.min;
  const high = kind === "share" ? 1 : range.max;
  const bounds = [low, ...classes.breaks, high];
  return classes.colors.map((color, index) => {
    const min = bounds[index];
    const max = bounds[index + 1];
    return { min, max, color, label: `${formatValue(min, kind)}–${formatValue(max, kind)}` };
  });
}

function formatValue(value: number, kind: DeckGlHexbinMeasureKind): string {
  if (kind === "share") return `${Math.round(value * 1000) / 10}%`;
  return String(Math.round(value * 100) / 100);
}

export function assertRgba(color: readonly number[]): void {
  if (color.length !== 4 || !color.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255))
    throw invalid("Hexbin colors must be RGBA bytes.");
}

function invalid(message: string): HonuaDeckGlAdapterError {
  return new HonuaDeckGlAdapterError("invalid-data", message);
}
