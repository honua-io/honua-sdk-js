import type { AggregationSpec, DegradedReason, Query } from "../../contract/types.js";
import type { HonuaTypedFeature } from "../../core/types.js";
import { reconcileRealtimeKeyedState, reconcileRealtimeViewport } from "../../realtime/reconciliation.js";
import { tableOrderedFields } from "../feature-table-query.js";
import { changesSortKey, clampColumnWindow, estimateBytes, serializeBoundedExport, throwIfAborted } from "./helpers.js";
import type { FeatureTablePagingCore } from "./state-and-paging.js";
import type {
  HonuaFeatureTableAggregation,
  HonuaFeatureTableBudgetKind,
  HonuaFeatureTableConflict,
  HonuaFeatureTableConflictCode,
  HonuaFeatureTableExport,
  HonuaFeatureTableExportProvenance,
  HonuaFeatureTableExportRequest,
  HonuaFeatureTableFocus,
  HonuaFeatureTableFocusMove,
  HonuaFeatureTableRealtimeDiff,
  HonuaFeatureTableRealtimeOutcome,
  HonuaFeatureTableRow,
  HonuaFeatureTableRowKey,
  HonuaFeatureTableSecureExport,
  HonuaFeatureTableSecureExportRequest,
  HonuaFeatureTableSnapshot,
} from "./types.js";

export function setTableSelection<T>(core: FeatureTablePagingCore<T>, next: readonly HonuaFeatureTableRowKey[]): void {
  const deduped = [...new Set(next)];
  if (deduped.length === core.selection.length && deduped.every((key, index) => core.selection[index] === key)) {
    return;
  }
  core.selection = Object.freeze(deduped);
  rememberSelectionTargets(core);
  core.publish();
}

export function rememberSelectionTargets<T>(core: FeatureTablePagingCore<T>): void {
  for (const key of core.selection) {
    const row = core.findRow(key);
    if (row) core.selectionTargetIndex.set(key, row.target);
  }
  for (const key of [...core.selectionTargetIndex.keys()]) {
    if (!core.selection.includes(key)) core.selectionTargetIndex.delete(key);
  }
}

export function revealColumn<T>(core: FeatureTablePagingCore<T>, index: number, totalColumns: number): void {
  if (index >= core.columnWindow.startIndex && index < core.columnWindow.endIndex) return;
  const span = Math.min(core.budgets.maxRenderedColumns, totalColumns);
  const startIndex = index < core.columnWindow.startIndex ? index : index - span + 1;
  core.columnWindow = clampColumnWindow({ startIndex, endIndex: startIndex + span }, totalColumns, span);
}

export async function applyFocusMove<T>(
  core: FeatureTablePagingCore<T>,
  move: HonuaFeatureTableFocusMove,
): Promise<HonuaFeatureTableSnapshot<T>> {
  const fields = tableOrderedFields(core.columns, core.budgets.maxFields);
  if (fields.length === 0) return core.snapshot;
  const current = core.focus ? core.findRow(core.focus.rowKey) : undefined;
  const pageStep = Math.max(1, core.window.endIndex - core.window.startIndex);
  const lastIndex = typeof core.totalKnown === "number" ? Math.max(0, core.totalKnown - 1) : core.maxLoadedIndex();

  let absolute = current?.index ?? core.window.startIndex;
  let field = core.focus ? Math.max(0, fields.indexOf(core.focus.field)) : 0;
  switch (move) {
    case "up":
      absolute -= 1;
      break;
    case "down":
      absolute += 1;
      break;
    case "left":
      field -= 1;
      break;
    case "right":
      field += 1;
      break;
    case "row-start":
      field = 0;
      break;
    case "row-end":
      field = fields.length - 1;
      break;
    case "page-up":
      absolute -= pageStep;
      break;
    case "page-down":
      absolute += pageStep;
      break;
    case "grid-start":
      absolute = 0;
      field = 0;
      break;
    case "grid-end":
      absolute = lastIndex;
      field = fields.length - 1;
      break;
  }
  absolute = Math.max(0, Math.min(absolute, lastIndex));
  field = Math.max(0, Math.min(field, fields.length - 1));

  if (absolute < core.window.startIndex || absolute >= core.window.endIndex) {
    const span = Math.max(1, core.window.endIndex - core.window.startIndex);
    const start = Math.max(0, absolute - Math.floor(span / 2));
    core.window = Object.freeze({ startIndex: start, endIndex: start + span });
    await core.run(undefined);
  }
  const row = core.rowAt(absolute);
  const nextField = fields[field];
  if (!row || nextField === undefined) return core.publish();
  revealColumn(core, field, fields.length);
  core.focus = Object.freeze({ rowKey: row.key, field: nextField });
  return core.publish();
}

