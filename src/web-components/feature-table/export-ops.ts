import type { AggregationSpec, DegradedReason, Query } from "../../contract/types.js";
import type { HonuaTypedFeature } from "../../core/types.js";
import { tableOrderedFields } from "../feature-table-query.js";
import { serializeBoundedExport, throwIfAborted } from "./helpers.js";
import type { FeatureTablePagingCore } from "./paging.js";
import type {
  HonuaFeatureTableAggregation,
  HonuaFeatureTableBudgetKind,
  HonuaFeatureTableExport,
  HonuaFeatureTableExportProvenance,
  HonuaFeatureTableExportRequest,
  HonuaFeatureTableRow,
  HonuaFeatureTableRowKey,
  HonuaFeatureTableSecureExport,
  HonuaFeatureTableSecureExportRequest,
} from "./types.js";

export function runTableAggregation<T>(
  core: FeatureTablePagingCore<T>,
  aggregation: AggregationSpec,
  aggregateOptions: { readonly signal?: AbortSignal } = {},
): Promise<HonuaFeatureTableAggregation<T>> {
  return new FeatureTableExportRunner(core).aggregate(aggregation, aggregateOptions);
}

export function runTableExport<T>(
  core: FeatureTablePagingCore<T>,
  request: HonuaFeatureTableExportRequest,
): Promise<HonuaFeatureTableExport> {
  return new FeatureTableExportRunner(core).exportRows(request);
}

export function runTableSecureExport<T>(
  core: FeatureTablePagingCore<T>,
  request: HonuaFeatureTableSecureExportRequest,
): Promise<HonuaFeatureTableSecureExport> {
  return new FeatureTableExportRunner(core).secureExport(request);
}

interface DrainedExportPages<T> {
  readonly rows: HonuaFeatureTableRow<T>[];
  readonly degraded: readonly DegradedReason[];
  readonly truncated: boolean;
}

function withSignal<Q extends object>(query: Q, signal: AbortSignal | undefined): Q & { signal?: AbortSignal } {
  return { ...query, ...(signal ? { signal } : {}) };
}

class FeatureTableExportRunner<T> {
  readonly #core: FeatureTablePagingCore<T>;

  public constructor(core: FeatureTablePagingCore<T>) {
    this.#core = core;
  }

