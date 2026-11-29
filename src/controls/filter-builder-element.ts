import type { Query } from "../contract/types.js";
import { HonuaCapabilityNotSupportedError } from "../core/errors.js";
import type { FilterRegistry } from "../filter-registry/index.js";
import { HTMLElementBase, escapeAttribute, escapeHtml, globalDom, renderShadowRoot } from "./element-utils.js";
import { FILTER_BUILDER_MESSAGES, type HonuaFilterBuilderMessages } from "./filter-builder-messages.js";
import { type HonuaFilterBuilderChoice, filterBuilderOperatorsFor } from "./filter-builder-rows.js";
import { newFilterBuilderSpatialRow } from "./filter-builder-spatial-view.js";
import { FILTER_BUILDER_CSS, filterBuilderMarkup, readFilterBuilderDraft } from "./filter-builder-view.js";
import {
  FILTER_BUILDER_MAX_ROWS,
  REGISTRY_EXPRESSION_CAPABILITY,
  applyFilterBuilder,
  compileFilterBuilder,
} from "./filter-builder.js";
import type {
  HonuaFilterBuilderDraft,
  HonuaFilterBuilderField,
  HonuaFilterBuilderProjection,
  HonuaFilterBuilderRow,
} from "./filter-builder.js";

export type HonuaFilterBuilderCount = (query: Query, signal: AbortSignal) => Promise<number>;

/** Loads the values a field's picklist offers when the field declares no domain. */
export type HonuaFilterBuilderDistinctValues = (
  field: HonuaFilterBuilderField,
  signal: AbortSignal,
) => Promise<readonly string[]>;

export type HonuaFilterBuilderMessageOverrides = Partial<Omit<HonuaFilterBuilderMessages, "operators">> & {
  readonly operators?: Partial<HonuaFilterBuilderMessages["operators"]>;
};

export const FILTER_BUILDER_MAX_PICKLIST_VALUES = 200;
const LIVE_APPLY_ATTRIBUTE = "live-apply";
const LIVE_APPLY_DELAY_ATTRIBUTE = "live-apply-delay";
const DEFAULT_LIVE_APPLY_DELAY_MS = 300;
const MAX_LIVE_APPLY_DELAY_MS = 5_000;

type StatusText = (messages: HonuaFilterBuilderMessages) => string;
const INITIAL_STATUS: StatusText = (messages) => messages.initialStatus;

function cloneDraft(draft: HonuaFilterBuilderDraft): HonuaFilterBuilderDraft {
  return structuredClone(draft);
}

function picklistChoices(values: readonly unknown[]): readonly HonuaFilterBuilderChoice[] {
  const unique = new Set(values.filter((value): value is string => typeof value === "string"));
  return [...unique].slice(0, FILTER_BUILDER_MAX_PICKLIST_VALUES).map((value) => ({ value }));
}

function withOfferedOperator(
  row: HonuaFilterBuilderRow,
  fields: readonly HonuaFilterBuilderField[],
): HonuaFilterBuilderRow {
  const field = fields.find((candidate) => candidate.name === row.field);
  const offered = field ? filterBuilderOperatorsFor(field) : [];
  if (!offered[0] || offered.includes(row.operator)) return row;
  return { field: row.field, operator: offered[0], value: row.value ?? "" };
}

/** Native filter editor; emits builder-only queries and optionally owns clauses in a shared registry. */
export class HonuaFilterBuilderElement extends HTMLElementBase {
  #draft?: HonuaFilterBuilderDraft;
  #registry?: FilterRegistry;
  #count?: HonuaFilterBuilderCount;
  #abort?: AbortController;
  #status: StatusText = INITIAL_STATUS;
  #cql2 = "";
  #messages: HonuaFilterBuilderMessages = FILTER_BUILDER_MESSAGES;
  #distinctValues?: HonuaFilterBuilderDistinctValues;
  #picklists = new Map<string, readonly HonuaFilterBuilderChoice[]>();
  #requestedPicklists = new Set<string>();
  #picklistAbort?: AbortController;
  #liveApplyTimer?: ReturnType<typeof setTimeout>;

  public static get observedAttributes(): string[] {
    return ["label", "layout", LIVE_APPLY_ATTRIBUTE, LIVE_APPLY_DELAY_ATTRIBUTE];
  }
  public attributeChangedCallback(): void {
    if (!this.hasAttribute(LIVE_APPLY_ATTRIBUTE)) this.#cancelLiveApply();
    this.#capture();
    this.render();
  }

