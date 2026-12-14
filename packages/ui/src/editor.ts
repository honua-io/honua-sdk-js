import { escapeHtml } from "@honua/sdk";
import type { EditResult, FeatureEdits, HonuaSource, SourceField } from "@honua/sdk";
import type { OfflineEditQueue, QueuedEditBatch } from "@honua/sdk/offline";
import type { Feature, Geometry, LineString, Point, Polygon } from "geojson";
import { getRegisteredHonuaSource } from "./context-protocol.js";
import { getFeatureId } from "./context.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./elements/base.js";
import { btnHtml, emptyHtml, formatLabel, metaHtml, panelHtml } from "./format.js";
import type { ExplorationSnapshot } from "./types.js";

export type Coord2D = readonly [number, number];
export type SnapTarget = Coord2D | Feature | Geometry;
export type EditableGeometry = Point | LineString | Polygon;

export interface SnapResult {
  readonly coordinate: [number, number];
  readonly snapped: boolean;
  readonly distanceDeg: number;
  readonly targetIndex?: number;
}

export interface VertexEditOptions {
  readonly snapTargets?: readonly SnapTarget[];
  readonly snapToleranceDeg?: number;
}

export type EditorFieldType = "string" | "number" | "boolean" | "select" | "date";

export interface EditorFieldOption {
  readonly value: string;
  readonly label?: string;
}

export interface EditorFieldSchema {
  readonly name: string;
  readonly label?: string;
  readonly type: EditorFieldType;
  readonly required?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly options?: readonly (string | EditorFieldOption)[];
  readonly placeholder?: string;
  readonly readOnly?: boolean;
}

export type EditorSourceLike = Pick<HonuaSource<Record<string, unknown>>, "id" | "applyEdits">;
export type EditorOfflineQueueLike = Pick<OfflineEditQueue, "enqueue">;
export type EditorOperation = "create" | "update" | "delete";

export interface EditorSaveResult {
  readonly ok: boolean;
  readonly queued: boolean;
  readonly operation?: EditorOperation;
  readonly feature?: Feature;
  readonly featureId?: string;
  readonly result?: EditResult;
  readonly batch?: QueuedEditBatch<Record<string, unknown>>;
  readonly errors?: Readonly<Record<string, string>>;
  readonly error?: string;
}

function collectCoords(geom: Geometry | null | undefined, out: [number, number][]): void {
  if (!geom) return;
  if (geom.type === "GeometryCollection") {
    for (const g of geom.geometries) collectCoords(g, out);
    return;
  }
  const walk = (x: unknown): void => {
    if (!Array.isArray(x)) return;
    if (typeof x[0] === "number" && typeof x[1] === "number") {
      if (Number.isFinite(x[0]) && Number.isFinite(x[1])) out.push([x[0], x[1]]);
    } else for (const c of x) walk(c);
  };
  walk(geom.coordinates);
}

/**
 * Snaps a `[lng, lat]` coordinate to the closest vertex in `targets` within `toleranceDeg`.
 */
export function snapCoordinate(coord: Coord2D, targets: readonly SnapTarget[], toleranceDeg: number): SnapResult {
  let bestDist = Number.POSITIVE_INFINITY;
  let bestCoord: [number, number] = [coord[0], coord[1]];
  let targetIndex: number | undefined;
  const tol = Math.max(0, toleranceDeg);

  for (let i = 0; i < targets.length; i += 1) {
    const t = targets[i];
    const pts: [number, number][] = [];
    if (Array.isArray(t)) {
      if (typeof t[0] === "number" && typeof t[1] === "number") pts.push([t[0], t[1]]);
    } else if (t && typeof t === "object" && "type" in t) {
      collectCoords(t.type === "Feature" ? t.geometry : (t as Geometry), pts);
    }
    for (const [tx, ty] of pts) {
      const d = Math.hypot(coord[0] - tx, coord[1] - ty);
      if (d <= tol && d < bestDist) {
        bestDist = d;
        bestCoord = [tx, ty];
        targetIndex = i;
      }
    }
  }

  return {
    coordinate: bestCoord,
    snapped: targetIndex !== undefined,
    distanceDeg: bestDist,
    ...(targetIndex !== undefined ? { targetIndex } : {}),
  };
}

