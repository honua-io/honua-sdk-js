/**
 * The workbench's authored elements and comments, and the controller
 * overlays and notes that draw them. Keeping both here means the record and
 * its drawing never drift apart.
 *
 * @module
 */
import type { HonuaController } from "./controller.js";
import { COMMENT_ANNOTATION_PREFIX, ELEMENT_OVERLAY_PREFIX } from "./workbench-document.js";
import {
  HONUA_WORKBENCH_ELEMENT_SOURCE_ID,
  type HonuaWorkbenchComment,
  type HonuaWorkbenchElement,
} from "./workbench-types.js";

let fallbackSequence = 0;

/** An id unique across sessions, so a drawing made after reopening a draft never reuses a saved id. */
export function newDrawingId(prefix: string): string {
  const random = globalThis.crypto?.randomUUID?.();
  if (random) return `${prefix}-${random}`;
  fallbackSequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${fallbackSequence}`;
}

export class WorkbenchDrawings {
  readonly #controller: HonuaController;
  readonly #elements = new Map<string, HonuaWorkbenchElement>();
  readonly #comments = new Map<string, HonuaWorkbenchComment>();

  public constructor(controller: HonuaController) {
    this.#controller = controller;
  }

  public elements(): HonuaWorkbenchElement[] {
    return structuredClone([...this.#elements.values()]);
  }

  public comments(): HonuaWorkbenchComment[] {
    return structuredClone([...this.#comments.values()]);
  }

  public element(elementId: string): HonuaWorkbenchElement | undefined {
    return this.#elements.get(elementId);
  }

  /** Records the element and (re)draws it as a controller overlay. */
  public drawElement(element: HonuaWorkbenchElement): void {
    this.#elements.set(element.id, element);
    this.#controller.addOverlay({
      id: `${ELEMENT_OVERLAY_PREFIX}${element.id}`,
      kind: "geojson",
      data: element.geometry,
      properties: { ...element.properties, elementId: element.id },
      ...(element.style ? { style: element.style } : {}),
    });
  }

  public eraseElement(elementId: string): boolean {
    if (!this.#elements.delete(elementId)) return false;
    this.#controller.removeOverlay(`${ELEMENT_OVERLAY_PREFIX}${elementId}`);
    return true;
  }

  /** Records the comment and draws it as a controller note. */
  public drawComment(comment: HonuaWorkbenchComment): void {
    this.#comments.set(comment.id, comment);
    this.#controller.addAnnotation({
      id: `${COMMENT_ANNOTATION_PREFIX}${comment.id}`,
      kind: "note",
      text: comment.text,
      ...(comment.coordinate ? { coordinate: comment.coordinate } : {}),
      properties: { commentId: comment.id, targetId: comment.targetId },
    });
  }

  public eraseComment(commentId: string): boolean {
    if (!this.#comments.delete(commentId)) return false;
    this.#controller.removeAnnotation(`${COMMENT_ANNOTATION_PREFIX}${commentId}`);
    return true;
  }

  public replace(elements: ReadonlyArray<HonuaWorkbenchElement>, comments: ReadonlyArray<HonuaWorkbenchComment>): void {
    this.eraseAll();
    for (const element of elements) this.drawElement(structuredClone(element));
    for (const comment of comments) this.drawComment(structuredClone(comment));
  }

  public eraseAll(): void {
    for (const id of [...this.#elements.keys()]) this.eraseElement(id);
    for (const id of [...this.#comments.keys()]) this.eraseComment(id);
  }

  /**
   * Redraws any record whose overlay or note the controller lost to an
   * operation outside the workbench (`clearOverlays`, `restore`). The records
   * are the source of truth; the controller drawings are their projection.
   */
  public reconcile(): void {
    const overlayIds = new Set(this.#controller.getOverlays().map((overlay) => overlay.id));
    for (const element of this.#elements.values()) {
      if (!overlayIds.has(`${ELEMENT_OVERLAY_PREFIX}${element.id}`)) this.drawElement(element);
    }
    const annotationIds = new Set(this.#controller.getAnnotations().map((annotation) => annotation.id));
    for (const comment of this.#comments.values()) {
      if (!annotationIds.has(`${COMMENT_ANNOTATION_PREFIX}${comment.id}`)) this.drawComment(comment);
    }
  }

  /** Erases every drawing and drops the shared selection of the elements it owned. */
  public release(): void {
    const owned = [...this.#elements.keys()].map((id) => ({ sourceId: HONUA_WORKBENCH_ELEMENT_SOURCE_ID, id }));
    if (owned.length > 0) this.#controller.clearSelection(owned);
    this.eraseAll();
  }

  /** Forgets every record without touching the controller, for when the controller is already gone. */
  public forget(): void {
    this.#elements.clear();
    this.#comments.clear();
  }
}
