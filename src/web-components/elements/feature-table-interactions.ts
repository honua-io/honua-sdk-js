import { revealedRowIndex, scrollTopForRevealedRow } from "../feature-table-chrome.js";
import { type HonuaFeatureTable, type HonuaFeatureTableSnapshot, featureTableWindow } from "../feature-table-engine.js";
import { featureTableFocusMoveForKey } from "../feature-table-view.js";
import { moveDomGridFocus } from "./feature-table-helpers.js";

/** How far, in CSS pixels, a touch or pen press may travel and still count as a tap on a table row. */
const FEATURE_TABLE_TAP_SLOP_PX = 10;
/** How long, after a touch or pen tap, the click the browser synthesises for it is still that tap's click. */
const FEATURE_TABLE_TAP_CLICK_WINDOW_MS = 500;

interface PointerTrackerHost {
  readonly getDocument: () => Document;
  readonly isConnected: () => boolean;
  readonly selectCell: (row: HTMLTableRowElement, cell: HTMLTableCellElement) => void;
}

interface PointerGestureHandlers {
  readonly onMove: (event: Event) => void;
  readonly onUp: (event: PointerEvent) => void;
}

export class FeatureTablePointerTracker {
  readonly #host: PointerTrackerHost;
  #ignoreClickSelection = false;
  #pointerGesture = 0;
  #endPointerGesture: (() => void) | undefined;
  #clickSelectionTimer: ReturnType<typeof setTimeout> | undefined;

  public constructor(host: PointerTrackerHost) {
    this.#host = host;
  }

  public dispose(): void {
    this.#endPointerGesture?.();
    this.#clearClickTimer();
    this.#ignoreClickSelection = false;
  }

  public consumeIgnoredClick(): boolean {
    if (!this.#ignoreClickSelection) return false;
    this.#ignoreClickSelection = false;
    return true;
  }

  /**
   * Mouse selection has to happen on pointerdown. Focus publishes a new
   * shadow tree before click, so the pressed cell is gone by the time click
   * would have selected it. The click that follows pointerup is the same
   * gesture and must not select a second time.
   *
   * Touch and pen presses also start scrolls, so they select only on a
   * completed tap: the same pointer released within the slop, never cancelled.
   */
  public onCellPointerdown(event: PointerEvent, cell: HTMLTableCellElement): void {
    const row = cell.closest<HTMLTableRowElement>("tr");
    if (!row) return;
    const tap = event.pointerType === "touch" || event.pointerType === "pen";
    if (!tap) this.#host.selectCell(row, cell);
    let moved = false;
    const outsideSlop = (next: PointerEvent) =>
      Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) > FEATURE_TABLE_TAP_SLOP_PX;
    const onMove = (next: Event) => {
      if ((next as PointerEvent).pointerId === event.pointerId && outsideSlop(next as PointerEvent)) moved = true;
    };
    const onUp = (up: PointerEvent) => {
      if (tap && !moved && !outsideSlop(up)) this.#host.selectCell(row, cell);
    };
    this.#trackGesture(event, { onMove, onUp });
  }

