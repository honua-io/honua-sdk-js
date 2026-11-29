import { snapshotSelectionIdentity } from "./adapter.js";
import type { DeckGlAdapter, DeckGlPickedSelection, DeckGlProjection, DeckGlSelectionIdentity } from "./types.js";
import { HonuaDeckGlAdapterError } from "./types.js";

import { type Bin, type HexbinLimits, binGeometry, countBins, unproject } from "./hexbin-grid.js";
import {
  DEFAULT_LOW_CONFIDENCE_COLOR,
  type DeckGlHexbinClasses,
  type DeckGlHexbinLegend,
  type DeckGlHexbinMeasure,
  type DeckGlHexbinMeasureKind,
  type DeckGlRgba,
  assertRgba,
  defaultHexbinClasses,
  hexbinClassColor,
  hexbinLegendClasses,
  hexbinMeasureLabel,
  hexbinMeasureValue,
  tallyHexbinMeasure,
  validateHexbinClasses,
} from "./hexbin-measure.js";

const VERTICES_PER_BIN = 7;
export interface DeckGlHexbinRequest {
  readonly layerId: string;
  /** Packed WGS84 longitude/latitude pairs; input is borrowed only during construction. */
  readonly positions: Float32Array | Float64Array;
  readonly identity: DeckGlSelectionIdentity;
  /** Hexagon circumradius in EPSG:3857 map meters, not ground distance. */
  readonly radiusMeters: number;
  readonly limits?: { readonly maxRows?: number; readonly maxBins?: number };
  /** @default { kind: "count" } */
  readonly measure?: DeckGlHexbinMeasure;
  /** Cells with fewer features are low-confidence, so one feature never reads as 100 percent. @default 1 */
  readonly minCount?: number;
  /** Low-confidence cells are hidden or drawn in `lowConfidenceColor`. @default "flag" */
  readonly lowConfidence?: "hide" | "flag";
  readonly lowConfidenceColor?: DeckGlRgba;
  /** Class breaks for the fill and legend. @default five equal-interval classes over the shown values */
  readonly classes?: DeckGlHexbinClasses;
  /** Colors each confident cell from its measured value instead of `classes`; the legend then lists no classes. */
  readonly color?: (value: number, bin: DeckGlHexbin) => DeckGlRgba;
}

export interface DeckGlHexbin {
  readonly id: string;
  /** Features in the cell. */
  readonly count: number;
  readonly center: readonly [number, number];
  /** The measure: count, sum, mean, or share as a 0..1 fraction; `null` when a mean or share has no denominator. */
  readonly value: number | null;
  readonly numerator: number;
  /** What `value` divides by, for the tooltip: features, valued features for `sum`/`mean`. */
  readonly denominator: number;
  readonly lowConfidence: boolean;
}

/** Sums over every cell, hidden ones included, so they equal the same figures over the whole layer. */
export interface DeckGlHexbinTotals {
  readonly count: number;
  readonly numerator: number;
  readonly denominator: number;
  readonly value: number | null;
}

export interface DeckGlHexbinProjection {
  readonly projection: DeckGlProjection;
  /** The drawn cells; hidden low-confidence cells are left out and counted in `hiddenBins`. */
  readonly bins: readonly DeckGlHexbin[];
  readonly hiddenBins: number;
  readonly totals: DeckGlHexbinTotals;
  readonly legend: DeckGlHexbinLegend;
  readonly aggregation: DeckGlHexbinMeasureKind;
  readonly execution: "cpu-bounded";
  readonly inputRows: number;
  /** Returns original input identities, never a bin index disguised as a feature ID. */
  selectionsForBin(index: number): readonly DeckGlPickedSelection[];
}

