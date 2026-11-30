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
import { type FilterClause, type Unsubscribe, isExpressionFilterClause } from "../exploration/index.js";
import { type HonuaController, HonuaControllerError } from "./controller.js";
import { HONUA_WORKBENCH_MUTATION_CLASSES } from "./mutation-classes.js";
import {
  COMMENT_ANNOTATION_PREFIX,
  ELEMENT_OVERLAY_PREFIX,
  assertWorkbenchDocument,
  buildWorkbenchDocument,
  restoreLayers,
} from "./workbench-document.js";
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
  type HonuaWorkbenchLike,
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

type WorkbenchListener = (event: HonuaWorkbenchEvent) => void;

const DRAW_TOOL_GEOMETRY: Readonly<Record<string, string>> = {
  "draw-point": "Point",
  "draw-line": "LineString",
  "draw-polygon": "Polygon",
};

let generatedId = 0;

function nextId(prefix: string): string {
  generatedId += 1;
  return `${prefix}-${generatedId}`;
}

function workbenchError(message: string): HonuaControllerError {
  return new HonuaControllerError("invalid-workbench", `HonuaWorkbench ${message}`);
}

export function createHonuaWorkbench(options: HonuaWorkbenchOptions): HonuaWorkbench {
  return new HonuaWorkbench(options);
}

export class HonuaWorkbench implements HonuaWorkbenchLike {
  public readonly controller: HonuaController;

  readonly #tools = new Map<string, HonuaWorkbenchToolDefinition>();
  readonly #panels = new Map<string, HonuaWorkbenchPanelState>();
  readonly #actions = new Map<string, HonuaWorkbenchActionDefinition>();
  readonly #elements = new Map<string, HonuaWorkbenchElement>();
  readonly #comments = new Map<string, HonuaWorkbenchComment>();
  readonly #listeners = new Map<HonuaWorkbenchEventType, Set<WorkbenchListener>>();
  readonly #changeListeners = new Set<() => void>();
  readonly #persistence: HonuaWorkbenchPersistence;
  readonly #unsubscribeFilters: Unsubscribe;
  readonly #unsubscribeControllerDisposed: Unsubscribe;
  readonly #unsubscribeSelection: Unsubscribe;
  #controllerDisposed = false;
  #activeToolId: string | undefined;
  #base: HonuaWorkbenchVersion;
  #disposed = false;

