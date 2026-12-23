import { escapeHtml } from "@honua/sdk";
import type { SourceField } from "@honua/sdk";
import type { QueryFeature } from "@honua/sdk/query";
import type { Geometry, LineString, Point, Polygon } from "geojson";
import { btnHtml, formatLabel } from "./format.js";

export type Coord2D = readonly [number, number];
export type SnapTarget = Coord2D | QueryFeature | Geometry;
export type EditableGeometry = Point | LineString | Polygon;
export type EditorFieldType = "string" | "number" | "boolean" | "select" | "date";
export type EditorMode = "editable" | "readonly";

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

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isSafeKey = (k: string): boolean => k.length > 0 && !UNSAFE_KEYS.has(k);
const defineSafe = <T>(target: Record<string, T>, key: string, value: T): void => {
  if (isSafeKey(key))
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
};

export function safeProps(
  source: Readonly<Record<string, unknown>>,
  patch?: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const obj of patch ? [source, patch] : [source]) for (const [k, v] of Object.entries(obj)) defineSafe(out, k, v);
  return out;
}

export function setSafeEntry(
  source: Readonly<Record<string, unknown>>,
  key: string,
  value: unknown,
): Record<string, unknown> | null {
  if (!isSafeKey(key) || source[key] === value) return null;
  const next = safeProps(source);
  defineSafe(next, key, value);
  return next;
}

export const propsEqual = (a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): boolean => {
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (a[k] !== b[k]) return false;
  return true;
};

export function changedProps(
  from: Readonly<Record<string, unknown>>,
  to: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return safeProps(Object.fromEntries(Object.entries(to).filter(([key, value]) => from[key] !== value)));
}

const parseDateMs = (r: unknown): number =>
  typeof r === "number"
    ? Number.isFinite(r)
      ? r
      : Number.NaN
    : Date.parse(r instanceof Date ? r.toISOString() : String(r ?? "").trim());

const toDateInput = (r: unknown): string => {
  if (r == null || r === "") return "";
  const ms = parseDateMs(r);
  return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : String(r);
};

function fromDateInput(val: string, orig: unknown): unknown {
  const s = val.trim();
  if (!s) return typeof orig === "number" ? null : "";
  if (orig != null && toDateInput(orig) === s) return orig;
  const ms = parseDateMs(s);
  if (!Number.isFinite(ms)) return val;
  if (typeof orig === "number") return ms;
  return ISO_DATE.test(s) && typeof orig === "string" && orig.includes("T") ? s + orig.slice(orig.indexOf("T")) : s;
}

const normOpts = (opts?: readonly (string | EditorFieldOption)[]): readonly EditorFieldOption[] =>
  (opts ?? []).map((o) => (typeof o === "string" ? { value: o, label: o } : o));

export function inferEditorSchema(
  fields: readonly SourceField[],
  props: Readonly<Record<string, unknown>>,
): EditorFieldSchema[] {
  return fields.length
    ? fields
        .filter((f) => f.type !== "geometry" && f.type !== "json")
        .map((f) => ({
          name: f.name,
          label: f.alias ?? formatLabel(f.name),
          type: f.type === "number" || f.type === "boolean" || f.type === "date" ? f.type : "string",
        }))
    : Object.entries(props).map(([name, v]) => ({
        name,
        label: formatLabel(name),
        type: typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : "string",
      }));
}

function checkField(f: EditorFieldSchema, raw: unknown): string | null {
  const lbl = f.label ?? formatLabel(f.name);
  const bad = (m: string) => `${lbl} ${m}`;
  const empty = raw == null || (typeof raw === "string" && raw.trim() === "");
  if (f.required && empty) return bad("is required");
  if (empty) return null;
  if (f.type === "number") {
    const n = Number(raw);
    if (!Number.isFinite(n)) return bad("must be a valid number");
    if (f.min !== undefined && n < f.min) return bad(`must be >= ${f.min}`);
    if (f.max !== undefined && n > f.max) return bad(`must be <= ${f.max}`);
  } else if (f.type === "string") {
    const len = String(raw).length;
    if (f.min !== undefined && len < f.min) return bad(`must be at least ${f.min} characters`);
    if (f.max !== undefined && len > f.max) return bad(`must be at most ${f.max} characters`);
  } else if (f.type === "date") {
    if (!Number.isFinite(parseDateMs(raw))) return bad("must be a valid date");
  } else if (f.type === "select" && f.options?.length && !normOpts(f.options).some((o) => o.value === String(raw))) {
    return bad("has an invalid selection");
  }
  return null;
}

