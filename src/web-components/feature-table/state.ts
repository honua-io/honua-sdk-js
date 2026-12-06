import type { DegradedReason, Query, Result, SortSpec } from "../../contract/types.js";
import { envelope } from "../../core/spatial-filter.js";
import type { HonuaExtent } from "../../core/types.js";
import type { FeatureSelectionTarget } from "../../exploration/types.js";
import type { FilterClause } from "../../filter-registry/index.js";
import { projectFilterRegistryToQuery } from "../../filter-registry/index.js";
import type { QueryExecutionPlan } from "../../query-planner/types.js";
import type { FeatureTableCachedPage as CachedPage } from "../feature-table-locate.js";
import { featureTableQueryEvidence, tableProjection, tableQueryOrder } from "../feature-table-query.js";
import {
  CACHE_BUDGET_HINT,
  EMPTY_EVIDENCE,
  NO_IDENTITY_FIELD_MESSAGE,
  PAGE_SIZE_HINT,
  QUERY_CAPABILITY_MESSAGE,
  clampColumnWindow,
  combineFeatureTableSpatialFilters,
  normalizeFilters,
  resolveColumns,
} from "./helpers.js";
import {
  type CreateHonuaFeatureTableOptions,
  DEFAULT_FEATURE_TABLE_BUDGETS,
  type HonuaFeatureTableBudgetKind,
  type HonuaFeatureTableBudgetLedger,
  type HonuaFeatureTableBudgets,
  type HonuaFeatureTableColumnWindow,
  type HonuaFeatureTableConflict,
  type HonuaFeatureTableCount,
  type HonuaFeatureTableCountEvidence,
  type HonuaFeatureTableFocus,
  type HonuaFeatureTablePageIdentity,
  type HonuaFeatureTablePagingMode,
  type HonuaFeatureTableQueryEvidence,
  type HonuaFeatureTableResolvedColumn,
  type HonuaFeatureTableRow,
  type HonuaFeatureTableRowKey,
  type HonuaFeatureTableSnapshot,
  type HonuaFeatureTableState,
  type HonuaFeatureTableViewportMode,
  type HonuaFeatureTableWindow,
  type HonuaFeatureTableWorkTier,
} from "./types.js";

export interface ComposedTableQuery<T> {
  readonly query: Query<T>;
  readonly degraded: readonly DegradedReason[];
  readonly filterKey: string;
  readonly empty: boolean;
}

/** State, query projection, and memory-budget base for {@link FeatureTablePagingCore}. */
export class FeatureTableStateBase<T = Record<string, unknown>> {
  public readonly options: CreateHonuaFeatureTableOptions<T>;
  public readonly budgets: HonuaFeatureTableBudgets;
  public readonly pagingMode: HonuaFeatureTablePagingMode;
  public readonly residualTier: HonuaFeatureTableWorkTier;
  public readonly authorizationScope: readonly string[];
  public readonly returnGeometry: boolean;
  public readonly identityField: string | undefined;

  public readonly listeners = new Set<(snapshot: HonuaFeatureTableSnapshot<T>) => void>();
  public readonly pages = new Map<number, CachedPage<T>>();
  public readonly selectionTargetIndex = new Map<HonuaFeatureTableRowKey, FeatureSelectionTarget>();

  public columns: readonly HonuaFeatureTableResolvedColumn[];
  public viewportMode: HonuaFeatureTableViewportMode;
  public viewportExtent: HonuaExtent | undefined;
  public sort: readonly SortSpec[];
  public filters: readonly FilterClause[];
  public selection: readonly HonuaFeatureTableRowKey[] = Object.freeze([]);
  public focus: HonuaFeatureTableFocus | undefined;
  public window: HonuaFeatureTableWindow = Object.freeze({ startIndex: 0, endIndex: 0 });
  public columnWindow: HonuaFeatureTableColumnWindow;
  public state: HonuaFeatureTableState;
  public stale = false;
  public message: string | undefined;
  public budgetNotice: string | undefined;
  public error: unknown;
  public conflicts: readonly HonuaFeatureTableConflict[] = Object.freeze([]);
  public evidence: HonuaFeatureTableQueryEvidence = EMPTY_EVIDENCE;
  public count: HonuaFeatureTableCount = Object.freeze({ kind: "unknown", loaded: 0, evidence: "none" });
  public ledger: HonuaFeatureTableBudgetLedger;
  public totalKnown: number | undefined;
  public totalEvidence: Extract<HonuaFeatureTableCountEvidence, "result-total-count" | "exhausted-pages"> =
    "result-total-count";
  public totalEstimated: number | undefined;
  public exhausted = false;
  public sequence = 0;
  public revision = 0;
  public disposed = false;
  public generation = 0;
  public revealSerial = 0;
  public cursorPages = 0;
  public cursorIterator: AsyncGenerator<Result<T>, void, undefined> | undefined;
  public inFlight: AbortController | undefined;
  public snapshot!: HonuaFeatureTableSnapshot<T>;

