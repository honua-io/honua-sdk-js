import type { DegradedReason, FeatureId, Query, Result, SortSpec, SourceDescriptor } from "../../contract/types.js";
import type { HonuaTypedFeature } from "../../core/types.js";
import type { FeatureSelectionTarget } from "../../exploration/types.js";
import type { QueryPlanFidelity } from "../../query-planner/types.js";
import type {
  RealtimeReconciliationInvalidation,
  RealtimeReconciliationResetReasonCode,
} from "../../realtime/reconciliation.js";

export * from "./snapshot-types.js";

const DEFAULT_MAX_CACHED_BYTES = 4_194_304;
const DEFAULT_MAX_EXPORT_BYTES = 16_777_216;

export interface HonuaFeatureTableQuerySource<T = Record<string, unknown>> {
  readonly descriptor?: SourceDescriptor;
  query(request?: Query<T>): Promise<Result<T>>;
  stream?(request?: Query<T>): AsyncGenerator<Result<T>, void, undefined>;
}

export type HonuaFeatureTableColumnType = "string" | "number" | "integer" | "boolean" | "date" | "unknown";

export interface HonuaFeatureTableColumn {
  readonly field: string;
  readonly label?: string;
  readonly type?: HonuaFeatureTableColumnType;
  readonly visible?: boolean;
  readonly sortable?: boolean;
  readonly format?: (value: unknown) => string;
}

export interface HonuaFeatureTableResolvedColumn {
  readonly field: string;
  readonly label: string;
  readonly type: HonuaFeatureTableColumnType;
  readonly visible: boolean;
  readonly sortable: boolean;
  readonly format?: (value: unknown) => string;
}

export type HonuaFeatureTableRowKey = string;

export interface HonuaFeatureTableRow<T = Record<string, unknown>> {
  readonly key: HonuaFeatureTableRowKey;
  readonly id: FeatureId;
  readonly sourceId: string;
  readonly index: number;
  readonly attributes: T;
  readonly geometry?: HonuaTypedFeature<T>["geometry"];
  readonly target: FeatureSelectionTarget;
}

export type HonuaFeatureTableState =
  | "idle"
  | "loading"
  | "ready"
  | "partial"
  | "stale"
  | "cancelled"
  | "unsupported"
  | "error";

export type HonuaFeatureTableCountEvidence =
  | "result-total-count"
  | "plan-estimate"
  | "exhausted-pages"
  | "loaded-rows"
  | "none";

export interface HonuaFeatureTableCount {
  readonly kind: "known" | "estimated" | "partial" | "unknown";
  readonly value?: number;
  readonly loaded: number;
  readonly evidence: HonuaFeatureTableCountEvidence;
}

export interface HonuaFeatureTableBudgets {
  readonly pageSize: number;
  readonly maxCachedRows: number;
  readonly maxCachedBytes: number;
  readonly maxRequests: number;
  readonly maxExportRows: number;
  readonly maxFields: number;
  readonly maxRenderedColumns: number;
  readonly maxExportBytes: number;
  readonly windowOverscan: number;
}

export const DEFAULT_FEATURE_TABLE_BUDGETS: HonuaFeatureTableBudgets = Object.freeze({
  pageSize: 200,
  maxCachedRows: 2_000,
  maxCachedBytes: DEFAULT_MAX_CACHED_BYTES,
  maxRequests: 64,
  maxExportRows: 10_000,
  maxFields: 64,
  maxRenderedColumns: 12,
  maxExportBytes: DEFAULT_MAX_EXPORT_BYTES,
  windowOverscan: 20,
});

export type HonuaFeatureTableBudgetKind = "rows" | "bytes" | "requests" | "fields" | "export-rows" | "export-bytes";

export interface HonuaFeatureTableBudgetLedger {
  readonly requests: number;
  readonly lifetimeRequests: number;
  readonly rows: number;
  readonly bytes: number;
  readonly evictedRows: number;
  readonly exhausted: readonly HonuaFeatureTableBudgetKind[];
}

export type HonuaFeatureTableWorkTier = "server" | "worker" | "client";

export type HonuaFeatureTableWorkConcern =
  | "filter"
  | "sort"
  | "paging"
  | "projection"
  | "format"
  | "virtualization"
  | "selection";

export interface HonuaFeatureTableWorkItem {
  readonly tier: HonuaFeatureTableWorkTier;
  readonly concern: HonuaFeatureTableWorkConcern;
  readonly detail: string;
  readonly planStepId?: string;
}

export interface HonuaFeatureTableQueryEvidence {
  readonly planId?: string;
  readonly planFingerprint?: `sha256:${string}`;
  readonly pushdown?: "full" | "partial";
  readonly fidelity?: QueryPlanFidelity;
  readonly work: readonly HonuaFeatureTableWorkItem[];
  readonly degraded: readonly DegradedReason[];
  readonly cacheKey: string;
}

