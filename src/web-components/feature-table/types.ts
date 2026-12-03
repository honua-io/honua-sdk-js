import type {
  AggregationSpec,
  DegradedReason,
  FeatureId,
  Query,
  Result,
  SortSpec,
  SourceDescriptor,
} from "../../contract/types.js";
import type { HonuaExtent, HonuaTypedFeature } from "../../core/types.js";
import type { FeatureSelectionTarget } from "../../exploration/types.js";
import type { FilterClause, FilterRegistrySnapshot } from "../../filter-registry/index.js";
import type { QueryExecutionPlan, QueryPlanFidelity } from "../../query-planner/types.js";
import type {
  RealtimeReconciliationInvalidation,
  RealtimeReconciliationResetReasonCode,
} from "../../realtime/reconciliation.js";

// ── Source seam ───────────────────────────────────────────────

/**
 * The exact slice of the canonical `Source` contract this engine needs. A real
 * `Source` from `dataset.source(id)` satisfies it structurally, so consumers
 * never wrap it and tests never stub a protocol adapter.
 */
export interface HonuaFeatureTableQuerySource<T = Record<string, unknown>> {
  /** Optional descriptor; supplies `schema.primaryKey`, schema identity, and freshness. */
  readonly descriptor?: SourceDescriptor;
  /** Bounded single-page query. */
  query(request?: Query<T>): Promise<Result<T>>;
  /** Forward-only cursor paging. Required for `pagingMode: "cursor"`. */
  stream?(request?: Query<T>): AsyncGenerator<Result<T>, void, undefined>;
}

// ── Column semantics (REQ-001) ────────────────────────────────

/** Protocol-neutral column value class used for alignment and formatting. */
export type HonuaFeatureTableColumnType = "string" | "number" | "integer" | "boolean" | "date" | "unknown";

/** One column of the grid: identity, presentation, and per-column affordances. */
export interface HonuaFeatureTableColumn {
  readonly field: string;
  readonly label?: string;
  readonly type?: HonuaFeatureTableColumnType;
  /** `false` hides the column without dropping it from the declared order. */
  readonly visible?: boolean;
  readonly sortable?: boolean;
  /** Presentation-only formatter. Always client work; recorded as such in the evidence. */
  readonly format?: (value: unknown) => string;
}

/** A resolved column, with every optional narrowed to a concrete value. */
export interface HonuaFeatureTableResolvedColumn {
  readonly field: string;
  readonly label: string;
  readonly type: HonuaFeatureTableColumnType;
  readonly visible: boolean;
  readonly sortable: boolean;
  readonly format?: (value: unknown) => string;
}

// ── Rows + identity ───────────────────────────────────────────

export type HonuaFeatureTableRowKey = string;

/** One materialized row inside the bounded window cache. */
export interface HonuaFeatureTableRow<T = Record<string, unknown>> {
  readonly key: HonuaFeatureTableRowKey;
  readonly id: FeatureId;
  readonly sourceId: string;
  /** Absolute row index in the ordered result, so virtualization is exact. */
  readonly index: number;
  readonly attributes: T;
  readonly geometry?: HonuaTypedFeature<T>["geometry"];
  /** Exploration selection target for this row (stable across paging). */
  readonly target: FeatureSelectionTarget;
}

// ── Result truth (REQ-004) ────────────────────────────────────

export type HonuaFeatureTableState =
  | "idle"
  | "loading"
  | "ready"
  | "partial"
  | "stale"
  | "cancelled"
  | "unsupported"
  | "error";

/** Where a row count came from. `"none"` means no evidence existed. */
export type HonuaFeatureTableCountEvidence =
  | "result-total-count"
  | "plan-estimate"
  | "exhausted-pages"
  | "loaded-rows"
  | "none";

export interface HonuaFeatureTableCount {
  readonly kind: "known" | "estimated" | "partial" | "unknown";
  readonly value?: number;
  /** Rows currently materialized in the bounded cache. Always exact. */
  readonly loaded: number;
  readonly evidence: HonuaFeatureTableCountEvidence;
}