export function validateEditorDraft(
  fields: readonly EditorFieldSchema[],
  draft: Readonly<Record<string, unknown>>,
): Record<string, string> {
  const errs: Record<string, string> = {};
  for (const f of fields) {
    const msg = checkField(f, draft[f.name]);
    if (msg) defineSafe(errs, f.name, msg);
  }
  return errs;
}

export function serializeDateFields(
  draft: Readonly<Record<string, unknown>>,
  baseProps: Readonly<Record<string, unknown>>,
  fields: readonly EditorFieldSchema[],
): Record<string, unknown> {
  const out = safeProps(draft);
  for (const f of fields) {
    if (f.type === "date" && typeof out[f.name] === "string") {
      defineSafe(out, f.name, fromDateInput(out[f.name] as string, baseProps[f.name]));
    }
  }
  return out;
}

export function parseFieldInput(
  el: HTMLInputElement | HTMLSelectElement,
  fieldType: EditorFieldType | undefined,
  baseVal: unknown,
): unknown {
  if (fieldType === "boolean") return (el as HTMLInputElement).checked;
  if (fieldType === "number") return el.value === "" ? null : Number(el.value);
  return fieldType === "date" ? fromDateInput(el.value, baseVal) : el.value;
}

function renderFieldHtml(f: EditorFieldSchema, val: unknown, meta: readonly [EditorMode, boolean, string?]): string {
  const [mode, saving, err] = meta;
  const lbl = escapeHtml(f.label ?? formatLabel(f.name));
  const nm = escapeHtml(f.name);
  const dis = mode === "readonly" || f.readOnly || saving ? " disabled" : "";
  const attrs = `data-editor-field="${nm}" aria-label="${lbl}"${f.required ? " required" : ""}${dis}`;
  const sv = f.type === "date" ? toDateInput(val) : val == null ? "" : String(val);
  let ctrl = "";
  if (f.type === "boolean") {
    ctrl = `<label class="honua-editor-check"><input type="checkbox" data-editor-field="${nm}"${val ? " checked" : ""}${dis}/><span>${lbl}</span></label>`;
  } else if (f.type === "select") {
    ctrl = `<select class="honua-select" ${attrs}><option value="" selected>—</option>${normOpts(f.options)
      .map(
        (o) =>
          `<option value="${escapeHtml(o.value)}"${o.value === sv ? " selected" : ""}>${escapeHtml(o.label ?? o.value)}</option>`,
      )
      .join("")}</select>`;
  } else {
    const it = f.type === "number" || f.type === "date" ? f.type : "text";
    const bnd =
      f.type === "number"
        ? (["min", "max", "step"] as const).map((k) => (f[k] !== undefined ? ` ${k}="${f[k]}"` : "")).join("")
        : "";
    ctrl = `<input type="${it}" class="honua-input" ${attrs} value="${escapeHtml(sv)}"${bnd}${f.placeholder ? ` placeholder="${escapeHtml(f.placeholder)}"` : ""}/>`;
  }
  return `<div class="honua-editor-field${err ? " has-error" : ""}">${f.type === "boolean" ? ctrl : `<label class="honua-editor-label">${lbl}${f.required ? " *" : ""}</label>${ctrl}`}${err ? `<div class="honua-error" data-editor-error="${nm}">${escapeHtml(err)}</div>` : ""}</div>`;
}

