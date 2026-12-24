// @vitest-environment jsdom
import { type EditResult, HonuaError, HonuaNetworkError, HonuaValidationError, createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import type { Feature, LineString, Point, Polygon } from "geojson";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type ExplorationContext, createExplorationContext } from "../src/context.js";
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

const UNIT_POLY: Polygon = {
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

async function flush(): Promise<void> {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 10));
}

async function mountEditor(
  ctx: ExplorationContext,
  opts?: { readonly source?: EditorSourceLike | null; readonly schema?: readonly EditorFieldSchema[] },
): Promise<HonuaEditorElement> {
  const editor = document.createElement("honua-editor") as HonuaEditorElement;
  editor.schema = opts?.schema ?? SCHEMA;
  if (opts?.source !== undefined) editor.source = opts.source;
  editor.context = ctx;
  document.body.appendChild(editor);
  await flush();
  return editor;
}

beforeEach(() => {
  registerHonuaEditor();
  document.body.innerHTML = "";
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

it("snapCoordinate snaps to nearest tuple, Feature, or Geometry within toleranceDeg", () => {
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

it("VertexEditSession moves, inserts, and deletes polygon vertices with ring closure", () => {
  const session = new VertexEditSession(UNIT_POLY, { snapTargets: [[0.5, 0.0]], snapToleranceDeg: 0.05 });
  expect(session.isDirty).toBe(false);
  expect(session.vertices).toHaveLength(4);

  const moved = session.moveVertex(0, [0.1, 0.1]) as Polygon;
  expect(moved.coordinates[0][0]).toEqual([0.1, 0.1]);
  expect(moved.coordinates[0][4]).toEqual([0.1, 0.1]);
  expect(UNIT_POLY.coordinates[0][0]).toEqual([0, 0]);

  const inserted = session.insertVertex(0, [0.49, 0.01]) as Polygon;
  expect(inserted.coordinates[0]).toHaveLength(6);
  expect(inserted.coordinates[0][1]).toEqual([0.5, 0.0]);

  const deleted = session.deleteVertex(0) as Polygon;
  expect(deleted.coordinates[0]).toHaveLength(5);
  expect(deleted.coordinates[0][0]).toEqual([0.5, 0.0]);
  expect(deleted.coordinates[0][4]).toEqual([0.5, 0.0]);
});

it("VertexEditSession supports undo, redo, reset, min-vertex guard, and safe index bounds", () => {
  const session = new VertexEditSession(UNIT_POLY);
  session.insertVertex(0, [0.5, 0]);
  session.deleteVertex(0);
  session.undo();
  expect(session.vertices).toHaveLength(5);
  expect(session.canRedo).toBe(true);
  session.redo();
  expect(session.vertices).toHaveLength(4);

  session.deleteVertex(0);
  session.deleteVertex(0);
  expect(session.vertices).toHaveLength(3);

  session.moveVertex("__proto__" as unknown as number, [9, 9]);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();

  session.reset();
  expect(session.isDirty).toBe(false);
  expect((session.geometry as Polygon).coordinates[0][0]).toEqual([0, 0]);
});

it("<honua-editor> registers idempotently, renders typed inputs, and tracks undo/redo", async () => {
  expect(registerHonuaEditor()).toBe(false);
  expect(customElements.get("honua-editor")).toBe(HonuaEditorElement);

  const ctx = createExplorationContext({ features: [SAMPLE_FEATURE], sourceId: "assets" });
  ctx.selectFeature(SAMPLE_FEATURE);
  const editor = await mountEditor(ctx);

  const nameInput = editor.querySelector<HTMLInputElement>('input[data-editor-field="name"]')!;
  expect(nameInput.value).toBe("Pump Station A");
  expect(editor.querySelector<HTMLInputElement>('input[data-editor-field="capacity"]')!.type).toBe("number");
  expect(editor.querySelector<HTMLInputElement>('input[data-editor-field="active"]')!.checked).toBe(true);
  expect(editor.querySelector<HTMLSelectElement>('select[data-editor-field="status"]')!.value).toBe("operational");
  expect(editor.querySelector<HTMLInputElement>('input[data-editor-field="inspected_at"]')!.type).toBe("date");
  expect(editor.isDirty).toBe(false);

  nameInput.value = "Pump Station B";
  nameInput.dispatchEvent(new Event("change", { bubbles: true }));
  expect(editor.isDirty).toBe(true);
  expect(editor.draftProperties.name).toBe("Pump Station B");

  editor.querySelector<HTMLButtonElement>("[data-editor-undo]")!.click();
  expect(editor.isDirty).toBe(false);
  expect(editor.draftProperties.name).toBe("Pump Station A");

  editor.querySelector<HTMLButtonElement>("[data-editor-redo]")!.click();
  expect(editor.draftProperties.name).toBe("Pump Station B");

  editor.setFieldValue("__proto__", { polluted: true });
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  ctx.dispose();
});

it("<honua-editor> validates rules, emits honua-edit-error, and saves via source.applyEdits", async () => {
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
  const editor = await mountEditor(ctx, { source: { id: "assets", applyEdits } });

  const [errors, saved]: [CustomEvent[], CustomEvent[]] = [[], []];
  editor.addEventListener("honua-edit-error", (ev) => errors.push(ev as CustomEvent));
  editor.addEventListener("honua-edit-saved", (ev) => saved.push(ev as CustomEvent));

  editor.setFieldValue("name", "");
  editor.setFieldValue("capacity", 5000);
  const failed = await editor.save();
  expect(failed.ok).toBe(false);
  expect(failed.errors?.name).toContain("required");
  expect(failed.errors?.capacity).toContain("<= 1000");
  expect(errors).toHaveLength(1);

  editor.setFieldValue("name", "Pump Station North");
  editor.setFieldValue("capacity", 400);
  const res = await editor.save();
  expect(res).toMatchObject({ ok: true, queued: false });
  expect(saved[0].detail).toMatchObject({ queued: false, operation: "update" });
  expect(ctx.getSnapshot().selectedFeature?.properties?.name).toBe("Pump Station North");
  ctx.dispose();
});

it("<honua-editor> creates via startCreate (adds) and deletes via deleteSelected (deletes)", async () => {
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
  const editor = await mountEditor(ctx, { source: { id: "assets", applyEdits } });

  editor.startCreate(
    { type: "Point", coordinates: [-156.5, 20.9] },
    { name: "Well 9", capacity: 120, active: true, status: "operational" },
  );
  expect(editor.isCreating).toBe(true);
  const created = await editor.save();
  expect(created).toMatchObject({ ok: true, operation: "create", featureId: "asset-99" });
  expect(ctx.getSnapshot().allFeatures).toHaveLength(2);
  expect(ctx.getSnapshot().selectedFeatureId).toBe("asset-99");

  const deleted = await editor.deleteSelected();
  expect(deleted).toMatchObject({ ok: true, operation: "delete", featureId: "asset-99" });
  expect(applyEdits).toHaveBeenNthCalledWith(2, { deletes: ["asset-99"] }, { idempotencyKey: expect.any(String) });
  expect(ctx.getSnapshot().allFeatures).toHaveLength(1);
  expect(ctx.getSnapshot().selectedFeature).toBeNull();
  ctx.dispose();
});

it("<honua-editor> assigns a replayable ID before enqueueing offline creates so updates and deletes target the same ID", async () => {
  const ctx = createExplorationContext({ features: [SAMPLE_FEATURE], sourceId: "assets" });
  const queue = createOfflineQueue(createHonua(), { user: "ana", storage: null });
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const applyEdits = vi.fn<EditorSourceLike["applyEdits"]>();
  const editor = await mountEditor(ctx, { source: { id: "assets", applyEdits } });
  editor.offlineQueue = queue;

  editor.startCreate(
    { type: "Point", coordinates: [-156.6, 20.8] },
    { name: "Offline Tank", capacity: 50, status: "operational" },
  );
  const created = await editor.save();
  const queuedAdd = queue.list("assets")[0].edits.adds?.[0];
  expect(created).toMatchObject({ ok: true, outcome: "queued", queued: true, operation: "create" });
  expect(queuedAdd?.id).toBeTruthy();
  expect(String(queuedAdd?.id)).toBe(created.featureId);
  expect(ctx.getSnapshot().selectedFeatureId).toBe(created.featureId);

  editor.setFieldValue("capacity", 75);
  const updated = await editor.save();
  expect(updated.queued).toBe(true);
  expect(String(queue.list("assets")[1].edits.updates?.[0]?.id)).toBe(created.featureId);

  const deleted = await editor.deleteSelected();
  expect(deleted.queued).toBe(true);
  expect(String(queue.list("assets")[2].edits.deletes?.[0])).toBe(created.featureId);
  expect(applyEdits).not.toHaveBeenCalled();
  ctx.dispose();
});

it("<honua-editor> normalizes epoch-ms and ISO datetime source values for date inputs and round-trips on save", async () => {
  const epochMs = Date.parse("2025-01-01T00:00:00.000Z");
  const dateFeature: Feature<Point, Record<string, unknown>> = {
    type: "Feature",
    id: "date-1",
    geometry: { type: "Point", coordinates: [-156.4, 20.8] },
    properties: { inspected_at: epochMs, certified_at: "2026-03-14T12:00:00Z" },
  };
  const dateSchema: EditorFieldSchema[] = [
    { name: "inspected_at", label: "Inspected At", type: "date", required: true },
    { name: "certified_at", label: "Certified At", type: "date", required: true },
  ];
  const applyEdits = vi.fn<EditorSourceLike["applyEdits"]>().mockResolvedValue({
    rollbackOnFailure: true,
    committed: true,
    adds: [],
    updates: [{ id: "date-1", success: true }],
    deletes: [],
  });
  const ctx = createExplorationContext({ features: [dateFeature], sourceId: "assets" });
  ctx.selectFeature(dateFeature);
  const editor = await mountEditor(ctx, { schema: dateSchema, source: { id: "assets", applyEdits } });

  const epochInput = editor.querySelector<HTMLInputElement>('input[data-editor-field="inspected_at"]')!;
  const isoInput = editor.querySelector<HTMLInputElement>('input[data-editor-field="certified_at"]')!;
  expect(epochInput.value).toBe("2025-01-01");
  expect(isoInput.value).toBe("2026-03-14");
  expect(editor.validate()).toEqual({});

  epochInput.value = "2025-02-10";
  epochInput.dispatchEvent(new Event("change", { bubbles: true }));
  isoInput.value = "2026-04-01";
  isoInput.dispatchEvent(new Event("change", { bubbles: true }));
  const res = await editor.save();
  expect(res.ok).toBe(true);
  const savedProps = applyEdits.mock.calls[0][0].updates?.[0].properties;
  expect(savedProps?.inspected_at).toBe(Date.parse("2025-02-10T00:00:00.000Z"));
  expect(savedProps?.certified_at).toBe("2026-04-01T12:00:00Z");
  ctx.dispose();
});

it("<honua-editor> queues an edit whose reply was lost, and reports its outcome as unknown", async () => {
  const ctx = createExplorationContext({ features: [SAMPLE_FEATURE], sourceId: "assets" });
  ctx.selectFeature(SAMPLE_FEATURE);
  const queue = createOfflineQueue(createHonua(), { user: "ana", storage: null });
  const editor = await mountEditor(ctx, {
    source: { id: "assets", applyEdits: vi.fn().mockRejectedValue(new Error("Network offline")) },
  });
  editor.offlineQueue = queue;

  const saved = vi.fn();
  const errors: CustomEvent[] = [];
  editor.addEventListener("honua-edit-saved", saved);
  editor.addEventListener("honua-edit-error", (ev) => errors.push(ev as CustomEvent));
  editor.setFieldValue("status", "maintenance");
  const res = await editor.save();

  expect(res).toMatchObject({ ok: false, outcome: "unknown", queued: true });
  expect(queue.size("assets")).toBe(1);
  expect(queue.list("assets")[0].edits.updates?.[0].properties?.status).toBe("maintenance");
  expect(saved).not.toHaveBeenCalled();
  expect(errors[0].detail).toMatchObject({ reason: "unknown", queued: true });
  expect(editor.textContent).toContain("outcome unknown");
  ctx.dispose();
});

it("<honua-editor> rejects permanent server errors without queueing into OfflineEditQueue", async () => {
  const ctx = createExplorationContext({ features: [SAMPLE_FEATURE], sourceId: "assets" });
  ctx.selectFeature(SAMPLE_FEATURE);
  const queue = createOfflineQueue(createHonua(), { user: "ana", storage: null });
  const applyEdits = vi
    .fn<EditorSourceLike["applyEdits"]>()
    .mockRejectedValueOnce(new HonuaValidationError("Invalid network_id constraint"))
    .mockRejectedValueOnce(new HonuaError("Edit conflict", { kind: "conflict", retryable: false }))
    .mockRejectedValueOnce(new HonuaNetworkError("Connection dropped"));
  const editor = await mountEditor(ctx, { source: { id: "assets", applyEdits } });
  editor.offlineQueue = queue;

  const errorEvents: CustomEvent[] = [];
  editor.addEventListener("honua-edit-error", (ev) => errorEvents.push(ev as CustomEvent));

  editor.setFieldValue("status", "maintenance");
  const validationFailure = await editor.save();
  expect(validationFailure).toMatchObject({ ok: false, queued: false, error: "Invalid network_id constraint" });
  expect(queue.size("assets")).toBe(0);
  expect(errorEvents).toHaveLength(1);
  expect(errorEvents[0].detail).toMatchObject({ reason: "save", error: "Invalid network_id constraint" });

  const conflictFailure = await editor.save();
  expect(conflictFailure).toMatchObject({ ok: false, queued: false, error: "Edit conflict" });
  expect(queue.size("assets")).toBe(0);
  expect(errorEvents).toHaveLength(2);

  const networkQueued = await editor.save();
  expect(networkQueued).toMatchObject({ ok: false, outcome: "unknown", queued: true });
  expect(queue.size("assets")).toBe(1);
  ctx.dispose();
});

it("<honua-editor> leaves indeterminate saves unqueued if the browser loses connectivity during the save", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const ctx = createExplorationContext({ features: [SAMPLE_FEATURE], sourceId: "assets" });
  ctx.selectFeature(SAMPLE_FEATURE);
  const queue = createOfflineQueue(createHonua(), { user: "ana", storage: null });
  const applyEdits = vi.fn(async () => {
    online.mockReturnValue(false);
    throw new HonuaValidationError("Reconcile the edit", { code: "honua.edit.indeterminate" });
  });
  const editor = await mountEditor(ctx, { source: { id: "assets", applyEdits } });
  editor.offlineQueue = queue;
  editor.setFieldValue("status", "maintenance");
  await expect(editor.save()).resolves.toMatchObject({
    ok: false,
    outcome: "unknown",
    queued: false,
    error: expect.stringContaining("Reconcile the edit"),
  });
  expect(queue.size()).toBe(0);
  ctx.dispose();
});
