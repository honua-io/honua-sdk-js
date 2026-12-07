import type { SortSpec } from "../../contract/types.js";
import { encodeCsvCell } from "../../core/csv.js";
import { type DescribedField, formatFieldValue } from "../../core/field-value-format.js";
import { type SpatialFilter, envelope } from "../../core/spatial-filter.js";
import type { HonuaExtent, HonuaTypedFeature } from "../../core/types.js";
import type { FilterClause, FilterRegistrySnapshot } from "../../filter-registry/index.js";
import type {
  HonuaFeatureTableColumn,
  HonuaFeatureTableColumnWindow,
  HonuaFeatureTableCount,
  HonuaFeatureTableQueryEvidence,
  HonuaFeatureTableResolvedColumn,
  HonuaFeatureTableRow,
} from "./types.js";

export const EMPTY_EVIDENCE: HonuaFeatureTableQueryEvidence = Object.freeze({
  work: Object.freeze([]),
  degraded: Object.freeze([]),
  cacheKey: "",
});

export const CANCELLED_MESSAGE = "The table refresh was cancelled.";

export const NO_IDENTITY_FIELD_MESSAGE =
  "A stable row identity is required. Set `identityField` (or the source descriptor's `schema.primaryKey`) so selection, focus, and realtime reconciliation survive paging.";

export const QUERY_CAPABILITY_MESSAGE =
  "The source does not advertise the canonical `query` capability, so a feature table cannot claim that bounded paging is supported.";

export const IDENTITY_REQUIRED_HINT =
  "Every row must carry a string or number identity value, or selection and realtime reconciliation cannot survive paging.";

export const PAGE_SIZE_HINT =
  "no page could ever be held within the memory budget. Lower `pageSize` or raise `maxCachedRows`.";

export const CACHE_BUDGET_HINT = "Lower `pageSize` or raise the cache budget.";

export function formatFeatureTableCell(value: unknown, column?: HonuaFeatureTableResolvedColumn): string {
  if (column?.format) return column.format(value);
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return value;
  return JSON.stringify(value) ?? "";
}

export function featureTableAriaSort(
  field: string,
  sort: readonly SortSpec[],
): "ascending" | "descending" | "none" | "other" {
  const entry = sort.find((candidate) => candidate.field === field);
  if (!entry) return "none";
  if (sort.length > 1 && sort[0]?.field !== field) return "other";
  return (entry.direction ?? "asc") === "asc" ? "ascending" : "descending";
}

export function describeFeatureTableCount(count: HonuaFeatureTableCount): string {
  switch (count.kind) {
    case "known":
      return `${count.value ?? 0} rows`;
    case "estimated":
      return `about ${count.value ?? 0} rows (estimated)`;
    case "partial":
      return `at least ${count.loaded} rows loaded; total unknown`;
    default:
      return "row count unknown";
  }
}

export function featureTableAriaRowCount(count: HonuaFeatureTableCount): number {
  return count.kind === "known" || count.kind === "estimated" ? (count.value ?? -1) + 1 : -1;
}

/** Columns without their own `format` show schema dates and coded-value names through the shared formatter. */
export function resolveColumns(
  columns: readonly HonuaFeatureTableColumn[],
  schemaFields: readonly DescribedField[] = [],
): readonly HonuaFeatureTableResolvedColumn[] {
  const fieldsByName = new Map(schemaFields.map((field) => [field.name, field]));
  return Object.freeze(
    columns.map((column) => {
      const schemaField = fieldsByName.get(column.field);
      const format =
        column.format ?? (schemaField ? (value: unknown) => formatFieldValue(value, schemaField) : undefined);
      return Object.freeze({
        field: column.field,
        label: column.label ?? column.field,
        type: column.type ?? "unknown",
        visible: column.visible ?? true,
        sortable: column.sortable ?? true,
        ...(format ? { format } : {}),
      });
    }),
  );
}

export function describeIdentityValue(value: unknown): string {
  if (value === undefined) return "absent";
  if (value === null) return "null";
  return `a ${Array.isArray(value) ? "array" : typeof value}`;
}

export function normalizeFilters(
  filters: readonly FilterClause[] | FilterRegistrySnapshot | undefined,
): readonly FilterClause[] {
  if (!filters) return Object.freeze([]);
  if (Array.isArray(filters)) return Object.freeze([...filters]);
  return Object.freeze([...(filters as FilterRegistrySnapshot).clauses]);
}

export function estimateBytes<T>(features: readonly HonuaTypedFeature<T>[]): number {
  let total = 0;
  for (const feature of features) {
    try {
      total += JSON.stringify(feature.attributes ?? {})?.length ?? 0;
    } catch {
      // A non-serializable attribute bag contributes no measurable ceiling cost.
    }
  }
  return total * 2; // UTF-16 code units
}

export function changesSortKey<T>(previous: T, next: T, sortFields: ReadonlySet<string>): boolean {
  if (sortFields.size === 0) return false;
  const before = previous as Record<string, unknown>;
  const after = next as Record<string, unknown>;
  for (const field of sortFields) {
    if (field in after && before[field] !== after[field]) return true;
  }
  return false;
}