  public constructor(options: CreateHonuaFeatureTableOptions<T>) {
    this.options = options;
    this.budgets = Object.freeze({ ...DEFAULT_FEATURE_TABLE_BUDGETS, ...options.budgets });
    this.pagingMode = options.pagingMode ?? "offset";
    this.residualTier = options.residualExecution === "worker" ? "worker" : "client";
    this.authorizationScope = Object.freeze([...(options.authorizationScope ?? [])]);
    this.returnGeometry = options.returnGeometry ?? false;
    this.identityField = options.identityField ?? options.source.descriptor?.schema?.primaryKey;
    this.columns = resolveColumns(options.columns ?? [], options.source.descriptor?.schema?.fields);
    this.viewportMode = options.viewportMode ?? "independent";
    this.viewportExtent = options.viewportExtent ? Object.freeze({ ...options.viewportExtent }) : undefined;
    this.sort = Object.freeze([...(options.sort ?? [])]);
    this.filters = normalizeFilters(options.filters);

    const visibleCount = this.columns.filter((column) => column.visible).length;
    this.columnWindow = Object.freeze({
      startIndex: 0,
      endIndex: Math.min(visibleCount, this.budgets.maxRenderedColumns),
    });
    const init = resolveInitialTableReadiness(options, this.budgets, this.identityField);
    this.state = init.state;
    this.message = init.message;
    this.budgetNotice =
      visibleCount > this.budgets.maxFields
        ? `Only the first ${this.budgets.maxFields} visible fields are projected and rendered.`
        : undefined;
    this.ledger = createInitialBudgetLedger(visibleCount > this.budgets.maxFields ? ["fields"] : []);
    this.snapshot = this.buildSnapshot();
  }

  public currentState(): HonuaFeatureTableState {
    return this.state;
  }

  public buildSnapshot(): HonuaFeatureTableSnapshot<T> {
    const visibleColumns = this.columns.filter((column) => column.visible).slice(0, this.budgets.maxFields);
    const bounded = clampColumnWindow(this.columnWindow, visibleColumns.length, this.budgets.maxRenderedColumns);
    this.columnWindow = bounded;
    const renderedColumns = visibleColumns.slice(bounded.startIndex, bounded.endIndex);
    const paging = Object.freeze({
      mode: this.pagingMode,
      pageSize: this.budgets.pageSize,
      loadedPages: this.pages.size,
      exhausted: this.exhausted,
    });
    return Object.freeze({
      sourceId: this.options.sourceId,
      state: this.state,
      columns: this.columns,
      visibleColumns: Object.freeze(visibleColumns),
      renderedColumns: Object.freeze(renderedColumns),
      columnWindow: bounded,
      rows: Object.freeze(this.rowsInWindow()),
      window: this.window,
      count: this.count,
      sort: this.sort,
      filters: this.filters,
      selection: this.selection,
      ...(this.focus ? { focus: this.focus } : {}),
      paging,
      budgets: this.budgets,
      ledger: this.ledger,
      evidence: this.evidence,
      conflicts: this.conflicts,
      stale: this.stale,
      viewportMode: this.viewportMode,
      ...this.#optionalSnapshotFields(),
      revision: this.revision,
    });
  }