  public constructor(options: HonuaWorkbenchOptions) {
    this.controller = options.controller;
    this.#persistence = options.persistence ?? {};
    this.#base = { ...options.base };
    for (const tool of options.tools ?? []) this.registerTool(tool);
    for (const panel of options.panels ?? []) this.registerPanel(panel);
    for (const action of options.actions ?? []) this.registerAction(action);
    this.#unsubscribeFilters = this.controller.context.subscribe("filters", () => this.#emitFilterChange());
    this.#unsubscribeSelection = this.controller.on("selection-change", () => this.#notifyChange());
    this.#unsubscribeControllerDisposed = this.controller.on("disposed", () => {
      this.#controllerDisposed = true;
      this.dispose();
    });
  }

  // ── Tools ──────────────────────────────────────────────────

  public registerTool(tool: HonuaWorkbenchToolDefinition): () => void {
    this.#assertLive("registerTool");
    this.#tools.set(tool.id, { ...tool });
    return () => {
      if (this.#activeToolId === tool.id) this.deactivateTool();
      this.#tools.delete(tool.id);
      this.#notifyChange();
    };
  }

  public listTools(): ReadonlyArray<HonuaWorkbenchToolDefinition> {
    return [...this.#tools.values()].map((tool) => ({ ...tool }));
  }

  public getActiveTool(): HonuaWorkbenchToolDefinition | undefined {
    const tool = this.#activeToolId ? this.#tools.get(this.#activeToolId) : undefined;
    return tool ? { ...tool } : undefined;
  }

  public activateTool(toolId: string): void {
    this.#assertLive("activateTool");
    if (!this.#tools.has(toolId)) throw workbenchError(`has no tool "${toolId}"`);
    this.#setActiveTool(toolId);
  }

  public deactivateTool(): void {
    this.#assertLive("deactivateTool");
    this.#setActiveTool(undefined);
  }

  /** Finishes a drawing with the active draw tool, adding the geometry as an element. */
  public completeDrawing(input: HonuaWorkbenchElementInput): HonuaWorkbenchElement {
    const expected = DRAW_TOOL_GEOMETRY[this.getActiveTool()?.kind ?? ""];
    if (!expected) throw workbenchError("needs an active draw tool to complete a drawing");
    if (input.geometry.type !== expected) {
      throw workbenchError(`expected a ${expected} from the active tool, got ${input.geometry.type}`);
    }
    return this.addElement(input);
  }

  // ── Panels ─────────────────────────────────────────────────

  public registerPanel(panel: HonuaWorkbenchPanelDefinition): () => void {
    this.#assertLive("registerPanel");
    this.#panels.set(panel.id, { ...panel, open: panel.initiallyOpen ?? false });
    return () => {
      this.#panels.delete(panel.id);
      this.#notifyChange();
    };
  }

  public getPanels(): ReadonlyArray<HonuaWorkbenchPanelState> {
    return [...this.#panels.values()].map((panel) => ({ ...panel }));
  }

  public openPanel(panelId: string): void {
    this.#setPanelOpen("openPanel", panelId, () => true);
  }

  public closePanel(panelId: string): void {
    this.#setPanelOpen("closePanel", panelId, () => false);
  }

  public togglePanel(panelId: string): void {
    this.#setPanelOpen("togglePanel", panelId, (open) => !open);
  }

  // ── Actions ────────────────────────────────────────────────

  public registerAction<TInput, TResult>(action: HonuaWorkbenchActionDefinition<TInput, TResult>): () => void {
    this.#assertLive("registerAction");
    this.#actions.set(action.id, action as HonuaWorkbenchActionDefinition);
    return () => {
      this.#actions.delete(action.id);
      this.#notifyChange();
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
      ? await this.#runRegisteredAction(action, input)
      : { actionId, mutationClass: "local" as const, status: "refused" as const, errorMessage: "No such action." };
    this.#emit({ type: "action-run", mutationClass: outcome.mutationClass, outcome });
    return outcome as HonuaWorkbenchActionOutcome<TResult>;
  }

  // ── Elements and comments ──────────────────────────────────

  public getElements(): ReadonlyArray<HonuaWorkbenchElement> {
    return structuredClone([...this.#elements.values()]);
  }

  public addElement(input: HonuaWorkbenchElementInput): HonuaWorkbenchElement {
    this.#assertLive("addElement");
    const element: HonuaWorkbenchElement = structuredClone({ ...input, id: input.id ?? nextId("element") });
    const action = this.#elements.has(element.id) ? "updated" : "added";
    this.#drawElement(element);
    this.#emitElementChange(action, element.id);
    return structuredClone(element);
  }

  /** Restyles or reshapes an element; the change belongs to the draft. */
  public updateElement(elementId: string, update: Partial<Omit<HonuaWorkbenchElement, "id">>): HonuaWorkbenchElement {
    this.#assertLive("updateElement");
    const current = this.#elements.get(elementId);
    if (!current) throw workbenchError(`has no element "${elementId}"`);
    const element = structuredClone({ ...current, ...update, id: elementId });
    this.#drawElement(element);
    this.#emitElementChange("updated", elementId);
    return structuredClone(element);
  }

  public removeElement(elementId: string): boolean {
    this.#assertLive("removeElement");
    if (!this.#elements.delete(elementId)) return false;
    this.controller.removeOverlay(`${ELEMENT_OVERLAY_PREFIX}${elementId}`);
    this.controller.clearSelection([{ sourceId: HONUA_WORKBENCH_ELEMENT_SOURCE_ID, id: elementId }]);
    this.#emitElementChange("removed", elementId);
    return true;
  }

  public selectElement(elementId: string): void {
    this.#assertLive("selectElement");
    if (!this.#elements.has(elementId)) throw workbenchError(`has no element "${elementId}"`);
    this.controller.selectFeature(HONUA_WORKBENCH_ELEMENT_SOURCE_ID, elementId);
  }

  /** Elements in the shared selection, in selection order. */
  public getSelectedElements(): ReadonlyArray<HonuaWorkbenchElement> {
    return this.controller
      .getSelection({ sourceId: HONUA_WORKBENCH_ELEMENT_SOURCE_ID })
      .map((target) => this.#elements.get(String(typeof target === "object" ? target.id : target)))
      .filter((element): element is HonuaWorkbenchElement => element !== undefined)
      .map((element) => structuredClone(element));
  }

  public getComments(): ReadonlyArray<HonuaWorkbenchComment> {
    return structuredClone([...this.#comments.values()]);
  }

  public addComment(input: HonuaWorkbenchCommentInput): HonuaWorkbenchComment {
    this.#assertLive("addComment");
    if (input.text.trim() === "") throw workbenchError("needs comment text");
    const comment: HonuaWorkbenchComment = structuredClone({ ...input, id: input.id ?? nextId("comment") });
    this.#drawComment(comment);
    this.#emitCommentChange("added", comment.id);
    return structuredClone(comment);
  }

  public removeComment(commentId: string): boolean {
    this.#assertLive("removeComment");
    if (!this.#comments.delete(commentId)) return false;
    this.controller.removeAnnotation(`${COMMENT_ANNOTATION_PREFIX}${commentId}`);
    this.#emitCommentChange("removed", commentId);
    return true;
  }

  // ── Filters (shared exploration state) ─────────────────────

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

  // ── Draft and publication ──────────────────────────────────

  public getVersion(): HonuaWorkbenchVersion {
    return { ...this.#base };
  }

  /** The whole draft as it stands, without storing it. */
  public toDocument(): HonuaWorkbenchDocument {
    this.#assertLive("toDocument");
    return buildWorkbenchDocument({
      controller: this.controller,
      elements: [...this.#elements.values()],
      comments: [...this.#comments.values()],
      activeToolId: this.#activeToolId,
      openPanelIds: this.getPanels()
        .filter((panel) => panel.open)
        .map((panel) => panel.id),
    });
  }

  /**
   * Stores the draft through the host hook against the version this workbench
   * last saved or opened. A conflict leaves every local change in place.
   */
  public async saveDraft(): Promise<HonuaWorkbenchSaveOutcome> {
    this.#assertLive("saveDraft");
    const save = this.#persistence.saveDraft;
    if (!save) throw new HonuaControllerError("persistence-failed", "HonuaWorkbench has no saveDraft hook");
    const result = await this.#callHook("saveDraft", () => save(this.toDocument(), this.getVersion()));
    if (result.conflict) {
      this.#emit({ type: "draft-conflict", mutationClass: "draft", detail: result.detail });
      return { ...this.#base, saved: false, conflict: true, detail: result.detail };
    }
    this.#base = { version: result.version, concurrencyToken: result.concurrencyToken };
    this.#emit({ type: "draft-saved", mutationClass: "draft", ...(result.version ? { version: result.version } : {}) });
    return { ...this.#base, saved: true, conflict: false, detail: result.detail };
  }

  /** Replaces the workbench state with a saved draft. */
  public openDraft(document: HonuaWorkbenchDocument, base: HonuaWorkbenchVersion = {}): void {
    this.#assertLive("openDraft");
    assertWorkbenchDocument(document);
    this.controller.restore(document.controller);
    restoreLayers(this.controller, document.layers);
    this.#replaceElements(document.elements);
    this.#replaceComments(document.comments);
    this.#restoreChrome(document);
    this.#base = { ...base };
    this.#emit({ type: "draft-opened", mutationClass: "draft", ...(base.version ? { version: base.version } : {}) });
  }

  /** Hands the draft to the server as a publication proposal. The server authorizes it and a person approves it. */
  public async proposePublication(): Promise<HonuaWorkbenchPublicationResult> {
    this.#assertLive("proposePublication");
    const propose = this.#persistence.proposePublication;
    if (!propose) return { ...this.#base, status: "refused", detail: "No proposePublication hook is configured." };
    const result = await this.#callHook("proposePublication", () => propose(this.toDocument(), this.getVersion()));
    this.#emit({ type: "publication-proposed", mutationClass: "published", detail: result });
    return result;
  }

  // ── Events and lifecycle ───────────────────────────────────

  public on<TType extends HonuaWorkbenchEventType>(
    type: TType,
    listener: (event: HonuaWorkbenchEventFor<TType>) => void,
  ): Unsubscribe {
    this.#assertLive("on");
    const listeners = this.#listeners.get(type) ?? new Set<WorkbenchListener>();
    this.#listeners.set(type, listeners);
    const registered = listener as WorkbenchListener;
    listeners.add(registered);
    return () => {
      listeners.delete(registered);
    };
  }

  /** Called after every workbench change and every shared-selection change; the hook point for external stores such as React's. */
  public subscribe(listener: () => void): Unsubscribe {
    this.#changeListeners.add(listener);
    return () => {
      this.#changeListeners.delete(listener);
    };
  }

  /**
   * Releases listeners and removes the workbench's drawings. The controller
   * stays the host's; disposing the controller disposes the workbench too.
   */
  public dispose(): void {
    if (this.#disposed) return;
    this.#unsubscribeFilters();
    this.#unsubscribeControllerDisposed();
    if (!this.#controllerDisposed) {
      this.#unsubscribeSelection();
      for (const id of this.#elements.keys()) this.controller.removeOverlay(`${ELEMENT_OVERLAY_PREFIX}${id}`);
      for (const id of this.#comments.keys()) this.controller.removeAnnotation(`${COMMENT_ANNOTATION_PREFIX}${id}`);
    }
    this.#elements.clear();
    this.#comments.clear();
    this.#listeners.clear();
    this.#changeListeners.clear();
    this.#disposed = true;
  }

  // ── Internals ──────────────────────────────────────────────

  async #runRegisteredAction(
    action: HonuaWorkbenchActionDefinition,
    input: unknown,
  ): Promise<HonuaWorkbenchActionOutcome> {
    const base = { actionId: action.id, mutationClass: action.mutationClass };
    if (action.mutationClass === "published" && !this.#persistence.proposePublication) {
      return { ...base, status: "refused", errorMessage: "A published action needs a proposePublication hook." };
    }
    try {
      return { ...base, status: "completed", result: await action.run({ input, workbench: this }) };
    } catch (error) {
      return { ...base, status: "failed", errorMessage: error instanceof Error ? error.message : String(error) };
    }
  }

  async #callHook<T>(name: string, call: () => T | Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new HonuaControllerError("persistence-failed", `HonuaWorkbench ${name} hook failed: ${message}`);
    }
  }

  #drawElement(element: HonuaWorkbenchElement): void {
    this.#elements.set(element.id, element);
    this.controller.addOverlay({
      id: `${ELEMENT_OVERLAY_PREFIX}${element.id}`,
      kind: "geojson",
      data: element.geometry,
      properties: { ...element.properties, elementId: element.id },
      ...(element.style ? { style: element.style } : {}),
    });
  }

  #drawComment(comment: HonuaWorkbenchComment): void {
    this.#comments.set(comment.id, comment);
    this.controller.addAnnotation({
      id: `${COMMENT_ANNOTATION_PREFIX}${comment.id}`,
      kind: "note",
      text: comment.text,
      ...(comment.coordinate ? { coordinate: comment.coordinate } : {}),
      properties: { commentId: comment.id, targetId: comment.targetId },
    });
  }

  #replaceElements(elements: ReadonlyArray<HonuaWorkbenchElement>): void {
    for (const id of this.#elements.keys()) this.controller.removeOverlay(`${ELEMENT_OVERLAY_PREFIX}${id}`);
    this.#elements.clear();
    for (const element of elements) this.#drawElement(structuredClone(element));
    this.#emitElementChange("restored", undefined);
  }

  #replaceComments(comments: ReadonlyArray<HonuaWorkbenchComment>): void {
    for (const id of this.#comments.keys()) this.controller.removeAnnotation(`${COMMENT_ANNOTATION_PREFIX}${id}`);
    this.#comments.clear();
    for (const comment of comments) this.#drawComment(structuredClone(comment));
    this.#emitCommentChange("restored", undefined);
  }

  #restoreChrome(document: HonuaWorkbenchDocument): void {
    const open = new Set(document.openPanelIds);
    for (const panel of this.#panels.values()) {
      this.#setPanelOpen("openDraft", panel.id, () => open.has(panel.id));
    }
    this.#setActiveTool(
      document.activeToolId && this.#tools.has(document.activeToolId) ? document.activeToolId : undefined,
    );
  }

  #setActiveTool(toolId: string | undefined): void {
    if (toolId === this.#activeToolId) return;
    const previousToolId = this.#activeToolId;
    this.#activeToolId = toolId;
    this.#emit({ type: "tool-change", mutationClass: "local", activeToolId: toolId, previousToolId });
  }

  #setPanelOpen(operation: string, panelId: string, next: (open: boolean) => boolean): void {
    this.#assertLive(operation);
    const panel = this.#panels.get(panelId);
    if (!panel) throw workbenchError(`has no panel "${panelId}"`);
    const open = next(panel.open);
    if (open === panel.open) return;
    this.#panels.set(panelId, { ...panel, open });
    this.#emit({ type: "panel-change", mutationClass: "local", panelId, open });
  }

  #emitElementChange(action: "added" | "updated" | "removed" | "restored", elementId: string | undefined): void {
    this.#emit({
      type: "element-change",
      mutationClass: HONUA_WORKBENCH_MUTATION_CLASSES.addElement,
      action,
      ...(elementId ? { elementId } : {}),
      elements: this.getElements(),
    });
  }

  #emitCommentChange(action: "added" | "removed" | "restored", commentId: string | undefined): void {
    this.#emit({
      type: "comment-change",
      mutationClass: HONUA_WORKBENCH_MUTATION_CLASSES.addComment,
      action,
      ...(commentId ? { commentId } : {}),
      comments: this.getComments(),
    });
  }

  #emitFilterChange(): void {
    const filters = this.getFilters();
    const expressionClauseIds = Object.entries(filters)
      .filter(([, clause]) => isExpressionFilterClause(clause))
      .map(([id]) => id);
    this.#emit({ type: "filter-change", mutationClass: "local", filters, expressionClauseIds });
  }

  #emit(event: HonuaWorkbenchEvent): void {
    for (const listener of [...(this.#listeners.get(event.type) ?? [])]) listener(event);
    this.#notifyChange();
  }

  #notifyChange(): void {
    for (const listener of [...this.#changeListeners]) listener();
  }

  #assertLive(operation: string): void {
    if (this.#disposed) {
      throw new HonuaControllerError("disposed", `HonuaWorkbench cannot ${operation} after dispose()`);
    }
  }
}
