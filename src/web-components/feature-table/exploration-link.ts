import { isSourceQualifiedSelectionTarget } from "../../exploration/selection.js";
import type { FilterClause as ExplorationFilterClause, ExplorationViewController } from "../../exploration/types.js";
import type { FilterClause } from "../../filter-registry/index.js";
import type { HonuaFeatureTable, HonuaFeatureTableSnapshot } from "./types.js";

export interface LinkFeatureTableToExplorationOptions {
  /** Sync the table's sort to the shared `sort` slice. @default true */
  readonly sort?: boolean;
  /** Sync column visibility to the shared `visibleFields` slice. @default true */
  readonly visibleFields?: boolean;
  /** Sync table filters with the shared `filters` slice in both directions. @default true */
  readonly filters?: boolean;
  /** Publish the table's selection to the shared `selection` slice. @default true */
  readonly selection?: boolean;
  /** Publish the virtualization window as the shared `page` slice. @default true */
  readonly page?: boolean;
  /** Apply the shared map extent to table queries. @default false */
  readonly extent?: boolean;
}

export function linkFeatureTableToExploration<T>(
  table: HonuaFeatureTable<T>,
  view: ExplorationViewController,
  options: LinkFeatureTableToExplorationOptions = {},
): () => void {
  const syncSort = options.sort ?? true;
  const syncFields = options.visibleFields ?? true;
  const syncFilters = options.filters ?? true;
  const syncSelection = options.selection ?? true;
  const syncPage = options.page ?? true;
  const syncExtent = options.extent ?? false;
  if (syncExtent) {
    void table.setViewportMode("linked").then(() => table.setViewportExtent(view.state.extent));
  }

  let applying = false;
  let suppressFilterPublish = 0;
  const inboundFilterSnapshots = new Set<readonly FilterClause[]>();
  let queuedFilterPublish = false;
  const publishedFilterIds = new Set<string>();

  function publishFilters(snapshot: HonuaFeatureTableSnapshot<T>): void {
    const currentFilterIds = new Set<string>();
    for (const clause of snapshot.filters) {
      const explorationClause = filterClauseToExplorationClause(clause);
      if (explorationClause === undefined || clause.enabled === false) continue;
      currentFilterIds.add(clause.id);
      publishedFilterIds.add(clause.id);
      view.setFilter(clause.id, explorationClause);
    }
    for (const id of publishedFilterIds) {
      if (!currentFilterIds.has(id)) {
        view.clearFilter(id);
        publishedFilterIds.delete(id);
      }
    }
  }

  function applyInboundContextEvent(event: Parameters<Parameters<typeof view.subscribe>[1]>[0]): void {
    if (syncSelection && event.changedSlices.has("selection")) {
      const targets = event.state.selection;
      table.select(table.keysForTargets(targets), { replace: true });
      const primary = targets.find((target) => table.keysForTargets([target]).length > 0);
      if (primary) void table.reveal(primary, { select: false }).catch(() => undefined);
    }
    if (syncSort && event.changedSlices.has("sort")) void table.setSort(event.state.sort);
    if (syncFields && event.changedSlices.has("visibleFields")) {
      applyVisibleFields(event.state.visibleFields);
    }
    if (syncFilters && event.changedSlices.has("filters")) {
      applyInboundFilters(event.state.filters);
    }
    if (syncExtent && event.changedSlices.has("extent")) void table.setViewportExtent(event.state.extent);
  }

  function applyVisibleFields(visibleFields: readonly string[]): void {
    const fields = new Set(visibleFields);
    if (fields.size === 0) return;
    void table.setColumns(table.snapshot.columns.map((column) => ({ ...column, visible: fields.has(column.field) })));
  }

  function applyInboundFilters(filters: Readonly<Record<string, ExplorationFilterClause>>): void {
    suppressFilterPublish += 1;
    const inboundRefresh = table.setFilters(
      Object.entries(filters).map(([id, clause]) => explorationClauseToFilterClause(id, clause)),
    );
    const inboundSnapshot = table.snapshot.filters;
    inboundFilterSnapshots.add(inboundSnapshot);
    void inboundRefresh.finally(() => {
      inboundFilterSnapshots.delete(inboundSnapshot);
      suppressFilterPublish -= 1;
      if (suppressFilterPublish === 0 && queuedFilterPublish) {
        queuedFilterPublish = false;
        if (!inboundFilterSnapshots.has(table.snapshot.filters)) publishFilters(table.snapshot);
      }
    });
  }

  const unsubscribeContext = view.subscribe(["selection", "sort", "visibleFields", "filters", "extent"], (event) => {
    if (applying) return;
    applying = true;
    try {
      applyInboundContextEvent(event);
    } finally {
      applying = false;
    }
  });

  let lastSelection = table.snapshot.selection;
  let lastSort = table.snapshot.sort;
  let lastWindow = table.snapshot.window;
  let lastFilters = table.snapshot.filters;
  const unsubscribeTable = table.subscribe((snapshot) => {
    const filtersChanged = snapshot.filters !== lastFilters;
    lastFilters = snapshot.filters;
    if (applying) return;
    applying = true;
    try {
      if (syncSelection && snapshot.selection !== lastSelection) {
        lastSelection = snapshot.selection;
        const sourceId = snapshot.sourceId;
        const peers = view.state.selection.filter(
          (target) => isSourceQualifiedSelectionTarget(target) && target.sourceId !== sourceId,
        );
        view.select([...peers, ...table.selectionTargets()], { replace: true });
      }
      if (syncSort && snapshot.sort !== lastSort) {
        lastSort = snapshot.sort;
        view.setSort(snapshot.sort);
      }
      if (syncPage && snapshot.window !== lastWindow) {
        lastWindow = snapshot.window;
        view.setPage({
          offset: snapshot.window.startIndex,
          limit: Math.max(0, snapshot.window.endIndex - snapshot.window.startIndex),
        });
      }
      if (syncFilters && filtersChanged && suppressFilterPublish === 0) {
        publishFilters(snapshot);
      } else if (syncFilters && filtersChanged && suppressFilterPublish > 0) {
        queuedFilterPublish = true;
      }
    } finally {
      applying = false;
    }
  });

  return () => {
    unsubscribeContext();
    unsubscribeTable();
  };
}

