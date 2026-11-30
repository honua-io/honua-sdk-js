import { describe, expect, it, vi } from "vitest";

import {
  HONUA_CONTROLLER_MUTATION_CLASSES,
  HONUA_WORKBENCH_ELEMENT_SOURCE_ID,
  HONUA_WORKBENCH_MUTATION_CLASSES,
  HonuaController,
  HonuaControllerError,
  HonuaWorkbench,
  type HonuaWorkbenchDocument,
  type HonuaWorkbenchEvent,
  type HonuaWorkbenchPersistence,
  createHonuaController,
  createHonuaWorkbench,
} from "../src/app-controller/index.js";
import type { ExpressionFilterClause } from "../src/exploration/index.js";
import { PARCEL_FILL, createRecordingAdapter } from "./helpers/workbench-adapter.js";

const TOOLS = [
  { id: "select", label: "Select", kind: "select" },
  { id: "point", label: "Draw point", kind: "draw-point" },
  { id: "polygon", label: "Draw area", kind: "draw-polygon" },
] as const;
const PANELS = [
  { id: "layers", title: "Layers", placement: "start" },
  { id: "comments", title: "Comments", placement: "end" },
] as const;
const PERMIT_POINT = { type: "Point", coordinates: [-157.86, 21.31] } as const;
const NEAR_TRANSIT: ExpressionFilterClause = {
  expression: {
    kind: "boolean",
    operator: "or",
    args: [
      {
        kind: "comparison",
        operator: "eq",
        left: { kind: "property", name: "zone" },
        right: { kind: "literal", value: "transit" },
      },
      {
        kind: "comparison",
        operator: "eq",
        left: { kind: "property", name: "zone" },
        right: { kind: "literal", value: "mixed" },
      },
    ],
  },
};

/** Exploration contexts deliver slice changes on a microtask. */
function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function makeWorkbench(persistence?: HonuaWorkbenchPersistence) {
  const adapter = createRecordingAdapter();
  const controller = createHonuaController({ adapter, sourceIds: ["parcels", HONUA_WORKBENCH_ELEMENT_SOURCE_ID] });
  const workbench = createHonuaWorkbench({
    controller,
    tools: TOOLS,
    panels: PANELS,
    ...(persistence ? { persistence } : {}),
  });
  const events: HonuaWorkbenchEvent[] = [];
  return { adapter, controller, workbench, events };
}

/** Create, select, style and comment: the authoring half of the journey. */
function author(workbench: HonuaWorkbench) {
  workbench.activateTool("point");
  const element = workbench.completeDrawing({ geometry: PERMIT_POINT, properties: { permit: "BP-1" } });
  workbench.selectElement(element.id);
  workbench.updateElement(element.id, { style: { pointColor: "#d33f49", pointRadius: 8 } });
  workbench.controller.setLayerPaint(PARCEL_FILL.id, { "fill-color": "#3366aa" } as never);
  workbench.addComment({ targetId: element.id, text: "Check the setback.", coordinate: [-157.86, 21.31] });
  workbench.setFilter("near-transit", NEAR_TRANSIT);
  workbench.setFilter("open", { field: "status", operator: "=", value: "open" });
  workbench.openPanel("comments");
  return element;
}

describe("workbench tools", () => {
  it("activates one tool at a time with typed tool-change payloads", () => {
    const { workbench } = makeWorkbench();
    const seen: unknown[] = [];
    workbench.on("tool-change", (event) => seen.push([event.previousToolId, event.activeToolId, event.mutationClass]));
    workbench.activateTool("point");
    workbench.activateTool("select");
    workbench.deactivateTool();
    expect(seen).toEqual([
      [undefined, "point", "local"],
      ["point", "select", "local"],
      ["select", undefined, "local"],
    ]);
    expect(() => workbench.activateTool("missing")).toThrow(HonuaControllerError);
  });

  it("refuses a drawing that does not match the active tool", () => {
    const { workbench } = makeWorkbench();
    expect(() => workbench.completeDrawing({ geometry: PERMIT_POINT })).toThrow(/active draw tool/);
    workbench.activateTool("polygon");
    expect(() => workbench.completeDrawing({ geometry: PERMIT_POINT })).toThrow(/expected a Polygon/);
  });
});

describe("workbench panels", () => {
  it("opens, closes and toggles panels", () => {
    const { workbench } = makeWorkbench();
    const seen: unknown[] = [];
    workbench.on("panel-change", (event) => seen.push([event.panelId, event.open]));
    workbench.openPanel("layers");
    workbench.openPanel("layers");
    workbench.togglePanel("comments");
    workbench.closePanel("layers");
    expect(seen).toEqual([
      ["layers", true],
      ["comments", true],
      ["layers", false],
    ]);
    expect(workbench.getPanels().map((panel) => [panel.id, panel.open])).toEqual([
      ["layers", false],
      ["comments", true],
    ]);
  });
});

