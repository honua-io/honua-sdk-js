import { escapeHtml, isHonuaError } from "@honua/sdk";
import type { EditResult, FeatureEdits, HonuaSource, HonuaSubscription } from "@honua/sdk";
import type { OfflineEditQueue, QueuedEditBatch } from "@honua/sdk/offline";
import type { QueryFeature } from "@honua/sdk/query";
import type { Geometry } from "geojson";
import { getRegisteredHonuaSource, requestExplorationContext } from "./context-protocol.js";
import { type ExplorationContext, getFeatureId } from "./context.js";
import * as ed from "./editor-vertex.js";
import type { EditorFieldSchema, EditorMode } from "./editor-vertex.js";
import { emptyHtml, metaHtml, panelHtml } from "./format.js";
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
} from "./editor-vertex.js";

export type EditorOperation = "create" | "update" | "delete";
export type EditorSourceLike = Pick<HonuaSource<Record<string, unknown>>, "id" | "applyEdits">;
export type EditorOfflineQueueLike = Pick<OfflineEditQueue, "enqueue">;
export interface EditorSaveResult {
  readonly ok: boolean;
  readonly queued: boolean;
  readonly operation?: EditorOperation;
  readonly feature?: QueryFeature;
  readonly featureId?: string;
  readonly result?: EditResult;
  readonly batch?: QueuedEditBatch<Record<string, unknown>>;
  readonly errors?: Readonly<Record<string, string>>;
  readonly error?: string;
}

type CommitPayload = {
  readonly queued: boolean;
  readonly result?: EditResult;
  readonly batch?: QueuedEditBatch<Record<string, unknown>>;
};
type SubmitTuple = readonly [
  ExplorationSnapshot,
  EditorOperation,
  string,
  FeatureEdits<Record<string, unknown>>,
  (payload: CommitPayload) => { readonly feature: QueryFeature; readonly featureId: string },
];

const EditorBaseEl: typeof HTMLElement =
  typeof HTMLElement !== "undefined" ? HTMLElement : (class {} as unknown as typeof HTMLElement);
const OFFLINE_ERROR_RE = /offline|network|failed to fetch|econnrefused/i;
let nextEditorSeq = 0;

