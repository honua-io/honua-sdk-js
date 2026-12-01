import type { HonuaApplicationContext, HonuaApplicationContextChangeEvent } from "../application-context.js";
import {
  applicationDiagnosticsForTable,
  applicationTargetsForRows,
  isApplicationSelectionTarget,
} from "../feature-table-chrome.js";
import type { HonuaFeatureTable, HonuaFeatureTableSnapshot } from "../feature-table-engine.js";
import {
  buildApplicationPresentationHtml,
  isApplicationFilterClause,
  sameApplicationValue,
} from "./feature-table-helpers.js";

export interface FeatureTableContextHost<T> {
  readonly element: HTMLElement;
  getTable(): HonuaFeatureTable<T> | undefined;
  render(): void;
}

export class FeatureTableApplicationBridge<T> {
  readonly #host: FeatureTableContextHost<T>;
  #context: HonuaApplicationContext<T> | undefined;
  #applyingContext = false;
  #publishingApplication = false;
  #contextFollowUp: HonuaApplicationContextChangeEvent<T> | undefined;

  public constructor(host: FeatureTableContextHost<T>) {
    this.#host = host;
  }

  public get context(): HonuaApplicationContext<T> | undefined {
    return this.#context;
  }

  public setContext(context: HonuaApplicationContext<T> | undefined): void {
    if (context === this.#context) return;
    this.#context = context;
    this.applyContext();
  }

  public onContextChanged(event: HonuaApplicationContextChangeEvent<T>): void {
    if (event.current !== this.#context?.snapshot) return;
    this.applyContext(event);
  }

  public onContextDisconnected(context: HonuaApplicationContext<T>): void {
    if (this.#context === context) this.setContext(undefined);
  }

  public presentationHtml(): string {
    return buildApplicationPresentationHtml(this.#context);
  }

  public applyContext(event?: HonuaApplicationContextChangeEvent<T>): void {
    const context = this.#context;
    if (!context) {
      this.#clearHostAttributes();
      this.#host.render();
      return;
    }
    this.#applyHostAttributes(context);
    const table = this.#host.getTable();
    if (!table) {
      this.#host.render();
      return;
    }
    this.#applyContextToTable(context, table, event);
    this.#host.render();
  }

  public publishState(snapshot: HonuaFeatureTableSnapshot<T>): void {
    const context = this.#context;
    if (!context || context.disposed) return;
    const update = this.#computeApplicationUpdate(context, snapshot);
    if (Object.keys(update).length === 0) return;
    this.#publishingApplication = true;
    try {
      context.update(update);
    } finally {
      this.#publishingApplication = false;
    }
  }

  #clearHostAttributes(): void {
    this.#host.element.removeAttribute("data-honua-status");
    this.#host.element.removeAttribute("aria-disabled");
  }

  #applyHostAttributes(context: HonuaApplicationContext<T>): void {
    const snapshot = context.snapshot;
    this.#host.element.setAttribute("data-honua-status", snapshot.status);
    this.#host.element.setAttribute("lang", snapshot.locale.locale);
    this.#host.element.setAttribute("dir", snapshot.locale.direction ?? "auto");
    this.#host.element.toggleAttribute("aria-disabled", snapshot.authorization.status === "unauthorized");
  }

  #applyContextToTable(
    context: HonuaApplicationContext<T>,
    table: HonuaFeatureTable<T>,
    event: HonuaApplicationContextChangeEvent<T> | undefined,
  ): void {
    const snapshot = context.snapshot;
    const sourceIdentity = snapshot.binding.sourceIdentity ?? snapshot.binding.source?.descriptor.id;
    if (sourceIdentity && sourceIdentity !== table.snapshot.sourceId) {
      table.cancel();
      return;
    }
    if (snapshot.authorization.status === "unauthorized") {
      // Cancel publishes. Clear first, or that publish writes the previous
      // principal's selection back over the replacement.
      this.#applySelection(table);
      table.cancel();
    }
    if (this.#applyingContext) this.#handleReentrantChange(event, table);
    else void this.#syncTable(event, table).catch(() => undefined);
    this.#refreshOnMutations(event, snapshot, table);
  }

  #handleReentrantChange(event: HonuaApplicationContextChangeEvent<T> | undefined, table: HonuaFeatureTable<T>): void {
    if (event?.changed.includes("selection") && !this.#publishingApplication) {
      this.#applySelection(table);
      const primary = this.#primarySelectionTarget(table);
      if (primary) void table.reveal(primary, { select: false }).catch(() => undefined);
    }
    if (!this.#publishingApplication && event) this.#contextFollowUp = event;
  }

  #refreshOnMutations(
    event: HonuaApplicationContextChangeEvent<T> | undefined,
    snapshot: HonuaApplicationContext<T>["snapshot"],
    table: HonuaFeatureTable<T>,
  ): void {
    if (!event || snapshot.authorization.status === "unauthorized") return;
    if (!event.changed.includes("edits") && !event.changed.includes("freshness")) return;
    table.markStale("Application edits or freshness changed; refreshing the bounded table.");
    void table.refresh();
  }

  #applySelection(table: HonuaFeatureTable<T>): void {
    const snapshot = this.#context?.snapshot;
    if (!snapshot) return;
    const targets = snapshot.selection.filter(isApplicationSelectionTarget);
    const keys = table.keysForTargets(targets);
    if (!sameApplicationValue(table.snapshot.selection, keys)) table.select(keys, { replace: true });
  }

