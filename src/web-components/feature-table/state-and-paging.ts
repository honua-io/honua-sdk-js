import type { DegradedReason, FeatureId, Query, Result, SortSpec } from "../../contract/types.js";
import { envelope } from "../../core/spatial-filter.js";
import type { HonuaExtent, HonuaTypedFeature } from "../../core/types.js";
import { sourceFeatureSelectionTarget } from "../../exploration/selection.js";
import type { FeatureSelectionTarget } from "../../exploration/types.js";
import type { FilterClause } from "../../filter-registry/index.js";
import { projectFilterRegistryToQuery } from "../../filter-registry/index.js";
import type { QueryExecutionPlan } from "../../query-planner/types.js";
import { type FeatureTableCachedPage as CachedPage, isAbort } from "../feature-table-locate.js";
import {
  featureTableQueryEvidence,
  featureTableRowKey,
  tableProjection,
  tableQueryOrder,
} from "../feature-table-query.js";
import {
  CACHE_BUDGET_HINT,
  CANCELLED_MESSAGE,
  EMPTY_EVIDENCE,
  IDENTITY_REQUIRED_HINT,
  NO_IDENTITY_FIELD_MESSAGE,
  PAGE_SIZE_HINT,
  QUERY_CAPABILITY_MESSAGE,
  clampColumnWindow,
  combineFeatureTableSpatialFilters,
  describeIdentityValue,
  estimateBytes,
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
  featureTablePageCacheKey,
} from "./types.js";

export interface ComposedTableQuery<T> {
  readonly query: Query<T>;
  readonly degraded: readonly DegradedReason[];
  readonly filterKey: string;
  readonly empty: boolean;
}

/**
 * Encapsulates paging, LRU memory-budget enforcement, query composition, and
 * immutable snapshot publication for {@link createHonuaFeatureTable}.
 */
export class FeatureTablePagingCore<T = Record<string, unknown>> {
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
  public snapshot: HonuaFeatureTableSnapshot<T>;

  public constructor(options: CreateHonuaFeatureTableOptions<T>) {
    this.options = options;
    this.budgets = Object.freeze({ ...DEFAULT_FEATURE_TABLE_BUDGETS, ...options.budgets });
    this.pagingMode = options.pagingMode ?? "offset";
    this.residualTier = options.residualExecution === "worker" ? "worker" : "client";
    this.authorizationScope = Object.freeze([...(options.authorizationScope ?? [])]);
    this.returnGeometry = options.returnGeometry ?? false;
    this.identityField = options.identityField ?? options.source.descriptor?.schema?.primaryKey;

    const queryCapabilityAdvertised = options.source.descriptor?.capabilities?.has("query");
    const misconfiguredPageSize = this.budgets.pageSize > this.budgets.maxCachedRows;

    this.columns = resolveColumns(options.columns ?? []);
    this.viewportMode = options.viewportMode ?? "independent";
    this.viewportExtent = options.viewportExtent ? Object.freeze({ ...options.viewportExtent }) : undefined;
    this.sort = Object.freeze([...(options.sort ?? [])]);
    this.filters = normalizeFilters(options.filters);
    this.columnWindow = Object.freeze({
      startIndex: 0,
      endIndex: Math.min(this.columns.filter((column) => column.visible).length, this.budgets.maxRenderedColumns),
    });
    this.state =
      this.identityField && !misconfiguredPageSize && queryCapabilityAdvertised !== false ? "idle" : "unsupported";
    this.message = !this.identityField
      ? NO_IDENTITY_FIELD_MESSAGE
      : queryCapabilityAdvertised === false
        ? QUERY_CAPABILITY_MESSAGE
        : misconfiguredPageSize
          ? `\`budgets.pageSize\` (${this.budgets.pageSize}) exceeds \`budgets.maxCachedRows\` (${this.budgets.maxCachedRows}), so ${PAGE_SIZE_HINT}`
          : undefined;
    this.budgetNotice =
      this.columns.filter((column) => column.visible).length > this.budgets.maxFields
        ? `Only the first ${this.budgets.maxFields} visible fields are projected and rendered.`
        : undefined;
    const initialExhausted: HonuaFeatureTableBudgetKind[] =
      this.columns.filter((column) => column.visible).length > this.budgets.maxFields ? ["fields"] : [];
    this.ledger = Object.freeze({
      requests: 0,
      lifetimeRequests: 0,
      rows: 0,
      bytes: 0,
      evictedRows: 0,
      exhausted: Object.freeze(initialExhausted),
    });
    this.snapshot = this.buildSnapshot();
  }

