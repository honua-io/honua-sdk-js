// @vitest-environment jsdom
import { type EditResult, HonuaHttpError, HonuaNetworkError, HonuaValidationError, createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import type { Feature, Geometry } from "geojson";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEditServer } from "../../sdk/test/support/edit-server.js";
import { createExplorationContext } from "../src/context.js";
import { type HonuaEditorElement, registerHonuaEditor } from "../src/editor.js";

const layerUrl = "https://services.example.org/rest/services/Maui/FeatureServer/0";
const point: Geometry = { type: "Point", coordinates: [-156.4, 20.8] };
const row = { OBJECTID: 7, name: "Pump A", status: "open", capacity: 10 };
const feature: Feature = { type: "Feature", id: 7, geometry: point, properties: row };

async function openEditor(rows: Parameters<typeof createEditServer>[0] = [row]) {
  const server = createEditServer(rows);
  const client = createHonua({ fetch: server.fetch });
  const source = await client.open(layerUrl);
  const context = createExplorationContext({ features: [feature], sourceId: source.id });
  context.selectFeature(feature);
  const editor = document.createElement("honua-editor") as HonuaEditorElement;
  Object.assign(editor, { source, context });
  document.body.appendChild(editor);
  const errors: Record<string, unknown>[] = [];
  editor.addEventListener("honua-edit-error", (event) => errors.push((event as CustomEvent).detail));
  const sent = (name: string, index = 0) => JSON.parse(server.requests[index].form.get(name) ?? "[]");
  const keys = () => server.requests.map(({ key }) => key);
  return { client, server, source, context, editor, errors, sent, keys };
}

