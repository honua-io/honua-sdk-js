/**
 * Bounded feature-table engine — the headless kernel behind
 * `<honua-feature-table>`.
 *
 * Decomposed into single-responsibility internal modules under `./feature-table/`.
 *
 * @module
 */

import type { SortSpec } from "../contract/types.js";
import type { FeatureSelectionTarget } from "../exploration/types.js";
import { revealOffWindow } from "./feature-table-locate.js";
import {
  featureTableKeyForTarget,
  featureTableRowKey,
  tableOrderedFields,
  tableProjection,
} from "./feature-table-query.js";
import { CANCELLED_MESSAGE, normalizeFilters, resolveColumns } from "./feature-table/helpers.js";
import {
  applyFocusMove,
  reconcileRealtimeDiff,
  revealColumn,
  runTableAggregation,
  runTableExport,
  runTableSecureExport,
  setTableSelection,
} from "./feature-table/selection-conflict-export.js";
import { FeatureTablePagingCore } from "./feature-table/state-and-paging.js";
import {
  type CreateHonuaFeatureTableOptions,
  type HonuaFeatureTable,
  type HonuaFeatureTableColumn,
  type HonuaFeatureTableReveal,
  type HonuaFeatureTableRowKey,
  featureTableColumnWindow,
  featureTableWindow,
} from "./feature-table/types.js";

export { featureTableRowKey };
export * from "./feature-table/types.js";
export {
  type LinkFeatureTableToExplorationOptions,
  explorationClauseToFilterClause,
  filterClauseToExplorationClause,
  linkFeatureTableToExploration,
} from "./feature-table/exploration-link.js";
export {
  describeFeatureTableCount,
  featureTableAriaRowCount,
  featureTableAriaSort,
  formatFeatureTableCell,
} from "./feature-table/helpers.js";

/**
 * Create a bounded feature table.
 *
 * The engine starts `"idle"` and performs no I/O until {@link
 * HonuaFeatureTable.refresh} or {@link HonuaFeatureTable.setScroll} is called,
 * so mounting a grid never triggers an unbounded drain.
 */