  public currentState(): HonuaFeatureTableState {
    return this.state;
  }

  public buildSnapshot(): HonuaFeatureTableSnapshot<T> {
    const visibleColumns = this.columns.filter((column) => column.visible).slice(0, this.budgets.maxFields);
    const boundedColumnWindow = clampColumnWindow(
      this.columnWindow,
      visibleColumns.length,
      this.budgets.maxRenderedColumns,
    );
    this.columnWindow = boundedColumnWindow;
    return Object.freeze({
      sourceId: this.options.sourceId,
      state: this.state,
      columns: this.columns,
      visibleColumns: Object.freeze(visibleColumns),
      renderedColumns: Object.freeze(
        visibleColumns.slice(boundedColumnWindow.startIndex, boundedColumnWindow.endIndex),
      ),
      columnWindow: boundedColumnWindow,
      rows: Object.freeze(this.rowsInWindow()),
      window: this.window,
      count: this.count,
      sort: this.sort,
      filters: this.filters,
      selection: this.selection,
      ...(this.focus ? { focus: this.focus } : {}),
      paging: Object.freeze({
        mode: this.pagingMode,
        pageSize: this.budgets.pageSize,
        loadedPages: this.pages.size,
        exhausted: this.exhausted,
      }),
      budgets: this.budgets,
      ledger: this.ledger,
      evidence: this.evidence,
      conflicts: this.conflicts,
      stale: this.stale,
      viewportMode: this.viewportMode,
      ...(this.viewportExtent ? { viewportExtent: this.viewportExtent } : {}),
      ...(this.message !== undefined ? { message: this.message } : {}),
      ...(this.error !== undefined ? { error: this.error } : {}),
      revision: this.revision,
    });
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
    if (!page) return undefined;
    return page.rows.find((row) => row.index === index);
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
    const descriptor = this.options.source.descriptor;
    const projected = projectFilterRegistryToQuery(
      { version: 1, clauses: this.filters },
      {
        sourceId: this.options.sourceId,
        ...(descriptor
          ? { source: { id: descriptor.id, protocol: descriptor.protocol, capabilities: descriptor.capabilities } }
          : {}),
      },
    );
    const outFields = tableProjection(this.columns, this.identityField, this.budgets.maxFields);
    const extentFilter =
      this.viewportMode === "linked" && this.viewportExtent
        ? envelope(
            this.viewportExtent.xmin,
            this.viewportExtent.ymin,
            this.viewportExtent.xmax,
            this.viewportExtent.ymax,
            this.viewportExtent.spatialReference,
          )
        : undefined;
    const combined = combineFeatureTableSpatialFilters(extentFilter, projected.query.spatialFilter);
    const spatialFilter = combined.filter;
    const orderBy = tableQueryOrder(this.sort, this.identityField);
    const query: Query<T> = {
      ...(projected.where !== undefined ? { where: projected.where } : {}),
      ...(projected.query.filter ? { filter: projected.query.filter } : {}),
      ...(spatialFilter ? { spatialFilter } : {}),
      ...(outFields ? { fields: outFields } : {}),
      ...(orderBy.length > 0 ? { orderBy } : {}),
      pagination: { ...(page.offset === undefined ? {} : { offset: page.offset }), limit: page.limit },
      includeGeometry: this.returnGeometry,
    };
    const extentKey = extentFilter ? JSON.stringify(extentFilter.geometry) : "independent";
    const disjointKey = combined.disjoint ? "|disjoint" : "";
    return {
      query,
      degraded: projected.degraded ?? [],
      filterKey: `${projected.cacheKey}|viewport=${extentKey}${disjointKey}`,
      empty: combined.disjoint,
    };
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

  public async fetchPage(offset: number, signal: AbortSignal | undefined): Promise<CachedPage<T> | undefined> {
    const composed = this.composeQuery({
      offset: this.pagingMode === "cursor" ? undefined : offset,
      limit: this.budgets.pageSize,
    });
    const plan = this.options.planner?.(composed.query);
    const cacheKey = featureTablePageCacheKey(this.identity(composed.filterKey, plan?.fingerprint), {
      offset,
      limit: this.budgets.pageSize,
      ...(this.pagingMode === "cursor" ? { cursor: offset / this.budgets.pageSize } : {}),
    });
    const cached = this.pages.get(offset);
    if (cached && cached.cacheKey === cacheKey) {
      this.sequence += 1;
      cached.sequence = this.sequence;
      this.evidence = this.buildEvidence(plan, composed.degraded, cacheKey);
      return cached;
    }
    if (composed.empty) {
      this.sequence += 1;
      const emptyPage: CachedPage<T> = {
        offset,
        rows: Object.freeze([]),
        bytes: 0,
        cacheKey,
        sequence: this.sequence,
      };
      this.pages.set(offset, emptyPage);
      this.exhausted = true;
      this.totalKnown = 0;
      this.totalEvidence = "exhausted-pages";
      this.evidence = this.buildEvidence(plan, composed.degraded, cacheKey);
      return emptyPage;
    }
    if (this.ledger.requests >= this.budgets.maxRequests) {
      this.markExhausted("requests");
      return undefined;
    }

    this.noteBudget({ requests: 1 });
    const request: Query<T> = { ...composed.query, ...(signal ? { signal } : {}) };
    const requestGeneration = this.generation;
    const requestSerial = this.revealSerial;
    const result =
      this.pagingMode === "cursor"
        ? await this.nextCursorPage(offset, request)
        : await this.options.source.query(request);
    if (this.generation !== requestGeneration || requestSerial !== this.revealSerial || this.disposed) return undefined;
    if (!result) return undefined;

    const rows: HonuaFeatureTableRow<T>[] = [];
    for (const [index, feature] of result.features.entries()) {
      const row = this.toRow(feature, offset + index);
      if (!row) return undefined;
      rows.push(row);
    }
    const bytes = estimateBytes(result.features);
    this.sequence += 1;
    const page: CachedPage<T> = { offset, rows: Object.freeze([...rows]), bytes, cacheKey, sequence: this.sequence };
    this.pages.set(offset, page);
    this.noteBudget({ rows: rows.length, bytes });
    if (rows.length < this.budgets.pageSize && !result.exceededTransferLimit) {
      this.exhausted = true;
      if (this.totalKnown === undefined) {
        this.totalKnown = offset + rows.length;
        this.totalEvidence = "exhausted-pages";
      }
    }
    if (typeof result.totalCount === "number") {
      this.totalKnown = result.totalCount;
      this.totalEvidence = "result-total-count";
    } else if (typeof plan?.estimates?.rows === "number") {
      this.totalEstimated = plan.estimates.rows;
    }
    this.evidence = this.buildEvidence(plan, [...composed.degraded, ...(result.degraded ?? [])], cacheKey);
    this.enforceMemoryBudgets(new Set([offset]));
    return page;
  }

  public async nextCursorPage(offset: number, request: Query<T>): Promise<Result<T> | undefined> {
    const stream = this.options.source.stream;
    if (!stream) {
      this.state = "unsupported";
      this.message = 'Cursor paging requires the source\'s `stream` capability. Use `pagingMode: "offset"` instead.';
      return undefined;
    }
    const wantedPage = offset / this.budgets.pageSize;
    if (wantedPage > this.cursorPages) {
      this.state = "unsupported";
      this.message = `Cursor paging is forward-only: page ${wantedPage} is past the drained frontier (${this.cursorPages}).`;
      return undefined;
    }
    this.cursorIterator ??= stream.call(this.options.source, request);
    const next = await this.cursorIterator.next();
    if (next.done) {
      this.exhausted = true;
      return { features: [], exceededTransferLimit: false };
    }
    this.cursorPages += 1;
    return next.value;
  }

  public toRow(feature: HonuaTypedFeature<T>, index: number): HonuaFeatureTableRow<T> | undefined {
    const attributes = feature.attributes ?? ({} as T);
    const raw = this.identityField ? (attributes as Record<string, unknown>)[this.identityField] : undefined;
    if (typeof raw !== "string" && typeof raw !== "number") {
      this.state = "unsupported";
      this.message = `Row ${index} has no stable identity: \`${this.identityField}\` is ${describeIdentityValue(raw)}. ${IDENTITY_REQUIRED_HINT}`;
      return undefined;
    }
    const id: FeatureId = raw;
    return Object.freeze({
      key: featureTableRowKey(this.options.sourceId, id),
      id,
      sourceId: this.options.sourceId,
      index,
      attributes,
      ...(feature.geometry !== undefined ? { geometry: feature.geometry } : {}),
      target: sourceFeatureSelectionTarget(this.options.sourceId, id),
    });
  }

  public settleRevealedWindow(): void {
    if (this.disposed || this.state === "unsupported" || this.state === "loading") return;
    this.recomputeCount();
    const complete = this.exhausted || (typeof this.totalKnown === "number" && this.residentRows() >= this.totalKnown);
    this.state = complete ? "ready" : "partial";
    this.stale = false;
  }

  public recomputeCount(): void {
    const loaded = this.residentRows();
    if (typeof this.totalKnown === "number") {
      this.count = Object.freeze({ kind: "known", value: this.totalKnown, loaded, evidence: this.totalEvidence });
      return;
    }
    if (this.exhausted) {
      this.count = Object.freeze({ kind: "known", value: loaded, loaded, evidence: "exhausted-pages" });
      return;
    }
    if (typeof this.totalEstimated === "number") {
      this.count = Object.freeze({ kind: "estimated", value: this.totalEstimated, loaded, evidence: "plan-estimate" });
      return;
    }
    this.count =
      loaded > 0
        ? Object.freeze({ kind: "partial", loaded, evidence: "loaded-rows" })
        : Object.freeze({ kind: "unknown", loaded, evidence: "none" });
  }

  public async loadWindow(signal: AbortSignal | undefined): Promise<void> {
    const wanted = new Set<number>();
    const end = Math.max(this.window.endIndex, this.window.startIndex + 1);
    for (let index = this.window.startIndex; index < end; index += 1) wanted.add(this.pageOffsetFor(index));
    for (const offset of [...wanted].sort((left, right) => left - right)) {
      if (this.currentState() === "unsupported") return;
      if (this.exhausted && typeof this.totalKnown === "number" && offset >= this.totalKnown) continue;
      await this.fetchPage(offset, signal);
      if (signal?.aborted) return;
    }
    this.enforceMemoryBudgets(wanted);
  }

  public async run(signal: AbortSignal | undefined): Promise<HonuaFeatureTableSnapshot<T>> {
    if (this.disposed || this.state === "unsupported") return this.snapshot;
    this.inFlight?.abort();
    const controller = new AbortController();
    this.inFlight = controller;
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", () => controller.abort(), { once: true });
    }
    const runGeneration = this.generation;
    this.state = "loading";
    this.error = undefined;
    this.publish();
    try {
      await this.loadWindow(controller.signal);
      if (this.generation !== runGeneration || this.disposed) return this.snapshot;
      if (controller.signal.aborted) {
        this.state = "cancelled";
        this.message = CANCELLED_MESSAGE;
      } else if (this.currentState() !== "unsupported") {
        const complete =
          this.exhausted || (typeof this.totalKnown === "number" && this.residentRows() >= this.totalKnown);
        this.state = complete ? "ready" : "partial";
        this.message = this.budgetNotice;
        this.stale = false;
      }
    } catch (caught) {
      if (this.generation !== runGeneration || this.disposed) return this.snapshot;
      if (isAbort(caught)) {
        this.state = "cancelled";
        this.message = CANCELLED_MESSAGE;
      } else {
        this.state = "error";
        this.error = caught;
        this.message = caught instanceof Error ? caught.message : "The table query failed.";
      }
    } finally {
      if (this.inFlight === controller) this.inFlight = undefined;
    }
    this.recomputeCount();
    return this.publish();
  }

  public invalidate(): void {
    this.revealSerial += 1;
    this.generation += 1;
    this.pages.clear();
    this.exhausted = false;
    this.totalKnown = undefined;
    this.totalEvidence = "result-total-count";
    this.totalEstimated = undefined;
    this.cursorPages = 0;
    void this.cursorIterator?.return(undefined);
    this.cursorIterator = undefined;
    this.ledger = Object.freeze({ ...this.ledger, requests: 0, exhausted: Object.freeze([]) });
    this.budgetNotice =
      this.columns.filter((column) => column.visible).length > this.budgets.maxFields
        ? `Only the first ${this.budgets.maxFields} visible fields are projected and rendered.`
        : undefined;
    if (this.budgetNotice) this.markExhausted("fields");
    this.conflicts = Object.freeze([]);
    if (this.state !== "unsupported") this.state = "idle";
  }

  public ensureWindow(): void {
    if (this.window.endIndex > this.window.startIndex) return;
    this.window = Object.freeze({ startIndex: 0, endIndex: this.budgets.pageSize });
  }
}