export function featureTableWorkByTier(
  evidence: HonuaFeatureTableQueryEvidence,
  tier: HonuaFeatureTableWorkTier,
): readonly HonuaFeatureTableWorkItem[] {
  return Object.freeze(evidence.work.filter((item) => item.tier === tier));
}

export interface HonuaFeatureTableScrollMetrics {
  readonly scrollTop: number;
  readonly rowHeight: number;
  readonly viewportHeight: number;
}

export interface HonuaFeatureTableColumnScrollMetrics {
  readonly scrollLeft: number;
  readonly columnWidth: number;
  readonly viewportWidth: number;
}

export interface HonuaFeatureTableWindow {
  readonly startIndex: number;
  readonly endIndex: number;
}

export type HonuaFeatureTableColumnWindow = HonuaFeatureTableWindow;

export function featureTableColumnWindow(
  metrics: HonuaFeatureTableColumnScrollMetrics,
  options: { readonly overscan?: number; readonly totalColumns: number; readonly maxRenderedColumns: number },
): HonuaFeatureTableColumnWindow {
  const width = metrics.columnWidth > 0 ? metrics.columnWidth : 1;
  const overscan = Math.max(0, options.overscan ?? 1);
  const total = Math.max(0, options.totalColumns);
  const first = Math.max(0, Math.floor(Math.max(0, metrics.scrollLeft) / width) - overscan);
  const visible = Math.max(1, Math.ceil(Math.max(0, metrics.viewportWidth) / width));
  const span = Math.min(options.maxRenderedColumns, visible + overscan * 2);
  const startIndex = Math.min(first, Math.max(0, total - span));
  return Object.freeze({ startIndex, endIndex: Math.min(total, startIndex + span) });
}

export function featureTableWindow(
  metrics: HonuaFeatureTableScrollMetrics,
  options: { readonly overscan?: number; readonly totalRows?: number } = {},
): HonuaFeatureTableWindow {
  const rowHeight = metrics.rowHeight > 0 ? metrics.rowHeight : 1;
  const overscan = Math.max(0, options.overscan ?? 0);
  const first = Math.max(0, Math.floor(Math.max(0, metrics.scrollTop) / rowHeight) - overscan);
  const visible = Math.max(1, Math.ceil(Math.max(0, metrics.viewportHeight) / rowHeight));
  const last = first + visible + overscan * 2;
  const end = options.totalRows === undefined ? last : Math.min(last, Math.max(0, options.totalRows));
  return Object.freeze({ startIndex: Math.min(first, end), endIndex: end });
}

export interface HonuaFeatureTableFocus {
  readonly rowKey: HonuaFeatureTableRowKey;
  readonly field: string;
}

export type HonuaFeatureTableReveal =
  | { readonly status: "visible"; readonly key: HonuaFeatureTableRowKey; readonly index: number }
  | { readonly status: "missing" }
  | { readonly status: "filtered-out" }
  | { readonly status: "unsupported"; readonly reason: string }
  | { readonly status: "cancelled" };

export type HonuaFeatureTableFocusMove =
  | "up"
  | "down"
  | "left"
  | "right"
  | "row-start"
  | "row-end"
  | "page-up"
  | "page-down"
  | "grid-start"
  | "grid-end";

export type HonuaFeatureTableConflictCode =
  | "focused-row-deleted"
  | "selection-invalidated"
  | "snapshot-reset"
  | "schema-changed"
  | "sort-key-changed"
  | "filter-membership-unknown";

export interface HonuaFeatureTableConflict {
  readonly code: HonuaFeatureTableConflictCode;
  readonly message: string;
  readonly rowKeys: readonly HonuaFeatureTableRowKey[];
}

export interface HonuaFeatureTableRealtimeDiff<T = Record<string, unknown>> {
  readonly changes: readonly {
    readonly kind: "create" | "update" | "delete";
    readonly key: string;
    readonly id: FeatureId;
    readonly sourceId?: string;
    readonly record?: { readonly feature: HonuaTypedFeature<T> };
  }[];
  readonly reset: boolean;
  readonly resetReason?: RealtimeReconciliationResetReasonCode;
}

export interface HonuaFeatureTableRealtimeOutcome {
  readonly preserved: boolean;
  readonly conflicts: readonly HonuaFeatureTableConflict[];
  readonly focus?: HonuaFeatureTableFocus;
  readonly selection: readonly HonuaFeatureTableRowKey[];
  readonly sort: readonly SortSpec[];
  readonly window: HonuaFeatureTableWindow;
  readonly invalidations: readonly RealtimeReconciliationInvalidation[];
  readonly patchedRowKeys: readonly HonuaFeatureTableRowKey[];
}