export function reconcileRealtimeDiff<T>(
  core: FeatureTablePagingCore<T>,
  diff: HonuaFeatureTableRealtimeDiff<T>,
): HonuaFeatureTableRealtimeOutcome {
  const keyed = {
    changes: diff.changes.map((change) => ({ kind: change.kind, key: change.key, id: change.id })),
    reset: diff.reset,
    ...(diff.resetReason ? { resetReason: diff.resetReason } : {}),
  };
  const nextConflicts: HonuaFeatureTableConflict[] = [];
  const patched: HonuaFeatureTableRowKey[] = [];
  const sortFields = new Set(core.sort.map((entry) => entry.field));

  const selectionResult = reconcileRealtimeKeyedState(new Set(core.selection), keyed);
  const focusResult = reconcileRealtimeKeyedState(new Set(core.focus ? [core.focus.rowKey] : []), keyed);
  const viewportResult = reconcileRealtimeViewport(core.window, keyed);

  if (diff.reset) {
    applySnapshotReset(core, diff.resetReason, nextConflicts);
  } else {
    applyIncrementalChanges(core, diff.changes, {
      sortFields,
      selectionResult,
      focusResult,
      nextConflicts,
      patched,
    });
  }

  core.enforceMemoryBudgets(new Set());
  if (core.budgetNotice !== undefined) core.message = core.budgetNotice;
  core.recomputeCount();
  core.conflicts = Object.freeze(nextConflicts.map((conflict) => Object.freeze(conflict)));
  return Object.freeze({
    preserved: nextConflicts.length === 0,
    conflicts: core.conflicts,
    ...(core.focus ? { focus: core.focus } : {}),
    selection: core.selection,
    sort: core.sort,
    window: viewportResult.viewport,
    invalidations: Object.freeze([...selectionResult.invalidations, ...focusResult.invalidations]),
    patchedRowKeys: Object.freeze(patched),
  });
}

function applySnapshotReset<T>(
  core: FeatureTablePagingCore<T>,
  resetReason: string | undefined,
  nextConflicts: HonuaFeatureTableConflict[],
): void {
  const preservedWindow = core.window;
  core.invalidate();
  core.window = preservedWindow;
  core.selection = Object.freeze([]);
  core.focus = undefined;
  core.stale = true;
  if (core.state !== "unsupported") core.state = "stale";
  const code: HonuaFeatureTableConflictCode = resetReason === "schema-changed" ? "schema-changed" : "snapshot-reset";
  core.message =
    code === "schema-changed"
      ? "The source schema changed; refresh the table to rebuild rows."
      : "A replacement snapshot arrived; refresh the table to rebuild rows.";
  nextConflicts.push({ code, message: core.message, rowKeys: Object.freeze([]) });
}

function applyIncrementalChanges<T>(
  core: FeatureTablePagingCore<T>,
  changes: HonuaFeatureTableRealtimeDiff<T>["changes"],
  state: {
    readonly sortFields: ReadonlySet<string>;
    readonly selectionResult: ReturnType<typeof reconcileRealtimeKeyedState>;
    readonly focusResult: ReturnType<typeof reconcileRealtimeKeyedState>;
    readonly nextConflicts: HonuaFeatureTableConflict[];
    readonly patched: HonuaFeatureTableRowKey[];
  },
): void {
  for (const change of changes) {
    applySingleRecordChange(core, change, state);
  }
  if (state.selectionResult.invalidations.length > 0) {
    core.selection = Object.freeze([...state.selectionResult.next]);
    state.nextConflicts.push({
      code: "selection-invalidated",
      message: "Selected rows were deleted upstream and were dropped from the selection.",
      rowKeys: Object.freeze(state.selectionResult.invalidations.map((entry) => entry.key)),
    });
  }
  if (core.focus && state.focusResult.invalidations.length > 0) {
    const deleted = core.focus.rowKey;
    core.focus = nextFocusAfterDeletion(core, core.focus);
    state.nextConflicts.push({
      code: "focused-row-deleted",
      message: "The focused row was deleted upstream. Focus moved to the next available row.",
      rowKeys: Object.freeze([deleted]),
    });
  }
}