  #optionalSnapshotFields(): Partial<HonuaFeatureTableSnapshot<T>> {
    return {
      ...(this.viewportExtent ? { viewportExtent: this.viewportExtent } : {}),
      ...(this.message !== undefined ? { message: this.message } : {}),
      ...(this.error !== undefined ? { error: this.error } : {}),
    };
  }

  public publish(): HonuaFeatureTableSnapshot<T> {
    this.revision += 1;
    this.snapshot = this.buildSnapshot();
    for (const listener of [...this.listeners]) listener(this.snapshot);
    return this.snapshot;
  }

  public rowsInWindow(): (HonuaFeatureTableRow<T> | undefined)[] {
    const out: (HonuaFeatureTableRow<T> | undefined)[] = [];
    for (let index = this.window.startIndex; index < this.window.endIndex; index += 1) out.push(this.rowAt(index));
    return out;
  }

  public rowAt(index: number): HonuaFeatureTableRow<T> | undefined {
    const page = this.pages.get(this.pageOffsetFor(index));
    return page?.rows.find((row) => row.index === index);
  }

  public pageOffsetFor(index: number): number {
    return Math.floor(index / this.budgets.pageSize) * this.budgets.pageSize;
  }

  public loadedRows(): HonuaFeatureTableRow<T>[] {
    const out: HonuaFeatureTableRow<T>[] = [];
    for (const page of [...this.pages.values()].sort((left, right) => left.offset - right.offset)) {
      out.push(...page.rows);
    }
    return out;
  }

  public findRow(key: HonuaFeatureTableRowKey): HonuaFeatureTableRow<T> | undefined {
    for (const page of this.pages.values()) {
      const hit = page.rows.find((row) => row.key === key);
      if (hit) return hit;
    }
    return undefined;
  }

  public maxLoadedIndex(): number {
    let max = 0;
    for (const page of this.pages.values()) {
      for (const row of page.rows) max = Math.max(max, row.index);
    }
    return max;
  }

  public composeQuery(page: { readonly offset?: number; readonly limit: number }): ComposedTableQuery<T> {
    const projected = this.#projectFilters();
    const extentFilter = this.#linkedViewportFilter();
    const combined = combineFeatureTableSpatialFilters(extentFilter, projected.query.spatialFilter);
    const outFields = tableProjection(this.columns, this.identityField, this.budgets.maxFields);
    const orderBy = tableQueryOrder(this.sort, this.identityField);
    const query: Query<T> = {
      ...(projected.where !== undefined ? { where: projected.where } : {}),
      ...(projected.query.filter ? { filter: projected.query.filter } : {}),
      ...(combined.filter ? { spatialFilter: combined.filter } : {}),
      ...(outFields ? { fields: outFields } : {}),
      ...(orderBy.length > 0 ? { orderBy } : {}),
      pagination: { ...(page.offset === undefined ? {} : { offset: page.offset }), limit: page.limit },
      includeGeometry: this.returnGeometry,
    };
    const extentKey = extentFilter ? JSON.stringify(extentFilter.geometry) : "independent";
    return {
      query,
      degraded: projected.degraded ?? [],
      filterKey: `${projected.cacheKey}|viewport=${extentKey}${combined.disjoint ? "|disjoint" : ""}`,
      empty: combined.disjoint,
    };
  }

  #projectFilters() {
    const descriptor = this.options.source.descriptor;
    return projectFilterRegistryToQuery(
      { version: 1, clauses: this.filters },
      {
        sourceId: this.options.sourceId,
        ...(descriptor
          ? { source: { id: descriptor.id, protocol: descriptor.protocol, capabilities: descriptor.capabilities } }
          : {}),
      },
    );
  }

  #linkedViewportFilter() {
    if (this.viewportMode !== "linked" || !this.viewportExtent) return undefined;
    const ext = this.viewportExtent;
    return envelope(ext.xmin, ext.ymin, ext.xmax, ext.ymax, ext.spatialReference);
  }

  public identity(filterKey: string, planFingerprint: string | undefined): HonuaFeatureTablePageIdentity {
    const descriptor = this.options.source.descriptor;
    const freshness = descriptor?.analytics?.freshness;
    return {
      sourceId: this.options.sourceId,
      ...(this.options.sourceVersion ? { sourceVersion: this.options.sourceVersion } : {}),
      ...(descriptor?.schemaV2?.fingerprint ? { schemaVersion: descriptor.schemaV2.fingerprint } : {}),
      ...(planFingerprint ? { planFingerprint } : {}),
      filterKey,
      sortKey: tableQueryOrder(this.sort, this.identityField)
        .map((entry) => `${entry.field}:${entry.direction ?? "asc"}`)
        .join(","),
      projectionKey: (tableProjection(this.columns, this.identityField, this.budgets.maxFields) ?? ["*"]).join(","),
      authorizationScope: this.authorizationScope,
      freshness: freshness
        ? `${freshness.mode}:${freshness.ttlMs ?? ""}:${this.generation}`
        : `generation:${this.generation}`,
    };
  }

  public buildEvidence(
    plan: QueryExecutionPlan | undefined,
    degraded: readonly DegradedReason[],
    cacheKey: string,
  ): HonuaFeatureTableQueryEvidence {
    return featureTableQueryEvidence({
      plan,
      degraded,
      cacheKey,
      residualTier: this.residualTier,
      sort: this.sort,
      window: this.window,
      residentPages: this.pages.size,
      columns: this.columns,
    });
  }

  public noteBudget(patch: { requests?: number; rows?: number; bytes?: number; evictedRows?: number }): void {
    this.ledger = Object.freeze({
      requests: this.ledger.requests + (patch.requests ?? 0),
      lifetimeRequests: this.ledger.lifetimeRequests + (patch.requests ?? 0),
      rows: this.ledger.rows + (patch.rows ?? 0),
      bytes: this.ledger.bytes + (patch.bytes ?? 0),
      evictedRows: this.ledger.evictedRows + (patch.evictedRows ?? 0),
      exhausted: this.ledger.exhausted,
    });
  }

  public markExhausted(kind: HonuaFeatureTableBudgetKind): void {
    if (this.ledger.exhausted.includes(kind)) return;
    this.ledger = Object.freeze({ ...this.ledger, exhausted: Object.freeze([...this.ledger.exhausted, kind]) });
  }

  public residentRows(): number {
    let total = 0;
    for (const page of this.pages.values()) total += page.rows.length;
    return total;
  }

  public residentBytes(): number {
    let total = 0;
    for (const page of this.pages.values()) total += page.bytes;
    return total;
  }

  public withinMemoryBudgets(): boolean {
    return this.residentRows() <= this.budgets.maxCachedRows && this.residentBytes() <= this.budgets.maxCachedBytes;
  }

  public evictPage(victim: CachedPage<T>): void {
    this.markExhausted(this.residentBytes() > this.budgets.maxCachedBytes ? "bytes" : "rows");
    this.pages.delete(victim.offset);
    this.noteBudget({ evictedRows: victim.rows.length });
  }

  public enforceMemoryBudgets(protectedOffsets: ReadonlySet<number>): void {
    const byAge = (left: CachedPage<T>, right: CachedPage<T>) => left.sequence - right.sequence;
    const notice = `A page exceeded the table's memory budget (${this.budgets.maxCachedRows} rows / ${this.budgets.maxCachedBytes} bytes) and was dropped. ${CACHE_BUDGET_HINT}`;
    const evictable = [...this.pages.values()].filter((page) => !protectedOffsets.has(page.offset)).sort(byAge);
    for (const victim of evictable) {
      if (this.withinMemoryBudgets()) return;
      this.evictPage(victim);
      this.budgetNotice = notice;
    }
    if (this.withinMemoryBudgets()) return;
    for (const victim of [...this.pages.values()].sort(byAge)) {
      if (this.withinMemoryBudgets()) break;
      this.evictPage(victim);
      this.budgetNotice = notice;
    }
  }
}