  public constructor() {
    super();
    if (typeof this.attachShadow === "function") this.attachShadow({ mode: "open" });
  }
  public get draft(): HonuaFilterBuilderDraft | undefined {
    return this.#draft && cloneDraft(this.#draft);
  }
  public set draft(value: HonuaFilterBuilderDraft | undefined) {
    this.#cancelLiveApply();
    this.#invalidateCount();
    this.#releaseOtherScope(value);
    this.#draft = value && cloneDraft(value);
    this.#status = (messages) => messages.draftChanged;
    this.render();
  }
  public get registry(): FilterRegistry | undefined {
    return this.#registry;
  }
  public set registry(value: FilterRegistry | undefined) {
    if (this.#registry === value) return;
    this.#cancelLiveApply();
    this.#invalidateCount();
    this.#releaseApplied();
    this.#registry = value;
    this.#refreshStatus();
  }
  public get countRows(): HonuaFilterBuilderCount | undefined {
    return this.#count;
  }
  public set countRows(value: HonuaFilterBuilderCount | undefined) {
    this.#invalidateCount();
    this.#count = value;
  }
  public get distinctValues(): HonuaFilterBuilderDistinctValues | undefined {
    return this.#distinctValues;
  }
  public set distinctValues(value: HonuaFilterBuilderDistinctValues | undefined) {
    this.#resetPicklists();
    this.#distinctValues = value;
    this.#capture();
    this.render();
  }
  public get messages(): HonuaFilterBuilderMessages {
    return this.#messages;
  }
  public set messages(value: HonuaFilterBuilderMessageOverrides | undefined) {
    this.#messages = Object.freeze({
      ...FILTER_BUILDER_MESSAGES,
      ...value,
      operators: Object.freeze({ ...FILTER_BUILDER_MESSAGES.operators, ...value?.operators }),
    });
    this.#capture();
    this.render();
  }
  public get countStatus(): string {
    return this.#status(this.#messages);
  }
  public connectedCallback(): void {
    this.render();
  }
  public disconnectedCallback(): void {
    this.#cancelLiveApply();
    this.#invalidateCount();
    this.#resetPicklists();
    this.#releaseApplied();
  }

  /** Validates atomically before updating the registry, then counts this exact query. */
  public async apply(): Promise<HonuaFilterBuilderProjection> {
    this.#cancelLiveApply();
    this.#capture();
    if (!this.#draft) throw new Error("Choose a source before applying filters.");
    this.#invalidateCount();
    const projection = this.#registry
      ? applyFilterBuilder(this.#registry, this.#draft)
      : compileFilterBuilder(this.#draft);
    this.#cql2 = projection.cql2;
    this.#status = this.#count ? (messages) => messages.counting : (messages) => messages.countNotRequested;
    const task = this.#count
      ? { countRows: this.#count, query: projection.query, abort: new AbortController() }
      : undefined;
    this.#abort = task?.abort;
    this.#refreshStatus();
    if (globalDom.CustomEvent && typeof this.dispatchEvent === "function")
      this.dispatchEvent(
        new globalDom.CustomEvent("honua-filter-change", { detail: projection, bubbles: true, composed: true }),
      );
    if (task && !task.abort.signal.aborted) await this.#updateCount(task);
    return projection;
  }
  public render(): void {
    const root = this.shadowRoot;
    if (!root) return;
    const label = this.getAttribute("label") ?? this.#messages.formLabel;
    if (!this.#draft) {
      renderShadowRoot(
        root,
        FILTER_BUILDER_CSS,
        `<p role="status" aria-label="${escapeAttribute(label)}">${escapeHtml(this.#messages.noSource)}</p>`,
      );
      return;
    }
    const restoreFocus = captureFocus(root);
    renderShadowRoot(
      root,
      FILTER_BUILDER_CSS,
      filterBuilderMarkup(this.#draft, {
        status: this.countStatus,
        cql2: this.#cql2,
        messages: this.#messages,
        picklists: this.#picklists,
      }),
    );
    this.#bindForm(root, label);
    restoreFocus();
    this.#loadPicklists();
  }
  #bindForm(root: ShadowRoot, label: string): void {
    const form = root.querySelector("form");
    form?.setAttribute("aria-label", label);
    form?.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.apply().catch((error: unknown) => this.#showError(error));
    });
    form?.addEventListener("input", () => this.#scheduleLiveApply());
    form?.addEventListener("change", (event) => {
      const target = event.target as Element | null;
      const row = target?.closest("[data-row]");
      if (row && target?.matches("[data-field], [data-operator]"))
        this.#restructure([...root.querySelectorAll("[data-row]")].indexOf(row));
      if (target?.matches("[data-spatial-operator], [data-geometry], [data-unit]")) this.#rerender();
      this.#scheduleLiveApply();
    });
    root.querySelector("[data-add]")?.addEventListener("click", () => this.#addRow());
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-remove]"))
      button.addEventListener("click", () => this.#removeRow(Number(button.dataset.remove)));
    root.querySelector("[data-add-spatial]")?.addEventListener("click", () => this.#addSpatialRow());
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-remove-spatial]"))
      button.addEventListener("click", () => this.#removeSpatialRow(Number(button.dataset.removeSpatial)));
  }
  #rerender(): void {
    this.#capture();
    this.render();
  }
  #addSpatialRow(): void {
    this.#capture();
    const row = this.#draft && hasRoomForRow(this.#draft) ? newFilterBuilderSpatialRow(this.#draft) : undefined;
    if (!this.#draft || !row) return;
    this.#draft = { ...this.#draft, spatialRows: [...(this.#draft.spatialRows ?? []), row] };
    this.render();
    const operators = this.shadowRoot?.querySelectorAll<HTMLSelectElement>("[data-spatial-operator]");
    operators?.item(operators.length - 1)?.focus();
  }
  #removeSpatialRow(index: number): void {
    this.#capture();
    if (!this.#draft) return;
    const spatialRows = (this.#draft.spatialRows ?? []).filter((_, rowIndex) => rowIndex !== index);
    this.#draft = { ...this.#draft, spatialRows };
    this.render();
    this.shadowRoot?.querySelector<HTMLButtonElement>("[data-add-spatial]")?.focus();
    this.#scheduleLiveApply();
  }
  /** A draft for another owner or source must not keep this one's clauses or picklists. */
  #releaseOtherScope(next: HonuaFilterBuilderDraft | undefined): void {
    const sameSource = this.#draft?.sourceId === next?.sourceId;
    if (!sameSource || this.#draft?.ownerId !== next?.ownerId) this.#releaseApplied();
    if (!sameSource) this.#resetPicklists();
  }
  #capture(): void {
    if (this.shadowRoot && this.#draft) this.#draft = readFilterBuilderDraft(this.shadowRoot, this.#draft);
  }
  #restructure(changedRow: number): void {
    this.#capture();
    if (!this.#draft) return;
    const { fields } = this.#draft;
    this.#draft = {
      ...this.#draft,
      rows: this.#draft.rows.map((row, index) => (index === changedRow ? withOfferedOperator(row, fields) : row)),
    };
    this.render();
  }
  #addRow(): void {
    this.#capture();
    if (!this.#draft || !this.#draft.fields[0] || !hasRoomForRow(this.#draft)) return;
    const row = withOfferedOperator(
      { field: this.#draft.fields[0].name, operator: "eq", value: "" },
      this.#draft.fields,
    );
    this.#draft = { ...this.#draft, rows: [...this.#draft.rows, row] };
    this.render();
    this.shadowRoot
      ?.querySelectorAll<HTMLSelectElement>("[data-field]")
      .item(this.#draft.rows.length - 1)
      ?.focus();
  }
  #removeRow(index: number): void {
    this.#capture();
    if (!this.#draft) return;
    this.#draft = { ...this.#draft, rows: this.#draft.rows.filter((_, rowIndex) => rowIndex !== index) };
    this.render();
    this.shadowRoot?.querySelector<HTMLButtonElement>("[data-add]")?.focus();
    this.#scheduleLiveApply();
  }
  #liveApplyDelay(): number {
    const delay = Number(this.getAttribute(LIVE_APPLY_DELAY_ATTRIBUTE) ?? DEFAULT_LIVE_APPLY_DELAY_MS);
    return Number.isFinite(delay) ? Math.min(Math.max(delay, 0), MAX_LIVE_APPLY_DELAY_MS) : DEFAULT_LIVE_APPLY_DELAY_MS;
  }
  #scheduleLiveApply(): void {
    if (!this.hasAttribute(LIVE_APPLY_ATTRIBUTE)) return;
    this.#cancelLiveApply();
    this.#liveApplyTimer = setTimeout(() => {
      this.#liveApplyTimer = undefined;
      void this.apply().catch((error: unknown) => this.#showError(error));
    }, this.#liveApplyDelay());
  }
  #cancelLiveApply(): void {
    clearTimeout(this.#liveApplyTimer);
    this.#liveApplyTimer = undefined;
  }
  #loadPicklists(): void {
    const load = this.#distinctValues;
    const draft = this.#draft;
    if (!load || !draft) return;
    for (const row of draft.rows) {
      const field = draft.fields.find((candidate) => candidate.name === row.field);
      if (!field || field.domain || this.#requestedPicklists.has(field.name)) continue;
      this.#requestedPicklists.add(field.name);
      this.#picklistAbort ??= new AbortController();
      const { signal } = this.#picklistAbort;
      load(field, signal).then(
        (values) => {
          if (signal.aborted || !Array.isArray(values)) return;
          this.#picklists.set(field.name, picklistChoices(values));
          this.#capture();
          this.render();
        },
        () => undefined,
      );
    }
  }
  #resetPicklists(): void {
    this.#picklistAbort?.abort();
    this.#picklistAbort = undefined;
    this.#picklists = new Map();
    this.#requestedPicklists = new Set();
  }
  async #updateCount(task: {
    query: Query;
    countRows: HonuaFilterBuilderCount;
    abort: AbortController;
  }): Promise<void> {
    const { query, countRows, abort } = task;
    try {
      const count = await countRows(query, abort.signal);
      if (!Number.isSafeInteger(count) || count < 0) throw new Error("Invalid matching count.");
      if (!abort.signal.aborted) this.#status = (messages) => messages.matchingRows(count);
    } catch {
      if (!abort.signal.aborted) this.#status = (messages) => messages.countUnavailable;
    }
    if (!abort.signal.aborted) this.#refreshStatus();
  }
  #refreshStatus(): void {
    const output = this.shadowRoot?.querySelector("output");
    if (output) output.textContent = this.countStatus;
    const cql2 = this.shadowRoot?.querySelector("pre");
    if (cql2) cql2.textContent = this.#cql2 || this.#messages.noFilter;
  }
  #invalidateCount(): void {
    this.#abort?.abort();
    this.#abort = undefined;
  }
  #releaseApplied(): void {
    if (this.#draft) this.#registry?.clearOwner({ kind: "control", id: this.#draft.ownerId });
    this.#cql2 = "";
    this.#status = INITIAL_STATUS;
  }
  #showError(error: unknown): void {
    this.#status = (messages) => notAppliedMessage(error, messages);
    this.#refreshStatus();
  }
}