// ── Budgets (REQ-002) ─────────────────────────────────────────

/** Configurable row, memory, and request ceilings. All are hard limits. */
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

/** Conservative defaults sized for an operational browser panel. */
export const DEFAULT_FEATURE_TABLE_BUDGETS: HonuaFeatureTableBudgets = Object.freeze({
  pageSize: 200,
  maxCachedRows: 2_000,
  maxCachedBytes: 4 * 1024 * 1024,
  maxRequests: 64,
  maxExportRows: 10_000,
  maxFields: 64,
  maxRenderedColumns: 12,
  maxExportBytes: 16 * 1024 * 1024,
  windowOverscan: 20,
});

/** Which ceiling a bounded operation ran into. */
export type HonuaFeatureTableBudgetKind = "rows" | "bytes" | "requests" | "fields" | "export-rows" | "export-bytes";

/** Running budget consumption. Exact, and never reset by a render. */
export interface HonuaFeatureTableBudgetLedger {
  readonly requests: number;
  readonly lifetimeRequests: number;
  readonly rows: number;
  readonly bytes: number;
  readonly evictedRows: number;
  readonly exhausted: readonly HonuaFeatureTableBudgetKind[];
}

// ── Query evidence (pushdown vs residual vs presentation) ─────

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

/** Select the work items attributed to one execution tier. */
export function featureTableWorkByTier(
  evidence: HonuaFeatureTableQueryEvidence,
  tier: HonuaFeatureTableWorkTier,
): readonly HonuaFeatureTableWorkItem[] {
  return Object.freeze(evidence.work.filter((item) => item.tier === tier));
}

// ── Virtualization (REQ-002) ──────────────────────────────────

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

/** Horizontal counterpart of {@link featureTableWindow}. */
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

/**
 * Pure window computation: which absolute row indices a renderer must paint
 * for the given scroll geometry, widened by `overscan` and clamped to
 * `totalRows` when a total is known.
 */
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

// ── Keyboard focus model (NFR-001) ────────────────────────────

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

// ── Realtime reconciliation (REQ-005) ─────────────────────────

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

// ── Export (REQ-001) ──────────────────────────────────────────

export interface HonuaFeatureTableExportRequest {
  readonly format: "csv" | "json";
  readonly maxRows?: number;
  readonly selectionOnly?: boolean;
  readonly signal?: AbortSignal;
}

export interface HonuaFeatureTableExport {
  readonly format: "csv" | "json";
  readonly content: string;
  readonly rowCount: number;
  readonly truncated: boolean;
  readonly limit?: HonuaFeatureTableBudgetKind;
  readonly columns: readonly string[];
  readonly evidence: HonuaFeatureTableQueryEvidence;
}

export type HonuaFeatureTableViewportMode = "linked" | "independent";

export interface HonuaFeatureTableAggregation<T = Record<string, unknown>> {
  readonly rows: readonly T[];
  readonly truncated: boolean;
  readonly evidence: HonuaFeatureTableQueryEvidence;
}

export interface HonuaFeatureTableExportAuthorizationContext {
  readonly sourceId: string;
  readonly format: "csv" | "json";
  readonly selectionOnly: boolean;
  readonly maxRows: number;
  readonly maxBytes: number;
  readonly authorizationScope: readonly string[];
  readonly planId?: string;
  readonly planFingerprint?: `sha256:${string}`;
  readonly signal?: AbortSignal;
}

export type HonuaFeatureTableExportAuthorization =
  | { readonly authorized: true; readonly authorizationId: string }
  | { readonly authorized: false; readonly reason?: string };

export interface HonuaFeatureTableSecureExportAdapter {
  readonly id: string;
  authorize(
    context: HonuaFeatureTableExportAuthorizationContext,
  ): HonuaFeatureTableExportAuthorization | Promise<HonuaFeatureTableExportAuthorization>;
  record(provenance: HonuaFeatureTableExportProvenance): void | Promise<void>;
}