function applySingleRecordChange<T>(
  core: FeatureTablePagingCore<T>,
  change: HonuaFeatureTableRealtimeDiff<T>["changes"][number],
  state: {
    readonly sortFields: ReadonlySet<string>;
    readonly nextConflicts: HonuaFeatureTableConflict[];
    readonly patched: HonuaFeatureTableRowKey[];
  },
): void {
  if (change.kind === "delete") {
    removeRow(core, change.key);
    return;
  }
  const existing = core.findRow(change.key);
  const attributes = change.record?.feature.attributes;
  if (!existing || !attributes) return;
  if (core.filters.length > 0) {
    core.stale = true;
    if (core.state === "ready" || core.state === "partial") core.state = "stale";
    core.message = "A live update may have changed filtered membership; refresh the bounded page.";
    state.nextConflicts.push({
      code: "filter-membership-unknown",
      message: core.message,
      rowKeys: Object.freeze([change.key]),
    });
    return;
  }
  if (changesSortKey(existing.attributes, attributes, state.sortFields)) {
    state.nextConflicts.push({
      code: "sort-key-changed",
      message: "A live update changed a sorted column. The row was patched in place; refresh to re-order the table.",
      rowKeys: Object.freeze([change.key]),
    });
  }
  patchRow(core, existing, { attributes, geometry: change.record?.feature.geometry });
  state.patched.push(change.key);
}

function removeRow<T>(core: FeatureTablePagingCore<T>, key: HonuaFeatureTableRowKey): void {
  for (const page of [...core.pages.values()]) {
    if (!page.rows.some((row) => row.key === key)) continue;
    const rows = Object.freeze(page.rows.filter((row) => row.key !== key));
    core.pages.set(page.offset, {
      ...page,
      rows,
      bytes: estimateBytes(rows.map((row) => ({ attributes: row.attributes }))),
    });
    if (typeof core.totalKnown === "number") core.totalKnown = Math.max(0, core.totalKnown - 1);
    return;
  }
}

function patchRow<T>(
  core: FeatureTablePagingCore<T>,
  row: HonuaFeatureTableRow<T>,
  patch: { readonly attributes: T; readonly geometry: HonuaTypedFeature<T>["geometry"] },
): void {
  const page = core.pages.get(core.pageOffsetFor(row.index));
  if (!page) return;
  const next: HonuaFeatureTableRow<T> = Object.freeze({
    ...row,
    attributes: {
      ...(row.attributes as Record<string, unknown>),
      ...(patch.attributes as Record<string, unknown>),
    } as T,
    ...(patch.geometry !== undefined ? { geometry: patch.geometry } : {}),
  });
  const rows = Object.freeze(page.rows.map((candidate) => (candidate.key === row.key ? next : candidate)));
  core.pages.set(page.offset, {
    ...page,
    rows,
    bytes: estimateBytes(rows.map((candidate) => ({ attributes: candidate.attributes }))),
  });
}

function nextFocusAfterDeletion<T>(
  core: FeatureTablePagingCore<T>,
  current: HonuaFeatureTableFocus,
): HonuaFeatureTableFocus | undefined {
  const fallback = core.loadedRows().find((row) => row.key !== current.rowKey);
  return fallback ? Object.freeze({ rowKey: fallback.key, field: current.field }) : undefined;
}

