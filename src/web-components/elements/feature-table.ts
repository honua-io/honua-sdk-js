import type { HonuaApplicationContext, HonuaApplicationContextChangeEvent } from "../application-context.js";
import { tableStyles } from "../feature-table-chrome.js";
import type { HonuaFeatureTable, HonuaFeatureTableSnapshot } from "../feature-table-engine.js";
import {
  type HonuaFeatureTableMessages,
  featureTableGridHtml,
  featureTableGridStyles,
  featureTableViewModel,
  legacyFeatureTableViewModel,
} from "../feature-table-view.js";
import type { HonuaFeatureTableModel, HonuaFilterChangeDetail, HonuaSelectionChangeDetail } from "../types.js";
import { HonuaElementBase, cssEscape, parsePositiveNumberAttribute } from "./base.js";
import { FeatureTableApplicationBridge } from "./feature-table-context.js";
import {
  type HonuaFeatureTableConflictDetail,
  featureTableModelFromSnapshot,
  reopenColumnControls,
  tableModelFromState,
} from "./feature-table-helpers.js";
import {
  FeatureTablePointerTracker,
  FeatureTableScrollController,
  bindFeatureTableGrid,
} from "./feature-table-interactions.js";
import { baseStyles } from "./styles.js";

export type { HonuaFeatureTableConflictDetail } from "./feature-table-helpers.js";

/**
 * `<honua-feature-table>` — the production feature grid (issue #681).
 *
 * Two lanes, both rendering the same accessible WAI-ARIA `grid`:
 *
 * - **Bounded lane** (recommended for operational apps) — assign the `table`
 *   property a {@link HonuaFeatureTable} from
 *   {@link createHonuaFeatureTable}. The element then renders the engine's
 *   virtualized window, drives remote paging from real scroll geometry, pushes
 *   header clicks into multi-column sort, exposes total-known / estimated /
 *   partial / stale / loading / cancelled / unsupported / error truth, and
 *   announces realtime reconciliation conflicts in a polite live region.
 * - **Controller lane** (unchanged, backwards compatible) — with no engine
 *   attached the element queries the shared controller for a single bounded
 *   page, exactly as before, and renders it through the same grid markup so the
 *   keyboard and screen-reader contract does not depend on which lane is in use.
 *
 * Keyboard: arrow keys move the focused cell, `Home`/`End` jump within the row
 * (`Ctrl`/`Cmd` to the grid), `PageUp`/`PageDown` move a window at a time —
 * loading the page the focus lands on in the bounded lane — and
 * `Enter`/`Space` selects the focused row. Exactly one cell is tabbable
 * (roving `tabindex`).
 */
export class HonuaFeatureTableElement<T = Record<string, unknown>> extends HonuaElementBase<
  T,
  HonuaFeatureTableMessages