function cloneGeom(g: EditableGeometry): EditableGeometry {
  if (g.type === "Point") return { type: "Point", coordinates: [...g.coordinates] };
  if (g.type === "LineString") return { type: "LineString", coordinates: g.coordinates.map((p) => [...p]) };
  return { type: "Polygon", coordinates: g.coordinates.map((ring) => ring.map((p) => [...p])) };
}

/**
 * Lightweight immutable vertex-edit session (`Point`, `LineString`, `Polygon`)
 * with optional vertex snapping and full undo/redo history.
 */
export class VertexEditSession {
  readonly #h: EditableGeometry[];
  readonly #st: readonly SnapTarget[];
  readonly #tol: number;
  #c = 0;

  constructor(geometry: EditableGeometry, options: VertexEditOptions = {}) {
    this.#h = [cloneGeom(geometry)];
    this.#st = options.snapTargets ?? [];
    this.#tol = options.snapToleranceDeg ?? 0;
  }

  get geometry(): EditableGeometry {
    return cloneGeom(this.#h[this.#c]);
  }

  get canUndo(): boolean {
    return this.#c > 0;
  }

  get canRedo(): boolean {
    return this.#c < this.#h.length - 1;
  }

  get isDirty(): boolean {
    return this.#c > 0;
  }

  get vertices(): readonly [number, number][] {
    const g = this.#h[this.#c];
    if (g.type === "Point") return [[g.coordinates[0], g.coordinates[1]]];
    const pts = g.type === "LineString" ? g.coordinates : (g.coordinates[0] ?? []).slice(0, -1);
    return pts.map((p) => [p[0], p[1]]);
  }

  #res(coord: Coord2D): [number, number] {
    return this.#st.length && this.#tol > 0
      ? snapCoordinate(coord, this.#st, this.#tol).coordinate
      : [coord[0], coord[1]];
  }

  #push(next: EditableGeometry): EditableGeometry {
    this.#h.splice(this.#c + 1);
    this.#h.push(next);
    this.#c = this.#h.length - 1;
    return cloneGeom(next);
  }

  moveVertex(index: number, coord: Coord2D, ringIndex = 0): EditableGeometry {
    const next = this.geometry;
    const pt = this.#res(coord);
    if (next.type === "Point") {
      if (index !== 0) return next;
      next.coordinates = pt;
    } else if (next.type === "LineString") {
      if (index < 0 || index >= next.coordinates.length) return next;
      next.coordinates[index] = pt;
    } else {
      const ring = next.coordinates[ringIndex];
      if (!ring || ring.length < 4 || index < 0 || index >= ring.length - 1) return next;
      ring[index] = pt;
      if (index === 0) ring[ring.length - 1] = [...pt];
    }
    return this.#push(next);
  }

  insertVertex(afterIndex: number, coord: Coord2D, ringIndex = 0): EditableGeometry {
    const next = this.geometry;
    const pt = this.#res(coord);
    if (next.type === "Point") return next;
    if (next.type === "LineString") {
      next.coordinates.splice(Math.max(0, Math.min(next.coordinates.length, afterIndex + 1)), 0, pt);
    } else {
      const ring = next.coordinates[ringIndex];
      if (!ring || ring.length < 4) return next;
      ring.splice(Math.max(0, Math.min(ring.length - 1, afterIndex + 1)), 0, pt);
      ring[ring.length - 1] = [...ring[0]];
    }
    return this.#push(next);
  }

  deleteVertex(index: number, ringIndex = 0): EditableGeometry {
    const next = this.geometry;
    if (next.type === "Point") return next;
    if (next.type === "LineString") {
      if (next.coordinates.length <= 2 || index < 0 || index >= next.coordinates.length) return next;
      next.coordinates.splice(index, 1);
    } else {
      const ring = next.coordinates[ringIndex];
      if (!ring || ring.length <= 4 || index < 0 || index >= ring.length - 1) return next;
      ring.splice(index, 1);
      ring[ring.length - 1] = [...ring[0]];
    }
    return this.#push(next);
  }