describe("workbench actions", () => {
  it("runs actions with their declared class and reports failure and refusal as outcomes", async () => {
    const { workbench } = makeWorkbench();
    workbench.registerAction({
      id: "count",
      label: "Count",
      mutationClass: "local",
      run: (c) => c.workbench.getElements().length,
    });
    workbench.registerAction({
      id: "boom",
      label: "Boom",
      mutationClass: "draft",
      run: () => Promise.reject(new Error("no")),
    });
    workbench.registerAction({ id: "go-live", label: "Publish", mutationClass: "published", run: () => "never" });
    const outcomes: unknown[] = [];
    workbench.on("action-run", (event) => outcomes.push([event.outcome.actionId, event.outcome.status]));
    expect(await workbench.runAction("count")).toMatchObject({
      status: "completed",
      result: 0,
      mutationClass: "local",
    });
    expect(await workbench.runAction("boom")).toMatchObject({ status: "failed", errorMessage: "no" });
    expect(await workbench.runAction("go-live")).toMatchObject({ status: "refused", mutationClass: "published" });
    expect(await workbench.runAction("missing")).toMatchObject({ status: "refused" });
    expect(outcomes).toEqual([
      ["count", "completed"],
      ["boom", "failed"],
      ["go-live", "refused"],
      ["missing", "refused"],
    ]);
  });
});

describe("workbench elements, comments and the one shared state", () => {
  it("draws elements and comments through the controller's adapter only", () => {
    const { adapter, workbench } = makeWorkbench();
    const element = author(workbench);
    expect([...adapter.overlays.values()]).toEqual([
      expect.objectContaining({
        kind: "geojson",
        data: PERMIT_POINT,
        style: { pointColor: "#d33f49", pointRadius: 8 },
      }),
    ]);
    expect([...adapter.annotations.values()]).toEqual([
      expect.objectContaining({
        kind: "note",
        text: "Check the setback.",
        properties: expect.objectContaining({ targetId: element.id }),
      }),
    ]);
  });

  it("keeps element selection in the exploration context", () => {
    const { controller, workbench } = makeWorkbench();
    const element = author(workbench);
    expect(controller.context.state.selection).toEqual([
      { sourceId: HONUA_WORKBENCH_ELEMENT_SOURCE_ID, id: element.id },
    ]);
    expect(workbench.getSelectedElements().map((selected) => selected.id)).toEqual([element.id]);
    workbench.removeElement(element.id);
    expect(controller.context.state.selection).toEqual([]);
  });
});

describe("workbench filters and comment text", () => {
  it("carries field and expression filter clauses and says which are expressions", async () => {
    const { controller, workbench } = makeWorkbench();
    const changes: Array<readonly string[]> = [];
    workbench.on("filter-change", (event) => changes.push(event.expressionClauseIds));
    workbench.setFilter("near-transit", NEAR_TRANSIT);
    controller.context.dispatch({
      kind: "set-filter",
      id: "open",
      clause: { field: "status", operator: "=", value: "open" },
    });
    expect(workbench.getFilters()).toEqual({
      "near-transit": NEAR_TRANSIT,
      open: { field: "status", operator: "=", value: "open" },
    });
    await settled();
    expect(changes).toEqual([["near-transit"]]);
    workbench.clearFilter("near-transit");
    await settled();
    expect(changes.at(-1)).toEqual([]);
  });

  it("rejects an empty comment", () => {
    const { workbench } = makeWorkbench();
    expect(() => workbench.addComment({ targetId: "x", text: "  " })).toThrow(/comment text/);
  });
});

function memoryStore() {
  const saved: Array<{ document: HonuaWorkbenchDocument; token: string }> = [];
  const persistence: HonuaWorkbenchPersistence = {
    saveDraft: (document, base) => {
      const current = saved.at(-1);
      if (current && base.concurrencyToken !== current.token)
        return { conflict: true, detail: { current: current.token } };
      const token = `etag-${saved.length + 1}`;
      saved.push({ document: structuredClone(document), token });
      return { version: String(saved.length), concurrencyToken: token };
    },
  };
  return { saved, persistence };
}

