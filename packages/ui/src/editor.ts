/**
 * The `<honua-editor>` element for feature editing. Call `registerHonuaEditor()` to define it.
 * @packageDocumentation
 */

import { escapeHtml } from "@honua/sdk";
import type { HonuaSubscription } from "@honua/sdk";
import type { QueryFeature } from "@honua/sdk/query";
import type { Geometry } from "geojson";
import { isStoredId } from "./context-aggregation.js";
import { getRegisteredHonuaSource, requestExplorationContext } from "./context-protocol.js";
import { type ExplorationContext, getFeatureId } from "./context.js";
import { EditorDraft } from "./editor-draft.js";
import type { SentValues } from "./editor-draft.js";
import { createTemporaryId, identifyAttempt, notSubmitted, submitEdit } from "./editor-submit.js";
import type {
  EditAttempt,
  EditorOfflineQueueLike,
  EditorOperation,
  EditorSaveResult,
  EditorSourceLike,
  SubmittedEdit,
} from "./editor-submit.js";
import { UnansweredEdits } from "./editor-unanswered.js";
import * as ed from "./editor-vertex.js";
import type { EditorFieldSchema, EditorMode } from "./editor-vertex.js";
import { emptyHtml, metaHtml, panelHtml } from "./format.js";
import { PartListeners, paintHtml } from "./paint.js";
import type { ExplorationSnapshot } from "./types.js";

export { VertexEditSession, snapCoordinate } from "./editor-vertex.js";
export type {
  Coord2D,
  EditableGeometry,
  EditorFieldOption,
  EditorFieldSchema,
  EditorFieldType,
  SnapResult,
  SnapTarget,
  VertexEditOptions,
  VertexPosition,
  VertexTarget,
} from "./editor-vertex.js";

export { detectFieldConflicts } from "./editor-submit.js";
export type {
  EditConflictCheck,
  EditorFieldConflict,
  EditorOfflineQueueLike,
  EditorOperation,
  EditorOutcome,
  EditorSaveResult,
  EditorSourceLike,
} from "./editor-submit.js";
export type { EditResult, FeatureEdits } from "@honua/sdk";
export type { EditItemResult, EditOptions, OfflineEditQueue, QueuedEditBatch } from "@honua/sdk/offline";
export type { QueryFeature } from "@honua/sdk/query";
export type { ExplorationContext, RasterBandStats, WidgetAggregationProvider } from "./context.js";
const EditorBaseEl: typeof HTMLElement =
  typeof HTMLElement !== "undefined" ? HTMLElement : (class {} as unknown as typeof HTMLElement);
type SentEdit = SentValues & { readonly draft: EditorDraft };
let nextEditorSeq = 0;

export class HonuaEditorElement extends EditorBaseEl {
  static readonly observedAttributes = ["label", "read-only", "source", "for", "exploration", "isolated"] as const;

  readonly #actorId: string;
  #cx: ExplorationContext | null = null;
  #manualCtx = false;
  #ctxClean: (() => void) | null = null;
  #unsub: HonuaSubscription | null = null;
  #schema: readonly EditorFieldSchema[] | null = null;
  #source: EditorSourceLike | null = null;
  #offlineQueue: EditorOfflineQueueLike | null = null;
  /** Replaced whenever the editor moves to another feature or starts over. */
  #draft = new EditorDraft();
  readonly #unanswered = new UnansweredEdits();
  #errors: Record<string, string> = {};
  #saving = false;
  #saveError: string | null = null;