function resolveInitialTableReadiness<T>(
  options: CreateHonuaFeatureTableOptions<T>,
  budgets: HonuaFeatureTableBudgets,
  identityField: string | undefined,
): { readonly state: HonuaFeatureTableState; readonly message: string | undefined } {
  const queryCapabilityAdvertised = options.source.descriptor?.capabilities?.has("query");
  const misconfiguredPageSize = budgets.pageSize > budgets.maxCachedRows;
  if (!identityField) return { state: "unsupported", message: NO_IDENTITY_FIELD_MESSAGE };
  if (queryCapabilityAdvertised === false) return { state: "unsupported", message: QUERY_CAPABILITY_MESSAGE };
  if (misconfiguredPageSize) {
    return {
      state: "unsupported",
      message: `\`budgets.pageSize\` (${budgets.pageSize}) exceeds \`budgets.maxCachedRows\` (${budgets.maxCachedRows}), so ${PAGE_SIZE_HINT}`,
    };
  }
  return { state: "idle", message: undefined };
}

function createInitialBudgetLedger(exhausted: readonly HonuaFeatureTableBudgetKind[]): HonuaFeatureTableBudgetLedger {
  return Object.freeze({
    requests: 0,
    lifetimeRequests: 0,
    rows: 0,
    bytes: 0,
    evictedRows: 0,
    exhausted: Object.freeze([...exhausted]),
  });
}