  public async aggregate(
    aggregation: AggregationSpec,
    aggregateOptions: { readonly signal?: AbortSignal },
  ): Promise<HonuaFeatureTableAggregation<T>> {
    throwIfAborted(aggregateOptions.signal);
    const composed = this.#core.composeQuery({ limit: this.#core.budgets.pageSize });
    if (composed.empty) {
      return Object.freeze({
        rows: Object.freeze([]),
        truncated: false,
        evidence: this.#core.buildEvidence(
          this.#core.options.planner?.(composed.query),
          composed.degraded,
          composed.filterKey,
        ),
      });
    }
    const query: Query<T> = {
      ...composed.query,
      aggregation,
      includeGeometry: false,
      pagination: { limit: this.#core.budgets.pageSize },
      ...(aggregateOptions.signal ? { signal: aggregateOptions.signal } : {}),
    };
    const plan = this.#core.options.planner?.(query);
    const result = await this.#core.options.source.query(query);
    throwIfAborted(aggregateOptions.signal);
    const evidence = this.#core.buildEvidence(
      plan,
      [...composed.degraded, ...(result.degraded ?? [])],
      composed.filterKey,
    );
    return Object.freeze({
      rows: Object.freeze(result.features.slice(0, this.#core.budgets.pageSize).map((feature) => feature.attributes)),
      truncated: result.features.length > this.#core.budgets.pageSize || result.exceededTransferLimit === true,
      evidence,
    });
  }

  public async exportRows(request: HonuaFeatureTableExportRequest): Promise<HonuaFeatureTableExport> {
    const fields = tableOrderedFields(this.#core.columns, this.#core.budgets.maxFields);
    if (this.#core.currentState() === "unsupported") {
      return this.#emptyUnsupportedExport(request.format, fields);
    }
    const ceiling = Math.max(
      0,
      Math.min(request.maxRows ?? this.#core.budgets.maxExportRows, this.#core.budgets.maxExportRows),
    );
    const collected = await this.#collectExportRows(request, ceiling);
    this.#core.recomputeCount();
    this.#core.publish();
    const serialized = serializeBoundedExport({
      format: request.format,
      rows: collected.rows,
      fields,
      columns: this.#core.columns,
      maxBytes: this.#core.budgets.maxExportBytes,
    });
    const limit = serialized.truncated ? ("export-bytes" as const) : collected.limit;
    return Object.freeze({
      format: request.format,
      content: serialized.content,
      rowCount: serialized.rowCount,
      truncated: limit !== undefined,
      ...(limit ? { limit } : {}),
      columns: Object.freeze([...fields]),
      evidence: this.#core.evidence,
    });
  }

  #emptyUnsupportedExport(format: "csv" | "json", fields: readonly string[]): HonuaFeatureTableExport {
    const serialized = serializeBoundedExport({
      format,
      rows: [],
      fields,
      columns: this.#core.columns,
      maxBytes: this.#core.budgets.maxExportBytes,
    });
    return Object.freeze({
      format,
      content: serialized.content,
      rowCount: 0,
      truncated: serialized.truncated,
      ...(serialized.truncated ? { limit: "export-bytes" as const } : {}),
      columns: Object.freeze([...fields]),
      evidence: this.#core.evidence,
    });
  }

  async #collectExportRows(
    request: HonuaFeatureTableExportRequest,
    ceiling: number,
  ): Promise<{ readonly rows: HonuaFeatureTableRow<T>[]; readonly limit: HonuaFeatureTableBudgetKind | undefined }> {
    const initialLimit: HonuaFeatureTableBudgetKind | undefined =
      (request.maxRows ?? 0) > this.#core.budgets.maxExportRows ? "export-rows" : undefined;
    if (request.selectionOnly) {
      const keys = new Set(this.#core.selection);
      const rows = this.#core
        .loadedRows()
        .filter((row) => keys.has(row.key))
        .slice(0, ceiling);
      return { rows, limit: initialLimit };
    }
    const rows: HonuaFeatureTableRow<T>[] = [];
    let limit: HonuaFeatureTableBudgetKind | undefined = initialLimit;
    let offset = 0;
    while (rows.length < ceiling) {
      if (this.#core.ledger.requests >= this.#core.budgets.maxRequests) {
        this.#core.markExhausted("requests");
        limit = "requests";
        break;
      }
      const page = await this.#core.fetchPage(offset, request.signal);
      if (!page || page.rows.length === 0) break;
      rows.push(...page.rows.slice(0, ceiling - rows.length));
      if (page.rows.length < this.#core.budgets.pageSize) break;
      offset += this.#core.budgets.pageSize;
    }
    if (rows.length >= ceiling && !this.#core.exhausted) limit ??= "export-rows";
    return { rows, limit };
  }

  public async secureExport(request: HonuaFeatureTableSecureExportRequest): Promise<HonuaFeatureTableSecureExport> {
    throwIfAborted(request.signal);
    const fields = tableOrderedFields(this.#core.columns, this.#core.budgets.maxFields);
    const maxRows = this.#secureExportRowBudget(request);
    const first = this.#core.composeQuery({ offset: 0, limit: this.#firstSecureExportPageSize(maxRows) });
    const plan = this.#core.options.planner?.(first.query);
    const authorizationId = await this.#authorizeSecureExport(request, maxRows, plan);
    const drained = await this.#drainSecureExportPages(request, maxRows, first.degraded);
    throwIfAborted(request.signal);

    const exportEvidence = this.#core.buildEvidence(plan, drained.degraded, first.filterKey);
    const serialized = serializeBoundedExport({
      format: request.format,
      rows: drained.rows,
      fields,
      columns: this.#core.columns,
      maxBytes: this.#core.budgets.maxExportBytes,
    });
    const truncated = serialized.truncated || drained.truncated;
    const provenance = this.#exportProvenance(request, {
      authorizationId,
      rowCount: serialized.rowCount,
      truncated,
      plan,
    });
    await request.adapter.record(provenance);
    throwIfAborted(request.signal);
    return Object.freeze({
      format: request.format,
      content: serialized.content,
      rowCount: serialized.rowCount,
      truncated,
      ...(serialized.truncated ? { limit: "export-bytes" as const } : {}),
      columns: Object.freeze([...fields]),
      evidence: exportEvidence,
      provenance,
    });
  }

  #secureExportRowBudget(request: HonuaFeatureTableSecureExportRequest): number {
    const ceiling = this.#core.budgets.maxExportRows;
    return Math.max(0, Math.min(request.maxRows ?? ceiling, ceiling));
  }

  #firstSecureExportPageSize(maxRows: number): number {
    return Math.min(this.#core.budgets.pageSize, Math.max(1, maxRows));
  }

  #exportProvenance(
    request: HonuaFeatureTableSecureExportRequest,
    outcome: {
      readonly authorizationId: string;
      readonly rowCount: number;
      readonly truncated: boolean;
      readonly plan: ReturnType<NonNullable<FeatureTablePagingCore<T>["options"]["planner"]>>;
    },
  ): HonuaFeatureTableExportProvenance {
    const { plan } = outcome;
    return Object.freeze({
      sourceId: this.#core.options.sourceId,
      adapterId: request.adapter.id,
      authorizationId: outcome.authorizationId,
      exportedAt: new Date().toISOString(),
      format: request.format,
      rowCount: outcome.rowCount,
      truncated: outcome.truncated,
      authorizationScope: this.#core.authorizationScope,
      ...(plan ? { planId: plan.id, planFingerprint: plan.fingerprint } : {}),
    });
  }

  async #authorizeSecureExport(
    request: HonuaFeatureTableSecureExportRequest,
    maxRows: number,
    plan: ReturnType<NonNullable<FeatureTablePagingCore<T>["options"]["planner"]>>,
  ): Promise<string> {
    const authorization = await request.adapter.authorize({
      sourceId: this.#core.options.sourceId,
      format: request.format,
      selectionOnly: request.selectionOnly === true,
      maxRows,
      maxBytes: this.#core.budgets.maxExportBytes,
      authorizationScope: this.#core.authorizationScope,
      ...(plan ? { planId: plan.id, planFingerprint: plan.fingerprint } : {}),
      ...(request.signal ? { signal: request.signal } : {}),
    });
    throwIfAborted(request.signal);
    if (!authorization.authorized) {
      throw new Error(authorization.reason ?? "The host denied the table export under the current authorization.");
    }
    return authorization.authorizationId;
  }

