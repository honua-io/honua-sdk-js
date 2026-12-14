// @vitest-environment jsdom
import type { EditResult } from "@honua/sdk";
import { createOfflineEditQueue } from "@honua/sdk/offline";
import type { Feature, LineString, Point, Polygon } from "geojson";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createExplorationContext } from "../src/context.js";
import {
  type EditorFieldSchema,
  type EditorSourceLike,
  HonuaEditorElement,
  VertexEditSession,
  registerHonuaEditor,
  snapCoordinate,
} from "../src/editor.js";

const SAMPLE_FEATURE: Feature<Point, Record<string, unknown>> = {
  type: "Feature",
  id: "asset-42",
  geometry: { type: "Point", coordinates: [-156.45, 20.82] },
  properties: {
    name: "Pump Station A",
    capacity: 250,
    active: true,
    status: "operational",
    inspected_at: "2025-03-15",
  },
};

const SCHEMA: EditorFieldSchema[] = [
  { name: "name", label: "Asset Name", type: "string", required: true, min: 3 },
  { name: "capacity", label: "Capacity", type: "number", required: true, min: 10, max: 1000 },
  { name: "active", label: "Active", type: "boolean" },
  {
    name: "status",
    label: "Status",
    type: "select",
    required: true,
    options: ["operational", "maintenance", "offline"],
  },
  { name: "inspected_at", label: "Inspected At", type: "date" },
];

async function flush(): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 10));
}

describe("@honua/ui/editor — snapCoordinate & VertexEditSession", () => {
  it("snaps coordinates to nearest tuple, Feature, or Geometry within toleranceDeg", () => {
    const targetFeature: Feature<LineString> = {
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: [
          [-156.5, 20.8],
          [-156.4, 20.85],
        ],
      },
      properties: {},
    };

    const hit = snapCoordinate([-156.4004, 20.8503], [[-156.6, 20.9], targetFeature], 0.001);
    expect(hit.snapped).toBe(true);
    expect(hit.coordinate).toEqual([-156.4, 20.85]);
    expect(hit.targetIndex).toBe(1);
    expect(hit.distanceDeg).toBeCloseTo(0.0005, 6);

    const miss = snapCoordinate([-156.0, 20.0], [targetFeature], 0.001);
    expect(miss.snapped).toBe(false);
    expect(miss.coordinate).toEqual([-156.0, 20.0]);
  });

  it("supports move, insert, delete vertex with Polygon ring closure and undo/redo stack", () => {
    const poly: Polygon = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          [0, 0],
        ],
      ],
    };

    const session = new VertexEditSession(poly, {
      snapTargets: [[0.5, 0.0]],
      snapToleranceDeg: 0.05,
    });

    expect(session.isDirty).toBe(false);
    expect(session.vertices).toHaveLength(4);

    // Move vertex 0 — must keep closing vertex synchronized
    const moved = session.moveVertex(0, [0.1, 0.1]) as Polygon;
    expect(moved.coordinates[0][0]).toEqual([0.1, 0.1]);
    expect(moved.coordinates[0][4]).toEqual([0.1, 0.1]);
    expect(session.isDirty).toBe(true);
    expect(session.canUndo).toBe(true);
    // Original geometry untouched
    expect(poly.coordinates[0][0]).toEqual([0, 0]);

    // Insert vertex after index 0 with snap applied ([0.49, 0.01] -> [0.5, 0.0])
    const inserted = session.insertVertex(0, [0.49, 0.01]) as Polygon;
    expect(inserted.coordinates[0]).toHaveLength(6);
    expect(inserted.coordinates[0][1]).toEqual([0.5, 0.0]);
    expect(session.vertices).toHaveLength(5);

    // Delete vertex 0 — ring closes to new vertex 0 ([0.5, 0.0])
    const deleted = session.deleteVertex(0) as Polygon;
    expect(deleted.coordinates[0]).toHaveLength(5);
    expect(deleted.coordinates[0][0]).toEqual([0.5, 0.0]);
    expect(deleted.coordinates[0][4]).toEqual([0.5, 0.0]);

    // Undo / redo
    session.undo();
    expect(session.vertices).toHaveLength(5);
    expect(session.canRedo).toBe(true);

    session.redo();
    expect(session.vertices).toHaveLength(4);

    // Deleting below 3 distinct polygon vertices is guarded
    session.deleteVertex(0);
    expect(session.vertices).toHaveLength(3);
    session.deleteVertex(0);
    expect(session.vertices).toHaveLength(3);

    session.reset();
    expect(session.isDirty).toBe(false);
    expect((session.geometry as Polygon).coordinates[0][0]).toEqual([0, 0]);
  });
});