describe("workbench draft save and reopen", () => {
  it("reopens a saved draft in a fresh controller with the same state", async () => {
    const store = memoryStore();
    const first = makeWorkbench(store.persistence);
    const element = author(first.workbench);
    expect(await first.workbench.saveDraft()).toMatchObject({ saved: true, version: "1", concurrencyToken: "etag-1" });
    first.workbench.dispose();
    first.controller.dispose();

    const second = makeWorkbench(store.persistence);
    const document = store.saved[0]?.document as HonuaWorkbenchDocument;
    second.workbench.openDraft(document, { version: "1", concurrencyToken: "etag-1" });
    expect(second.workbench.getElements()).toEqual([
      expect.objectContaining({ id: element.id, style: { pointColor: "#d33f49", pointRadius: 8 } }),
    ]);
    expect(second.workbench.getComments().map((comment) => comment.text)).toEqual(["Check the setback."]);
    expect(second.workbench.getSelectedElements().map((selected) => selected.id)).toEqual([element.id]);
    expect(Object.keys(second.workbench.getFilters()).sort()).toEqual(["near-transit", "open"]);
    expect(second.workbench.getActiveTool()?.id).toBe("point");
    expect(second.workbench.getPanels().find((panel) => panel.id === "comments")?.open).toBe(true);
    expect(second.controller.getLayer(PARCEL_FILL.id)?.paint).toEqual({ "fill-color": "#3366aa" });
    expect(second.adapter.overlays.size).toBe(1);
    expect(second.adapter.annotations.size).toBe(1);
  });
});

describe("workbench draft conflicts", () => {
  it("keeps local changes and the base version when another writer saved first", async () => {
    const store = memoryStore();
    const alice = makeWorkbench(store.persistence);
    const bob = makeWorkbench(store.persistence);
    author(alice.workbench);
    await alice.workbench.saveDraft();
    bob.workbench.activateTool("point");
    bob.workbench.completeDrawing({ geometry: PERMIT_POINT });
    const conflicts: unknown[] = [];
    bob.workbench.on("draft-conflict", (event) => conflicts.push(event.detail));
    expect(await bob.workbench.saveDraft()).toMatchObject({ saved: false, conflict: true });
    expect(conflicts).toEqual([{ current: "etag-1" }]);
    expect(bob.workbench.getElements()).toHaveLength(1);
    expect(bob.workbench.getVersion()).toEqual({});
    bob.workbench.openDraft(store.saved[0]?.document as HonuaWorkbenchDocument, {
      version: "1",
      concurrencyToken: "etag-1",
    });
    bob.workbench.addComment({ targetId: "parcel-9", text: "Rebased on the saved draft." });
    expect(await bob.workbench.saveDraft()).toMatchObject({ saved: true, version: "2" });
  });
});

describe("workbench persistence hooks", () => {
  it("reports a failing hook as a persistence error and refuses an unknown document", async () => {
    const { workbench } = makeWorkbench({
      saveDraft: () => {
        throw new Error("disk full");
      },
    });
    await expect(workbench.saveDraft()).rejects.toThrow(/saveDraft hook failed: disk full/);
    expect(() => workbench.openDraft({ format: "other" } as unknown as HonuaWorkbenchDocument)).toThrow(
      HonuaControllerError,
    );
  });

  it("refuses publication without a hook and hands the draft to one when present", async () => {
    expect(await makeWorkbench().workbench.proposePublication()).toMatchObject({ status: "refused" });
    const proposePublication = vi.fn(() => ({ status: "proposed" as const, version: "7" }));
    const { workbench } = makeWorkbench({ proposePublication });
    const events: string[] = [];
    workbench.on("publication-proposed", (event) => events.push(event.mutationClass));
    expect(await workbench.proposePublication()).toEqual({ status: "proposed", version: "7" });
    expect(proposePublication).toHaveBeenCalledWith(
      expect.objectContaining({ format: "honua_workbench_document.v1" }),
      {},
    );
    expect(events).toEqual(["published"]);
  });
});

describe("mutation classes and cleanup", () => {
  function publicMethods(prototype: object): string[] {
    return Object.getOwnPropertyNames(prototype).filter(
      (name) => name !== "constructor" && typeof Object.getOwnPropertyDescriptor(prototype, name)?.value === "function",
    );
  }

  const READS = /^(get|list|has|on[A-Z]|on$|snapshot|toDocument|subscribe|dispose|validate|runAction)/;

  it("classes every mutating controller and workbench method", () => {
    const unclassedController = publicMethods(HonuaController.prototype).filter(
      (name) => !READS.test(name) && !(name in HONUA_CONTROLLER_MUTATION_CLASSES),
    );
    const unclassedWorkbench = publicMethods(HonuaWorkbench.prototype).filter(
      (name) => !READS.test(name) && !(name in HONUA_WORKBENCH_MUTATION_CLASSES),
    );
    expect(unclassedController).toEqual([]);
    expect(unclassedWorkbench).toEqual([]);
  });

  it("releases listeners and drawings on dispose and refuses later calls", () => {
    const { adapter, controller, workbench } = makeWorkbench();
    author(workbench);
    const listener = vi.fn();
    workbench.on("element-change", listener);
    workbench.dispose();
    expect(adapter.overlays.size).toBe(0);
    expect(adapter.annotations.size).toBe(0);
    controller.context.dispatch({ kind: "clear-filter", id: "open" });
    expect(() => workbench.addElement({ geometry: PERMIT_POINT })).toThrow(/after dispose/);
    expect(listener).not.toHaveBeenCalled();
  });
});
