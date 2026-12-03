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
  return new FeatureTableExplorationBridge(table, view, options).connect();
}

class FeatureTableExplorationBridge<T> {
  readonly #table: HonuaFeatureTable<T>;
  readonly #view: ExplorationViewController;
  readonly #syncSort: boolean;
  readonly #syncFields: boolean;
  readonly #syncFilters: boolean;
  readonly #syncSelection: boolean;
  readonly #syncPage: boolean;
  readonly #syncExtent: boolean;

  #applying = false;
  #suppressFilterPublish = 0;
  readonly #inboundFilterSnapshots = new Set<readonly FilterClause[]>();
  #queuedFilterPublish = false;
  readonly #publishedFilterIds = new Set<string>();
  #lastSelection: HonuaFeatureTableSnapshot<T>["selection"];
  #lastSort: HonuaFeatureTableSnapshot<T>["sort"];
  #lastWindow: HonuaFeatureTableSnapshot<T>["window"];
  #lastFilters: HonuaFeatureTableSnapshot<T>["filters"];

  public constructor(
    table: HonuaFeatureTable<T>,
    view: ExplorationViewController,
    options: LinkFeatureTableToExplorationOptions,
  ) {
    this.#table = table;
    this.#view = view;
    this.#syncSort = options.sort ?? true;
    this.#syncFields = options.visibleFields ?? true;
    this.#syncFilters = options.filters ?? true;
    this.#syncSelection = options.selection ?? true;
    this.#syncPage = options.page ?? true;
    this.#syncExtent = options.extent ?? false;
    this.#lastSelection = table.snapshot.selection;
    this.#lastSort = table.snapshot.sort;
    this.#lastWindow = table.snapshot.window;
    this.#lastFilters = table.snapshot.filters;
  }

  public connect(): () => void {
    if (this.#syncExtent) {
      void this.#table.setViewportMode("linked").then(() => this.#table.setViewportExtent(this.#view.state.extent));
    }
    const unsubscribeContext = this.#view.subscribe(
      ["selection", "sort", "visibleFields", "filters", "extent"],
      (event) => this.#onContextEvent(event),
    );
    const unsubscribeTable = this.#table.subscribe((snapshot) => this.#onTableSnapshot(snapshot));
    return () => {
      unsubscribeContext();
      unsubscribeTable();
    };
  }

  #onContextEvent(event: Parameters<Parameters<ExplorationViewController["subscribe"]>[1]>[0]): void {
    if (this.#applying) return;
    this.#applying = true;
    try {
      this.#applyInboundContextEvent(event);
    } finally {
      this.#applying = false;
    }
  }

  #applyInboundContextEvent(event: Parameters<Parameters<ExplorationViewController["subscribe"]>[1]>[0]): void {
    if (this.#syncSelection && event.changedSlices.has("selection")) {
      const targets = event.state.selection;
      this.#table.select(this.#table.keysForTargets(targets), { replace: true });
      const primary = targets.find((target) => this.#table.keysForTargets([target]).length > 0);
      if (primary) void this.#table.reveal(primary, { select: false }).catch(() => undefined);
    }
    if (this.#syncSort && event.changedSlices.has("sort")) void this.#table.setSort(event.state.sort);
    if (this.#syncFields && event.changedSlices.has("visibleFields")) {
      this.#applyVisibleFields(event.state.visibleFields);
    }
    if (this.#syncFilters && event.changedSlices.has("filters")) {
      this.#applyInboundFilters(event.state.filters);
    }
    if (this.#syncExtent && event.changedSlices.has("extent")) void this.#table.setViewportExtent(event.state.extent);
  }

  #applyVisibleFields(visibleFields: readonly string[]): void {
    const fields = new Set(visibleFields);
    if (fields.size === 0) return;
    void this.#table.setColumns(
      this.#table.snapshot.columns.map((column) => ({ ...column, visible: fields.has(column.field) })),
    );
  }

  #applyInboundFilters(filters: Readonly<Record<string, ExplorationFilterClause>>): void {
    this.#suppressFilterPublish += 1;
    const inboundRefresh = this.#table.setFilters(
      Object.entries(filters).map(([id, clause]) => explorationClauseToFilterClause(id, clause)),
    );
    const inboundSnapshot = this.#table.snapshot.filters;
    this.#inboundFilterSnapshots.add(inboundSnapshot);
    void inboundRefresh.finally(() => {
      this.#inboundFilterSnapshots.delete(inboundSnapshot);
      this.#suppressFilterPublish -= 1;
      if (this.#suppressFilterPublish === 0 && this.#queuedFilterPublish) {
        this.#queuedFilterPublish = false;
        if (!this.#inboundFilterSnapshots.has(this.#table.snapshot.filters)) {
          this.#publishFilters(this.#table.snapshot);
        }
      }
    });
  }

  #onTableSnapshot(snapshot: HonuaFeatureTableSnapshot<T>): void {
    const filtersChanged = snapshot.filters !== this.#lastFilters;
    this.#lastFilters = snapshot.filters;
    if (this.#applying) return;
    this.#applying = true;
    try {
      this.#syncOutboundSlices({ snapshot, filtersChanged });
    } finally {
      this.#applying = false;
    }
  }

  #syncOutboundSlices(state: {
    readonly snapshot: HonuaFeatureTableSnapshot<T>;
    readonly filtersChanged: boolean;
  }): void {
    const { snapshot, filtersChanged } = state;
    if (this.#syncSelection && snapshot.selection !== this.#lastSelection) {
      this.#lastSelection = snapshot.selection;
      const peers = this.#view.state.selection.filter(
        (target) => isSourceQualifiedSelectionTarget(target) && target.sourceId !== snapshot.sourceId,
      );
      this.#view.select([...peers, ...this.#table.selectionTargets()], { replace: true });
    }
    if (this.#syncSort && snapshot.sort !== this.#lastSort) {
      this.#lastSort = snapshot.sort;
      this.#view.setSort(snapshot.sort);
    }
    if (this.#syncPage && snapshot.window !== this.#lastWindow) {
      this.#lastWindow = snapshot.window;
      this.#view.setPage({
        offset: snapshot.window.startIndex,
        limit: Math.max(0, snapshot.window.endIndex - snapshot.window.startIndex),
      });
    }
    if (this.#syncFilters && filtersChanged && this.#suppressFilterPublish === 0) {
      this.#publishFilters(snapshot);
    } else if (this.#syncFilters && filtersChanged && this.#suppressFilterPublish > 0) {
      this.#queuedFilterPublish = true;
    }
  }

  #publishFilters(snapshot: HonuaFeatureTableSnapshot<T>): void {
    const currentFilterIds = new Set<string>();
    for (const clause of snapshot.filters) {
      const explorationClause = filterClauseToExplorationClause(clause);
      if (explorationClause === undefined || clause.enabled === false) continue;
      currentFilterIds.add(clause.id);
      this.#publishedFilterIds.add(clause.id);
      this.#view.setFilter(clause.id, explorationClause);
    }
    for (const id of this.#publishedFilterIds) {
      if (!currentFilterIds.has(id)) {
        this.#view.clearFilter(id);
        this.#publishedFilterIds.delete(id);
      }
    }
  }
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