/** Aggregate points in fixed Web Mercator hexagons, then render through the optional SolidPolygonLayer peer. */
export function projectDeckGlHexbins(adapter: DeckGlAdapter, request: DeckGlHexbinRequest): DeckGlHexbinProjection {
  if (adapter.disposed) throw new HonuaDeckGlAdapterError("disposed", "Cannot aggregate with a disposed adapter.");
  const limits = validateRequest(adapter, request);
  const identity = snapshotSelectionIdentity(request.identity, limits.rows);
  const { bins, assignments } = countBins(request, limits);
  const measured = measureBins(request, bins, assignments);
  const shown = measured.cells.filter((cell) => !(cell.summary.lowConfidence && request.lowConfidence === "hide"));
  const outputBytes = shown.length * (VERTICES_PER_BIN * 20 + 4) + 4;
  if (outputBytes > adapter.limits.maxBackingBytes) {
    throw new HonuaDeckGlAdapterError(
      "limit-exceeded",
      "Hexbin polygon buffers exceed the adapter backing-byte limit.",
    );
  }
  const style = styleCells(request, shown, measured);
  const projection = adapter.project({
    layer: "feature-polygon",
    layerId: request.layerId,
    data: binGeometry(
      shown.map((cell) => cell.bin),
      request.radiusMeters,
      style.colors,
    ),
    identity: { ...identity, featureIds: shown.map((cell) => cell.bin.id) },
  });
  return createResult({ projection, bins, assignments, identity, shown, measured, legend: style.legend });
}

interface MeasuredCell {
  readonly index: number;
  readonly bin: Bin;
  readonly summary: DeckGlHexbin;
}

interface MeasuredBins {
  readonly cells: readonly MeasuredCell[];
  readonly totals: DeckGlHexbinTotals;
  readonly measure: DeckGlHexbinMeasure;
  readonly minCount: number;
}

function measureBins(request: DeckGlHexbinRequest, bins: readonly Bin[], assignments: Uint32Array): MeasuredBins {
  const measure = request.measure ?? { kind: "count" };
  const minCount = request.minCount ?? 1;
  if (!Number.isSafeInteger(minCount) || minCount < 1) throw invalid("minCount must be a positive integer.");
  const tally = tallyHexbinMeasure(measure, assignments, bins.length);
  const cells = bins.map((bin, index) => {
    const numerator = tally.numerators[index];
    const denominator = tally.denominators[index];
    const summary: DeckGlHexbin = Object.freeze({
      id: bin.id,
      count: bin.count,
      center: Object.freeze(unproject(bin.x, bin.y)),
      value: hexbinMeasureValue(measure.kind, numerator, denominator),
      numerator,
      denominator,
      lowConfidence: bin.count < minCount,
    });
    return { index, bin, summary };
  });
  const sum = (values: Float64Array) => values.reduce((total, value) => total + value, 0);
  const numerator = sum(tally.numerators);
  const denominator = sum(tally.denominators);
  const value = hexbinMeasureValue(measure.kind, numerator, denominator);
  const totals = Object.freeze({ count: assignments.length, numerator, denominator, value });
  return { cells, measure, minCount, totals };
}

function styleCells(request: DeckGlHexbinRequest, shown: readonly MeasuredCell[], measured: MeasuredBins) {
  const confidentValues = shown.flatMap(({ summary }) =>
    summary.lowConfidence || summary.value === null ? [] : [summary.value],
  );
  const classes = request.classes ?? defaultHexbinClasses(confidentValues);
  validateHexbinClasses(classes, measured.measure.kind);
  const lowConfidenceColor = request.lowConfidenceColor ?? DEFAULT_LOW_CONFIDENCE_COLOR;
  assertRgba(lowConfidenceColor);
  const colors = shown.map(({ summary }): DeckGlRgba => {
    if (summary.lowConfidence || summary.value === null) return lowConfidenceColor;
    return request.color ? request.color(summary.value, summary) : hexbinClassColor(summary.value, classes);
  });
  const legendClasses = request.color
    ? []
    : hexbinLegendClasses(classes, { kind: measured.measure.kind, values: confidentValues });
  return { colors, legend: hexbinLegend(request, measured, { classes: legendClasses, lowConfidenceColor }) };
}

function hexbinLegend(
  request: DeckGlHexbinRequest,
  measured: MeasuredBins,
  style: { readonly classes: DeckGlHexbinLegend["classes"]; readonly lowConfidenceColor: DeckGlRgba },
): DeckGlHexbinLegend {
  const treatment = request.lowConfidence ?? "flag";
  const { minCount, measure } = measured;
  const lowConfidence = {
    minCount,
    treatment,
    label: `Fewer than ${minCount} features`,
    ...(treatment === "flag" ? { color: style.lowConfidenceColor } : {}),
  };
  return Object.freeze({
    measure: hexbinMeasureLabel(measure),
    kind: measure.kind,
    classes: style.classes,
    ...(minCount > 1 ? { lowConfidence } : {}),
  });
}