export async function runTableAggregation<T>(
  core: FeatureTablePagingCore<T>,
  aggregation: AggregationSpec,
  aggregateOptions: { readonly signal?: AbortSignal } = {},
): Promise<HonuaFeatureTableAggregation<T>> {
  throwIfAborted(aggregateOptions.signal);
  const composed = core.composeQuery({ limit: core.budgets.pageSize });
  if (composed.empty) {
    return Object.freeze({
      rows: Object.freeze([]),
      truncated: false,
      evidence: core.buildEvidence(core.options.planner?.(composed.query), composed.degraded, composed.filterKey),
    });
  }
  const query: Query<T> = {
    ...composed.query,
    aggregation,
    includeGeometry: false,
    pagination: { limit: core.budgets.pageSize },
    ...(aggregateOptions.signal ? { signal: aggregateOptions.signal } : {}),
  };
  const plan = core.options.planner?.(query);
  const result = await core.options.source.query(query);
  throwIfAborted(aggregateOptions.signal);
  const aggregateEvidence = core.buildEvidence(
    plan,
    [...composed.degraded, ...(result.degraded ?? [])],
    composed.filterKey,
  );
  return Object.freeze({
    rows: Object.freeze(result.features.slice(0, core.budgets.pageSize).map((feature) => feature.attributes)),
    truncated: result.features.length > core.budgets.pageSize || result.exceededTransferLimit === true,
    evidence: aggregateEvidence,
  });
}

export async function runTableExport<T>(
  core: FeatureTablePagingCore<T>,
  request: HonuaFeatureTableExportRequest,
): Promise<HonuaFeatureTableExport> {
  const fields = tableOrderedFields(core.columns, core.budgets.maxFields);
  if (core.currentState() === "unsupported") {
    const serialized = serializeBoundedExport({
      format: request.format,
      rows: [],
      fields,
      columns: core.columns,
      maxBytes: core.budgets.maxExportBytes,
    });
    return Object.freeze({
      format: request.format,
      content: serialized.content,
      rowCount: 0,
      truncated: serialized.truncated,
      ...(serialized.truncated ? { limit: "export-bytes" as const } : {}),
      columns: Object.freeze([...fields]),
      evidence: core.evidence,
    });
  }
  const ceiling = Math.max(0, Math.min(request.maxRows ?? core.budgets.maxExportRows, core.budgets.maxExportRows));
  const collected = await collectExportRows(core, request, ceiling);

  core.recomputeCount();
  core.publish();
  const serialized = serializeBoundedExport({
    format: request.format,
    rows: collected.rows,
    fields,
    columns: core.columns,
    maxBytes: core.budgets.maxExportBytes,
  });
  const limit = serialized.truncated ? ("export-bytes" as const) : collected.limit;
  return Object.freeze({
    format: request.format,
    content: serialized.content,
    rowCount: serialized.rowCount,
    truncated: limit !== undefined,
    ...(limit ? { limit } : {}),
    columns: Object.freeze([...fields]),
    evidence: core.evidence,
  });
}

async function collectExportRows<T>(
  core: FeatureTablePagingCore<T>,
  request: HonuaFeatureTableExportRequest,
  ceiling: number,
): Promise<{ readonly rows: HonuaFeatureTableRow<T>[]; readonly limit: HonuaFeatureTableBudgetKind | undefined }> {
  const initialLimit: HonuaFeatureTableBudgetKind | undefined =
    (request.maxRows ?? 0) > core.budgets.maxExportRows ? "export-rows" : undefined;
  if (request.selectionOnly) {
    const keys = new Set(core.selection);
    const rows = core
      .loadedRows()
      .filter((row) => keys.has(row.key))
      .slice(0, ceiling);
    return { rows, limit: initialLimit };
  }
  const rows: HonuaFeatureTableRow<T>[] = [];
  let limit: HonuaFeatureTableBudgetKind | undefined = initialLimit;
  let offset = 0;
  while (rows.length < ceiling) {
    if (core.ledger.requests >= core.budgets.maxRequests) {
      core.markExhausted("requests");
      limit = "requests";
      break;
    }
    const page = await core.fetchPage(offset, request.signal);
    if (!page || page.rows.length === 0) break;
    rows.push(...page.rows.slice(0, ceiling - rows.length));
    if (page.rows.length < core.budgets.pageSize) break;
    offset += core.budgets.pageSize;
  }
  if (rows.length >= ceiling && !core.exhausted) limit ??= "export-rows";
  return { rows, limit };
}