export function toCsv<T>(
  rows: readonly HonuaFeatureTableRow<T>[],
  fields: readonly string[],
  columns: readonly HonuaFeatureTableResolvedColumn[],
): string {
  const byField = new Map(columns.map((column) => [column.field, column] as const));
  const lines = [fields.map((field) => encodeCsvCell(field)).join(",")];
  for (const row of rows) {
    const attributes = row.attributes as Record<string, unknown>;
    lines.push(
      fields.map((field) => encodeCsvCell(formatFeatureTableCell(attributes[field], byField.get(field)))).join(","),
    );
  }
  return lines.join("\n");
}

export function toJson<T>(
  rows: readonly HonuaFeatureTableRow<T>[],
  fields: readonly string[],
  columns: readonly HonuaFeatureTableResolvedColumn[],
): string {
  const byField = new Map(columns.map((column) => [column.field, column] as const));
  return JSON.stringify(
    rows.map((row) => {
      const attributes = row.attributes as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const field of fields) out[field] = formatFeatureTableCell(attributes[field], byField.get(field));
      return { id: row.id, attributes: out };
    }),
  );
}

export function serializeBoundedExport<T>(input: {
  readonly format: "csv" | "json";
  readonly rows: readonly HonuaFeatureTableRow<T>[];
  readonly fields: readonly string[];
  readonly columns: readonly HonuaFeatureTableResolvedColumn[];
  readonly maxBytes: number;
}): { readonly content: string; readonly rowCount: number; readonly truncated: boolean } {
  const { format, rows, fields, columns, maxBytes } = input;
  const encoder = new TextEncoder();
  const encode = (kept: number): string =>
    format === "csv" ? toCsv(rows.slice(0, kept), fields, columns) : toJson(rows.slice(0, kept), fields, columns);
  const fits = (content: string): boolean => encoder.encode(content).byteLength <= maxBytes;

  const whole = encode(rows.length);
  if (fits(whole)) return { content: whole, rowCount: rows.length, truncated: false };

  let best: { content: string; rowCount: number } | undefined;
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const content = encode(middle);
    if (fits(content)) {
      best = { content, rowCount: middle };
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  if (best) return { content: best.content, rowCount: best.rowCount, truncated: best.rowCount < rows.length };
  return { content: "", rowCount: 0, truncated: true };
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (!signal?.aborted) return;
  if (typeof signal.throwIfAborted === "function") signal.throwIfAborted();
  const error = new Error("The table operation was cancelled.");
  error.name = "AbortError";
  throw error;
}

export type CombinedFeatureTableSpatialFilter =
  | { readonly disjoint: false; readonly filter: SpatialFilter | undefined }
  | { readonly disjoint: true; readonly filter?: undefined };

function sameSpatialReference(
  left: HonuaExtent["spatialReference"] | undefined,
  right: HonuaExtent["spatialReference"] | undefined,
): boolean {
  if (left === undefined || right === undefined) return true;
  if (left === right) return true;
  return JSON.stringify(left) === JSON.stringify(right);
}

export function combineFeatureTableSpatialFilters(
  extent: SpatialFilter | undefined,
  existing: SpatialFilter | undefined,
): CombinedFeatureTableSpatialFilter {
  if (!extent) return { disjoint: false, filter: existing };
  if (!existing) return { disjoint: false, filter: extent };
  if (extent.geometryType !== "esriGeometryEnvelope" || existing.geometryType !== "esriGeometryEnvelope") {
    throw new Error(
      "A linked table extent cannot be combined exactly with a non-envelope spatial filter; use independent viewport mode or an envelope filter.",
    );
  }
  const left = extent.geometry;
  const right = existing.geometry;
  const values = [left.xmin, left.ymin, left.xmax, left.ymax, right.xmin, right.ymin, right.xmax, right.ymax];
  if (!values.every((value) => typeof value === "number" && Number.isFinite(value))) {
    throw new Error("A linked table extent and spatial filter must contain finite envelope coordinates.");
  }
  const leftReference = left.spatialReference as HonuaExtent["spatialReference"] | undefined;
  const rightReference = right.spatialReference as HonuaExtent["spatialReference"] | undefined;
  if (!sameSpatialReference(leftReference, rightReference)) {
    throw new Error(
      "A linked table extent and spatial filter must share one spatial reference; reproject the filter or use independent viewport mode.",
    );
  }
  const xmin = Math.max(left.xmin as number, right.xmin as number);
  const ymin = Math.max(left.ymin as number, right.ymin as number);
  const xmax = Math.min(left.xmax as number, right.xmax as number);
  const ymax = Math.min(left.ymax as number, right.ymax as number);
  if (xmin > xmax || ymin > ymax) return { disjoint: true };
  return {
    disjoint: false,
    filter: envelope(xmin, ymin, xmax, ymax, (leftReference ?? rightReference) as HonuaExtent["spatialReference"]),
  };
}

export function clampColumnWindow(
  value: HonuaFeatureTableColumnWindow,
  totalColumns: number,
  maxRenderedColumns: number,
): HonuaFeatureTableColumnWindow {
  const span = Math.min(maxRenderedColumns, totalColumns);
  const startIndex = Math.min(Math.max(0, value.startIndex), Math.max(0, totalColumns - span));
  return Object.freeze({ startIndex, endIndex: Math.min(totalColumns, startIndex + span) });
}