interface AggregatedProjection {
  readonly projection: DeckGlProjection;
  readonly bins: readonly Bin[];
  readonly assignments: Uint32Array;
  readonly identity: DeckGlSelectionIdentity;
  readonly shown: readonly MeasuredCell[];
  readonly measured: MeasuredBins;
  readonly legend: DeckGlHexbinLegend;
}

function createResult(aggregated: AggregatedProjection): DeckGlHexbinProjection {
  const { projection, bins, assignments, identity, shown, measured, legend } = aggregated;
  const members = groupMembers(bins, assignments);
  return Object.freeze({
    projection,
    bins: Object.freeze(shown.map((cell) => cell.summary)),
    hiddenBins: bins.length - shown.length,
    totals: measured.totals,
    legend,
    aggregation: measured.measure.kind,
    execution: "cpu-bounded",
    inputRows: assignments.length,
    selectionsForBin(index: number) {
      if (!Number.isSafeInteger(index) || index < 0 || index >= shown.length) throw invalid("Invalid hexbin index.");
      const binIndex = shown[index].index;
      return Object.freeze(
        Array.from(members.rows.subarray(members.offsets[binIndex], members.offsets[binIndex + 1]), (rowIndex) => ({
          sourceId: identity.sourceId,
          planId: identity.planId,
          ...(identity.sourceVersion === undefined ? {} : { sourceVersion: identity.sourceVersion }),
          featureId: identity.featureIds[rowIndex],
          rowIndex,
        })),
      );
    },
  });
}

function validateRequest(adapter: DeckGlAdapter, request: DeckGlHexbinRequest): HexbinLimits {
  if (
    !(request.positions instanceof Float32Array || request.positions instanceof Float64Array) ||
    request.positions.length % 2 !== 0
  ) {
    throw invalid("positions must be packed Float32Array or Float64Array longitude/latitude pairs.");
  }
  const rows = request.positions.length / 2;
  const maxRows = request.limits?.maxRows ?? Math.min(100_000, adapter.limits.maxRows);
  const maxBins = request.limits?.maxBins ?? Math.min(20_000, Math.floor(adapter.limits.maxRows / VERTICES_PER_BIN));
  if (
    !Number.isSafeInteger(maxRows) ||
    maxRows < 0 ||
    maxRows > Math.min(adapter.limits.maxRows, 1_000_000) ||
    !Number.isSafeInteger(maxBins) ||
    maxBins < 0 ||
    maxBins > Math.floor(adapter.limits.maxRows / VERTICES_PER_BIN)
  ) {
    throw invalid("Hexbin limits must be non-negative integers within the adapter row/vertex budget.");
  }
  if (rows > maxRows || request.positions.buffer.byteLength > adapter.limits.maxBackingBytes) {
    throw new HonuaDeckGlAdapterError(
      "limit-exceeded",
      "Hexbin input exceeds the configured row or backing-byte limit.",
    );
  }
  if (!Number.isFinite(request.radiusMeters) || request.radiusMeters < 1 || request.radiusMeters > 1_000_000) {
    throw invalid("radiusMeters must be between 1 and 1,000,000 Web Mercator map meters.");
  }
  return { rows, maxBins };
}

function groupMembers(bins: readonly Bin[], assignments: Uint32Array) {
  const offsets = new Uint32Array(bins.length + 1);
  for (let index = 0; index < bins.length; index++) offsets[index + 1] = offsets[index] + bins[index].count;
  const cursors = offsets.slice(0, -1);
  const rows = new Uint32Array(assignments.length);
  for (let row = 0; row < assignments.length; row++) rows[cursors[assignments[row]]++] = row;
  return { offsets, rows };
}

function invalid(message: string): HonuaDeckGlAdapterError {
  return new HonuaDeckGlAdapterError("invalid-data", message);
}
