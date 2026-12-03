import type { HonuaTypedFeature } from "../../core/types.js";
import { reconcileRealtimeKeyedState, reconcileRealtimeViewport } from "../../realtime/reconciliation.js";
import { tableOrderedFields } from "../feature-table-query.js";
import { changesSortKey, clampColumnWindow, estimateBytes } from "./helpers.js";
import type { FeatureTablePagingCore } from "./paging.js";
import type {
  HonuaFeatureTableConflict,
  HonuaFeatureTableConflictCode,
  HonuaFeatureTableFocus,
  HonuaFeatureTableFocusMove,
  HonuaFeatureTableRealtimeDiff,
  HonuaFeatureTableRealtimeOutcome,
  HonuaFeatureTableRow,
  HonuaFeatureTableRowKey,
  HonuaFeatureTableSnapshot,
} from "./types.js";

export function setTableSelection<T>(core: FeatureTablePagingCore<T>, next: readonly HonuaFeatureTableRowKey[]): void {
  new FeatureTableSelectionOps(core).setSelection(next);
}

export function revealColumn<T>(core: FeatureTablePagingCore<T>, index: number, totalColumns: number): void {
  new FeatureTableSelectionOps(core).revealColumn(index, totalColumns);
}

export function applyFocusMove<T>(
  core: FeatureTablePagingCore<T>,
  move: HonuaFeatureTableFocusMove,
): Promise<HonuaFeatureTableSnapshot<T>> {
  return new FeatureTableSelectionOps(core).moveFocus(move);
}

export function reconcileRealtimeDiff<T>(
  core: FeatureTablePagingCore<T>,
  diff: HonuaFeatureTableRealtimeDiff<T>,
): HonuaFeatureTableRealtimeOutcome {
  return new FeatureTableConflictReconciler(core).reconcile(diff);
}

class FeatureTableSelectionOps<T> {
  readonly #core: FeatureTablePagingCore<T>;

  public constructor(core: FeatureTablePagingCore<T>) {
    this.#core = core;
  }