  #trackGesture(down: PointerEvent, handlers: PointerGestureHandlers): void {
    this.#endPointerGesture?.();
    const gesture = ++this.#pointerGesture;
    this.#ignoreClickSelection = true;
    const doc = this.#host.getDocument();
    const clickWindowMs =
      down.pointerType === "touch" || down.pointerType === "pen" ? FEATURE_TABLE_TAP_CLICK_WINDOW_MS : 0;
    const release = (event?: Event) => {
      if (event && (event as PointerEvent).pointerId !== down.pointerId) return;
      this.#unbindGesture(doc, handlers.onMove, release);
      if (event?.type === "pointerup") handlers.onUp(event as PointerEvent);
      this.#scheduleClickUnlock(event, gesture, clickWindowMs);
    };
    this.#endPointerGesture = release;
    doc.addEventListener("pointermove", handlers.onMove);
    doc.addEventListener("pointerup", release);
    doc.addEventListener("pointercancel", release);
  }

  #unbindGesture(doc: Document, onMove: (event: Event) => void, release: (event?: Event) => void): void {
    doc.removeEventListener("pointermove", onMove);
    doc.removeEventListener("pointerup", release);
    doc.removeEventListener("pointercancel", release);
    if (this.#endPointerGesture === release) this.#endPointerGesture = undefined;
  }

  #scheduleClickUnlock(event: Event | undefined, gesture: number, clickWindowMs: number): void {
    this.#clearClickTimer();
    if (!event || !this.#host.isConnected()) {
      if (this.#pointerGesture === gesture) this.#ignoreClickSelection = false;
      return;
    }
    this.#clickSelectionTimer = setTimeout(() => {
      this.#clickSelectionTimer = undefined;
      if (this.#pointerGesture === gesture) this.#ignoreClickSelection = false;
    }, clickWindowMs);
  }

  #clearClickTimer(): void {
    if (this.#clickSelectionTimer === undefined) return;
    clearTimeout(this.#clickSelectionTimer);
    this.#clickSelectionTimer = undefined;
  }
}

export interface PlaceWindowOptions<T> {
  readonly snapshot: HonuaFeatureTableSnapshot<T> | undefined;
  readonly previousScrollTop: number;
  readonly previousScrollLeft: number;
  readonly rowHeight: number;
}

export class FeatureTableScrollController {
  readonly #getScroller: () => HTMLElement | null;
  #restoringScroll = false;
  #alignedWindowStart = -1;

  public constructor(getScroller: () => HTMLElement | null) {
    this.#getScroller = getScroller;
  }

  public get restoring(): boolean {
    return this.#restoringScroll;
  }

  public resetAlignment(): void {
    this.#alignedWindowStart = -1;
  }

  public placeWindow<T>(options: PlaceWindowOptions<T>): void {
    const { snapshot, previousScrollTop, previousScrollLeft, rowHeight } = options;
    const scroller = this.#getScroller();
    if (!snapshot || !scroller || snapshot.window.startIndex === this.#alignedWindowStart) {
      this.#restoreScroll(previousScrollTop, previousScrollLeft);
      return;
    }
    const overscan = snapshot.budgets.windowOverscan;
    const viewportHeight = scroller.clientHeight || rowHeight * 10;
    const totalRows = snapshot.count.kind === "known" ? snapshot.count.value : undefined;
    const implied = featureTableWindow(
      { scrollTop: previousScrollTop, rowHeight, viewportHeight },
      { overscan, ...(totalRows === undefined ? {} : { totalRows }) },
    );
    this.#alignedWindowStart = snapshot.window.startIndex;
    const scrollTop =
      implied.startIndex === snapshot.window.startIndex
        ? previousScrollTop
        : scrollTopForRevealedRow({
            index: revealedRowIndex(snapshot),
            windowStart: snapshot.window.startIndex,
            windowEnd: snapshot.window.endIndex,
            rowHeight,
            viewportHeight,
            overscan,
          });
    this.#restoreScroll(scrollTop, previousScrollLeft);
  }

  #restoreScroll(scrollTop: number, scrollLeft: number): void {
    if (scrollTop <= 0 && scrollLeft <= 0) return;
    const scroller = this.#getScroller();
    if (!scroller || (scroller.scrollTop === scrollTop && scroller.scrollLeft === scrollLeft)) return;
    this.#restoringScroll = true;
    scroller.scrollTop = scrollTop;
    scroller.scrollLeft = scrollLeft;
    queueMicrotask(() => {
      this.#restoringScroll = false;
    });
  }
}

export interface GridBindingContext<T> {
  readonly root: ShadowRoot;
  readonly getTable: () => HonuaFeatureTable<T> | undefined;
  readonly getSnapshot: () => HonuaFeatureTableSnapshot<T> | undefined;
  readonly rowHeight: () => number;
  readonly columnWidth: () => number;
  readonly pointer: FeatureTablePointerTracker;
  readonly scroll: FeatureTableScrollController;
  readonly selectRow: (row: HTMLTableRowElement) => void;
  readonly focusCell: (cell: HTMLTableCellElement) => void;
  readonly restoreFocusedCell: () => void;
}