export interface HonuaFeatureTableExportProvenance {
  readonly sourceId: string;
  readonly adapterId: string;
  readonly authorizationId: string;
  readonly exportedAt: string;
  readonly format: "csv" | "json";
  readonly rowCount: number;
  readonly truncated: boolean;
  readonly authorizationScope: readonly string[];
  readonly planId?: string;
  readonly planFingerprint?: `sha256:${string}`;
}

export interface HonuaFeatureTableSecureExportRequest extends HonuaFeatureTableExportRequest {
  readonly adapter: HonuaFeatureTableSecureExportAdapter;
}

export interface HonuaFeatureTableSecureExport extends HonuaFeatureTableExport {
  readonly provenance: HonuaFeatureTableExportProvenance;
}

// ── Page-cache identity ───────────────────────────────────────

export interface HonuaFeatureTablePageIdentity {
  readonly sourceId: string;
  readonly sourceVersion?: string;
  readonly schemaVersion?: string;
  readonly planFingerprint?: string;
  readonly filterKey: string;
  readonly sortKey: string;
  readonly projectionKey: string;
  readonly authorizationScope: readonly string[];
  readonly freshness: string;
}

/** Deterministic page-cache key. Stable across property insertion order. */
export function featureTablePageCacheKey(
  identity: HonuaFeatureTablePageIdentity,
  page: { readonly offset?: number; readonly limit?: number; readonly cursor?: number } = {},
): string {
  return [
    `source=${identity.sourceId}`,
    `sourceVersion=${identity.sourceVersion ?? ""}`,
    `schemaVersion=${identity.schemaVersion ?? ""}`,
    `plan=${identity.planFingerprint ?? ""}`,
    `filter=${identity.filterKey}`,
    `sort=${identity.sortKey}`,
    `projection=${identity.projectionKey}`,
    `scope=${[...identity.authorizationScope].sort().join("|")}`,
    `freshness=${identity.freshness}`,
    `offset=${page.offset ?? ""}`,
    `limit=${page.limit ?? ""}`,
    `cursor=${page.cursor ?? ""}`,
  ].join(" ");
}

// ── Snapshot ──────────────────────────────────────────────────

export type HonuaFeatureTablePagingMode = "offset" | "cursor";

export interface HonuaFeatureTablePaging {
  readonly mode: HonuaFeatureTablePagingMode;
  readonly pageSize: number;
  readonly loadedPages: number;
  readonly exhausted: boolean;
}

export interface HonuaFeatureTableSnapshot<T = Record<string, unknown>> {
  readonly sourceId: string | undefined;
  readonly state: HonuaFeatureTableState;
  readonly columns: readonly HonuaFeatureTableResolvedColumn[];
  readonly visibleColumns: readonly HonuaFeatureTableResolvedColumn[];
  readonly renderedColumns: readonly HonuaFeatureTableResolvedColumn[];
  readonly columnWindow: HonuaFeatureTableColumnWindow;
  readonly rows: readonly (HonuaFeatureTableRow<T> | undefined)[];
  readonly window: HonuaFeatureTableWindow;
  readonly count: HonuaFeatureTableCount;
  readonly sort: readonly SortSpec[];
  readonly filters: readonly FilterClause[];
  readonly selection: readonly HonuaFeatureTableRowKey[];
  readonly focus?: HonuaFeatureTableFocus;
  readonly paging: HonuaFeatureTablePaging;
  readonly budgets: HonuaFeatureTableBudgets;
  readonly ledger: HonuaFeatureTableBudgetLedger;
  readonly evidence: HonuaFeatureTableQueryEvidence;
  readonly conflicts: readonly HonuaFeatureTableConflict[];
  readonly stale: boolean;
  readonly viewportMode: HonuaFeatureTableViewportMode;
  readonly viewportExtent?: HonuaExtent;
  readonly message?: string;
  readonly error?: unknown;
  readonly revision: number;
}

// ── Options ───────────────────────────────────────────────────

