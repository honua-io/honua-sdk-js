import type { EditorDraft } from "./editor-draft.js";
import type { EditAttempt } from "./editor-submit.js";

export interface UnansweredEdit {
  readonly attempt: EditAttempt;
  readonly draft: EditorDraft;
  readonly needsReconciliation?: boolean;
}

/** Edits that were sent without an answer, so that repeating the action sends the same edit under the same key. */
export class UnansweredEdits {
  #current: UnansweredEdit | null = null;
  /** Edits of features that are not selected now, by feature ID. */
  readonly #parked = new Map<string, UnansweredEdit>();

  /** The unanswered edit of the feature in the editor. */
  get current(): UnansweredEdit | null {
    return this.#current;
  }
  /** Remember an edit made from the draft that is still in the editor. */
  hold(edit: UnansweredEdit): void {
    this.#current = edit;
  }
  /** Remember an edit for when its feature is selected again. */
  park(edit: UnansweredEdit | null): void {
    if (edit && edit.draft.featureId !== null) this.#parked.set(edit.draft.featureId, edit);
  }
  drop(): void {
    this.#current = null;
  }
  resume(featureId: string | null): EditorDraft | undefined {
    const edit = featureId === null ? undefined : this.#parked.get(featureId);
    if (!edit) return undefined;
    this.#parked.delete(featureId!);
    this.#current = edit;
    return edit.draft;
  }
  clear(): void {
    this.#current = null;
    this.#parked.clear();
  }
}
