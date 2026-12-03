import type { FeatureId, Query, Result } from "../../contract/types.js";
import type { HonuaTypedFeature } from "../../core/types.js";
import { sourceFeatureSelectionTarget } from "../../exploration/selection.js";
import type { QueryExecutionPlan } from "../../query-planner/types.js";
import { type FeatureTableCachedPage as CachedPage, isAbort } from "../feature-table-locate.js";
import { featureTableRowKey } from "../feature-table-query.js";
import { CANCELLED_MESSAGE, IDENTITY_REQUIRED_HINT, describeIdentityValue, estimateBytes } from "./helpers.js";
import { type ComposedTableQuery, FeatureTableStateBase } from "./state.js";
import { type HonuaFeatureTableRow, type HonuaFeatureTableSnapshot, featureTablePageCacheKey } from "./types.js";

export type { ComposedTableQuery } from "./state.js";

/** Paging, cursor advancement, and window load execution for {@link createHonuaFeatureTable}. */
export class FeatureTablePagingCore<T = Record<string, unknown>> extends FeatureTableStateBase<T> {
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
    const shortCircuited = this.#resolveCachedOrEmptyPage(offset, { composed, plan, cacheKey });
    if (shortCircuited) return shortCircuited;
    if (this.ledger.requests >= this.budgets.maxRequests) {
      this.markExhausted("requests");
      return undefined;
    }

    const result = await this.#executePageQuery(offset, composed.query, signal);
    if (!result) return undefined;
    return this.#storeFetchedPage(offset, { composed, plan, cacheKey, result });
  }

  #resolveCachedOrEmptyPage(
    offset: number,
    ctx: {
      readonly composed: ComposedTableQuery<T>;
      readonly plan: QueryExecutionPlan | undefined;
      readonly cacheKey: string;
    },
  ): CachedPage<T> | undefined {
    const cached = this.pages.get(offset);
    if (cached && cached.cacheKey === ctx.cacheKey) {
      this.sequence += 1;
      cached.sequence = this.sequence;
      this.evidence = this.buildEvidence(ctx.plan, ctx.composed.degraded, ctx.cacheKey);
      return cached;
    }
    if (!ctx.composed.empty) return undefined;
    this.sequence += 1;
    const emptyPage: CachedPage<T> = {
      offset,
      rows: Object.freeze([]),
      bytes: 0,
      cacheKey: ctx.cacheKey,
      sequence: this.sequence,
    };
    this.pages.set(offset, emptyPage);
    this.exhausted = true;
    this.totalKnown = 0;
    this.totalEvidence = "exhausted-pages";
    this.evidence = this.buildEvidence(ctx.plan, ctx.composed.degraded, ctx.cacheKey);
    return emptyPage;
  }

  async #executePageQuery(
    offset: number,
    query: Query<T>,
    signal: AbortSignal | undefined,
  ): Promise<Result<T> | undefined> {
    this.noteBudget({ requests: 1 });
    const request: Query<T> = { ...query, ...(signal ? { signal } : {}) };
    const requestGeneration = this.generation;
    const requestSerial = this.revealSerial;
    const result =
      this.pagingMode === "cursor"
        ? await this.nextCursorPage(offset, request)
        : await this.options.source.query(request);
    if (this.generation !== requestGeneration || requestSerial !== this.revealSerial || this.disposed) return undefined;
    return result;
  }

  #storeFetchedPage(
    offset: number,
    ctx: {
      readonly composed: ComposedTableQuery<T>;
      readonly plan: QueryExecutionPlan | undefined;
      readonly cacheKey: string;
      readonly result: Result<T>;
    },
  ): CachedPage<T> | undefined {
    const rows: HonuaFeatureTableRow<T>[] = [];
    for (const [index, feature] of ctx.result.features.entries()) {
      const row = this.toRow(feature, offset + index);
      if (!row) return undefined;
      rows.push(row);
    }
    const bytes = estimateBytes(ctx.result.features);
    this.sequence += 1;
    const page: CachedPage<T> = {
      offset,
      rows: Object.freeze([...rows]),
      bytes,
      cacheKey: ctx.cacheKey,
      sequence: this.sequence,
    };
    this.pages.set(offset, page);
    this.noteBudget({ rows: rows.length, bytes });
    this.#updateCountMetadataFromPage(offset, rows.length, ctx);
    this.evidence = this.buildEvidence(
      ctx.plan,
      [...ctx.composed.degraded, ...(ctx.result.degraded ?? [])],
      ctx.cacheKey,
    );
    this.enforceMemoryBudgets(new Set([offset]));
    return page;
  }

  #updateCountMetadataFromPage(
    offset: number,
    rowCount: number,
    ctx: { readonly plan: QueryExecutionPlan | undefined; readonly result: Result<T> },
  ): void {
    if (rowCount < this.budgets.pageSize && !ctx.result.exceededTransferLimit) {
      this.exhausted = true;
      if (this.totalKnown === undefined) {
        this.totalKnown = offset + rowCount;
        this.totalEvidence = "exhausted-pages";
      }
    }
    if (typeof ctx.result.totalCount === "number") {
      this.totalKnown = ctx.result.totalCount;
      this.totalEvidence = "result-total-count";
    } else if (typeof ctx.plan?.estimates?.rows === "number") {
      this.totalEstimated = ctx.plan.estimates.rows;
    }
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
    const controller = this.#beginInFlightController(signal);
    const runGeneration = this.generation;
    this.state = "loading";
    this.error = undefined;
    this.publish();
    try {
      await this.loadWindow(controller.signal);
      if (this.generation !== runGeneration || this.disposed) return this.snapshot;
      this.#settleRunCompletion(controller.signal);
    } catch (caught) {
      if (this.generation !== runGeneration || this.disposed) return this.snapshot;
      this.#settleRunFailure(caught);
    } finally {
      if (this.inFlight === controller) this.inFlight = undefined;
    }
    this.recomputeCount();
    return this.publish();
  }

  #beginInFlightController(signal: AbortSignal | undefined): AbortController {
    this.inFlight?.abort();
    const controller = new AbortController();
    this.inFlight = controller;
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", () => controller.abort(), { once: true });
    }
    return controller;
  }

  #settleRunCompletion(signal: AbortSignal): void {
    if (signal.aborted) {
      this.state = "cancelled";
      this.message = CANCELLED_MESSAGE;
      return;
    }
    if (this.currentState() === "unsupported") return;
    const complete = this.exhausted || (typeof this.totalKnown === "number" && this.residentRows() >= this.totalKnown);
    this.state = complete ? "ready" : "partial";
    this.message = this.budgetNotice;
    this.stale = false;
  }

  #settleRunFailure(caught: unknown): void {
    if (isAbort(caught)) {
      this.state = "cancelled";
      this.message = CANCELLED_MESSAGE;
      return;
    }
    this.state = "error";
    this.error = caught;
    this.message = caught instanceof Error ? caught.message : "The table query failed.";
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