  constructor() {
    super();
    this.#actorId = this.id || `editor-${++nextEditorSeq}`;
    this.#listen();
  }
  get context(): ExplorationContext | null {
    return this.#cx;
  }
  set context(ctx: ExplorationContext | null) {
    this.#manualCtx = ctx !== null;
    this.#bindContext(ctx);
  }
  get schema(): readonly EditorFieldSchema[] | null {
    return this.#schema;
  }
  set schema(value: readonly EditorFieldSchema[] | null) {
    this.#schema = value ? [...value] : null;
    this.#redraw();
  }
  get source(): EditorSourceLike | null {
    return this.#source;
  }
  set source(value: EditorSourceLike | null) {
    this.#source = value;
  }
  get offlineQueue(): EditorOfflineQueueLike | null {
    return this.#offlineQueue;
  }
  set offlineQueue(value: EditorOfflineQueueLike | null) {
    this.#offlineQueue = value;
  }
  get draftProperties(): Readonly<Record<string, unknown>> {
    return ed.safeProps(this.#draft.values);
  }
  get isCreating(): boolean {
    return this.#draft.isCreating;
  }
  get isDirty(): boolean {
    return this.#draft.isDirty;
  }
  get canUndo(): boolean {
    return this.#draft.canUndo;
  }
  get canRedo(): boolean {
    return this.#draft.canRedo;
  }
  get validationErrors(): Readonly<Record<string, string>> {
    return { ...this.#errors };
  }

  connectedCallback(): void {
    if (!this.#manualCtx) {
      this.#ctxClean?.();
      this.#ctxClean = requestExplorationContext(this, (ctx) => this.#bindContext(ctx));
    } else if (this.#cx) this.#bindContext(this.#cx);
    if (this.#cx) this.#render(this.#cx.getSnapshot());
  }
  disconnectedCallback(): void {
    this.#unsub?.();
    this.#ctxClean?.();
    this.#unsub = this.#ctxClean = null;
  }
  attributeChangedCallback(_name: string, oldVal: string | null, newVal: string | null): void {
    if (oldVal !== newVal) this.#redraw();
  }

  #bindContext(ctx: ExplorationContext | null): void {
    this.#unsub?.();
    this.#unsub = null;
    if (ctx !== this.#cx) this.#unanswered.clear();
    this.#cx = ctx;
    if (!ctx || !this.isConnected) return;
    this.#unsub = ctx.subscribe((snap) => this.#render(snap), { actorId: this.#actorId });
    this.#render(ctx.getSnapshot());
  }
  #emit(name: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, detail }));
  }
  #redraw(): void {
    if (this.isConnected && this.#cx) this.#render(this.#cx.getSnapshot());
  }
  #edit(draft: EditorDraft): void {
    this.#draft = draft;
    this.#unanswered.drop();
    this.#errors = {};
    this.#saveError = null;
  }
  #activeSchema(snapshot: ExplorationSnapshot): readonly EditorFieldSchema[] {
    return this.#schema ?? ed.inferEditorSchema(snapshot.fields, this.#draft.values);
  }
  #syncSelection(snapshot: ExplorationSnapshot): void {
    if (this.#draft.isCreating) return;
    const feat = snapshot.selectedFeature;
    const id = feat ? getFeatureId(feat) : null;
    const props = feat?.properties ?? {};
    const isIdle = !this.isDirty && !this.#saving && !this.#unanswered.current;
    const isStale = isIdle && !ed.propsEqual(props, this.#draft.base);
    if (id === this.#draft.featureId && !isStale) return;
    this.#unanswered.park(this.#unanswered.current);
    this.#edit(new EditorDraft(props, id));
    this.#draft = this.#unanswered.resume(id) ?? this.#draft;
  }

  startCreate(geometry: Geometry, defaults: Readonly<Record<string, unknown>> = {}): void {
    this.#unanswered.park(this.#unanswered.current);
    this.#edit(new EditorDraft(defaults, null, geometry));
    this.#redraw();
  }
  cancelCreate(): void {
    if (!this.isCreating) return;
    this.#edit(new EditorDraft());
    this.#redraw();
  }
  /** Replace the shape. Without this call a save leaves the stored shape alone. */
  setGeometry(geometry: Geometry): void {
    const snapshot = this.#cx?.getSnapshot();
    if (snapshot) this.#syncSelection(snapshot);
    if (this.#draft.setGeometry(geometry)) this.#redraw();
  }
  setFieldValue(name: string, value: unknown): void {
    const snapshot = this.#cx?.getSnapshot();
    if (snapshot) this.#syncSelection(snapshot);
    if (!this.#draft.setField(name, value)) return;
    delete this.#errors[name];
    this.#saveError = null;
    this.#redraw();
  }
  #clearMessages(): void {
    this.#errors = {};
    this.#saveError = null;
    this.#redraw();
  }
  #step(delta: -1 | 1): void {
    this.#draft.step(delta);
    this.#clearMessages();
  }
  undo(): void {
    if (this.canUndo) this.#step(-1);
  }
  redo(): void {
    if (this.canRedo) this.#step(1);
  }
  reset(): void {
    if (this.#draft.isEmpty) return;
    this.#draft.reset();
    this.#clearMessages();
  }
  validate(): Readonly<Record<string, string>> {
    const snapshot = this.#cx?.getSnapshot();
    const fields = snapshot ? this.#activeSchema(snapshot) : (this.#schema ?? []);
    this.#errors = ed.validateEditorDraft(fields, this.#draft.values);
    return { ...this.#errors };
  }

  #resolveSource(snapshot: ExplorationSnapshot): EditorSourceLike | null {
    if (this.#source) return this.#source;
    const key = this.getAttribute("source") ?? snapshot.sourceId;
    const reg = key ? (getRegisteredHonuaSource(key) as Partial<EditorSourceLike> | null) : null;
    return reg && typeof reg.id === "string" && typeof reg.applyEdits === "function" ? (reg as EditorSourceLike) : null;
  }
  /** Apply a saved or queued edit to the context and describe how it ended. */
  #settle(attempt: EditAttempt, submitted: SubmittedEdit): EditorSaveResult {
    const { operation, featureId } = attempt;
    const { outcome, batch, result, conflicts, needsReconciliation } = submitted;
    const queued = batch !== undefined;
    const ok = outcome === "saved" || outcome === "queued";
    const local = ok || queued ? attempt.commit(result) : { featureId };
    const retry = needsReconciliation
      ? "Check the source for the record, then cancel this new feature."
      : "Repeat the action to retry the same edit.";
    const nextStep = queued ? "It is queued and will be sent again." : retry;
    const isUnknown = outcome === "unknown";
    const error = isUnknown ? `Edit outcome unknown. ${nextStep} (${submitted.error})` : submitted.error;
    return { ok, ...local, operation, outcome, queued, result, batch, conflicts, needsReconciliation, error };
  }

  #announce({ ok, error, ...detail }: EditorSaveResult): void {
    if (ok) this.#emit("honua-edit-saved", detail);
    else {
      const reason = detail.outcome === "unknown" ? "unknown" : detail.outcome === "conflict" ? "conflict" : "save";
      this.#emit("honua-edit-error", { ...detail, reason, error });
    }
  }

  /** Why the edit cannot be sent, or nothing when it can. */
  #obstacle(source: EditorSourceLike | null, { operation, featureId }: EditAttempt): string | undefined {
    if (!source) return "No connected source";
    return operation === "create" || isStoredId(featureId)
      ? undefined
      : "The source gives this record no id to change it by";
  }

  async #submit(snapshot: ExplorationSnapshot, attempt: EditAttempt): Promise<EditorSaveResult> {
    const source = this.#resolveSource(snapshot);
    const { current } = this.#unanswered;
    const isRetry = current?.attempt === attempt;
    const needsReconciliation = isRetry && current.needsReconciliation;
    const draft = this.#draft;
    this.#saving = true;
    this.#saveError = null;
    if (this.isConnected) this.#render(snapshot);
    try {
      const obstacle = this.#obstacle(source, attempt);
      const submitted: SubmittedEdit = obstacle
        ? { outcome: isRetry ? "unknown" : "failed", error: obstacle, needsReconciliation }
        : await submitEdit(attempt, { source: source!, queue: this.#offlineQueue, isRetry, needsReconciliation });
      const isCurrent = draft === this.#draft;
      const result = this.#settle(attempt, submitted);
      if (result.outcome === "unknown" && !result.queued) {
        const unanswered = { attempt, draft, needsReconciliation: submitted.needsReconciliation };
        if (isCurrent) this.#unanswered.hold(unanswered);
        else this.#unanswered.park(unanswered);
      } else if (isCurrent && isRetry) this.#unanswered.drop();
      if (isCurrent) this.#saveError = result.error ?? null;
      this.#announce(result);
      return result;
    } finally {
      this.#saving = false;
      this.#redraw();
    }
  }

  /** Show the saved feature, unless the user has moved to another one. */
  #showSaved(saved: QueryFeature & { readonly id: string | number }, sent: SentEdit): void {
    this.#cx?.upsertFeature(saved, { actorId: this.#actorId });
    if (sent.draft !== this.#draft) return;
    if (sent.draft.isCreating) this.#cx?.selectFeature(saved, { actorId: this.#actorId });
    const next = this.#draft.continueFrom({ id: String(saved.id), properties: saved.properties ?? {} }, sent);
    this.#edit(next);
  }

  #createAttempt(snapshot: ExplorationSnapshot): EditAttempt {
    const draft = this.#draft;
    const { values, geometry } = draft;
    const properties = ed.serializeDateFields(values, draft.base, this.#activeSchema(snapshot));
    const hasId = typeof values.id === "string" || typeof values.id === "number";
    const id = hasId ? (values.id as string | number) : createTemporaryId();
    const feature = { type: "Feature" as const, id, geometry, properties };
    return {
      operation: "create",
      featureId: String(id),
      edits: { adds: [feature] },
      ...identifyAttempt(),
      commit: (result) => {
        const saved = { ...feature, id: result?.adds[0]?.id ?? id };
        this.#showSaved(saved, { draft, values, geometry });
        return { feature: saved, featureId: String(saved.id) };
      },
    };
  }

  #updateAttempt(snapshot: ExplorationSnapshot, selected: QueryFeature): EditAttempt {
    const draft = this.#draft;
    const { base, values, geometry } = draft;
    const properties = ed.serializeDateFields(ed.changedProps(base, values), base, this.#activeSchema(snapshot));
    const featureId = getFeatureId(selected);
    const id = selected.id ?? featureId;
    return {
      operation: "update",
      featureId,
      edits: { updates: [{ type: "Feature", id, properties, ...(geometry && { geometry }) }] },
      conflictCheck: { id, base, values },
      ...identifyAttempt(),
      commit: () => {
        const latest = this.#cx?.getSnapshot().allFeatures.find((row) => getFeatureId(row) === featureId) ?? selected;
        const merged = ed.safeProps(latest.properties ?? {}, properties);
        const saved = { ...latest, id, geometry: geometry ?? latest.geometry, properties: merged };
        this.#showSaved(saved, { draft, values, geometry });
        return { feature: saved, featureId };
      },
    };
  }

  async save(): Promise<EditorSaveResult> {
    const snapshot = this.#cx?.getSnapshot();
    const operation: EditorOperation = this.isCreating ? "create" : "update";
    if (this.#saving) return notSubmitted("A save is already running", operation);
    const selected = snapshot?.selectedFeature;
    if (!snapshot || (!this.isCreating && !selected)) return notSubmitted("No selected feature");
    this.#syncSelection(snapshot);
    const unanswered = this.#unanswered.current?.attempt;
    if (unanswered && unanswered.operation !== "delete") return this.#submit(snapshot, unanswered);
    const featureId = this.#draft.featureId ?? "";
    if (!this.isDirty) return { ok: true, outcome: "unchanged", queued: false, operation, featureId };
    const errors = this.validate();
    if (Object.keys(errors).length > 0) {
      if (this.isConnected) this.#render(snapshot);
      this.#emit("honua-edit-error", { featureId, operation, reason: "validation", errors });
      return { ok: false, outcome: "failed", queued: false, operation, errors };
    }
    const attempt = this.isCreating ? this.#createAttempt(snapshot) : this.#updateAttempt(snapshot, selected!);
    return this.#submit(snapshot, attempt);
  }

  async deleteSelected(): Promise<EditorSaveResult> {
    if (this.#saving) return notSubmitted("A save is already running", "delete");
    const snapshot = this.#cx?.getSnapshot();
    const feature = snapshot?.selectedFeature;
    if (!snapshot || !feature) return notSubmitted("No selected feature", "delete");
    const id = feature.id ?? getFeatureId(feature);
    const featureId = String(id);
    const unanswered = this.#unanswered.current?.attempt;
    if (unanswered?.operation === "delete" && unanswered.featureId === featureId)
      return this.#submit(snapshot, unanswered);
    const draft = this.#draft;
    const commit = () => {
      if (draft === this.#draft) this.#edit(new EditorDraft());
      this.#cx?.deleteFeature(id, { actorId: this.#actorId });
      return { feature, featureId };
    };
    return this.#submit(snapshot, {
      operation: "delete",
      featureId,
      edits: { deletes: [id] },
      ...identifyAttempt(),
      commit,
    });
  }

  #listen(): void {
    const parts = new PartListeners(this);
    parts.on<HTMLInputElement | HTMLSelectElement>("[data-editor-field]", (el) => this.#readField(el), "change");
    for (const [action, fn] of [
      ["undo", () => this.undo()],
      ["redo", () => this.redo()],
      ["reset", () => this.reset()],
      ["cancel", () => this.cancelCreate()],
      ["delete", () => void this.deleteSelected()],
      ["save", () => void this.save()],
    ] as const)
      parts.on(`[data-editor-${action}]`, fn);
    parts.on(
      "[data-editor-form]",
      (_form, ev) => {
        ev.preventDefault();
        void this.save();
      },
      "submit",
    );
  }

  #readField(el: HTMLInputElement | HTMLSelectElement): void {
    const name = el.dataset.editorField;
    const snapshot = this.#cx?.getSnapshot();
    if (!name || !snapshot) return;
    const field = this.#activeSchema(snapshot).find((candidate) => candidate.name === name);
    this.setFieldValue(name, ed.parseFieldInput(el, field, this.#draft.base[name]));
  }

  #render(snapshot: ExplorationSnapshot): void {
    this.#syncSelection(snapshot);
    const { isCreating: creating, values } = this.#draft;
    const title = this.getAttribute("label") ?? (creating ? "New Feature" : "Edit Feature");
    if (!creating && !snapshot.selectedFeature) {
      paintHtml(this, panelHtml(escapeHtml(title), emptyHtml("Select a feature to edit."), "", "honua-chart-body"));
      return;
    }
    const mode: EditorMode =
      this.hasAttribute("read-only") && this.getAttribute("read-only") !== "false" ? "readonly" : "editable";
    const fields = this.#activeSchema(snapshot);
    const hasEdits = creating ? this.#draft.hasFieldEdits : this.isDirty;
    const settled = this.#unanswered.current ? "Outcome unknown" : creating || hasEdits ? "Unsaved changes" : "Saved";
    const status = this.#saving ? "Saving…" : settled;
    const body = ed.renderEditorFormHtml(fields, values, [
      this.#errors,
      mode,
      creating,
      hasEdits,
      this.canUndo,
      this.canRedo,
      this.#saving,
      this.#saveError,
      `${snapshot.sourceId} ${this.#draft.featureId}`,
    ]);
    const head = `<div class="honua-panel-actions">${metaHtml(status)}</div>`;
    paintHtml(this, panelHtml(escapeHtml(title), body, head, "honua-chart-body"));
  }
}

export function registerHonuaEditor(tagName = "honua-editor"): boolean {
  if (typeof customElements === "undefined" || customElements.get(tagName)) return false;
  customElements.define(tagName, HonuaEditorElement);
  return true;
}
