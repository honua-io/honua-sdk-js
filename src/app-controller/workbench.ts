/**
 * `HonuaWorkbench`: the embedded-authoring surface over one
 * {@link HonuaController}. It adds tools, panels, actions, authored elements,
 * comments and shared filters, and saves and reopens all of it as one draft
 * document through host-supplied persistence hooks.
 *
 * The workbench owns no second state model. Selection, filters and extent
 * live in the controller's exploration context, so a `<honua-exploration>`
 * host, its bound controls and the workbench all read and write the same
 * state. Elements are drawn through controller overlays and comments through
 * controller note annotations; renderer details stay behind the controller's
 * adapter.
 *
 * Every mutation is classed in {@link HONUA_WORKBENCH_MUTATION_CLASSES}, and
 * every event says which class produced it.
 *
 * @experimental
 * @module
 */
import type { FilterClause, Unsubscribe } from "../exploration/index.js";
import { type HonuaController, HonuaControllerError } from "./controller.js";
import { HONUA_WORKBENCH_MUTATION_CLASSES } from "./mutation-classes.js";
import { callPersistenceHook, runWorkbenchAction, workbenchError } from "./workbench-actions.js";
import { WorkbenchChrome } from "./workbench-chrome.js";
import { assertWorkbenchDocument, buildWorkbenchDocument, restoreDraftStyle } from "./workbench-document.js";
import { WorkbenchDraftBase } from "./workbench-draft.js";
import { WorkbenchDrawings, newDrawingId } from "./workbench-drawings.js";
import { WorkbenchEventHub, filterChangeEvent } from "./workbench-events.js";
import {
  HONUA_WORKBENCH_ELEMENT_SOURCE_ID,
  type HonuaWorkbenchActionDefinition,
  type HonuaWorkbenchActionOutcome,
  type HonuaWorkbenchComment,
  type HonuaWorkbenchCommentInput,
  type HonuaWorkbenchDocument,
  type HonuaWorkbenchElement,
  type HonuaWorkbenchElementInput,
  type HonuaWorkbenchEvent,
  type HonuaWorkbenchEventFor,
  type HonuaWorkbenchEventType,
  type HonuaWorkbenchPanelDefinition,
  type HonuaWorkbenchPanelState,
  type HonuaWorkbenchPersistence,
  type HonuaWorkbenchPublicationResult,
  type HonuaWorkbenchSaveOutcome,
  type HonuaWorkbenchToolDefinition,
  type HonuaWorkbenchVersion,
} from "./workbench-types.js";

export interface HonuaWorkbenchOptions {
  readonly controller: HonuaController;
  readonly tools?: ReadonlyArray<HonuaWorkbenchToolDefinition>;
  readonly panels?: ReadonlyArray<HonuaWorkbenchPanelDefinition>;
  readonly actions?: ReadonlyArray<HonuaWorkbenchActionDefinition>;
  readonly persistence?: HonuaWorkbenchPersistence;
  /** Version of the draft the workbench starts from, when the host opened one. */
  readonly base?: HonuaWorkbenchVersion;
}

export function createHonuaWorkbench(options: HonuaWorkbenchOptions): HonuaWorkbench {
  return new HonuaWorkbench(options);
}

export class HonuaWorkbench {
  public declare readonly __honuaEvents?: HonuaWorkbenchEvent;
  public readonly controller: HonuaController;

  readonly #actions = new Map<string, HonuaWorkbenchActionDefinition>();
  readonly #drawings: WorkbenchDrawings;
  readonly #events = new WorkbenchEventHub();
  readonly #chrome = new WorkbenchChrome(this.#events);
  readonly #persistence: HonuaWorkbenchPersistence;
  readonly #unsubscribeFilters: Unsubscribe;
  readonly #unsubscribeControllerDisposed: Unsubscribe;
  readonly #unsubscribeSelection: Unsubscribe;
  readonly #unsubscribeDrawings: readonly Unsubscribe[];
  #controllerDisposed = false;
  readonly #draft: WorkbenchDraftBase;
  #disposed = false;