export function renderEditorFormHtml(
  fields: readonly EditorFieldSchema[],
  draft: Readonly<Record<string, unknown>>,
  state: readonly [
    Readonly<Record<string, string>>,
    EditorMode,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    string | null,
    string,
  ],
): string {
  const [errs, mode, creating, hasEdits, canUndo, canRedo, busy, saveErr, featureKey] = state;
  const sm = "honua-btn-sm";
  const gh = `honua-btn-ghost ${sm}`;
  const btns: readonly (readonly [string, string, boolean, string])[] = [
    [sm, "undo", canUndo, "Undo"],
    [sm, "redo", canRedo, "Redo"],
    [gh, "reset", hasEdits, "Reset"],
    ...(creating
      ? ([[gh, "cancel", true, "Cancel"]] as const)
      : mode === "editable"
        ? ([[gh, "delete", true, "Delete"]] as const)
        : []),
    [`honua-btn-primary ${sm}`, "save", mode === "editable", busy ? "Saving…" : "Save"],
  ];
  const errBanner = saveErr ? `<div class="honua-error" data-editor-save-error>${escapeHtml(saveErr)}</div>` : "";
  const fHtml = fields.map((f) => renderFieldHtml(f, draft[f.name], [mode, busy, errs[f.name]])).join("");
  const acts = btns.map(([c, k, ok, l]) => btnHtml(c, `data-editor-${k}${ok && !busy ? "" : " disabled"}`, l)).join("");
  return `${errBanner}<form class="honua-editor-form" data-editor-form="${escapeHtml(featureKey)}" novalidate>${fHtml}<div class="honua-editor-actions" style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap">${acts}</div></form>`;
}

function walkCoords(node: unknown): [number, number][] {
  if (!Array.isArray(node)) return [];
  return typeof node[0] === "number" && typeof node[1] === "number"
    ? Number.isFinite(node[0]) && Number.isFinite(node[1])
      ? [[node[0], node[1]]]
      : []
    : node.flatMap(walkCoords);
}

const geomCoords = (g: Geometry | null | undefined): [number, number][] =>
  !g ? [] : g.type === "GeometryCollection" ? g.geometries.flatMap(geomCoords) : walkCoords(g.coordinates);

export function snapCoordinate(coord: Coord2D, targets: readonly SnapTarget[], toleranceDeg: number): SnapResult {
  let bestDist = Number.POSITIVE_INFINITY;
  let bestCoord: [number, number] = [coord[0], coord[1]];
  let targetIndex: number | undefined;
  const tol = Math.max(0, toleranceDeg);
  for (let i = 0; i < targets.length; i += 1) {
    const t = targets[i];
    const pts = Array.isArray(t)
      ? typeof t[0] === "number" && typeof t[1] === "number"
        ? [[t[0], t[1]] as [number, number]]
        : []
      : t && typeof t === "object" && "type" in t
        ? geomCoords(t.type === "Feature" ? t.geometry : (t as Geometry))
        : [];
    for (const [tx, ty] of pts) {
      const d = Math.hypot(coord[0] - tx, coord[1] - ty);
      if (d <= tol && d < bestDist) [bestDist, bestCoord, targetIndex] = [d, [tx, ty], i];
    }
  }
  return {
    coordinate: bestCoord,
    snapped: targetIndex !== undefined,
    distanceDeg: bestDist,
    ...(targetIndex !== undefined ? { targetIndex } : {}),
  };
}

const cloneGeom = (g: EditableGeometry): EditableGeometry =>
  g.type === "Point"
    ? { type: "Point", coordinates: [...g.coordinates] }
    : g.type === "LineString"
      ? { type: "LineString", coordinates: g.coordinates.map((p) => [...p]) }
      : { type: "Polygon", coordinates: g.coordinates.map((r) => r.map((p) => [...p])) };

function getValidRing(poly: Polygon, ringIndex: number): number[][] | null {
  if (!Number.isInteger(ringIndex) || ringIndex < 0 || ringIndex >= poly.coordinates.length) return null;
  const ring = poly.coordinates[ringIndex];
  return Array.isArray(ring) && ring.length >= 4 ? ring : null;
}

export class VertexEditSession {
  readonly #history: EditableGeometry[];
  readonly #snapTargets: readonly SnapTarget[];
  readonly #snapToleranceDeg: number;
  #cursor = 0;