  async #drainSecureExportPages(
    request: HonuaFeatureTableSecureExportRequest,
    maxRows: number,
    initialDegraded: readonly DegradedReason[],
  ): Promise<DrainedExportPages<T>> {
    const selected = request.selectionOnly ? new Set(this.#core.selection) : undefined;
    const rows: HonuaFeatureTableRow<T>[] = [];
    let offset = 0;
    let requests = 0;
    let degraded = initialDegraded;
    let sourceExhausted = false;
    while (rows.length < maxRows && requests < this.#core.budgets.maxRequests && !sourceExhausted) {
      throwIfAborted(request.signal);
      const composed = this.#core.composeQuery({ offset, limit: this.#core.budgets.pageSize });
      if (composed.empty) {
        degraded = composed.degraded;
        sourceExhausted = true;
        break;
      }
      const result = await this.#core.options.source.query(withSignal(composed.query, request.signal));
      requests += 1;
      degraded = [...composed.degraded, ...(result.degraded ?? [])];
      const pageRows = this.#selectExportablePageRows(result.features, {
        offset,
        selected,
        remaining: maxRows - rows.length,
      });
      rows.push(...pageRows);
      sourceExhausted = result.features.length < this.#core.budgets.pageSize && result.exceededTransferLimit !== true;
      offset += this.#core.budgets.pageSize;
    }
    const truncated =
      rows.length >= maxRows ||
      (!sourceExhausted && requests >= this.#core.budgets.maxRequests) ||
      (selected !== undefined && rows.length < selected.size);
    return { rows, degraded, truncated };
  }

  #selectExportablePageRows(
    features: readonly HonuaTypedFeature<T>[],
    slice: {
      readonly offset: number;
      readonly selected: ReadonlySet<HonuaFeatureTableRowKey> | undefined;
      readonly remaining: number;
    },
  ): HonuaFeatureTableRow<T>[] {
    const matched: HonuaFeatureTableRow<T>[] = [];
    for (const [index, feature] of features.entries()) {
      const row = this.#core.toRow(feature, slice.offset + index);
      if (!row) continue;
      if ((!slice.selected || slice.selected.has(row.key)) && matched.length < slice.remaining) {
        matched.push(row);
      }
    }
    return matched;
  }
}
