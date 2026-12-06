/**
 * Honua's OGC API Features aggregate extension: `POST .../collections/{collectionId}/aggregate` answers
 * several named figures over the features an items query matches, each reported as computed or failed.
 *
 * @module
 */

import { honuaFacadeFeaturesLayout } from "./ogc-endpoint-layout.js";
import type { HonuaProtocolTransport } from "./protocol-transport.js";
import type { OgcEndpointLayout } from "./types.js";

/** @experimental */
export type OgcAggregateFigureKind =
  | "count"
  | "sum"
  | "mean"
  | "min"
  | "max"
  | "distinct"
  | "grouped-count"
  | "histogram";

/** @experimental */
export type OgcAggregateFigureOrder = "count-desc" | "count-asc" | "value-asc" | "value-desc";

/** One named figure; which options apply depends on `kind`. @experimental */
export interface OgcAggregateFigureSpec {
  readonly kind: OgcAggregateFigureKind;
  readonly field?: string;
  /** Values listed by `distinct` or `grouped-count`. */
  readonly limit?: number;
  readonly orderBy?: OgcAggregateFigureOrder;
  /** Equal-width bins of a `histogram`. */
  readonly bins?: number;
  /** Histogram range; give both or neither. */
  readonly min?: number;
  readonly max?: number;
}

/** The items query the figures read: only the parameters the aggregate route accepts. @experimental */
export interface OgcAggregateQuery {
  readonly filter?: string;
  readonly filterLang?: string;
  readonly bbox?: string;
  readonly datetime?: string;
}

/** @experimental */
export interface OgcAggregateRequest extends OgcAggregateQuery {
  readonly collectionId: string | number;
  readonly figures: Readonly<Record<string, OgcAggregateFigureSpec>>;
  readonly layout?: OgcEndpointLayout;
  readonly signal?: AbortSignal;
}

/** @experimental */
export interface OgcAggregateGroup {
  readonly value: unknown;
  readonly count: number;
}

/** @experimental */
export interface OgcAggregateBin {
  readonly min: number;
  readonly max: number;
  readonly count: number;
}

/** Why one figure could not be computed, for example `field-not-found`. @experimental */
export interface OgcAggregateFigureError {
  readonly code: string;
  readonly message: string;
}

/** One figure's answer; `value` is absent when no matching feature has a value. @experimental */
export interface OgcAggregateFigureResult {
  readonly kind: string;
  readonly status: "ok" | "error";
  readonly value?: unknown;
  readonly values?: readonly unknown[];
  readonly groups?: readonly OgcAggregateGroup[];
  /** Set when the server listed only the first groups; `otherCount` counts the rows in the rest. */
  readonly truncated?: boolean;
  readonly otherCount?: number;
  readonly bins?: readonly OgcAggregateBin[];
  readonly error?: OgcAggregateFigureError;
}

/** @experimental */
export interface HonuaOgcAggregateResponse {
  readonly figures: Readonly<Record<string, OgcAggregateFigureResult>>;
}

const QUERY_PARAMETERS: readonly (readonly [keyof OgcAggregateQuery, string])[] = [
  ["filter", "filter"],
  ["filterLang", "filter-lang"],
  ["bbox", "bbox"],
  ["datetime", "datetime"],
];

/** The parameters of an items request the aggregate route also takes; paging, sorting and output options are left out. */
export function ogcAggregateQuery(items: Readonly<Record<string, unknown>>): OgcAggregateQuery {
  const query: Record<string, string> = {};
  for (const [key] of QUERY_PARAMETERS) {
    const value = items[key];
    if (typeof value === "string") query[key] = value;
  }
  return query;
}

/** Request every figure in one call; a figure the server cannot compute comes back with `status: "error"`. */
export async function aggregateOgcItems(
  transport: HonuaProtocolTransport,
  request: OgcAggregateRequest,
): Promise<HonuaOgcAggregateResponse> {
  const params = new URLSearchParams();
  for (const [key, name] of QUERY_PARAMETERS) {
    const value = request[key];
    if (value !== undefined) params.set(name, value);
  }
  const layout = request.layout ?? honuaFacadeFeaturesLayout();
  const query = params.toString();
  return transport.requestJson<HonuaOgcAggregateResponse>(
    "POST",
    `${layout.collection(request.collectionId)}/aggregate${query ? `?${query}` : ""}`,
    { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ figures: request.figures }) },
    request.signal,
  );
}
