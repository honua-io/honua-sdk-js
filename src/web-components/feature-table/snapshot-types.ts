import type { AggregationSpec, Query, SortSpec } from "../../contract/types.js";
import type { HonuaExtent } from "../../core/types.js";
import type { FeatureSelectionTarget } from "../../exploration/types.js";
import type { FilterClause, FilterRegistrySnapshot } from "../../filter-registry/index.js";
import type { QueryExecutionPlan } from "../../query-planner/types.js";
import type {
  HonuaFeatureTableBudgetKind,
  HonuaFeatureTableBudgetLedger,
  HonuaFeatureTableBudgets,
  HonuaFeatureTableColumn,
  HonuaFeatureTableColumnScrollMetrics,
  HonuaFeatureTableColumnWindow,
  HonuaFeatureTableConflict,
  HonuaFeatureTableCount,
  HonuaFeatureTableFocus,
  HonuaFeatureTableFocusMove,
  HonuaFeatureTableQueryEvidence,
  HonuaFeatureTableQuerySource,
  HonuaFeatureTableRealtimeDiff,
  HonuaFeatureTableRealtimeOutcome,
  HonuaFeatureTableResolvedColumn,
  HonuaFeatureTableReveal,
  HonuaFeatureTableRow,
  HonuaFeatureTableRowKey,
  HonuaFeatureTableScrollMetrics,
  HonuaFeatureTableState,
  HonuaFeatureTableWindow,
} from "./types.js";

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
