/**
 * Named figures a widget source can answer together, for sources whose server computes them in one request.
 *
 * @module
 */

import type {
  HonuaOgcAggregateResponse,
  OgcAggregateFigureError,
  OgcAggregateFigureOrder,
  OgcAggregateRequest,
} from "../core/ogc-aggregate.js";
import type { Query } from "./types.js";
import type {
  WidgetCategoriesResult,
  WidgetCountResult,
  WidgetFormulaResult,
  WidgetHistogramResult,
  WidgetSourceRequestBase,
} from "./widget-source.js";

/** One figure: a count, a scalar over a numeric field, a grouped count or a histogram. */
export type WidgetFigure =
  | { readonly kind: "count" }
  | { readonly kind: "sum" | "mean" | "min" | "max"; readonly field: string }
  | {
      readonly kind: "grouped-count";
      readonly field: string;
      readonly limit?: number;
      readonly orderBy?: OgcAggregateFigureOrder;
    }
  | {
      readonly kind: "histogram";
      readonly field: string;
      readonly bins?: number;
      readonly min?: number;
      readonly max?: number;
    };

export interface WidgetFiguresRequest<T = Record<string, unknown>> extends WidgetSourceRequestBase<T> {
  /** Figures keyed by name; a name is ASCII letters, digits, `_`, `-` or `.`, at most 64 characters. */
  readonly figures: Readonly<Record<string, WidgetFigure>>;
}

export type WidgetFigureResult =
  | WidgetCountResult
  | WidgetFormulaResult
  | WidgetCategoriesResult
  | WidgetHistogramResult;

/** A figure the server computed, or why it could not; one failed figure never fails the others. */
export type WidgetFigureOutcome =
  | { readonly status: "ok"; readonly result: WidgetFigureResult }
  | { readonly status: "error"; readonly error: OgcAggregateFigureError };

export interface WidgetFiguresResult {
  readonly figures: Readonly<Record<string, WidgetFigureOutcome>>;
  /** Requests sent: more than one only when the figures exceed the server's per-request limit. */
  readonly requests: number;
}

/** An OGC API Features source's aggregate route, taking the same query the source sends to `/items`. */
export interface OgcFeaturesAggregateAdapter {
  aggregate(query: Query, request: Pick<OgcAggregateRequest, "figures" | "signal">): Promise<HonuaOgcAggregateResponse>;
}
