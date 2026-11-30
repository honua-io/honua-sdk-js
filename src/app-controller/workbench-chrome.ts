/**
 * The workbench's tools and panels: which exist, which tool is active and
 * which panels are open. Every change is announced through the event hub.
 *
 * @module
 */
import { workbenchError } from "./workbench-actions.js";
import type { WorkbenchEventHub } from "./workbench-events.js";
import type {
  HonuaWorkbenchDocument,
  HonuaWorkbenchPanelDefinition,
  HonuaWorkbenchPanelState,
  HonuaWorkbenchToolDefinition,
} from "./workbench-types.js";

const DRAW_TOOL_GEOMETRY: Readonly<Record<string, string>> = {
  "draw-point": "Point",
  "draw-line": "LineString",
  "draw-polygon": "Polygon",
};

export class WorkbenchChrome {
  readonly #events: WorkbenchEventHub;
  readonly #tools = new Map<string, HonuaWorkbenchToolDefinition>();
  readonly #panels = new Map<string, HonuaWorkbenchPanelState>();
  #activeToolId: string | undefined;

  public constructor(events: WorkbenchEventHub) {
    this.#events = events;
  }

  public registerTool(tool: HonuaWorkbenchToolDefinition): () => void {
    this.#tools.set(tool.id, { ...tool });
    return () => {
      if (this.#activeToolId === tool.id) this.setActiveTool(undefined);
      this.#tools.delete(tool.id);
      this.#events.notifyChange();
    };
  }

  public tools(): HonuaWorkbenchToolDefinition[] {
    return [...this.#tools.values()].map((tool) => ({ ...tool }));
  }

  public activeTool(): HonuaWorkbenchToolDefinition | undefined {
    const tool = this.#activeToolId ? this.#tools.get(this.#activeToolId) : undefined;
    return tool ? { ...tool } : undefined;
  }

  public activateTool(toolId: string): void {
    if (!this.#tools.has(toolId)) throw workbenchError(`has no tool "${toolId}"`);
    this.setActiveTool(toolId);
  }

  public setActiveTool(toolId: string | undefined): void {
    if (toolId === this.#activeToolId) return;
    const previousToolId = this.#activeToolId;
    this.#activeToolId = toolId;
    this.#events.emit({ type: "tool-change", mutationClass: "local", activeToolId: toolId, previousToolId });
  }

  /** The geometry type the active draw tool produces; throws when no draw tool is active or the type differs. */
  public assertDrawing(geometryType: string): void {
    const expected = DRAW_TOOL_GEOMETRY[this.activeTool()?.kind ?? ""];
    if (!expected) throw workbenchError("needs an active draw tool to complete a drawing");
    if (geometryType !== expected)
      throw workbenchError(`expected a ${expected} from the active tool, got ${geometryType}`);
  }

  public registerPanel(panel: HonuaWorkbenchPanelDefinition): () => void {
    this.#panels.set(panel.id, { ...panel, open: panel.initiallyOpen ?? false });
    return () => {
      this.#panels.delete(panel.id);
      this.#events.notifyChange();
    };
  }

  public panels(): HonuaWorkbenchPanelState[] {
    return [...this.#panels.values()].map((panel) => ({ ...panel }));
  }

  public setPanelOpen(panelId: string, next: (open: boolean) => boolean): void {
    const panel = this.#panels.get(panelId);
    if (!panel) throw workbenchError(`has no panel "${panelId}"`);
    const open = next(panel.open);
    if (open === panel.open) return;
    this.#panels.set(panelId, { ...panel, open });
    this.#events.emit({ type: "panel-change", mutationClass: "local", panelId, open });
  }

  /** The active tool and open panels a saved draft recorded; ids this workbench no longer has are skipped. */
  public restore(document: HonuaWorkbenchDocument): void {
    const open = new Set(document.openPanelIds);
    for (const panelId of [...this.#panels.keys()]) this.setPanelOpen(panelId, () => open.has(panelId));
    const toolId = document.activeToolId;
    this.setActiveTool(toolId && this.#tools.has(toolId) ? toolId : undefined);
  }

  public saved(): Pick<HonuaWorkbenchDocument, "activeToolId" | "openPanelIds"> {
    return {
      ...(this.#activeToolId ? { activeToolId: this.#activeToolId } : {}),
      openPanelIds: this.panels()
        .filter((panel) => panel.open)
        .map((panel) => panel.id),
    };
  }
}