function isRetryableOfflineError(err: unknown): boolean {
  if (isHonuaError(err)) return err.retryable || err.kind === "network" || err.kind === "timeout";
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (err instanceof TypeError) return true;
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return OFFLINE_ERROR_RE.test(message);
}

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
  #featureId: string | null = null;
  #draftGeometry: Geometry | null = null;
  #baseProps: Record<string, unknown> = {};
  #history: Record<string, unknown>[] = [{}];
  #cursor = 0;
  #errors: Record<string, string> = {};
  #saving = false;
  #saveError: string | null = null;
  #offlineSeq = 0;

  constructor() {
    super();
    this.#actorId = this.id || `editor-${++nextEditorSeq}`;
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
    return ed.safeProps(this.#history[this.#cursor]);
  }
  get isCreating(): boolean {
    return this.#draftGeometry !== null;
  }
  get isDirty(): boolean {
    return (
      this.#draftGeometry !== null ||
      (this.#featureId !== null && !ed.propsEqual(this.#baseProps, this.#history[this.#cursor]))
    );
  }
  get canUndo(): boolean {
    return this.#cursor > 0;
  }
  get canRedo(): boolean {
    return this.#cursor < this.#history.length - 1;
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
  #init(props: Readonly<Record<string, unknown>>, id: string | null, geom: Geometry | null = null): void {
    this.#draftGeometry = geom;
    this.#featureId = id;
    this.#baseProps = ed.safeProps(props);
    this.#history = [ed.safeProps(props)];
    this.#cursor = 0;
    this.#errors = {};
    this.#saveError = null;
  }
  #activeSchema(snapshot: ExplorationSnapshot): readonly EditorFieldSchema[] {
    return this.#schema ?? ed.inferEditorSchema(snapshot.fields, this.#history[this.#cursor]);
  }
  #syncSelection(snapshot: ExplorationSnapshot): void {
    if (this.#draftGeometry) return;
    const feat = snapshot.selectedFeature;
    const id = feat ? getFeatureId(feat) : null;
    if (id !== this.#featureId) this.#init((feat?.properties as Record<string, unknown> | null) ?? {}, id);
  }

  startCreate(geometry: Geometry, defaults: Readonly<Record<string, unknown>> = {}): void {
    this.#init(defaults, null, geometry);
    this.#redraw();
  }
  cancelCreate(): void {
    if (!this.#draftGeometry) return;
    this.#draftGeometry = this.#featureId = null;
    this.#redraw();
  }
  setFieldValue(name: string, value: unknown): void {
    if (this.#featureId === null && !this.#draftGeometry) return;
    const next = ed.setSafeEntry(this.#history[this.#cursor], name, value);
    if (!next) return;
    this.#history.splice(this.#cursor + 1);
    this.#history.push(next);
    this.#cursor = this.#history.length - 1;
    delete this.#errors[name];
    this.#saveError = null;
    this.#redraw();
  }
  #step(delta: -1 | 1): void {
    this.#cursor += delta;
    this.#errors = {};
    this.#saveError = null;
    this.#redraw();
  }
  undo(): void {
    if (this.canUndo) this.#step(-1);
  }
  redo(): void {
    if (this.canRedo) this.#step(1);
  }
  reset(): void {
    if (this.#featureId === null && !this.#draftGeometry) return;
    this.#init(this.#baseProps, this.#featureId, this.#draftGeometry);
    this.#redraw();
  }
  validate(): Readonly<Record<string, string>> {
    const snapshot = this.#cx?.getSnapshot();
    const fields = snapshot ? this.#activeSchema(snapshot) : (this.#schema ?? []);
    this.#errors = ed.validateEditorDraft(fields, this.#history[this.#cursor]);
    return { ...this.#errors };
  }

  #resolveSource(snapshot: ExplorationSnapshot): EditorSourceLike | null {
    if (this.#source) return this.#source;
    const key = this.getAttribute("source") ?? snapshot.sourceId;
    const reg = key ? (getRegisteredHonuaSource(key) as Partial<EditorSourceLike> | null) : null;
    return reg && typeof reg.id === "string" && typeof reg.applyEdits === "function" ? (reg as EditorSourceLike) : null;
  }
  #finishEdit(req: SubmitTuple, payload: CommitPayload): EditorSaveResult {
    const detail = { operation: req[1], ...req[4](payload), ...payload };
    this.#emit("honua-edit-saved", detail);
    return { ok: true, ...detail };
  }
  #failEdit(req: SubmitTuple, error: string, result?: EditResult): EditorSaveResult {
    this.#saveError = error;
    const [, operation, featureId] = req;
    this.#emit("honua-edit-error", { featureId, operation, reason: "save", error, result });
    return { ok: false, queued: false, operation, featureId, error, result };
  }

  async #submit(req: SubmitTuple): Promise<EditorSaveResult> {
    const [snapshot, operation, , edits] = req;
    const src = this.#resolveSource(snapshot);
    const sourceId = src?.id ?? this.getAttribute("source") ?? snapshot.sourceId ?? "default";
    const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    const enqueue = () =>
      this.#offlineQueue
        ? this.#finishEdit(req, { queued: true, batch: this.#offlineQueue.enqueue(sourceId, edits) })
        : null;
    this.#saving = true;
    this.#saveError = null;
    if (this.isConnected) this.#render(snapshot);
    try {
      if (isOffline || !src)
        return enqueue() ?? this.#failEdit(req, isOffline ? "Offline; no offlineQueue" : "No editable source");
      try {
        const result = await src.applyEdits(edits);
        if (!result.committed) {
          const list = result[operation === "create" ? "adds" : operation === "delete" ? "deletes" : "updates"];
          return this.#failEdit(req, list.find((u) => !u.success)?.error ?? "Edit not committed", result);
        }
        return this.#finishEdit(req, { queued: false, result });
      } catch (err) {
        const queued = isRetryableOfflineError(err) ? enqueue() : null;
        return queued ?? this.#failEdit(req, err instanceof Error ? err.message : String(err));
      }
    } finally {
      this.#saving = false;
      this.#redraw();
    }
  }

  #buildSaveTarget(snapshot: ExplorationSnapshot, feat: QueryFeature | null) {
    const draft = ed.serializeDateFields(this.#history[this.#cursor], this.#baseProps, this.#activeSchema(snapshot));
    if (this.#draftGeometry) {
      const id =
        typeof draft.id === "string" || typeof draft.id === "number"
          ? draft.id
          : `offline-${Date.now()}-${++this.#offlineSeq}`;
      const feature = { type: "Feature" as const, id, geometry: this.#draftGeometry, properties: draft };
      return [feature, draft, String(id)] as const;
    }
    const id = feat!.id ?? getFeatureId(feat);
    const props = ed.safeProps((feat!.properties as Record<string, unknown> | null) ?? {}, draft);
    return [{ ...feat!, id, properties: props }, draft, String(id)] as const;
  }

  async save(): Promise<EditorSaveResult> {
    const snapshot = this.#cx?.getSnapshot();
    const creating = this.#draftGeometry !== null;
    const feat = creating ? null : (snapshot?.selectedFeature ?? null);
    if (!snapshot || (!creating && !feat)) return { ok: false, queued: false, error: "No selected feature" };
    if (!creating) this.#syncSelection(snapshot);
    const operation: EditorOperation = creating ? "create" : "update";
    const errors = this.validate();
    if (Object.keys(errors).length > 0) {
      if (this.isConnected) this.#render(snapshot);
      const featureId = feat ? getFeatureId(feat) : "";
      this.#emit("honua-edit-error", { featureId, operation, reason: "validation", errors });
      return { ok: false, queued: false, operation, errors };
    }
    const [target, draft, fid0] = this.#buildSaveTarget(snapshot, feat);
    const edits: FeatureEdits<Record<string, unknown>> = creating ? { adds: [target] } : { updates: [target] };
    const commit = (payload: CommitPayload) => {
      const savedId = creating ? (payload.result?.adds?.[0]?.id ?? target.id!) : (feat!.id ?? fid0);
      const fid = String(savedId);
      const saved = creating ? { ...target, id: typeof savedId === "number" ? savedId : fid } : target;
      this.#init(draft, fid);
      this.#cx?.upsertFeature(saved, { actorId: this.#actorId });
      if (creating) this.#cx?.selectFeature(saved, { actorId: this.#actorId });
      return { feature: saved, featureId: fid };
    };
    return this.#submit([snapshot, operation, fid0, edits, commit]);
  }

  async deleteSelected(): Promise<EditorSaveResult> {
    const snapshot = this.#cx?.getSnapshot();
    const feat = snapshot?.selectedFeature;
    if (!snapshot || !feat) return { ok: false, queued: false, operation: "delete", error: "No selected feature" };
    const rawId = feat.id ?? getFeatureId(feat);
    const featureId = String(rawId);
    const commit = () => {
      this.#init({}, null);
      this.#cx?.deleteFeature(rawId, { actorId: this.#actorId });
      return { feature: feat, featureId };
    };
    return this.#submit([snapshot, "delete", featureId, { deletes: [rawId] }, commit]);
  }

  #bindEvents(fields: readonly EditorFieldSchema[]): void {
    const fMap = new Map(fields.map((f) => [f.name, f.type]));
    const bind = <T extends Element>(sel: string, fn: (el: T) => void, ev = "click") =>
      this.querySelectorAll<T>(sel).forEach((el) => el.addEventListener(ev, () => fn(el)));
    bind<HTMLInputElement | HTMLSelectElement>(
      "[data-editor-field]",
      (el) => {
        const name = el.dataset.editorField;
        if (name) this.setFieldValue(name, ed.parseFieldInput(el, fMap.get(name), this.#baseProps[name]));
      },
      "change",
    );
    for (const [action, fn] of [
      ["undo", () => this.undo()],
      ["redo", () => this.redo()],
      ["reset", () => this.reset()],
      ["cancel", () => this.cancelCreate()],
      ["delete", () => void this.deleteSelected()],
      ["save", () => void this.save()],
    ] as const)
      bind(`[data-editor-${action}]`, fn);
    this.querySelector<HTMLFormElement>("[data-editor-form]")?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      void this.save();
    });
  }

  #render(snapshot: ExplorationSnapshot): void {
    this.#syncSelection(snapshot);
    const creating = this.#draftGeometry !== null;
    const title = this.getAttribute("label") ?? (creating ? "New Feature" : "Edit Feature");
    if (!creating && !snapshot.selectedFeature) {
      this.innerHTML = panelHtml(escapeHtml(title), emptyHtml("Select a feature to edit."), "", "honua-chart-body");
      return;
    }
    const mode: EditorMode =
      this.hasAttribute("read-only") && this.getAttribute("read-only") !== "false" ? "readonly" : "editable";
    const fields = this.#activeSchema(snapshot);
    const draft = this.#history[this.#cursor];
    const hasEdits = !ed.propsEqual(this.#baseProps, draft);
    const status = this.#saving ? "Saving…" : creating || hasEdits ? "Unsaved changes" : "Saved";
    const body = ed.renderEditorFormHtml(fields, draft, [
      this.#errors,
      mode,
      creating,
      hasEdits,
      this.canUndo,
      this.canRedo,
      this.#saving,
      this.#saveError,
    ]);
    const head = `<div class="honua-panel-actions">${metaHtml(status)}</div>`;
    this.innerHTML = panelHtml(escapeHtml(title), body, head, "honua-chart-body");
    this.#bindEvents(fields);
  }
}

export function registerHonuaEditor(tagName = "honua-editor"): boolean {
  if (typeof customElements === "undefined" || customElements.get(tagName)) return false;
  customElements.define(tagName, HonuaEditorElement);
  return true;
}