  undo(): EditableGeometry {
    if (this.#c > 0) this.#c -= 1;
    return this.geometry;
  }

  redo(): EditableGeometry {
    if (this.#c < this.#h.length - 1) this.#c += 1;
    return this.geometry;
  }

  reset(): EditableGeometry {
    this.#h.splice(1);
    this.#c = 0;
    return this.geometry;
  }
}

function inferSchema(fields: readonly SourceField[], props: Readonly<Record<string, unknown>>): EditorFieldSchema[] {
  if (fields.length) {
    return fields
      .filter((f) => f.type !== "geometry" && f.type !== "json")
      .map((f) => ({
        name: f.name,
        label: f.alias ?? formatLabel(f.name),
        type: f.type === "number" || f.type === "boolean" || f.type === "date" ? f.type : "string",
      }));
  }
  return Object.entries(props).map(([name, value]) => ({
    name,
    label: formatLabel(name),
    type: typeof value === "number" ? "number" : typeof value === "boolean" ? "boolean" : "string",
  }));
}

function propsEqual(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): boolean {
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[k] !== b[k]) return false;
  return true;
}

function normalizeOptions(options?: readonly (string | EditorFieldOption)[]): readonly EditorFieldOption[] {
  return (options ?? []).map((o) => (typeof o === "string" ? { value: o, label: o } : o));
}

function isEditorSourceLike(v: unknown): v is EditorSourceLike {
  return Boolean(
    v &&
      typeof v === "object" &&
      typeof (v as EditorSourceLike).id === "string" &&
      typeof (v as EditorSourceLike).applyEdits === "function",
  );
}

/**
 * `<honua-editor>` — Opt-in schema-driven attribute editor bound to `ExplorationContext.selectedFeature`
 * with validation, dirty tracking, undo/redo history, `source.applyEdits` persistence, and `OfflineEditQueue` fallback.
 */
export class HonuaEditorElement extends HonuaBaseElement {
  static readonly observedAttributes = ["label", "read-only", ...HONUA_COUPLING_ATTRIBUTES] as const;

  #sc: readonly EditorFieldSchema[] | null = null;
  #src: EditorSourceLike | null = null;
  #oq: EditorOfflineQueueLike | null = null;
  #fid: string | null = null;
  #dg: Geometry | null = null;
  #bp: Record<string, unknown> = {};
  #hi: Record<string, unknown>[] = [{}];
  #cur = 0;
  #err: Record<string, string> = {};
  #sv = false;
  #se: string | null = null;

  constructor() {
    super("editor");
  }

  get schema(): readonly EditorFieldSchema[] | null {
    return this.#sc;
  }

  set schema(value: readonly EditorFieldSchema[] | null) {
    this.#sc = value ? [...value] : null;
    this.#redraw();
  }

  get source(): EditorSourceLike | null {
    return this.#src;
  }

  set source(value: EditorSourceLike | null) {
    this.#src = value;
  }

  get offlineQueue(): EditorOfflineQueueLike | null {
    return this.#oq;
  }

  set offlineQueue(value: EditorOfflineQueueLike | null) {
    this.#oq = value;
  }

  get draftProperties(): Readonly<Record<string, unknown>> {
    return { ...this.#hi[this.#cur] };
  }

  get isCreating(): boolean {
    return this.#dg !== null;
  }

  get isDirty(): boolean {
    return this.#dg !== null || (this.#fid !== null && !propsEqual(this.#bp, this.#hi[this.#cur]));
  }

  get canUndo(): boolean {
    return this.#cur > 0;
  }

  get canRedo(): boolean {
    return this.#cur < this.#hi.length - 1;
  }

  get validationErrors(): Readonly<Record<string, string>> {
    return { ...this.#err };
  }

  #redraw(): void {
    if (this.isConnected && this.cx) this.render(this.cx.getSnapshot());
  }

  #init(props: Readonly<Record<string, unknown>>, id: string | null, geom: Geometry | null = null): void {
    this.#dg = geom;
    this.#fid = id;
    this.#bp = { ...props };
    this.#hi = [{ ...props }];
    this.#cur = 0;
    this.#err = {};
    this.#se = null;
  }

  #activeSchema(snapshot: ExplorationSnapshot): readonly EditorFieldSchema[] {
    return this.#sc ?? inferSchema(snapshot.fields, this.#hi[this.#cur]);
  }