export function bindFeatureTableGrid<T>(context: GridBindingContext<T>): void {
  bindHeaderControls(context);
  bindRowAndCellEvents(context);
  bindGridScroller(context);
}

function bindHeaderControls<T>(context: GridBindingContext<T>): void {
  for (const button of context.root.querySelectorAll<HTMLButtonElement>("[data-sort-field]")) {
    button.addEventListener("click", (event) => {
      const field = button.dataset.sortField;
      if (field) void context.getTable()?.toggleSort(field, { additive: (event as MouseEvent).shiftKey });
    });
  }
  for (const input of context.root.querySelectorAll<HTMLInputElement>("[data-column-field]")) {
    input.addEventListener("change", () => {
      const field = input.dataset.columnField;
      if (field) void context.getTable()?.setColumnVisibility(field, input.checked);
    });
  }
}

function bindRowAndCellEvents<T>(context: GridBindingContext<T>): void {
  for (const row of context.root.querySelectorAll<HTMLTableRowElement>("tbody tr[data-feature-id]")) {
    row.addEventListener("click", () => {
      if (!context.pointer.consumeIgnoredClick()) context.selectRow(row);
    });
    row.addEventListener("keydown", (event) => onRowKeydown(event as KeyboardEvent, row, context));
  }
  for (const cell of context.root.querySelectorAll<HTMLTableCellElement>('tbody [role="gridcell"]')) {
    cell.addEventListener("pointerdown", (event) => context.pointer.onCellPointerdown(event as PointerEvent, cell));
    cell.addEventListener("focus", () => context.focusCell(cell));
    cell.addEventListener("keydown", (event) => onGridKeydown(event as KeyboardEvent, cell, context));
  }
}

function bindGridScroller<T>(context: GridBindingContext<T>): void {
  const scroller = context.root.querySelector<HTMLElement>("[data-scroller]");
  if (!scroller || !context.getTable()) return;
  scroller.addEventListener("scroll", () => {
    // A scroll queued before a re-render replaced this scroller reads 0 once detached.
    if (context.scroll.restoring || !scroller.isConnected) return;
    void context.getTable()?.setScroll({
      scrollTop: scroller.scrollTop,
      rowHeight: context.rowHeight(),
      viewportHeight: scroller.clientHeight || context.rowHeight() * 10,
    });
    context.getTable()?.setColumnScroll({
      scrollLeft: scroller.scrollLeft,
      columnWidth: context.columnWidth(),
      viewportWidth: scroller.clientWidth || context.columnWidth() * 4,
    });
  });
}

function onRowKeydown<T>(event: KeyboardEvent, row: HTMLTableRowElement, context: GridBindingContext<T>): void {
  if (event.target !== row) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    context.selectRow(row);
    return;
  }
  if (!featureTableFocusMoveForKey(event.key, { ctrl: event.ctrlKey, meta: event.metaKey })) return;
  const cell = row.querySelector<HTMLTableCellElement>('[role="gridcell"]');
  if (!cell) return;
  event.preventDefault();
  cell.focus();
}

function onGridKeydown<T>(event: KeyboardEvent, cell: HTMLTableCellElement, context: GridBindingContext<T>): void {
  const row = cell.closest<HTMLTableRowElement>("tr");
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    if (row) context.selectRow(row);
    return;
  }
  const move = featureTableFocusMoveForKey(event.key, { ctrl: event.ctrlKey, meta: event.metaKey });
  if (!move) return;
  event.preventDefault();
  const table = context.getTable();
  if (!table) {
    moveDomGridFocus({ move, cell, row, root: context.root });
    return;
  }
  if (!context.getSnapshot()?.focus) context.focusCell(cell);
  void table.moveFocus(move).then(() => context.restoreFocusedCell());
}