export function explorationClauseToFilterClause(id: string, clause: ExplorationFilterClause): FilterClause {
  const condition = clause.expression
    ? { expression: clause.expression }
    : {
        field: clause.field,
        operator: clause.operator,
        ...(clause.value === undefined ? {} : { value: clause.value }),
      };
  return {
    id,
    owner: { kind: "table", id: "honua-feature-table" },
    ...condition,
    ...(clause.appliesTo && clause.appliesTo.length > 0 ? { sourceScope: [...clause.appliesTo] } : {}),
    effect: "filter",
  };
}

export function filterClauseToExplorationClause(clause: FilterClause): ExplorationFilterClause | undefined {
  const appliesTo =
    Array.isArray(clause.sourceScope) && clause.sourceScope.length > 0 ? { appliesTo: [...clause.sourceScope] } : {};
  const policy = clause.valuePolicy;
  if (policy?.secret === true) return undefined;
  if (clause.expression) return { expression: clause.expression, ...appliesTo };
  if (clause.field === undefined || clause.operator === undefined) return undefined;
  if (policy?.maxSerializedBytes !== undefined && clause.value !== undefined) {
    let serialized: string;
    try {
      serialized = JSON.stringify(clause.value);
    } catch {
      return undefined;
    }
    if (serialized.length > policy.maxSerializedBytes) return undefined;
  }
  return {
    field: clause.field,
    operator: clause.operator,
    ...(clause.value === undefined ? {} : { value: clause.value }),
    ...appliesTo,
  };
}