export function createHonuaFeatureTable<T = Record<string, unknown>>(
  options: CreateHonuaFeatureTableOptions<T>,
): HonuaFeatureTable<T> {
  const core = new FeatureTablePagingCore<T>(options);

  async function refresh(refreshOptions: { readonly signal?: AbortSignal } = {}) {
    core.invalidate();
    core.ensureWindow();
    return core.run(refreshOptions.signal);
  }

  async function setSort(nextSort: readonly SortSpec[]) {
    core.sort = Object.freeze([...nextSort]);
    core.invalidate();
    core.ensureWindow();
    return core.run(undefined);
  }

  async function setColumns(nextColumns: readonly HonuaFeatureTableColumn[]) {
    const before = (tableProjection(core.columns, core.identityField, core.budgets.maxFields) ?? []).join(",");
    core.columns = resolveColumns(nextColumns, options.source.descriptor?.schema?.fields);
    const fieldsExceeded = core.columns.filter((column) => column.visible).length > core.budgets.maxFields;
    if ((tableProjection(core.columns, core.identityField, core.budgets.maxFields) ?? []).join(",") === before) {
      if (fieldsExceeded) {
        core.markExhausted("fields");
        core.budgetNotice = `Only the first ${core.budgets.maxFields} visible fields are projected and rendered.`;
      }
      return core.publish();
    }
    core.invalidate();
    if (fieldsExceeded) {
      core.markExhausted("fields");
      core.budgetNotice = `Only the first ${core.budgets.maxFields} visible fields are projected and rendered.`;
    }
    core.ensureWindow();
    return core.run(undefined);
  }

  const reveal = (
    target: FeatureSelectionTarget,
    revealOptions: { readonly signal?: AbortSignal; readonly select?: boolean } = {},
  ): Promise<HonuaFeatureTableReveal> =>
    revealOffWindow(
      {
        read: () => ({
          disposed: core.disposed,
          revealSerial: core.revealSerial,
          identityField: core.identityField,
          state: core.state,
          message: core.message,
          pagingMode: core.pagingMode,
          sourceId: options.sourceId,
          window: core.window,
          budgets: core.budgets,
          sort: core.sort,
          pages: core.pages,
          totalKnown: core.totalKnown,
          totalEvidence: core.totalEvidence,
          exhausted: core.exhausted,
          focus: core.focus,
          ledger: core.ledger,
        }),
        write: (patch) => {
          if (patch.revealSerial !== undefined) core.revealSerial = patch.revealSerial;
          if (patch.window) core.window = patch.window;
          if ("focus" in patch) core.focus = patch.focus;
          if (patch.totals) {
            core.totalKnown = patch.totals.totalKnown;
            core.totalEvidence = patch.totals.totalEvidence;
            core.exhausted = patch.totals.exhausted;
          }
          if (!patch.pages) return;
          core.pages.clear();
          for (const [offset, page] of patch.pages) core.pages.set(offset, page);
        },
        query: (query) => options.source.query(query),
        composeQuery: (page) => core.composeQuery(page),
        noteBudget: (patch) => core.noteBudget(patch),
        fetchPage: (offset, signal) => core.fetchPage(offset, signal),
        findRow: (key) => core.findRow(key),
        setSelection: (next) => setTableSelection(core, next),
        settle: () => core.settleRevealedWindow(),
        publish: () => core.publish(),
        pageOffsetFor: (index) => core.pageOffsetFor(index),
        keyForTarget: (selectionTarget) => featureTableKeyForTarget(options.sourceId, selectionTarget),
        projection: () => tableProjection(core.columns, core.identityField, core.budgets.maxFields),
        orderedFields: () => tableOrderedFields(core.columns, core.budgets.maxFields),
      },
      target,
      revealOptions,
    );

  return {
    get snapshot() {
      return core.snapshot;
    },
    subscribe(listener) {
      core.listeners.add(listener);
      return () => {
        core.listeners.delete(listener);
      };
    },
    refresh,
    async setScroll(metrics) {
      const next = featureTableWindow(metrics, {
        overscan: core.budgets.windowOverscan,
        ...(typeof core.totalKnown === "number" ? { totalRows: core.totalKnown } : {}),
      });
      if (
        next.startIndex === core.window.startIndex &&
        next.endIndex === core.window.endIndex &&
        core.state !== "idle"
      ) {
        return core.snapshot;
      }
      core.window = next;
      return core.run(undefined);
    },
    setColumnScroll(metrics) {
      const totalColumns = Math.min(core.budgets.maxFields, core.columns.filter((column) => column.visible).length);
      const next = featureTableColumnWindow(metrics, {
        totalColumns,
        maxRenderedColumns: core.budgets.maxRenderedColumns,
      });
      if (next.startIndex === core.columnWindow.startIndex && next.endIndex === core.columnWindow.endIndex) {
        return core.snapshot;
      }
      core.columnWindow = next;
      return core.publish();
    },
    setSort,
    async toggleSort(field, toggleOptions = {}) {
      const existing = core.sort.find((entry) => entry.field === field);
      const others = toggleOptions.additive ? core.sort.filter((entry) => entry.field !== field) : [];
      if (existing === undefined) return setSort([...others, { field, direction: "asc" }]);
      if ((existing.direction ?? "asc") === "asc") return setSort([...others, { field, direction: "desc" }]);
      return setSort(others);
    },
    async setFilters(nextFilters) {
      core.filters = normalizeFilters(nextFilters);
      core.invalidate();
      core.ensureWindow();
      return core.run(undefined);
    },
    setColumns,
    async setColumnVisibility(field, visible) {
      return setColumns(
        core.columns.map((column) => (column.field === field ? { ...column, visible } : { ...column })),
      );
    },
    async setViewportMode(mode) {
      if (mode === core.viewportMode) return core.snapshot;
      core.viewportMode = mode;
      core.invalidate();
      core.ensureWindow();
      return core.run(undefined);
    },
    async setViewportExtent(extent) {
      core.viewportExtent = extent ? Object.freeze({ ...extent }) : undefined;
      if (core.viewportMode === "independent") return core.publish();
      core.invalidate();
      core.ensureWindow();
      return core.run(undefined);
    },
    aggregate: (aggregation, aggregateOptions) => runTableAggregation(core, aggregation, aggregateOptions),
    select(keys, selectOptions = {}) {
      setTableSelection(core, selectOptions.replace === false ? [...core.selection, ...keys] : keys);
    },
    deselect(keys) {
      if (!keys) {
        setTableSelection(core, []);
        return;
      }
      const drop = new Set(keys);
      setTableSelection(
        core,
        core.selection.filter((key) => !drop.has(key)),
      );
    },
    keysForTargets(targets) {
      const out: HonuaFeatureTableRowKey[] = [];
      for (const target of targets) {
        const key = featureTableKeyForTarget(options.sourceId, target);
        if (key === undefined || out.includes(key)) continue;
        core.selectionTargetIndex.set(key, target);
        out.push(key);
      }
      return Object.freeze(out);
    },
    selectionTargets() {
      const out: FeatureSelectionTarget[] = [];
      for (const key of core.selection) {
        const target = core.findRow(key)?.target ?? core.selectionTargetIndex.get(key);
        if (target !== undefined) out.push(target);
      }
      return Object.freeze(out);
    },
    setFocus(nextFocus) {
      if (nextFocus) {
        const fields = tableOrderedFields(core.columns, core.budgets.maxFields);
        const index = fields.indexOf(nextFocus.field);
        if (index >= 0) revealColumn(core, index, fields.length);
      }
      core.focus = nextFocus ? Object.freeze({ ...nextFocus }) : undefined;
      core.publish();
    },
    reveal,
    moveFocus: (move) => applyFocusMove(core, move),
    applyRealtimeDiff(diff) {
      const outcome = reconcileRealtimeDiff(core, diff);
      core.publish();
      return outcome;
    },
    markStale(nextMessage) {
      core.stale = true;
      if (core.state === "ready" || core.state === "partial") core.state = "stale";
      core.message = nextMessage;
      core.publish();
    },
    export: (request) => runTableExport(core, request),
    secureExport: (request) => runTableSecureExport(core, request),
    cancel() {
      core.revealSerial += 1;
      const controller = core.inFlight;
      core.inFlight = undefined;
      controller?.abort();
      if (core.state === "loading") {
        core.state = "cancelled";
        core.message = CANCELLED_MESSAGE;
        core.publish();
      }
    },
    dispose() {
      core.disposed = true;
      core.revealSerial += 1;
      core.inFlight?.abort();
      core.inFlight = undefined;
      void core.cursorIterator?.return(undefined);
      core.cursorIterator = undefined;
      core.pages.clear();
      core.listeners.clear();
    },
  };
}