  constructor(geometry: EditableGeometry, options: VertexEditOptions = {}) {
    this.#history = [cloneGeom(geometry)];
    this.#snapTargets = options.snapTargets ?? [];
    this.#snapToleranceDeg = options.snapToleranceDeg ?? 0;
  }

  get geometry(): EditableGeometry {
    return cloneGeom(this.#history[this.#cursor]);
  }
  get canUndo(): boolean {
    return this.#cursor > 0;
  }
  get canRedo(): boolean {
    return this.#cursor < this.#history.length - 1;
  }
  get isDirty(): boolean {
    return this.#cursor > 0;
  }
  get vertices(): readonly [number, number][] {
    const g = this.#history[this.#cursor];
    if (g.type === "Point") return [[g.coordinates[0], g.coordinates[1]]];
    return (g.type === "LineString" ? g.coordinates : (g.coordinates[0] ?? []).slice(0, -1)).map((p) => [p[0], p[1]]);
  }

  #resolveCoord(coord: Coord2D): [number, number] {
    return this.#snapTargets.length && this.#snapToleranceDeg > 0
      ? snapCoordinate(coord, this.#snapTargets, this.#snapToleranceDeg).coordinate
      : [coord[0], coord[1]];
  }
  #pushHistory(next: EditableGeometry): EditableGeometry {
    this.#history.splice(this.#cursor + 1);
    this.#history.push(next);
    this.#cursor = this.#history.length - 1;
    return cloneGeom(next);
  }

  moveVertex(index: number, coord: Coord2D, ringIndex = 0): EditableGeometry {
    const next = this.geometry;
    if (!Number.isInteger(index)) return next;
    const pt = this.#resolveCoord(coord);
    if (next.type === "Point") {
      if (index !== 0) return next;
      next.coordinates = pt;
    } else if (next.type === "LineString") {
      if (index < 0 || index >= next.coordinates.length) return next;
      next.coordinates.splice(index, 1, pt);
    } else {
      const ring = getValidRing(next, ringIndex);
      if (!ring || index < 0 || index >= ring.length - 1) return next;
      ring.splice(index, 1, pt);
      if (index === 0) ring.splice(ring.length - 1, 1, [...pt]);
    }
    return this.#pushHistory(next);
  }

  insertVertex(afterIndex: number, coord: Coord2D, ringIndex = 0): EditableGeometry {
    const next = this.geometry;
    if (next.type === "Point" || !Number.isInteger(afterIndex)) return next;
    const pt = this.#resolveCoord(coord);
    if (next.type === "LineString") {
      next.coordinates.splice(Math.max(0, Math.min(next.coordinates.length, afterIndex + 1)), 0, pt);
    } else {
      const ring = getValidRing(next, ringIndex);
      if (!ring) return next;
      ring.splice(Math.max(0, Math.min(ring.length - 1, afterIndex + 1)), 0, pt);
      ring.splice(ring.length - 1, 1, [...ring[0]]);
    }
    return this.#pushHistory(next);
  }

  deleteVertex(index: number, ringIndex = 0): EditableGeometry {
    const next = this.geometry;
    if (next.type === "Point" || !Number.isInteger(index)) return next;
    if (next.type === "LineString") {
      if (next.coordinates.length <= 2 || index < 0 || index >= next.coordinates.length) return next;
      next.coordinates.splice(index, 1);
    } else {
      const ring = getValidRing(next, ringIndex);
      if (!ring || ring.length <= 4 || index < 0 || index >= ring.length - 1) return next;
      ring.splice(index, 1);
      ring.splice(ring.length - 1, 1, [...ring[0]]);
    }
    return this.#pushHistory(next);
  }

  undo(): EditableGeometry {
    if (this.#cursor > 0) this.#cursor -= 1;
    return this.geometry;
  }
  redo(): EditableGeometry {
    if (this.#cursor < this.#history.length - 1) this.#cursor += 1;
    return this.geometry;
  }
  reset(): EditableGeometry {
    this.#history.splice(1);
    this.#cursor = 0;
    return this.geometry;
  }
}