> {
  static get observedAttributes(): string[] {
    return ["for", "source", "fields", "page-size", "filter-text", "label", "row-height", "column-width"];
  }

  #model: HonuaFeatureTableModel<T> | undefined;
  #refreshToken = 0;
  #table: HonuaFeatureTable<T> | undefined;
  #tableUnsubscribe: (() => void) | undefined;
  #tableSnapshot: HonuaFeatureTableSnapshot<T> | undefined;
  #announcedConflicts = "";
  #tableConnected = false;
  readonly #scroll = new FeatureTableScrollController(() => this.#scroller());
  readonly #pointer = new FeatureTablePointerTracker({
    getDocument: () => this.ownerDocument,
    isConnected: () => this.#tableConnected,
    selectCell: (row, cell) => this.#selectCell(row, cell),
  });
  readonly #appBridge = new FeatureTableApplicationBridge<T>({
    element: this,
    getTable: () => this.#table,
    render: () => this.render(),
  });

  /**
   * The bounded query engine backing this grid. Assigning one switches the
   * element to the bounded lane; assigning `undefined` restores the
   * controller-driven single-page lane.
   */
  public get table(): HonuaFeatureTable<T> | undefined {
    return this.#table;
  }

  public set table(table: HonuaFeatureTable<T> | undefined) {
    if (this.#table === table) {
      this.#subscribeTable();
      return;
    }
    this.#tableUnsubscribe?.();
    this.#tableUnsubscribe = undefined;
    this.#table = table;
    this.#tableSnapshot = table?.snapshot;
    this.#scroll.resetAlignment();
    this.#subscribeTable();
    this.#appBridge.applyContext();
    this.render();
  }

  /** Application shell context assigned and driven by `mountHonuaApplication()`. */
  public get applicationContext(): HonuaApplicationContext<T> | undefined {
    return this.#appBridge.context;
  }

  public set applicationContext(context: HonuaApplicationContext<T> | undefined) {
    this.#appBridge.setContext(context);
  }

  public honuaApplicationContextConnected(context: HonuaApplicationContext<T>): void {
    this.applicationContext = context;
  }

  public honuaApplicationContextChanged(event: HonuaApplicationContextChangeEvent<T>): void {
    this.#appBridge.onContextChanged(event);
  }

  public honuaApplicationContextDisconnected(context: HonuaApplicationContext<T>): void {
    this.#appBridge.onContextDisconnected(context);
  }

  public attributeChangedCallback(name: string, _oldValue: string | null, newValue: string | null): void {
    this.resolveControllerFromContext();
    if (name === "filter-text") {
      const detail: HonuaFilterChangeDetail = { sourceId: this.sourceId(), text: newValue ?? "" };
      this.controller?.setFilter(detail);
      this.dispatchTypedEvent<HonuaFilterChangeDetail>("honua-filter-change", detail);
    }
    void this.refresh();
  }

  public connectedCallback(): void {
    this.#tableConnected = true;
    super.connectedCallback();
    this.#subscribeTable();
    if (this.#table) {
      this.render();
      return;
    }
    void this.refresh();
  }

  public disconnectedCallback(): void {
    this.#pointer.dispose();
    super.disconnectedCallback();
    this.#tableConnected = false;
    this.#tableUnsubscribe?.();
    this.#tableUnsubscribe = undefined;
  }

  protected stateChanged(): void {
    if (this.#table) {
      this.render();
      return;
    }
    void this.refresh();
  }

  public async refresh(): Promise<HonuaFeatureTableModel<T> | undefined> {
    if (this.#table) {
      const snapshot = await this.#table.refresh();
      this.#tableSnapshot = snapshot;
      this.render();
      return featureTableModelFromSnapshot(snapshot);
    }
    const controller = this.controller;
    if (!controller) return undefined;
    const token = ++this.#refreshToken;
    const model = await controller.queryFeatures(this.sourceId(), {
      fields: this.fields(),
      pagination: { limit: this.pageSize() },
    });
    if (token !== this.#refreshToken) return this.#model;
    this.#model = model;
    this.render();
    return model;
  }

  protected render(): void {
    const viewModel = this.#buildViewModel();
    const previousScrollTop = this.#scroller()?.scrollTop ?? 0;
    const previousScrollLeft = this.#scroller()?.scrollLeft ?? 0;
    const restoreFocus = this.shadowRoot?.activeElement != null;
    const activeColumn = (this.shadowRoot?.activeElement as HTMLElement | null)?.dataset?.columnField;
    const columnsOpen = this.shadowRoot?.querySelector<HTMLDetailsElement>("[data-column-controls]")?.open === true;
    this.setShadowHtml(
      `<style>${baseStyles()}${tableStyles()}${featureTableGridStyles()}</style>${this.#appBridge.presentationHtml()}${featureTableGridHtml(viewModel)}`,
    );
    this.#bindGrid();
    this.#scroll.placeWindow({
      snapshot: this.#tableSnapshot,
      previousScrollTop,
      previousScrollLeft,
      rowHeight: this.rowHeight(),
    });
    if (columnsOpen) reopenColumnControls(this.shadowRoot, activeColumn);
    if (restoreFocus && activeColumn === undefined) this.#restoreFocusedCell();
  }

  #buildViewModel() {
    const label = this.messages.label ?? this.getAttribute("label") ?? "Features";
    const rowHeight = this.rowHeight();
    const columnWidth = this.columnWidth();
    if (this.#tableSnapshot) {
      return featureTableViewModel(this.#tableSnapshot, { label, rowHeight, columnWidth, messages: this.messages });
    }
    const model =
      this.#model ??
      tableModelFromState({
        state: this.state,
        sourceId: this.sourceId(),
        fields: this.fields(),
        pageSize: this.pageSize(),
      });
    return legacyFeatureTableViewModel(model, {
      label,
      rowHeight,
      messages: this.messages,
      ...(this.state?.selection?.featureId !== undefined
        ? { selectedFeatureId: String(this.state.selection.featureId) }
        : {}),
    });
  }

  #subscribeTable(): void {
    const table = this.#table;
    if (!table || this.#tableUnsubscribe || !this.#tableConnected) return;
    this.#tableSnapshot = table.snapshot;
    this.#tableUnsubscribe = table.subscribe((snapshot) => {
      this.#tableSnapshot = snapshot;
      this.#appBridge.publishState(snapshot);
      this.render();
      this.#announceConflicts(snapshot);
    });
  }

  #scroller(): HTMLElement | null {
    return this.shadowRoot?.querySelector<HTMLElement>("[data-scroller]") ?? null;
  }

  #bindGrid(): void {
    if (!this.shadowRoot) return;
    bindFeatureTableGrid({
      root: this.shadowRoot,
      getTable: () => this.#table,
      getSnapshot: () => this.#tableSnapshot,
      rowHeight: () => this.rowHeight(),
      columnWidth: () => this.columnWidth(),
      pointer: this.#pointer,
      scroll: this.#scroll,
      selectRow: (row) => this.selectRow(row),
      focusCell: (cell) => this.#focusCell(cell),
      restoreFocusedCell: () => this.#restoreFocusedCell(),
    });
  }

  #selectCell(row: HTMLTableRowElement, cell: HTMLTableCellElement): void {
    const rowKey = row.dataset.rowKey;
    const field = cell.dataset.field;
    this.selectRow(row);
    if (!this.#table || !rowKey || !field) return;
    this.#table.setFocus({ rowKey, field });
    this.#restoreFocusedCell();
  }

  #focusCell(cell: HTMLTableCellElement): void {
    const rowKey = cell.closest<HTMLTableRowElement>("tr")?.dataset.rowKey;
    const field = cell.dataset.field;
    if (!rowKey || !field || !this.#table) return;
    if (this.#tableSnapshot?.focus?.rowKey === rowKey && this.#tableSnapshot.focus.field === field) return;
    this.#table.setFocus({ rowKey, field });
  }

  #restoreFocusedCell(): void {
    const focus = this.#tableSnapshot?.focus;
    const root = this.shadowRoot;
    if (!focus || !root) return;
    const selector = `tbody tr[data-row-key="${cssEscape(focus.rowKey)}"] [data-field="${cssEscape(focus.field)}"]`;
    root.querySelector<HTMLTableCellElement>(selector)?.focus();
  }

  #announceConflicts(snapshot: HonuaFeatureTableSnapshot<T>): void {
    const digest = snapshot.conflicts.map((conflict) => `${conflict.code}:${conflict.rowKeys.join(",")}`).join("|");
    if (digest === this.#announcedConflicts) return;
    this.#announcedConflicts = digest;
    for (const conflict of snapshot.conflicts) {
      this.dispatchTypedEvent<HonuaFeatureTableConflictDetail>("honua-table-conflict", {
        code: conflict.code,
        message: conflict.message,
        rowKeys: conflict.rowKeys,
      });
    }
  }

  private selectRow(row: HTMLTableRowElement): void {
    const sourceId = row.dataset.sourceId;
    const featureId = row.dataset.featureId;
    if (!sourceId || featureId === undefined) return;
    const rowKey = row.dataset.rowKey;
    if (this.#table && rowKey) this.#table.select([rowKey]);
    const feature = (this.#model?.rows ?? []).find((candidate) => String(candidate.id) === featureId);
    this.controller?.selectFeature({ sourceId, featureId, ...(feature ? { feature } : {}) });
    this.dispatchTypedEvent<HonuaSelectionChangeDetail<T>>("honua-selection-change", {
      sourceId,
      featureId,
      ...(feature ? { feature } : {}),
    });
  }

  private sourceId(): string | undefined {
    return this.getAttribute("source") ?? undefined;
  }

  private fields(): readonly string[] | undefined {
    return this.getAttribute("fields")
      ?.split(",")
      .map((field) => field.trim())
      .filter(Boolean);
  }

  private pageSize(): number | undefined {
    return parsePositiveNumberAttribute(this.getAttribute("page-size"));
  }

  private rowHeight(): number {
    return parsePositiveNumberAttribute(this.getAttribute("row-height")) ?? 32;
  }

  private columnWidth(): number {
    return parsePositiveNumberAttribute(this.getAttribute("column-width")) ?? 160;
  }
}
