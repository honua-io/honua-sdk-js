import type { Geometry } from "geojson";
import { changedProps, propsEqual, safeProps, setSafeEntry } from "./editor-vertex.js";

type Values = Readonly<Record<string, unknown>>;

/** The unsaved state of one feature: its field history and, when it was drawn or replaced, its shape. */
export class EditorDraft {
  readonly base: Values;
  readonly featureId: string | null;
  readonly #history: Values[];
  readonly #isNew: boolean;
  #cursor = 0;
  #geometry: Geometry | null;

  constructor(properties: Values = {}, featureId: string | null = null, newGeometry: Geometry | null = null) {
    this.base = safeProps(properties);
    this.featureId = featureId;
    this.#history = [this.base];
    this.#isNew = newGeometry !== null;
    this.#geometry = newGeometry;
  }

  get values(): Values {
    return this.#history[this.#cursor];
  }
  /** Only set for a new feature or an edited shape. */
  get geometry(): Geometry | null {
    return this.#geometry;
  }
  get isCreating(): boolean {
    return this.#isNew;
  }
  get isEmpty(): boolean {
    return !this.#isNew && this.featureId === null;
  }
  get hasFieldEdits(): boolean {
    return !propsEqual(this.base, this.values);
  }
  get isDirty(): boolean {
    return this.#geometry !== null || (this.featureId !== null && this.hasFieldEdits);
  }
  get canUndo(): boolean {
    return this.#cursor > 0;
  }
  get canRedo(): boolean {
    return this.#cursor < this.#history.length - 1;
  }

  setField(name: string, value: unknown): boolean {
    const next = this.isEmpty ? null : setSafeEntry(this.values, name, value);
    if (next) this.#push(next);
    return next !== null;
  }
  setGeometry(geometry: Geometry): boolean {
    if (this.isEmpty) return false;
    this.#geometry = geometry;
    return true;
  }
  step(delta: -1 | 1): void {
    this.#cursor += delta;
  }
  reset(): void {
    this.#cursor = 0;
    this.#history.length = 1;
    if (!this.#isNew) this.#geometry = null;
  }

  /** Continue from the saved values and keep what changed after `sent` was submitted. */
  continueFrom(saved: { readonly id: string; readonly properties: Values }, sent: SentValues): EditorDraft {
    const next = new EditorDraft(saved.properties, saved.id);
    const later = changedProps(sent.values, this.values);
    if (Object.keys(later).length) next.#push(safeProps(next.base, later));
    if (this.#geometry !== sent.geometry) next.#geometry = this.#geometry;
    return next;
  }

  #push(values: Values): void {
    this.#history.splice(this.#cursor + 1);
    this.#cursor = this.#history.push(values) - 1;
  }
}

export type SentValues = Pick<EditorDraft, "values" | "geometry">;