  #primarySelectionTarget(table: HonuaFeatureTable<T>) {
    const snapshot = this.#context?.snapshot;
    if (!snapshot) return undefined;
    return snapshot.selection
      .filter(isApplicationSelectionTarget)
      .find((target) => table.keysForTargets([target]).length > 0);
  }

  async #syncTable(
    event: HonuaApplicationContextChangeEvent<T> | undefined,
    table: HonuaFeatureTable<T>,
  ): Promise<void> {
    const snapshot = this.#context?.snapshot;
    if (!snapshot) return;
    this.#applyingContext = true;
    try {
      await this.#runTableSyncSteps(event, snapshot, table);
    } finally {
      this.#applyingContext = false;
    }
    const followUp = this.#contextFollowUp;
    if (!followUp || this.#host.getTable() !== table) return;
    this.#contextFollowUp = undefined;
    this.applyContext(followUp);
  }

  async #runTableSyncSteps(
    event: HonuaApplicationContextChangeEvent<T> | undefined,
    snapshot: HonuaApplicationContext<T>["snapshot"],
    table: HonuaFeatureTable<T>,
  ): Promise<void> {
    if (!event || event.changed.includes("selection")) this.#applySelection(table);
    if (!event || event.changed.includes("filters")) {
      const filters = snapshot.filters.filter(isApplicationFilterClause);
      if (!sameApplicationValue(table.snapshot.filters, filters)) await table.setFilters(filters);
    }
    if (this.#host.getTable() !== table) return;
    if (!event || event.changed.includes("selection")) {
      const primary = this.#primarySelectionTarget(table);
      if (primary) await table.reveal(primary, { select: false });
    }
  }

  #computeApplicationUpdate(
    context: HonuaApplicationContext<T>,
    snapshot: HonuaFeatureTableSnapshot<T>,
  ): Record<string, unknown> {
    const sourceId = snapshot.sourceId;
    const peers = context.snapshot.selection.filter(
      (entry) => !isApplicationSelectionTarget(entry) || entry.sourceId !== sourceId,
    );
    const selected = applicationTargetsForRows(snapshot, this.#host.getTable()?.selectionTargets() ?? []);
    const selection = [...peers, ...selected];
    const filters = snapshot.filters;
    const diagnostics = applicationDiagnosticsForTable(context.snapshot.diagnostics, snapshot);
    const unauthorized = context.snapshot.authorization.status === "unauthorized";
    return {
      ...(!unauthorized && !sameApplicationValue(context.snapshot.selection, selection) ? { selection } : {}),
      ...(!this.#applyingContext && !sameApplicationValue(context.snapshot.filters, filters) ? { filters } : {}),
      ...(!sameApplicationValue(context.snapshot.diagnostics, diagnostics) ? { diagnostics } : {}),
    };
  }
}