export type HonuaFeatureTablePlanner<T = Record<string, unknown>> = (query: Query<T>) => QueryExecutionPlan | undefined;

export interface CreateHonuaFeatureTableOptions<T = Record<string, unknown>> {
  readonly source: HonuaFeatureTableQuerySource<T>;
  readonly sourceId: string;
  readonly columns?: readonly HonuaFeatureTableColumn[];
  readonly budgets?: Partial<HonuaFeatureTableBudgets>;
  readonly pagingMode?: HonuaFeatureTablePagingMode;
  readonly sort?: readonly SortSpec[];
  readonly filters?: readonly FilterClause[] | FilterRegistrySnapshot;
  readonly identityField?: string;
  readonly planner?: HonuaFeatureTablePlanner<T>;
  readonly residualExecution?: "worker" | "client";
  readonly authorizationScope?: readonly string[];
  readonly sourceVersion?: string;
  readonly returnGeometry?: boolean;
  readonly viewportMode?: HonuaFeatureTableViewportMode;
  readonly viewportExtent?: HonuaExtent;
}

// ── Public engine ─────────────────────────────────────────────

export interface HonuaFeatureTable<T = Record<string, unknown>> {
  readonly snapshot: HonuaFeatureTableSnapshot<T>;
  subscribe(listener: (snapshot: HonuaFeatureTableSnapshot<T>) => void): () => void;
  refresh(options?: { readonly signal?: AbortSignal }): Promise<HonuaFeatureTableSnapshot<T>>;
  setScroll(metrics: HonuaFeatureTableScrollMetrics): Promise<HonuaFeatureTableSnapshot<T>>;
  setColumnScroll(metrics: HonuaFeatureTableColumnScrollMetrics): HonuaFeatureTableSnapshot<T>;
  setSort(sort: readonly SortSpec[]): Promise<HonuaFeatureTableSnapshot<T>>;
  toggleSort(field: string, options?: { readonly additive?: boolean }): Promise<HonuaFeatureTableSnapshot<T>>;
  setFilters(filters: readonly FilterClause[] | FilterRegistrySnapshot): Promise<HonuaFeatureTableSnapshot<T>>;
  setColumns(columns: readonly HonuaFeatureTableColumn[]): Promise<HonuaFeatureTableSnapshot<T>>;
  setColumnVisibility(field: string, visible: boolean): Promise<HonuaFeatureTableSnapshot<T>>;
  setViewportMode(mode: HonuaFeatureTableViewportMode): Promise<HonuaFeatureTableSnapshot<T>>;
  setViewportExtent(extent: HonuaExtent | undefined): Promise<HonuaFeatureTableSnapshot<T>>;
  aggregate(
    aggregation: AggregationSpec,
    options?: { readonly signal?: AbortSignal },
  ): Promise<HonuaFeatureTableAggregation<T>>;
  select(keys: readonly HonuaFeatureTableRowKey[], options?: { readonly replace?: boolean }): void;
  deselect(keys?: readonly HonuaFeatureTableRowKey[]): void;
  keysForTargets(targets: readonly FeatureSelectionTarget[]): readonly HonuaFeatureTableRowKey[];
  selectionTargets(): readonly FeatureSelectionTarget[];
  setFocus(focus: HonuaFeatureTableFocus | undefined): void;
  reveal(
    target: FeatureSelectionTarget,
    options?: { readonly signal?: AbortSignal; readonly select?: boolean },
  ): Promise<HonuaFeatureTableReveal>;
  moveFocus(move: HonuaFeatureTableFocusMove): Promise<HonuaFeatureTableSnapshot<T>>;
  applyRealtimeDiff(diff: HonuaFeatureTableRealtimeDiff<T>): HonuaFeatureTableRealtimeOutcome;
  markStale(message?: string): void;
  export(request: HonuaFeatureTableExportRequest): Promise<HonuaFeatureTableExport>;
  secureExport(request: HonuaFeatureTableSecureExportRequest): Promise<HonuaFeatureTableSecureExport>;
  cancel(): void;
  dispose(): void;
}