function hasRoomForRow(draft: HonuaFilterBuilderDraft): boolean {
  return draft.rows.length + (draft.spatialRows?.length ?? 0) < FILTER_BUILDER_MAX_ROWS;
}

function notAppliedMessage(error: unknown, messages: HonuaFilterBuilderMessages): string {
  if (!(error instanceof HonuaCapabilityNotSupportedError)) return messages.notApplied;
  return error.capability === REGISTRY_EXPRESSION_CAPABILITY
    ? messages.registryUnsupported
    : messages.spatialUnsupported;
}

/** Remember the focused control and its caret so a re-render can put both back. */
function captureFocus(root: ShadowRoot): () => void {
  const active = root.activeElement as HTMLInputElement | null;
  const key = active?.getAttribute("data-focus");
  if (!key) return () => undefined;
  const caret =
    typeof active?.selectionStart === "number" ? ([active.selectionStart, active.selectionEnd] as const) : undefined;
  return () => {
    const next = root.querySelector<HTMLInputElement>(`[data-focus="${key}"]`);
    next?.focus();
    if (caret && typeof next?.setSelectionRange === "function" && typeof next.selectionStart === "number")
      next.setSelectionRange(caret[0], caret[1]);
  };
}

/** Opt-in registration; importing without a browser is safe. */
export function defineHonuaFilterBuilder(registry = globalDom.customElements): void {
  if (registry && !registry.get("honua-filter-builder"))
    registry.define("honua-filter-builder", HonuaFilterBuilderElement);
}