beforeEach(() => {
  registerHonuaEditor();
  document.body.innerHTML = "";
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("saves only the changed field and keeps a colleague's change to another one", async () => {
  const { server, editor, sent, keys } = await openEditor();
  editor.setFieldValue("name", "Pump B");
  server.rows.set(7, { ...row, status: "closed" });
  expect(await editor.save()).toMatchObject({ ok: true, outcome: "saved" });
  expect(sent("updates")).toEqual([{ attributes: { OBJECTID: 7, name: "Pump B" } }]);
  expect(server.rows.get(7)).toEqual({ ...row, name: "Pump B", status: "closed" });
  expect(keys()).toEqual([expect.any(String)]);
});

it("keeps a colleague's change that arrived in the context while the draft was open", async () => {
  const { context, editor } = await openEditor();
  editor.setFieldValue("name", "Pump B");
  context.upsertFeature({ ...feature, properties: { ...row, status: "closed" } });
  await editor.save();
  expect(context.getSnapshot().allFeatures[0]).toMatchObject({
    geometry: point,
    properties: { name: "Pump B", status: "closed" },
  });
  expect(editor.draftProperties).toMatchObject({ name: "Pump B", status: "closed" });
});

it("sends the shape only when it was edited", async () => {
  const { editor, sent } = await openEditor();
  editor.setGeometry({ type: "Point", coordinates: [1, 2] });
  expect(editor.isDirty).toBe(true);
  expect(await editor.save()).toMatchObject({ outcome: "saved", feature: { geometry: { coordinates: [1, 2] } } });
  expect(sent("updates")).toEqual([{ attributes: { OBJECTID: 7 }, geometry: expect.objectContaining({ x: 1, y: 2 }) }]);
  expect(editor.isDirty).toBe(false);
});

it("sends nothing when nothing changed", async () => {
  const { server, editor } = await openEditor();
  expect(await editor.save()).toMatchObject({ ok: true, outcome: "unchanged", featureId: "7" });
  expect(server.requests).toHaveLength(0);
});

it("creates one record when the first reply is lost and the user saves again", async () => {
  const { server, context, editor, errors, keys } = await openEditor([]);
  editor.startCreate(point, { name: "Well" });
  server.loseReplies(1);
  expect(await editor.save()).toMatchObject({ ok: false, outcome: "unknown", queued: false });
  expect(errors).toMatchObject([{ reason: "unknown", operation: "create" }]);
  expect(editor.textContent).toContain("Outcome unknown");
  expect(context.getSnapshot().allFeatures).toHaveLength(1);

  editor.reset();
  editor.setFieldValue("name", "Well 2");
  expect(await editor.save()).toMatchObject({ ok: true, outcome: "saved", featureId: "1" });
  expect(new Set(keys()).size).toBe(1);
  expect(server.rows.size).toBe(1);
  expect(server.rows.get(1)).toMatchObject({ name: "Well" });

  expect(editor).toMatchObject({ isCreating: false, isDirty: true });
  expect(await editor.save()).toMatchObject({ operation: "update", outcome: "saved" });
  expect(server.rows.size).toBe(1);
  expect(server.rows.get(1)).toMatchObject({ name: "Well 2" });
});

it("replays a queued edit under the key of the lost first attempt", async () => {
  const { client, server, source, editor, keys } = await openEditor([]);
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  editor.offlineQueue = queue;
  editor.startCreate(point, { name: "Well" });
  server.loseReplies(1);
  expect(await editor.save()).toMatchObject({ ok: false, outcome: "unknown", queued: true });
  await queue.replay(source);
  expect(server.rows.size).toBe(1);
  expect(new Set(keys()).size).toBe(1);
  expect(queue.size()).toBe(0);
});

it("stays unknown when the server refuses the repeat of an unanswered save", async () => {
  const { source, editor } = await openEditor();
  const applyEdits = vi
    .fn()
    .mockRejectedValueOnce(new TypeError("Failed to fetch"))
    .mockRejectedValueOnce(Object.assign(new Error("The first request is still running"), { status: 409 }))
    .mockImplementation(source.applyEdits.bind(source));
  editor.source = { id: source.id, applyEdits };
  editor.setFieldValue("name", "Pump B");
  expect((await editor.save()).outcome).toBe("unknown");
  expect((await editor.save()).outcome).toBe("unknown");
  expect((await editor.save()).outcome).toBe("saved");
  const [first, ...repeats] = applyEdits.mock.calls;
  expect(repeats).toEqual([first, first]);
});

it("keeps an unanswered edit while another feature is selected", async () => {
  const { server, context, editor, keys } = await openEditor();
  const other: Feature = { ...feature, id: 8, properties: { ...row, OBJECTID: 8 } };
  context.upsertFeature(other);
  editor.setFieldValue("name", "Pump B");
  server.loseReplies(1);
  await editor.save();
  context.selectFeature(other);
  await vi.waitFor(() => expect(editor.draftProperties.OBJECTID).toBe(8));
  expect(await editor.save()).toMatchObject({ outcome: "unchanged" });
  context.selectFeature(feature);
  await vi.waitFor(() => expect(editor.draftProperties.name).toBe("Pump B"));
  expect(await editor.save()).toMatchObject({ outcome: "saved", featureId: "7" });
  expect(new Set(keys()).size).toBe(1);
  expect(context.getSnapshot().allFeatures.find(({ id }) => id === 7)?.properties?.name).toBe("Pump B");
  expect(editor.isDirty).toBe(false);
});

it("does not say that a save failed when the fetch function followed a redirect", async () => {
  const { editor } = await openEditor();
  const followed = Object.defineProperty(Response.json({}), "redirected", { value: true });
  const source = await createHonua({ fetch: async () => followed }).open(layerUrl);
  Object.assign(editor, { source });
  editor.setFieldValue("name", "Pump B");
  expect(await editor.save()).toMatchObject({ ok: false, outcome: "unknown" });
});

it("does not send a new record again when the source cannot recognise a repeat", async () => {
  const { context, editor } = await openEditor();
  const fetch = vi.fn(async () => {
    throw new TypeError("connection reset");
  });
  const client = createHonua({ fetch });
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  const source = await client.open("https://example.org/wfs/parcels");
  Object.assign(editor, { source, offlineQueue: queue });
  editor.startCreate(point, { name: "Well" });
  const unknown = { ok: false, outcome: "unknown", queued: false, needsReconciliation: true };
  expect(await editor.save()).toMatchObject(unknown);
  expect(await editor.save()).toMatchObject(unknown);
  expect(editor.textContent).toContain("Check the source");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(queue.size()).toBe(0);

  editor.cancelCreate();
  expect(editor.isCreating).toBe(false);
  expect(context.getSnapshot().allFeatures).toHaveLength(1);
});

it("repeats an unanswered delete under the same key", async () => {
  const { server, context, editor, keys } = await openEditor();
  server.loseReplies(1);
  expect(await editor.deleteSelected()).toMatchObject({ ok: false, outcome: "unknown" });
  expect(context.getSnapshot().allFeatures).toHaveLength(1);
  expect(await editor.deleteSelected()).toMatchObject({ ok: true, outcome: "saved" });
  expect(new Set(keys()).size).toBe(1);
  expect(context.getSnapshot().allFeatures).toHaveLength(0);
});

it("creates one record when save is clicked twice", async () => {
  const { server, editor } = await openEditor([]);
  editor.startCreate(point, { name: "Well" });
  const [first, second] = await Promise.all([editor.save(), editor.save()]);
  expect(first).toMatchObject({ ok: true, outcome: "saved" });
  expect(second).toMatchObject({ ok: false, error: "A save is already running" });
  expect(server.rows.size).toBe(1);
});

it("keeps what the user typed while the save was running", async () => {
  const { server, editor } = await openEditor();
  editor.setFieldValue("name", "Pump B");
  const saving = editor.save();
  editor.setFieldValue("status", "closed");
  await saving;
  expect(editor.isDirty).toBe(true);
  expect(editor.draftProperties).toMatchObject({ name: "Pump B", status: "closed" });
  await editor.save();
  expect(server.rows.get(7)).toEqual({ ...row, name: "Pump B", status: "closed" });
});

it("does not disturb the draft of another feature selected while the save was running", async () => {
  const { source, context, editor } = await openEditor();
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  editor.source = {
    id: source.id,
    applyEdits: async (...args) => {
      await answered;
      return source.applyEdits(...args);
    },
  };
  const other: Feature = { ...feature, id: 8, properties: { ...row, OBJECTID: 8, name: "Pump C" } };
  context.upsertFeature(other);
  editor.setFieldValue("name", "Pump B");
  const saving = editor.save();
  context.selectFeature(other);
  await vi.waitFor(() => expect(editor.draftProperties.name).toBe("Pump C"));
  editor.setFieldValue("status", "closed");
  answer();
  await saving;
  expect(editor.draftProperties).toMatchObject({ name: "Pump C", status: "closed" });
  expect(context.getSnapshot().selectedFeatureId).toBe("8");
});

it("reports an error and saves nothing when no source is connected", async () => {
  const { client, context, editor, errors } = await openEditor();
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  Object.assign(editor, { source: null, offlineQueue: queue });
  editor.setFieldValue("name", "Pump B");
  expect(await editor.save()).toMatchObject({ ok: false, outcome: "failed", error: "No connected source" });
  expect(await editor.deleteSelected()).toMatchObject({ ok: false, error: "No connected source" });
  expect(errors).toHaveLength(2);
  expect(context.getSnapshot().allFeatures[0].properties).toEqual(row);
  expect(queue.size()).toBe(0);
  expect(editor.isDirty).toBe(true);
});

it("reports a queue that could not store the edit", async () => {
  const { context, editor } = await openEditor();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const enqueue = () => {
    throw new Error("Storage is full");
  };
  editor.offlineQueue = { enqueue };
  editor.setFieldValue("name", "Pump B");
  expect(await editor.save()).toMatchObject({ ok: false, outcome: "failed", error: "Storage is full" });
  expect(context.getSnapshot().allFeatures[0].properties).toEqual(row);
  expect(editor.isDirty).toBe(true);
});

async function openQueue() {
  const setup = await openEditor([]);
  const queue = createOfflineQueue(setup.client, { user: "ana", storage: null });
  setup.editor.offlineQueue = queue;
  return { ...setup, queue };
}

async function createOffline(defaults = {}, rows: Parameters<typeof openEditor>[0] = []) {
  const setup = await openEditor(rows);
  const queue = createOfflineQueue(setup.client, { user: "ana", storage: null });
  setup.editor.offlineQueue = queue;
  const connection = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  setup.editor.startCreate(point, { name: "Well", ...defaults });
  expect(await setup.editor.save()).toMatchObject({ outcome: "queued", operation: "create" });
  connection.mockReturnValue(true);
  return { ...setup, queue };
}

describe("a feature that was created offline", () => {
  it("is changed online under the id that the server gave it", async () => {
    const { server, source, editor, queue, sent } = await createOffline();
    await queue.replay(source);
    editor.setFieldValue("name", "Well 2");
    expect(await editor.save()).toMatchObject({ ok: true, outcome: "saved", operation: "update" });
    expect(sent("updates", 1)).toEqual([{ attributes: { OBJECTID: 1, name: "Well 2" } }]);
    expect(server.rows.get(1)).toMatchObject({ name: "Well 2" });
  });

  it("is deleted online under the id that the server gave it", async () => {
    const { server, source, editor, queue } = await createOffline();
    await queue.replay(source);
    expect(await editor.deleteSelected()).toMatchObject({ ok: true, outcome: "saved", operation: "delete" });
    expect(server.rows.size).toBe(0);
  });
});

describe("a feature whose id from the server is not known", () => {
  it("has a change wait in the queue while its create waits there", async () => {
    const { server, source, editor, queue } = await createOffline();
    editor.setFieldValue("name", "Well 2");
    expect(await editor.save()).toMatchObject({ ok: true, outcome: "queued", operation: "update" });
    expect(server.requests).toHaveLength(0);
    await queue.replay(source);
    expect(server.rows.get(1)).toMatchObject({ name: "Well 2" });
  });

  it("is not changed online when nothing knows the id that the server gave it", async () => {
    const { server, source, editor, queue } = await createOffline();
    await queue.replay(source);
    queue.clear();
    editor.setFieldValue("name", "Well 2");
    expect(await editor.save()).toMatchObject({ ok: false, outcome: "failed", error: expect.stringContaining("id") });
    expect(server.requests).toHaveLength(1);
    expect(editor.isDirty).toBe(true);
  });
});

describe("a feature with an id that the app chose", () => {
  it.each(["replayed", "waiting"])("is not changed after its %s create was cleared", async (state) => {
    const { server, source, editor, queue } = await createOffline({ id: "well-a" });
    if (state === "replayed") await queue.replay(source);
    const earlier = server.requests.length;
    queue.clear();
    editor.setFieldValue("name", "Well 2");
    const refused = { ok: false, outcome: "failed", error: expect.stringContaining("Load the record again") };
    expect(await editor.save()).toMatchObject(refused);
    expect(await editor.deleteSelected()).toMatchObject(refused);
    expect(server.requests).toHaveLength(earlier);

    editor.startCreate(point, { id: "well-a", name: "Well 3" });
    await editor.save();
    expect(queue.followCreates(source.id, { deletes: ["well-a"] }).hasForgottenId).toBe(false);
  });

  it("is changed when it is a number, which can also be the id of a row on the server", async () => {
    const { server, editor, queue, context } = await createOffline({ id: 7 }, [row]);
    queue.clear();
    context.selectFeature(feature);
    editor.setFieldValue("name", "Pump B");
    expect(await editor.save()).toMatchObject({ outcome: "saved" });
    expect(server.rows.get(7)).toMatchObject({ name: "Pump B" });
  });
});

const updated = { committed: true, adds: [], updates: [{ success: true }], deletes: [] };

const lost = new HonuaNetworkError("The reply was lost");

describe("a cleared create that the server may have applied", () => {
  it.each<[string, () => Promise<EditResult>]>([
    ["keeps its id", async () => ({ ...updated, adds: [{ id: "well-a", success: true }], updates: [] })],
    ["does not answer", () => Promise.reject(lost)],
  ])("can still be changed when the server %s after the queue was cleared", async (_what, answer) => {
    const { source, editor, queue } = await createOffline({ id: "well-a" });
    const applyEdits = vi.spyOn(source, "applyEdits").mockImplementation(() => {
      queue.clear();
      return answer();
    });
    await queue.replay(source).catch(() => {});
    applyEdits.mockResolvedValue(updated);
    editor.setFieldValue("name", "Well 2");
    expect(await editor.save()).toMatchObject({ outcome: "saved", operation: "update" });
  });

  it.each([
    ["does not answer", lost],
    ["fails in the middle", new HonuaHttpError(500, "Failed")],
  ])("can still be changed when the server %s", async (_what, failure) => {
    const { source, editor, queue } = await createOffline({ id: "well-a" });
    const applyEdits = vi.spyOn(source, "applyEdits").mockRejectedValue(failure);
    await expect(queue.replay(source)).rejects.toThrow(failure.message);
    queue.clear();
    applyEdits.mockResolvedValue(updated);
    editor.setFieldValue("name", "Well 2");
    expect(await editor.save()).toMatchObject({ outcome: "saved", operation: "update" });
  });
});

it("changes a feature whose create was sent without an answer, queued and cleared", async () => {
  const { source, editor, queue } = await openQueue();
  const applyEdits = vi.spyOn(source, "applyEdits").mockRejectedValue(lost);
  editor.startCreate(point, { id: "well-a", name: "Well" });
  expect(await editor.save()).toMatchObject({ outcome: "unknown", queued: true });
  queue.clear();
  applyEdits.mockResolvedValue(updated);
  editor.setFieldValue("name", "Well 2");
  expect(await editor.save()).toMatchObject({ outcome: "saved", operation: "update" });
});

it("refuses to change a feature whose create the server refused before it was cleared", async () => {
  const { source, editor, queue } = await createOffline({ id: "well-a" });
  vi.spyOn(source, "applyEdits").mockRejectedValue(new HonuaValidationError("The name is too long"));
  await expect(queue.replay(source)).rejects.toThrow("too long");
  queue.clear();
  editor.setFieldValue("name", "Well 2");
  expect(await editor.save()).toMatchObject({ outcome: "failed", error: expect.stringContaining("Load the record") });
});

it.each(["online", "offline"])(
  "repeats a change under its first key from the queue, saved again %s",
  async (network) => {
    const { source, editor, queue } = await createOffline();
    await queue.replay(source);
    const keys: (string | undefined)[] = [];
    const applyEdits = vi.fn(async (_edits: unknown, options?: { idempotencyKey?: string }) => {
      keys.push(options?.idempotencyKey);
      throw new HonuaNetworkError("The reply was lost");
    });
    editor.source = { ...source, applyEdits };
    editor.setFieldValue("name", "Well 2");
    if (network === "offline") {
      vi.spyOn(queue, "enqueue").mockImplementationOnce(() => {
        throw new Error("Storage is full");
      });
      await editor.save();
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    }
    await editor.save();
    const [{ id, idempotencyKey = id, edits }] = queue.pending();
    expect(idempotencyKey).toBe(keys[0]);
    expect(edits.updates).toMatchObject([{ id: 1 }]);
  },
);

it("queues an unanswered change with the time at which it was first sent", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-01-01T00:00:00.000Z") });
  const { source, editor, queue } = await createOffline();
  await queue.replay(source);
  const applyEdits = vi.fn().mockRejectedValue(new HonuaNetworkError("The reply was lost"));
  editor.source = { ...source, applyEdits };
  editor.setFieldValue("name", "Well 2");
  const refusal = vi.spyOn(queue, "enqueue").mockImplementationOnce(() => {
    throw new Error("Storage is full");
  });
  await editor.save();
  expect(refusal).toHaveBeenCalledOnce();
  vi.setSystemTime(Date.parse("2026-01-01T20:00:00.000Z"));
  await editor.save();
  expect(queue.pending()).toMatchObject([{ mayBeApplied: true, firstSentAt: "2026-01-01T00:00:00.000Z" }]);
});

it.each(["the context", "a page of the table"])("sends no change of a record of %s without an id", async (origin) => {
  const { server, context, editor } = await openEditor();
  const record: Feature = { type: "Feature", geometry: point, properties: { name: "Pump C" } };
  if (origin === "the context") context.setFeatures([record]);
  context.selectFeature(origin === "the context" ? context.getSnapshot().allFeatures[0] : record);
  await vi.waitFor(() => expect(editor.draftProperties).toMatchObject({ name: "Pump C" }));
  editor.setFieldValue("name", "Pump D");
  const refused = { ok: false, outcome: "failed", error: expect.stringContaining("no id") };
  expect(await editor.save()).toMatchObject(refused);
  expect(await editor.deleteSelected()).toMatchObject(refused);
  expect(server.requests).toEqual([]);
  expect(editor.textContent).toContain("no id");
  expect(editor.draftProperties).toMatchObject({ name: "Pump D" });
});