  #syncSelection(snapshot: ExplorationSnapshot): void {
    if (this.#dg) return;
    const feat = snapshot.selectedFeature;
    const id = feat ? getFeatureId(feat) : null;
    if (id === this.#fid) return;
    this.#init((feat?.properties as Record<string, unknown> | null) ?? {}, id);
  }

  startCreate(geometry: Geometry, defaults: Readonly<Record<string, unknown>> = {}): void {
    this.#init(defaults, null, geometry);
    this.#redraw();
  }

  cancelCreate(): void {
    if (!this.#dg) return;
    this.#dg = null;
    this.#fid = null;
    this.#redraw();
  }

  setFieldValue(name: string, value: unknown): void {
    if (this.#fid === null && !this.#dg) return;
    const current = this.#hi[this.#cur];
    if (current[name] === value) return;
    this.#hi.splice(this.#cur + 1);
    this.#hi.push({ ...current, [name]: value });
    this.#cur = this.#hi.length - 1;
    delete this.#err[name];
    this.#se = null;
    this.#redraw();
  }

  #step(d: -1 | 1): void {
    this.#cur += d;
    this.#err = {};
    this.#se = null;
    this.#redraw();
  }

  undo(): void {
    if (this.canUndo) this.#step(-1);
  }

  redo(): void {
    if (this.canRedo) this.#step(1);
  }

  reset(): void {
    if (this.#fid === null && !this.#dg) return;
    this.#init(this.#bp, this.#fid, this.#dg);
    this.#redraw();
  }

  validate(): Readonly<Record<string, string>> {
    const snapshot = this.cx?.getSnapshot();
    const fields = snapshot ? this.#activeSchema(snapshot) : (this.#sc ?? []);
    const draft = this.#hi[this.#cur];
    const errs: Record<string, string> = {};

    for (const f of fields) {
      const label = f.label ?? formatLabel(f.name);
      const raw = draft[f.name];
      const empty = raw == null || (typeof raw === "string" && raw.trim() === "");
      const bad = (m: string) => {
        errs[f.name] = `${label} ${m}`;
      };

      if (f.required && empty) {
        bad("is required");
        continue;
      }
      if (empty) continue;

      if (f.type === "number") {
        const n = Number(raw);
        if (!Number.isFinite(n)) bad(`must be a valid ${f.type}`);
        else if (f.min !== undefined && n < f.min) bad(`must be >= ${f.min}`);
        else if (f.max !== undefined && n > f.max) bad(`must be <= ${f.max}`);
      } else if (f.type === "string") {
        const len = String(raw).length;
        if (f.min !== undefined && len < f.min) bad(`must be at least ${f.min} characters`);
        else if (f.max !== undefined && len > f.max) bad(`must be at most ${f.max} characters`);
      } else if (f.type === "date") {
        if (!Number.isFinite(Date.parse(String(raw)))) bad(`must be a valid ${f.type}`);
      } else if (f.type === "select" && f.options?.length) {
        if (!normalizeOptions(f.options).some((o) => o.value === String(raw))) bad("has an invalid selection");
      }
    }

    this.#err = errs;
    return { ...errs };
  }

  #resolveSource(snapshot: ExplorationSnapshot): EditorSourceLike | null {
    if (this.#src) return this.#src;
    const key = this.ga("source") ?? snapshot.sourceId;
    if (!key) return null;
    const reg = getRegisteredHonuaSource(key);
    return isEditorSourceLike(reg) ? reg : null;
  }

  async #submit(
    snapshot: ExplorationSnapshot,
    operation: EditorOperation,
    featureId: string,
    edits: FeatureEdits<Record<string, unknown>>,
    onCommit: (payload: {
      readonly queued: boolean;
      readonly result?: EditResult;
      readonly batch?: QueuedEditBatch<Record<string, unknown>>;
    }) => { readonly feature: Feature; readonly featureId: string },
  ): Promise<EditorSaveResult> {
    const src = this.#resolveSource(snapshot);
    const sourceId = src?.id ?? this.ga("source") ?? snapshot.sourceId ?? "default";
    const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    const finish = (payload: {
      readonly queued: boolean;
      readonly result?: EditResult;
      readonly batch?: QueuedEditBatch<Record<string, unknown>>;
    }): EditorSaveResult => {
      const committed = onCommit(payload);
      const detail = { operation, ...committed, ...payload };
      this.emit("honua-edit-saved", detail);
      return { ok: true, ...detail };
    };
    const enqueueOffline = (): EditorSaveResult | null =>
      this.#oq ? finish({ queued: true, batch: this.#oq.enqueue(sourceId, edits) }) : null;
    const fail = (error: string, result?: EditResult): EditorSaveResult => {
      this.#se = error;
      this.emit("honua-edit-error", { featureId, operation, reason: "save", error, result });
      return { ok: false, queued: false, operation, featureId, error, result };
    };

    this.#sv = true;
    this.#se = null;
    if (this.isConnected) this.render(snapshot);

    try {
      if (isOffline || !src) {
        return enqueueOffline() ?? fail(isOffline ? "Offline; no offlineQueue" : "No editable source");
      }
      try {
        const result = await src.applyEdits(edits);
        if (!result.committed) {
          const list = result[operation === "create" ? "adds" : operation === "delete" ? "deletes" : "updates"];
          return fail(list.find((u) => !u.success)?.error ?? "Edit not committed", result);
        }
        return finish({ queued: false, result });
      } catch (err) {
        return enqueueOffline() ?? fail(err instanceof Error ? err.message : String(err));
      }
    } finally {
      this.#sv = false;
      this.#redraw();
    }
  }

  async save(): Promise<EditorSaveResult> {
    const snapshot = this.cx?.getSnapshot();
    const creating = this.#dg !== null;
    const feat = creating ? null : (snapshot?.selectedFeature ?? null);
    if (!snapshot || (!creating && !feat)) {
      return { ok: false, queued: false, error: "No selected feature" };
    }
    if (!creating) this.#syncSelection(snapshot);
    const featureId = feat ? getFeatureId(feat) : "";
    const operation: EditorOperation = creating ? "create" : "update";
    const errors = this.validate();
    if (Object.keys(errors).length > 0) {
      if (this.isConnected) this.render(snapshot);
      this.emit("honua-edit-error", { featureId, operation, reason: "validation", errors });
      return { ok: false, queued: false, operation, errors };
    }

    const draft = { ...this.#hi[this.#cur] };
    const targetFeature: Feature<Geometry, Record<string, unknown>> = creating
      ? { type: "Feature", geometry: this.#dg!, properties: draft }
      : {
          ...feat!,
          id: feat!.id ?? featureId,
          properties: { ...((feat!.properties as Record<string, unknown> | null) ?? {}), ...draft },
        };
    const edits: FeatureEdits<Record<string, unknown>> = creating
      ? { adds: [targetFeature] }
      : { updates: [targetFeature] };

    return this.#submit(snapshot, operation, featureId, edits, (payload) => {
      const savedId = creating
        ? (payload.result?.adds?.[0]?.id ?? draft.id ?? `new-${Date.now()}`)
        : (feat!.id ?? featureId);
      const fid = String(savedId);
      const savedFeature: Feature<Geometry, Record<string, unknown>> = creating
        ? { ...targetFeature, id: typeof savedId === "number" ? savedId : fid }
        : targetFeature;
      this.#init(draft, fid);
      this.cx?.upsertFeature(savedFeature, this.ao);
      if (creating) this.cx?.selectFeature(savedFeature, this.ao);
      return { feature: savedFeature, featureId: fid };
    });
  }

  async deleteSelected(): Promise<EditorSaveResult> {
    const snapshot = this.cx?.getSnapshot();
    const feat = snapshot?.selectedFeature;
    if (!snapshot || !feat) {
      return { ok: false, queued: false, operation: "delete", error: "No selected feature" };
    }
    const rawId = feat.id ?? getFeatureId(feat);
    const featureId = String(rawId);
    return this.#submit(snapshot, "delete", featureId, { deletes: [rawId] }, () => {
      this.#init({}, null);
      this.cx?.deleteFeature(rawId, this.ao);
      return { feature: feat, featureId };
    });
  }