function appendPageFeaturesToExport<T>(
  core: FeatureTablePagingCore<T>,
  features: readonly HonuaTypedFeature<T>[],
  state: {
    readonly offset: number;
    readonly selected: ReadonlySet<HonuaFeatureTableRowKey> | undefined;
    readonly maxRows: number;
    readonly rows: HonuaFeatureTableRow<T>[];
  },
): void {
  for (const [index, feature] of features.entries()) {
    const row = core.toRow(feature, state.offset + index);
    if (!row) continue;
    const matchesSelection = !state.selected || state.selected.has(row.key);
    if (matchesSelection && state.rows.length < state.maxRows) state.rows.push(row);
  }
}

export async function runTableSecureExport<T>(
  core: FeatureTablePagingCore<T>,
  request: HonuaFeatureTableSecureExportRequest,
): Promise<HonuaFeatureTableSecureExport> {
  throwIfAborted(request.signal);
  const fields = tableOrderedFields(core.columns, core.budgets.maxFields);
  const maxRows = Math.max(0, Math.min(request.maxRows ?? core.budgets.maxExportRows, core.budgets.maxExportRows));
  const first = core.composeQuery({ offset: 0, limit: Math.min(core.budgets.pageSize, Math.max(1, maxRows)) });
  const plan = core.options.planner?.(first.query);
  const authorization = await request.adapter.authorize({
    sourceId: core.options.sourceId,
    format: request.format,
    selectionOnly: request.selectionOnly === true,
    maxRows,
    maxBytes: core.budgets.maxExportBytes,
    authorizationScope: core.authorizationScope,
    ...(plan ? { planId: plan.id, planFingerprint: plan.fingerprint } : {}),
    ...(request.signal ? { signal: request.signal } : {}),
  });
  throwIfAborted(request.signal);
  if (!authorization.authorized) {
    throw new Error(authorization.reason ?? "The host denied the table export under the current authorization.");
  }

  const selected = request.selectionOnly ? new Set(core.selection) : undefined;
  const rows: HonuaFeatureTableRow<T>[] = [];
  let offset = 0;
  let requests = 0;
  let degraded: readonly DegradedReason[] = first.degraded;
  let sourceExhausted = false;
  while (rows.length < maxRows && requests < core.budgets.maxRequests && !sourceExhausted) {
    throwIfAborted(request.signal);
    const composed = core.composeQuery({ offset, limit: core.budgets.pageSize });
    if (composed.empty) {
      degraded = composed.degraded;
      sourceExhausted = true;
      break;
    }
    const result = await core.options.source.query({
      ...composed.query,
      ...(request.signal ? { signal: request.signal } : {}),
    });
    requests += 1;
    degraded = [...composed.degraded, ...(result.degraded ?? [])];
    appendPageFeaturesToExport(core, result.features, { offset, selected, maxRows, rows });
    sourceExhausted = result.features.length < core.budgets.pageSize && result.exceededTransferLimit !== true;
    offset += core.budgets.pageSize;
  }
  throwIfAborted(request.signal);
  const exportEvidence = core.buildEvidence(plan, degraded, first.filterKey);
  const serialized = serializeBoundedExport({
    format: request.format,
    rows,
    fields,
    columns: core.columns,
    maxBytes: core.budgets.maxExportBytes,
  });
  const truncated =
    serialized.truncated ||
    rows.length >= maxRows ||
    (!sourceExhausted && requests >= core.budgets.maxRequests) ||
    (selected !== undefined && rows.length < selected.size);
  const provenance: HonuaFeatureTableExportProvenance = Object.freeze({
    sourceId: core.options.sourceId,
    adapterId: request.adapter.id,
    authorizationId: authorization.authorizationId,
    exportedAt: new Date().toISOString(),
    format: request.format,
    rowCount: serialized.rowCount,
    truncated,
    authorizationScope: core.authorizationScope,
    ...(plan ? { planId: plan.id, planFingerprint: plan.fingerprint } : {}),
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