  public constructor(options: HonuaWorkbenchOptions) {
    this.controller = options.controller;
    this.#drawings = new WorkbenchDrawings(options.controller);
    this.#persistence = options.persistence ?? {};
    this.#draft = new WorkbenchDraftBase(options.base);
    for (const tool of options.tools ?? []) this.registerTool(tool);
    for (const panel of options.panels ?? []) this.registerPanel(panel);
    for (const action of options.actions ?? []) this.registerAction(action);
    this.#unsubscribeFilters = this.controller.context.subscribe("filters", () =>
      this.#events.emit(filterChangeEvent(this.getFilters())),
    );
    this.#unsubscribeSelection = this.controller.on("selection-change", () => this.#events.notifyChange());
    this.#unsubscribeDrawings = [
      this.controller.on("overlay-change", () => this.#drawings.reconcile()),
      this.controller.on("annotation-change", () => this.#drawings.reconcile()),
    ];
    this.#unsubscribeControllerDisposed = this.controller.on("disposed", () => {
      this.#controllerDisposed = true;
      this.dispose();
    });
  }

  public registerTool(tool: HonuaWorkbenchToolDefinition): () => void {
    this.#assertLive("registerTool");
    return this.#chrome.registerTool(tool);
  }

  public listTools(): ReadonlyArray<HonuaWorkbenchToolDefinition> {
    return this.#chrome.tools();
  }

  public getActiveTool(): HonuaWorkbenchToolDefinition | undefined {
    return this.#chrome.activeTool();
  }

  public activateTool(toolId: string): void {
    this.#assertLive("activateTool");
    this.#chrome.activateTool(toolId);
  }

  public deactivateTool(): void {
    this.#assertLive("deactivateTool");
    this.#chrome.setActiveTool(undefined);
  }

  /** Finishes a drawing with the active draw tool, adding the geometry as an element. */
  public completeDrawing(input: HonuaWorkbenchElementInput): HonuaWorkbenchElement {
    this.#chrome.assertDrawing(input.geometry.type);
    return this.addElement(input);
  }

  public registerPanel(panel: HonuaWorkbenchPanelDefinition): () => void {
    this.#assertLive("registerPanel");
    return this.#chrome.registerPanel(panel);
  }

  public getPanels(): ReadonlyArray<HonuaWorkbenchPanelState> {
    return this.#chrome.panels();
  }

  public openPanel(panelId: string): void {
    this.#assertLive("openPanel");
    this.#chrome.setPanelOpen(panelId, () => true);
  }

  public closePanel(panelId: string): void {
    this.#assertLive("closePanel");
    this.#chrome.setPanelOpen(panelId, () => false);
  }

  public togglePanel(panelId: string): void {
    this.#assertLive("togglePanel");
    this.#chrome.setPanelOpen(panelId, (open) => !open);
  }

  public registerAction<TInput, TResult>(action: HonuaWorkbenchActionDefinition<TInput, TResult>): () => void {
    this.#assertLive("registerAction");
    const registered = action as HonuaWorkbenchActionDefinition;
    this.#actions.set(action.id, registered);
    this.#events.notifyChange();
    return () => {
      if (this.#actions.get(action.id) !== registered) return;
      this.#actions.delete(action.id);
      this.#events.notifyChange();
    };
  }

  public listActions(): ReadonlyArray<Pick<HonuaWorkbenchActionDefinition, "id" | "label" | "mutationClass">> {
    return [...this.#actions.values()].map(({ id, label, mutationClass }) => ({ id, label, mutationClass }));
  }

  /** Runs a registered action. Failures and refusals are outcomes, never thrown. */
  public async runAction<TResult = unknown>(
    actionId: string,
    input?: unknown,
  ): Promise<HonuaWorkbenchActionOutcome<TResult>> {
    this.#assertLive("runAction");
    const action = this.#actions.get(actionId);
    const outcome = action
      ? await runWorkbenchAction({
          action,
          input,
          workbench: this,
          canPublish: Boolean(this.#persistence.proposePublication),
        })
      : { actionId, mutationClass: "local" as const, status: "refused" as const, errorMessage: "No such action." };
    this.#events.emit({ type: "action-run", mutationClass: outcome.mutationClass, outcome });
    return outcome as HonuaWorkbenchActionOutcome<TResult>;
  }

  public getElements(): ReadonlyArray<HonuaWorkbenchElement> {
    return this.#drawings.elements();
  }

  public addElement(input: HonuaWorkbenchElementInput): HonuaWorkbenchElement {
    this.#assertLive("addElement");
    const element: HonuaWorkbenchElement = structuredClone({ ...input, id: input.id ?? newDrawingId("element") });
    const action = this.#drawings.element(element.id) !== undefined ? "updated" : "added";
    this.#drawings.drawElement(element);
    this.#emitElementChange(action, element.id);
    return structuredClone(element);
  }

  /** Restyles or reshapes an element; the change belongs to the draft. */
  public updateElement(elementId: string, update: Partial<Omit<HonuaWorkbenchElement, "id">>): HonuaWorkbenchElement {
    this.#assertLive("updateElement");
    const current = this.#drawings.element(elementId);
    if (!current) throw workbenchError(`has no element "${elementId}"`);
    const element = structuredClone({ ...current, ...update, id: elementId });
    this.#drawings.drawElement(element);
    this.#emitElementChange("updated", elementId);
    return structuredClone(element);
  }

  public removeElement(elementId: string): boolean {
    this.#assertLive("removeElement");
    if (!this.#drawings.eraseElement(elementId)) return false;
    this.controller.clearSelection([{ sourceId: HONUA_WORKBENCH_ELEMENT_SOURCE_ID, id: elementId }]);
    this.#emitElementChange("removed", elementId);
    return true;
  }

  public selectElement(elementId: string): void {
    this.#assertLive("selectElement");
    if (!this.#drawings.element(elementId)) throw workbenchError(`has no element "${elementId}"`);
    this.controller.selectFeature(HONUA_WORKBENCH_ELEMENT_SOURCE_ID, elementId);
  }

  /** Elements in the shared selection, in selection order. */
  public getSelectedElements(): ReadonlyArray<HonuaWorkbenchElement> {
    return this.controller
      .getSelection({ sourceId: HONUA_WORKBENCH_ELEMENT_SOURCE_ID })
      .map((target) => this.#drawings.element(String(typeof target === "object" ? target.id : target)))
      .filter((element): element is HonuaWorkbenchElement => element !== undefined)
      .map((element) => structuredClone(element));
  }

  public getComments(): ReadonlyArray<HonuaWorkbenchComment> {
    return this.#drawings.comments();
  }

  public addComment(input: HonuaWorkbenchCommentInput): HonuaWorkbenchComment {
    this.#assertLive("addComment");
    if (input.text.trim() === "") throw workbenchError("needs comment text");
    const comment: HonuaWorkbenchComment = structuredClone({ ...input, id: input.id ?? newDrawingId("comment") });
    this.#drawings.drawComment(comment);
    this.#emitCommentChange("added", comment.id);
    return structuredClone(comment);
  }

  public removeComment(commentId: string): boolean {
    this.#assertLive("removeComment");
    if (!this.#drawings.eraseComment(commentId)) return false;
    this.#emitCommentChange("removed", commentId);
    return true;
  }

  /** Sets a shared filter clause: a field comparison or a filter expression. */
  public setFilter(filterId: string, clause: FilterClause): void {
    this.#assertLive("setFilter");
    this.controller.context.dispatch({ kind: "set-filter", id: filterId, clause });
  }

  public clearFilter(filterId: string): void {
    this.#assertLive("clearFilter");
    this.controller.context.dispatch({ kind: "clear-filter", id: filterId });
  }

  public getFilters(): Readonly<Record<string, FilterClause>> {
    return structuredClone(this.controller.context.state.filters);
  }

  public getVersion(): HonuaWorkbenchVersion {
    return this.#draft.version();
  }

  /** The whole draft as it stands, without storing it. */
  public toDocument(): HonuaWorkbenchDocument {
    this.#assertLive("toDocument");
    return buildWorkbenchDocument({
      controller: this.controller,
      elements: this.#drawings.elements(),
      comments: this.#drawings.comments(),
      ...this.#chrome.saved(),
    });
  }

  /** Stores the draft against the version last saved or opened; a conflict keeps every local change. */
  public async saveDraft(): Promise<HonuaWorkbenchSaveOutcome> {
    this.#assertLive("saveDraft");
    const save = this.#persistence.saveDraft;
    if (!save) throw new HonuaControllerError("persistence-failed", "HonuaWorkbench has no saveDraft hook");
    const document = this.toDocument();
    const { result, current } = await this.#draft.save((base) =>
      callPersistenceHook("saveDraft", () => save(document, base)),
    );
    const conflict = result.conflict === true;
    if (current && conflict)
      this.#events.emit({ type: "draft-conflict", mutationClass: "draft", detail: result.detail });
    if (current && !conflict) {
      this.#events.emit({
        type: "draft-saved",
        mutationClass: "draft",
        ...(result.version ? { version: result.version } : {}),
      });
    }
    return { ...this.#draft.version(), saved: !conflict && current, conflict, detail: result.detail };
  }

  /** Replaces the workbench state with a saved draft. */
  public openDraft(document: HonuaWorkbenchDocument, base: HonuaWorkbenchVersion = {}): void {
    this.#assertLive("openDraft");
    assertWorkbenchDocument(document);
    restoreDraftStyle(this.controller, document.style);
    this.controller.restore(document.controller);
    this.#drawings.replace(document.elements, document.comments);
    this.#emitElementChange("restored", undefined);
    this.#emitCommentChange("restored", undefined);
    this.#chrome.restore(document);
    this.#draft.open(base);
    this.#events.emit({
      type: "draft-opened",
      mutationClass: "draft",
      ...(base.version ? { version: base.version } : {}),
    });
  }

  /** Hands the draft to the server as a publication proposal. The server authorizes it and a person approves it. */
  public async proposePublication(): Promise<HonuaWorkbenchPublicationResult> {
    this.#assertLive("proposePublication");
    const propose = this.#persistence.proposePublication;
    if (!propose)
      return { ...this.#draft.version(), status: "refused", detail: "No proposePublication hook is configured." };
    const result = await callPersistenceHook("proposePublication", () => propose(this.toDocument(), this.getVersion()));
    this.#events.emit({ type: "publication-proposed", mutationClass: "published", detail: result });
    return result;
  }

  public on<TType extends HonuaWorkbenchEventType>(
    type: TType,
    listener: (event: HonuaWorkbenchEventFor<TType>) => void,
  ): Unsubscribe {
    this.#assertLive("on");
    return this.#events.on(type, listener);
  }

  /** Called after every workbench or shared-selection change, each counted by `revision`. */
  public subscribe(listener: () => void): Unsubscribe {
    return this.#events.subscribe(listener);
  }

  public get revision(): number {
    return this.#events.revision;
  }

  /**
   * Releases listeners and removes the workbench's drawings. The controller
   * stays the host's; disposing the controller disposes the workbench too.
   */
  public dispose(): void {
    if (this.#disposed) return;
    this.#unsubscribeFilters();
    this.#unsubscribeControllerDisposed();
    for (const unsubscribe of this.#unsubscribeDrawings) unsubscribe();
    if (this.#controllerDisposed) {
      this.#drawings.forget();
    } else {
      this.#unsubscribeSelection();
      this.#drawings.release();
    }
    this.#events.clear();
    this.#disposed = true;
  }

  #emitElementChange(action: "added" | "updated" | "removed" | "restored", elementId: string | undefined): void {
    this.#events.emit({
      type: "element-change",
      mutationClass: HONUA_WORKBENCH_MUTATION_CLASSES.addElement,
      action,
      ...(elementId ? { elementId } : {}),
      elements: this.getElements(),
    });
  }

  #emitCommentChange(action: "added" | "removed" | "restored", commentId: string | undefined): void {
    this.#events.emit({
      type: "comment-change",
      mutationClass: HONUA_WORKBENCH_MUTATION_CLASSES.addComment,
      action,
      ...(commentId ? { commentId } : {}),
      comments: this.getComments(),
    });
  }

  #assertLive(operation: string): void {
    if (this.#disposed) {
      throw new HonuaControllerError("disposed", `HonuaWorkbench cannot ${operation} after dispose()`);
    }
  }
}