  public setSelection(next: readonly HonuaFeatureTableRowKey[]): void {
    const deduped = [...new Set(next)];
    if (
      deduped.length === this.#core.selection.length &&
      deduped.every((key, index) => this.#core.selection[index] === key)
    ) {
      return;
    }
    this.#core.selection = Object.freeze(deduped);
    this.#rememberSelectionTargets();
    this.#core.publish();
  }

  #rememberSelectionTargets(): void {
    for (const key of this.#core.selection) {
      const row = this.#core.findRow(key);
      if (row) this.#core.selectionTargetIndex.set(key, row.target);
    }
    for (const key of [...this.#core.selectionTargetIndex.keys()]) {
      if (!this.#core.selection.includes(key)) this.#core.selectionTargetIndex.delete(key);
    }
  }

  public revealColumn(index: number, totalColumns: number): void {
    if (index >= this.#core.columnWindow.startIndex && index < this.#core.columnWindow.endIndex) return;
    const span = Math.min(this.#core.budgets.maxRenderedColumns, totalColumns);
    const startIndex = index < this.#core.columnWindow.startIndex ? index : index - span + 1;
    this.#core.columnWindow = clampColumnWindow({ startIndex, endIndex: startIndex + span }, totalColumns, span);
  }

  public async moveFocus(move: HonuaFeatureTableFocusMove): Promise<HonuaFeatureTableSnapshot<T>> {
    const fields = tableOrderedFields(this.#core.columns, this.#core.budgets.maxFields);
    if (fields.length === 0) return this.#core.snapshot;
    const target = this.#computeFocusCoordinates(move, fields);
    if (target.absolute < this.#core.window.startIndex || target.absolute >= this.#core.window.endIndex) {
      const span = Math.max(1, this.#core.window.endIndex - this.#core.window.startIndex);
      const start = Math.max(0, target.absolute - Math.floor(span / 2));
      this.#core.window = Object.freeze({ startIndex: start, endIndex: start + span });
      await this.#core.run(undefined);
    }
    const row = this.#core.rowAt(target.absolute);
    const nextField = fields[target.field];
    if (!row || nextField === undefined) return this.#core.publish();
    this.revealColumn(target.field, fields.length);
    this.#core.focus = Object.freeze({ rowKey: row.key, field: nextField });
    return this.#core.publish();
  }

  #computeFocusCoordinates(
    move: HonuaFeatureTableFocusMove,
    fields: readonly string[],
  ): { readonly absolute: number; readonly field: number } {
    const current = this.#core.focus ? this.#core.findRow(this.#core.focus.rowKey) : undefined;
    const pageStep = Math.max(1, this.#core.window.endIndex - this.#core.window.startIndex);
    const lastIndex =
      typeof this.#core.totalKnown === "number" ? Math.max(0, this.#core.totalKnown - 1) : this.#core.maxLoadedIndex();
    const startRow = current?.index ?? this.#core.window.startIndex;
    const startField = this.#core.focus ? Math.max(0, fields.indexOf(this.#core.focus.field)) : 0;
    const delta = computeFocusMoveStep(move, {
      startRow,
      startField,
      pageStep,
      lastIndex,
      maxField: fields.length - 1,
    });
    return {
      absolute: Math.max(0, Math.min(delta.row, lastIndex)),
      field: Math.max(0, Math.min(delta.field, fields.length - 1)),
    };
  }
}

function computeFocusMoveStep(
  move: HonuaFeatureTableFocusMove,
  bounds: {
    readonly startRow: number;
    readonly startField: number;
    readonly pageStep: number;
    readonly lastIndex: number;
    readonly maxField: number;
  },
): { readonly row: number; readonly field: number } {
  const { startRow, startField, pageStep, lastIndex, maxField } = bounds;
  switch (move) {
    case "up":
      return { row: startRow - 1, field: startField };
    case "down":
      return { row: startRow + 1, field: startField };
    case "left":
      return { row: startRow, field: startField - 1 };
    case "right":
      return { row: startRow, field: startField + 1 };
    case "row-start":
      return { row: startRow, field: 0 };
    case "row-end":
      return { row: startRow, field: maxField };
    case "page-up":
      return { row: startRow - pageStep, field: startField };
    case "page-down":
      return { row: startRow + pageStep, field: startField };
    case "grid-start":
      return { row: 0, field: 0 };
    case "grid-end":
      return { row: lastIndex, field: maxField };
  }
}

class FeatureTableConflictReconciler<T> {
  readonly #core: FeatureTablePagingCore<T>;
  readonly #conflicts: HonuaFeatureTableConflict[] = [];
  readonly #patched: HonuaFeatureTableRowKey[] = [];
  readonly #sortFields: ReadonlySet<string>;

  public constructor(core: FeatureTablePagingCore<T>) {
    this.#core = core;
    this.#sortFields = new Set(core.sort.map((entry) => entry.field));
  }

  public reconcile(diff: HonuaFeatureTableRealtimeDiff<T>): HonuaFeatureTableRealtimeOutcome {
    const keyed = {
      changes: diff.changes.map((change) => ({ kind: change.kind, key: change.key, id: change.id })),
      reset: diff.reset,
      ...(diff.resetReason ? { resetReason: diff.resetReason } : {}),
    };
    const selectionResult = reconcileRealtimeKeyedState(new Set(this.#core.selection), keyed);
    const focusResult = reconcileRealtimeKeyedState(new Set(this.#core.focus ? [this.#core.focus.rowKey] : []), keyed);
    const viewportResult = reconcileRealtimeViewport(this.#core.window, keyed);

    if (diff.reset) {
      this.#applySnapshotReset(diff.resetReason);
    } else {
      this.#applyIncrementalChanges(diff.changes, selectionResult, focusResult);
    }

    this.#core.enforceMemoryBudgets(new Set());
    if (this.#core.budgetNotice !== undefined) this.#core.message = this.#core.budgetNotice;
    this.#core.recomputeCount();
    this.#core.conflicts = Object.freeze(this.#conflicts.map((conflict) => Object.freeze(conflict)));
    return Object.freeze({
      preserved: this.#conflicts.length === 0,
      conflicts: this.#core.conflicts,
      ...(this.#core.focus ? { focus: this.#core.focus } : {}),
      selection: this.#core.selection,
      sort: this.#core.sort,
      window: viewportResult.viewport,
      invalidations: Object.freeze([...selectionResult.invalidations, ...focusResult.invalidations]),
      patchedRowKeys: Object.freeze([...this.#patched]),
    });
  }

  #applySnapshotReset(resetReason: string | undefined): void {
    const preservedWindow = this.#core.window;
    this.#core.invalidate();
    this.#core.window = preservedWindow;
    this.#core.selection = Object.freeze([]);
    this.#core.focus = undefined;
    this.#core.stale = true;
    if (this.#core.state !== "unsupported") this.#core.state = "stale";
    const code: HonuaFeatureTableConflictCode = resetReason === "schema-changed" ? "schema-changed" : "snapshot-reset";
    this.#core.message =
      code === "schema-changed"
        ? "The source schema changed; refresh the table to rebuild rows."
        : "A replacement snapshot arrived; refresh the table to rebuild rows.";
    this.#conflicts.push({ code, message: this.#core.message, rowKeys: Object.freeze([]) });
  }

  #applyIncrementalChanges(
    changes: HonuaFeatureTableRealtimeDiff<T>["changes"],
    selectionResult: ReturnType<typeof reconcileRealtimeKeyedState>,
    focusResult: ReturnType<typeof reconcileRealtimeKeyedState>,
  ): void {
    for (const change of changes) this.#applySingleRecordChange(change);
    if (selectionResult.invalidations.length > 0) {
      this.#core.selection = Object.freeze([...selectionResult.next]);
      this.#conflicts.push({
        code: "selection-invalidated",
        message: "Selected rows were deleted upstream and were dropped from the selection.",
        rowKeys: Object.freeze(selectionResult.invalidations.map((entry) => entry.key)),
      });
    }
    if (this.#core.focus && focusResult.invalidations.length > 0) {
      const deleted = this.#core.focus.rowKey;
      this.#core.focus = this.#nextFocusAfterDeletion(this.#core.focus);
      this.#conflicts.push({
        code: "focused-row-deleted",
        message: "The focused row was deleted upstream. Focus moved to the next available row.",
        rowKeys: Object.freeze([deleted]),
      });
    }
  }

  #applySingleRecordChange(change: HonuaFeatureTableRealtimeDiff<T>["changes"][number]): void {
    if (change.kind === "delete") {
      this.#removeRow(change.key);
      return;
    }
    const existing = this.#core.findRow(change.key);
    const attributes = change.record?.feature.attributes;
    if (!existing || !attributes) return;
    if (this.#core.filters.length > 0) {
      this.#core.stale = true;
      if (this.#core.state === "ready" || this.#core.state === "partial") this.#core.state = "stale";
      this.#core.message = "A live update may have changed filtered membership; refresh the bounded page.";
      this.#conflicts.push({
        code: "filter-membership-unknown",
        message: this.#core.message,
        rowKeys: Object.freeze([change.key]),
      });
      return;
    }
    if (changesSortKey(existing.attributes, attributes, this.#sortFields)) {
      this.#conflicts.push({
        code: "sort-key-changed",
        message: "A live update changed a sorted column. The row was patched in place; refresh to re-order the table.",
        rowKeys: Object.freeze([change.key]),
      });
    }
    this.#patchRow(existing, { attributes, geometry: change.record?.feature.geometry });
    this.#patched.push(change.key);
  }

  #removeRow(key: HonuaFeatureTableRowKey): void {
    for (const page of [...this.#core.pages.values()]) {
      if (!page.rows.some((row) => row.key === key)) continue;
      const rows = Object.freeze(page.rows.filter((row) => row.key !== key));
      this.#core.pages.set(page.offset, {
        ...page,
        rows,
        bytes: estimateBytes(rows.map((row) => ({ attributes: row.attributes }))),
      });
      if (typeof this.#core.totalKnown === "number") this.#core.totalKnown = Math.max(0, this.#core.totalKnown - 1);
      return;
    }
  }

  #patchRow(
    row: HonuaFeatureTableRow<T>,
    patch: { readonly attributes: T; readonly geometry: HonuaTypedFeature<T>["geometry"] },
  ): void {
    const page = this.#core.pages.get(this.#core.pageOffsetFor(row.index));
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
    this.#core.pages.set(page.offset, {
      ...page,
      rows,
      bytes: estimateBytes(rows.map((candidate) => ({ attributes: candidate.attributes }))),
    });
  }

  #nextFocusAfterDeletion(current: HonuaFeatureTableFocus): HonuaFeatureTableFocus | undefined {
    const fallback = this.#core.loadedRows().find((row) => row.key !== current.rowKey);
    return fallback ? Object.freeze({ rowKey: fallback.key, field: current.field }) : undefined;
  }
}