describe("@honua/ui/editor — <honua-editor> attribute form & persistence", () => {
  beforeEach(() => {
    registerHonuaEditor();
    document.body.innerHTML = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("registers idempotently and renders typed inputs from schema with dirty tracking + undo/redo", async () => {
    expect(registerHonuaEditor()).toBe(false);
    expect(customElements.get("honua-editor")).toBe(HonuaEditorElement);

    const ctx = createExplorationContext({ features: [SAMPLE_FEATURE], sourceId: "assets" });
    ctx.selectFeature(SAMPLE_FEATURE);

    const editor = document.createElement("honua-editor") as HonuaEditorElement;
    editor.schema = SCHEMA;
    editor.context = ctx;
    document.body.appendChild(editor);
    await flush();

    const nameInput = editor.querySelector<HTMLInputElement>('input[data-editor-field="name"]')!;
    const capInput = editor.querySelector<HTMLInputElement>('input[data-editor-field="capacity"]')!;
    const activeInput = editor.querySelector<HTMLInputElement>('input[data-editor-field="active"]')!;
    const statusSelect = editor.querySelector<HTMLSelectElement>('select[data-editor-field="status"]')!;
    const dateInput = editor.querySelector<HTMLInputElement>('input[data-editor-field="inspected_at"]')!;

    expect(nameInput.type).toBe("text");
    expect(nameInput.value).toBe("Pump Station A");
    expect(capInput.type).toBe("number");
    expect(activeInput.type).toBe("checkbox");
    expect(activeInput.checked).toBe(true);
    expect(statusSelect.value).toBe("operational");
    expect(dateInput.type).toBe("date");
    expect(editor.isDirty).toBe(false);

    // Edit field
    nameInput.value = "Pump Station B";
    nameInput.dispatchEvent(new Event("change", { bubbles: true }));
    expect(editor.isDirty).toBe(true);
    expect(editor.canUndo).toBe(true);
    expect(editor.draftProperties.name).toBe("Pump Station B");

    // Undo restores original
    editor.querySelector<HTMLButtonElement>("[data-editor-undo]")!.click();
    expect(editor.isDirty).toBe(false);
    expect(editor.draftProperties.name).toBe("Pump Station A");
    expect(editor.canRedo).toBe(true);

    // Redo reapplies edit
    editor.querySelector<HTMLButtonElement>("[data-editor-redo]")!.click();
    expect(editor.isDirty).toBe(true);
    expect(editor.draftProperties.name).toBe("Pump Station B");

    ctx.dispose();
  });

  it("validates required/min/max rules, dispatches honua-edit-error, and saves via source.applyEdits", async () => {
    const ctx = createExplorationContext({ features: [SAMPLE_FEATURE], sourceId: "assets" });
    ctx.selectFeature(SAMPLE_FEATURE);

    const committedResult: EditResult = {
      rollbackOnFailure: true,
      committed: true,
      adds: [],
      updates: [{ id: "asset-42", success: true }],
      deletes: [],
    };
    const applyEdits = vi.fn<EditorSourceLike["applyEdits"]>().mockResolvedValue(committedResult);

    const editor = document.createElement("honua-editor") as HonuaEditorElement;
    editor.schema = SCHEMA;
    editor.source = { id: "assets", applyEdits };
    editor.context = ctx;
    document.body.appendChild(editor);
    await flush();

    const errors: CustomEvent[] = [];
    const saved: CustomEvent[] = [];
    editor.addEventListener("honua-edit-error", (ev) => errors.push(ev as CustomEvent));
    editor.addEventListener("honua-edit-saved", (ev) => saved.push(ev as CustomEvent));

    // Invalid: capacity above max & empty required name
    editor.setFieldValue("name", "");
    editor.setFieldValue("capacity", 5000);
    const failed = await editor.save();
    expect(failed.ok).toBe(false);
    expect(failed.errors?.name).toContain("required");
    expect(failed.errors?.capacity).toContain("<= 1000");
    expect(errors).toHaveLength(1);
    expect(applyEdits).not.toHaveBeenCalled();

    // Fix values and save
    editor.setFieldValue("name", "Pump Station North");
    editor.setFieldValue("capacity", 400);
    const res = await editor.save();
    expect(res.ok).toBe(true);
    expect(res.queued).toBe(false);
    expect(applyEdits).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(1);
    expect(saved[0].detail.queued).toBe(false);
    expect(saved[0].detail.operation).toBe("update");
    expect(editor.isDirty).toBe(false);
    expect(ctx.getSnapshot().selectedFeature?.properties?.name).toBe("Pump Station North");

    ctx.dispose();
  });

  it("creates new features via startCreate (adds) and deletes active features via deleteSelected (deletes)", async () => {
    const ctx = createExplorationContext({ features: [SAMPLE_FEATURE], sourceId: "assets" });
    const applyEdits = vi
      .fn<EditorSourceLike["applyEdits"]>()
      .mockResolvedValueOnce({
        rollbackOnFailure: true,
        committed: true,
        adds: [{ id: "asset-99", success: true }],
        updates: [],
        deletes: [],
      })
      .mockResolvedValueOnce({
        rollbackOnFailure: true,
        committed: true,
        adds: [],
        updates: [],
        deletes: [{ id: "asset-99", success: true }],
      });

    const editor = document.createElement("honua-editor") as HonuaEditorElement;
    editor.schema = SCHEMA;
    editor.source = { id: "assets", applyEdits };
    editor.context = ctx;
    document.body.appendChild(editor);
    await flush();

    const saved: CustomEvent[] = [];
    editor.addEventListener("honua-edit-saved", (ev) => saved.push(ev as CustomEvent));

    // Create new feature via startCreate
    editor.startCreate(
      { type: "Point", coordinates: [-156.5, 20.9] },
      { name: "Well 9", capacity: 120, active: true, status: "operational" },
    );
    expect(editor.isCreating).toBe(true);
    const created = await editor.save();
    expect(created.ok).toBe(true);
    expect(created.operation).toBe("create");
    expect(created.featureId).toBe("asset-99");
    expect(applyEdits).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        adds: [expect.objectContaining({ geometry: { type: "Point", coordinates: [-156.5, 20.9] } })],
      }),
    );
    expect(saved[0].detail).toMatchObject({ operation: "create", featureId: "asset-99", queued: false });
    expect(ctx.getSnapshot().allFeatures).toHaveLength(2);
    expect(ctx.getSnapshot().selectedFeatureId).toBe("asset-99");

    // Delete active feature via deleteSelected
    const deleted = await editor.deleteSelected();
    expect(deleted.ok).toBe(true);
    expect(deleted.operation).toBe("delete");
    expect(deleted.featureId).toBe("asset-99");
    expect(applyEdits).toHaveBeenNthCalledWith(2, { deletes: ["asset-99"] });
    expect(saved[1].detail).toMatchObject({ operation: "delete", featureId: "asset-99", queued: false });
    expect(ctx.getSnapshot().allFeatures).toHaveLength(1);
    expect(ctx.getSnapshot().selectedFeature).toBeNull();

    // Offline queue fallback works for create & delete too
    const queue = createOfflineEditQueue();
    editor.source = null;
    editor.offlineQueue = queue;
    editor.startCreate(
      { type: "Point", coordinates: [-156.6, 20.8] },
      { name: "Offline Tank", capacity: 50, status: "operational" },
    );
    const queuedCreate = await editor.save();
    expect(queuedCreate.ok).toBe(true);
    expect(queuedCreate.queued).toBe(true);
    expect(queuedCreate.operation).toBe("create");
    expect(queue.list("assets")[0].edits.adds).toHaveLength(1);

    ctx.dispose();
  });

  it("falls back to OfflineEditQueue when offline or when applyEdits throws a network error", async () => {
    const ctx = createExplorationContext({ features: [SAMPLE_FEATURE], sourceId: "assets" });
    ctx.selectFeature(SAMPLE_FEATURE);
    const queue = createOfflineEditQueue();

    const editor = document.createElement("honua-editor") as HonuaEditorElement;
    editor.schema = SCHEMA;
    editor.source = {
      id: "assets",
      applyEdits: vi.fn().mockRejectedValue(new Error("Network offline")),
    };
    editor.offlineQueue = queue;
    editor.context = ctx;
    document.body.appendChild(editor);
    await flush();

    const saved: CustomEvent[] = [];
    editor.addEventListener("honua-edit-saved", (ev) => saved.push(ev as CustomEvent));

    editor.setFieldValue("status", "maintenance");
    const res = await editor.save();
    expect(res.ok).toBe(true);
    expect(res.queued).toBe(true);
    expect(queue.size("assets")).toBe(1);
    expect(queue.list("assets")[0].edits.updates?.[0].properties?.status).toBe("maintenance");
    expect(saved).toHaveLength(1);
    expect(saved[0].detail.queued).toBe(true);

    ctx.dispose();
  });
});