  #renderField(f: EditorFieldSchema, val: unknown, ro: boolean): string {
    const label = escapeHtml(f.label ?? formatLabel(f.name));
    const nameAttr = escapeHtml(f.name);
    const dis = ro || f.readOnly || this.#sv ? " disabled" : "";
    const attrs = `data-editor-field="${nameAttr}" aria-label="${label}"${f.required ? " required" : ""}${dis}`;
    const err = this.#err[f.name];
    const strVal = val == null ? "" : String(val);
    let control = "";

    if (f.type === "boolean") {
      control = `<label class="honua-editor-check"><input type="checkbox" data-editor-field="${nameAttr}"${val ? " checked" : ""}${dis}/><span>${label}</span></label>`;
    } else if (f.type === "select") {
      control = `<select class="honua-select" ${attrs}><option value="">—</option>${normalizeOptions(f.options)
        .map(
          (o) =>
            `<option value="${escapeHtml(o.value)}"${o.value === strVal ? " selected" : ""}>${escapeHtml(o.label ?? o.value)}</option>`,
        )
        .join("")}</select>`;
    } else {
      const inputType = f.type === "number" || f.type === "date" ? f.type : "text";
      const bounds =
        f.type === "number"
          ? `${f.min !== undefined ? ` min="${f.min}"` : ""}${f.max !== undefined ? ` max="${f.max}"` : ""}${f.step !== undefined ? ` step="${f.step}"` : ""}`
          : "";
      const ph = f.placeholder ? ` placeholder="${escapeHtml(f.placeholder)}"` : "";
      control = `<input type="${inputType}" class="honua-input" ${attrs} value="${escapeHtml(strVal)}"${bounds}${ph}/>`;
    }

    return `<div class="honua-editor-field${err ? " has-error" : ""}">${f.type === "boolean" ? control : `<label class="honua-editor-label">${label}${f.required ? " *" : ""}</label>${control}`}${err ? `<div class="honua-error" data-editor-error="${nameAttr}">${escapeHtml(err)}</div>` : ""}</div>`;
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    this.#syncSelection(snapshot);
    const creating = this.#dg !== null;
    const title = this.ga("label") ?? (creating ? "New Feature" : "Edit Feature");
    if (!creating && !snapshot.selectedFeature) {
      this.innerHTML = panelHtml(escapeHtml(title), emptyHtml("Select a feature to edit."), "", "honua-chart-body");
      return;
    }

    const ro = this.hasAttribute("read-only") && this.ga("read-only") !== "false";
    const fields = this.#activeSchema(snapshot);
    const draft = this.#hi[this.#cur];
    const hasEdits = !propsEqual(this.#bp, draft);
    const status = this.#sv ? "Saving…" : creating || hasEdits ? "Unsaved changes" : "Saved";
    const errBanner = this.#se ? `<div class="honua-error" data-editor-save-error>${escapeHtml(this.#se)}</div>` : "";
    const actions = `<div class="honua-panel-actions">${metaHtml(status)}</div>`;
    const sm = "honua-btn-sm";
    const gh = `honua-btn-ghost ${sm}`;
    const d = (ok: boolean) => (ok && !this.#sv ? "" : " disabled");
    const extraBtn = creating
      ? btnHtml(gh, `data-editor-cancel${d(true)}`, "Cancel")
      : ro
        ? ""
        : btnHtml(gh, `data-editor-delete${d(true)}`, "Delete");
    const body = `${errBanner}<form class="honua-editor-form" data-editor-form novalidate>${fields
      .map((f) => this.#renderField(f, draft[f.name], ro))
      .join(
        "",
      )}<div class="honua-editor-actions" style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">${btnHtml(sm, `data-editor-undo${d(this.canUndo)}`, "Undo")}${btnHtml(sm, `data-editor-redo${d(this.canRedo)}`, "Redo")}${btnHtml(gh, `data-editor-reset${d(hasEdits)}`, "Reset")}${extraBtn}${btnHtml(`honua-btn-primary ${sm}`, `data-editor-save${d(!ro)}`, this.#sv ? "Saving…" : "Save")}</div></form>`;

    this.innerHTML = panelHtml(escapeHtml(title), body, actions, "honua-chart-body");

    const fieldMap = new Map(fields.map((f) => [f.name, f]));
    this.on<HTMLInputElement | HTMLSelectElement>(
      "[data-editor-field]",
      (el) => {
        const name = el.dataset.editorField;
        if (!name) return;
        const t = fieldMap.get(name)?.type;
        this.setFieldValue(
          name,
          t === "boolean"
            ? (el as HTMLInputElement).checked
            : t === "number"
              ? el.value === ""
                ? null
                : Number(el.value)
              : el.value,
        );
      },
      "change",
    );
    this.on("[data-editor-undo]", () => this.undo());
    this.on("[data-editor-redo]", () => this.redo());
    this.on("[data-editor-reset]", () => this.reset());
    this.on("[data-editor-cancel]", () => this.cancelCreate());
    this.on("[data-editor-delete]", () => void this.deleteSelected());
    this.on("[data-editor-save]", () => void this.save());
    this.querySelector<HTMLFormElement>("[data-editor-form]")?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      void this.save();
    });
  }
}

/**
 * Idempotently registers the `<honua-editor>` custom element.
 * Opt-in only — never bundled into `@honua/ui` root.
 */
export function registerHonuaEditor(tagName = "honua-editor"): boolean {
  if (typeof customElements === "undefined" || customElements.get(tagName)) return false;
  customElements.define(tagName, HonuaEditorElement);
  return true;
}
