import { createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import { describe, expect, it, vi } from "vitest";
import { createEditServer } from "./support/edit-server.js";
import { webStorage } from "./support/web-storage.js";

const layerUrl = "https://services.example.org/rest/services/Maui/FeatureServer/0";
const TEMPORARY_ID = "offline-1";

type Id = string | number;
const create = (name: string, id: Id = TEMPORARY_ID) => ({
  adds: [{ type: "Feature" as const, id, geometry: null, properties: { name } }],
});
const update = (name: string, id: Id = TEMPORARY_ID) => ({
  updates: [{ type: "Feature" as const, id, properties: { name } }],
});

async function setUp(rows: readonly Record<string, unknown>[] = [{ OBJECTID: 40, name: "existing" }]) {
  const server = createEditServer(rows);
  const client = createHonua({ fetch: server.fetch });
  const source = await client.open(layerUrl);
  const storage = webStorage();
  const names = () => Object.fromEntries([...server.rows].map(([id, row]) => [id, row.name]));
  return { client, server, source, storage, names, queue: createOfflineQueue(client, { user: "ana", storage }) };
}

it("applies edits queued before the create was sent to the feature the server created", async () => {
  const { source, queue, names } = await setUp();
  queue.enqueue(source.id, create("first"));
  queue.enqueue(source.id, update("second"));
  queue.enqueue(source.id, create("other", "offline-2"));
  queue.enqueue(source.id, { ...update("third"), deletes: ["offline-2"] });
  await queue.flush(source);
  expect(names()).toEqual({ 40: "existing", 41: "third" });
  expect(queue.size()).toBe(0);
});

it("applies edits queued after the create was sent, also after a reload", async () => {
  const { client, source, storage, queue, names } = await setUp();
  queue.enqueue(source.id, create("first"));
  await queue.flush(source);
  const reloaded = createOfflineQueue(client, { user: "ana", storage });
  expect(reloaded.enqueue(source.id, update("second")).edits.updates).toMatchObject([{ id: 41 }]);
  await reloaded.flush(source);
  expect(names()).toEqual({ 40: "existing", 41: "second" });
  reloaded.enqueue(source.id, { deletes: [TEMPORARY_ID] });
  await reloaded.flush(source);
  expect(names()).toEqual({ 40: "existing" });
  expect(reloaded.unreadable()).toEqual([]);
});

/** Stores nothing more once the page is gone. */
function closingPage(entries: Map<string, string>, isLastWrite: (key: string) => boolean) {
  let isClosed = false;
  const storage = webStorage(entries);
  const change = (key: string, apply: () => void) => {
    if (isClosed) throw new Error("the page is gone");
    apply();
    isClosed = isLastWrite(key);
  };
  return {
    ...storage,
    get length() {
      return entries.size;
    },
    setItem: (key: string, value: string) => change(key, () => entries.set(key, value)),
    removeItem: (key: string) => change(key, () => entries.delete(key)),
  };
}

it.each([1, 2, 3])("loses no edit when the page closes after storage change %i of a replay", async (lastChange) => {
  const { client, server, source, names } = await setUp();
  const entries = new Map<string, string>();
  const before = createOfflineQueue(client, { user: "ana", storage: webStorage(entries) });
  before.enqueue(source.id, create("first"));
  before.enqueue(source.id, update("second"));
  let changes = 0;
  const closing = createOfflineQueue(client, {
    user: "ana",
    storage: closingPage(entries, () => ++changes === lastChange),
  });
  await expect(closing.flush(source)).rejects.toThrow();
  await createOfflineQueue(client, { user: "ana", storage: webStorage(entries) }).flush(source);
  expect(names()).toEqual({ 40: "existing", 41: "second" });
  expect(server.rows.size).toBe(2);
});

it("follows the ID in the object ID attribute, also when it is a custom field", async () => {
  const { source, queue, server } = await setUp();
  queue.enqueue(source.id, create("first"));
  queue.enqueue(source.id, {
    updates: [{ type: "Feature", properties: { OBJECTID: TEMPORARY_ID, name: TEMPORARY_ID } }],
  });
  await queue.flush(source);
  expect(server.rows.get(41)).toMatchObject({ name: TEMPORARY_ID });

  const sent: Record<string, unknown>[] = [];
  const customClient = createHonua({
    fetch: async (_input, init) => {
      const form = new URLSearchParams(String(init?.body));
      if (form.has("adds")) return Response.json({ addResults: [{ objectId: 7, success: true }] });
      sent.push(...JSON.parse(form.get("updates") ?? "[]"));
      return Response.json({ updateResults: [{ objectId: 7, success: true }] });
    },
  });
  const custom = await customClient.open({ url: layerUrl, objectIdField: "RowKey" });
  const customQueue = createOfflineQueue(customClient, { user: "ana", storage: null });
  customQueue.enqueue(custom.id, create("first"));
  customQueue.enqueue(custom.id, {
    updates: [{ type: "Feature", id: TEMPORARY_ID, properties: { RowKey: TEMPORARY_ID, name: "second" } }],
  });
  await customQueue.flush(custom);
  expect(sent).toEqual([{ attributes: { RowKey: 7, name: "second" } }]);
});

it("gives a changed edit a new key and keeps the batch's ID", async () => {
  const { source, queue, server } = await setUp();
  queue.enqueue(source.id, create("first"));
  const tried = queue.enqueue(source.id, update("second"), { idempotencyKey: "tried-with-the-temporary-id" });
  const untouched = queue.enqueue(source.id, update("same", 40));
  const results = await queue.flush(source);
  expect(results.map(({ batchId }) => batchId)).toContain(tried.id);
  expect(tried.id).toBe("tried-with-the-temporary-id");
  expect(server.requests[1].key).not.toBe(tried.id);
  expect(server.requests[2].key).toBe(untouched.id);
});

it("follows the newest feature when a temporary ID is used again", async () => {
  const { source, queue, names } = await setUp();
  for (const name of ["one", "two"]) {
    queue.enqueue(source.id, create(name, -1));
    queue.enqueue(source.id, update(`${name} changed`, -1));
  }
  await queue.flush(source);
  expect(names()).toEqual({ 40: "existing", 41: "one changed", 42: "two changed" });
  queue.enqueue(source.id, create("three", -1));
  queue.enqueue(source.id, update("three changed", -1));
  await queue.flush(source);
  expect(names()).toMatchObject({ 42: "two changed", 43: "three changed" });
});

it.each([1, 2, 3])(
  "never edits the older feature of a reused ID when the page closes after change %i",
  async (last) => {
    const { client, source, names } = await setUp();
    const entries = new Map<string, string>();
    const before = createOfflineQueue(client, { user: "ana", storage: webStorage(entries) });
    before.enqueue(source.id, create("one"));
    before.enqueue(source.id, update("one changed"));
    before.enqueue(source.id, create("two"));
    let changes = 0;
    const closing = createOfflineQueue(client, {
      user: "ana",
      storage: closingPage(entries, () => ++changes === last),
    });
    await expect(closing.flush(source)).rejects.toThrow();
    const after = createOfflineQueue(client, { user: "ana", storage: webStorage(entries) });
    after.enqueue(source.id, update("two changed"));
    await after.flush(source);
    expect(names()).toEqual({ 40: "existing", 41: "one changed", 42: "two changed" });
  },
);

it("forgets the IDs of created features when the queue is cleared", async () => {
  const { source, queue } = await setUp();
  queue.enqueue(source.id, create("first"));
  await queue.flush(source);
  queue.clear("other");
  expect(queue.enqueue(source.id, update("second")).edits.updates).toMatchObject([{ id: 41 }]);
  queue.clear();
  expect(queue.enqueue(source.id, update("second")).edits.updates).toMatchObject([{ id: TEMPORARY_ID }]);
});

it("leaves the row alone whose ID a copied feature still carried", async () => {
  const { source, queue, names } = await setUp();
  queue.enqueue(source.id, create("copy", 40));
  await queue.flush(source);
  queue.enqueue(source.id, update("original", 40));
  await queue.flush(source);
  expect(names()).toEqual({ 40: "original", 41: "copy" });
});

it("keeps later edits on the temporary ID while the create is refused", async () => {
  const { source, queue } = await setUp();
  vi.spyOn(source, "applyEdits").mockImplementation(async () => ({
    rollbackOnFailure: true,
    committed: false,
    adds: [{ id: 41, success: false }],
    updates: [],
    deletes: [],
  }));
  const batches = [queue.enqueue(source.id, create("first")), queue.enqueue(source.id, update("second"))];
  await queue.flush(source);
  expect(queue.pending()).toEqual(batches);
});

it("does not mix up the created features of two sources", async () => {
  const { source, queue } = await setUp();
  queue.enqueue(source.id, create("first"));
  await queue.flush(source);
  expect(queue.enqueue("other", update("second")).edits.updates).toMatchObject([{ id: TEMPORARY_ID }]);
});

it("follows a create that was accepted while another row of its batch was refused", async () => {
  const { source, queue, names } = await setUp();
  const missing = { type: "Feature" as const, id: 99, properties: { name: "missing" } };
  queue.enqueue(source.id, { ...create("first"), updates: [...update("second").updates, missing] });
  await queue.flush(source, { rollbackOnFailure: false });
  expect(queue.pending()).toMatchObject([{ edits: { adds: [], updates: [{ id: 99 }] } }]);
  expect(names()).toEqual({ 40: "existing", 41: "second" });
});

it("keeps edits on a temporary ID that a refused create of the same batch still needs", async () => {
  const { source, queue } = await setUp();
  vi.spyOn(source, "applyEdits").mockImplementation(async () => ({
    rollbackOnFailure: false,
    committed: true,
    adds: [{ id: 41, success: true }, { success: false }],
    updates: [],
    deletes: [],
  }));
  queue.enqueue(source.id, { adds: [...create("one").adds, ...create("two").adds] });
  queue.enqueue(source.id, update("two changed"));
  await queue.flush(source, { rollbackOnFailure: false });
  expect(queue.pending().at(-1)?.edits.updates).toMatchObject([{ id: TEMPORARY_ID }]);
});

const add = create("first").adds[0];
const change = { ...update("second").updates[0], geometry: { type: "Point" as const, coordinates: [1, 2] } };

describe("a batch that also changes the feature it creates", () => {
  it("creates the feature as changed, and names no temporary id in an update", async () => {
    const { server, source, names } = await setUp();
    const result = await source.applyEdits({ adds: [add], updates: [change, update("renamed", 40).updates[0]] });
    expect(names()).toEqual({ 40: "renamed", 41: "second" });
    expect(result).toMatchObject({
      committed: true,
      adds: [{ id: 41, success: true }],
      updates: [
        { id: TEMPORARY_ID, success: true },
        { id: 40, success: true },
      ],
    });
    expect(server.requests[0].form.get("updates")).not.toContain(TEMPORARY_ID);
    expect(JSON.parse(server.requests[0].form.get("adds") ?? "")).toMatchObject([{ geometry: { x: 1, y: 2 } }]);
  });

  it("finds the feature by the id attribute of the update", async () => {
    const { source, names } = await setUp();
    const byAttribute = { type: "Feature" as const, properties: { OBJECTID: TEMPORARY_ID, name: "second" } };
    await source.applyEdits({ adds: [add], updates: [byAttribute] });
    expect(names()).toEqual({ 40: "existing", 41: "second" });
  });
});

describe("a batch that creates a feature and edits rows", () => {
  it("sends nothing for a feature that it also deletes", async () => {
    const { server, source, names } = await setUp();
    const other = create("other", "offline-2").adds[0];
    const result = await source.applyEdits({ adds: [add, other], updates: [change], deletes: [TEMPORARY_ID, 40] });
    expect(names()).toEqual({ 41: "other" });
    expect(server.requests[0].form.get("deletes")).toBe("40");
    expect(result).toMatchObject({
      adds: [{ success: true }, { id: 41, success: true }],
      updates: [{ id: TEMPORARY_ID, success: true }],
      deletes: [
        { id: TEMPORARY_ID, success: true },
        { id: 40, success: true },
      ],
    });
  });

  it("leaves a stored row alone that has the id of a copied feature", async () => {
    const { source, names } = await setUp();
    await source.applyEdits({ ...create("copy", 40), ...update("renamed", 40) });
    expect(names()).toEqual({ 40: "renamed", 41: "copy" });
  });

  it("reports the change as failed when the create failed", async () => {
    const refusal = { addResults: [{ success: false, error: { code: 1000, description: "Full" } }] };
    const source = await createHonua({ fetch: async () => Response.json(refusal) }).open(layerUrl);
    expect(await source.applyEdits({ adds: [add], updates: [change] })).toMatchObject({
      committed: false,
      updates: [{ id: TEMPORARY_ID, success: false, error: "Full" }],
    });
  });
});

describe("the feature that a batch creates and changes", () => {
  it("is created as changed in a WFS transaction", async () => {
    const reply =
      '<wfs:TransactionResponse xmlns:wfs="http://www.opengis.net/wfs/2.0" xmlns:fes="http://www.opengis.net/fes/2.0"><wfs:TransactionSummary><wfs:totalInserted>1</wfs:totalInserted></wfs:TransactionSummary><wfs:InsertResults><wfs:Feature><fes:ResourceId rid="roads.41"/></wfs:Feature></wfs:InsertResults></wfs:TransactionResponse>';
    const bodies: string[] = [];
    const client = createHonua({
      fetch: async (_input, init) => {
        bodies.push(String(init?.body));
        return new Response(reply);
      },
    });
    const source = await client.open("https://services.example.org/wfs", { protocol: "wfs", typeName: "roads" });
    const result = await source.applyEdits({ adds: [add], updates: [change] });
    expect(result).toMatchObject({ committed: true, updates: [{ id: TEMPORARY_ID, success: true }] });
    expect(bodies[0]).toContain("second");
    expect(bodies[0]).not.toContain("Update");
  });

  it("leaves the queue after its replay", async () => {
    const { source, queue, names } = await setUp();
    queue.enqueue(source.id, { adds: [add], updates: [change] });
    queue.enqueue(source.id, update("third"));
    await queue.flush(source);
    expect(names()).toEqual({ 40: "existing", 41: "third" });
    expect(queue.size()).toBe(0);
  });
});

it("lets an edit of a stored feature go ahead while an unnamed create waits", async () => {
  const { source, queue } = await setUp();
  queue.enqueue(source.id, { adds: [{ type: "Feature", geometry: null, properties: { name: "first" } }] });
  const edits = { updates: [{ type: "Feature" as const, properties: { OBJECTID: 40, name: "renamed" } }] };
  expect(queue.followCreates(source.id, edits)).toEqual({ edits, waitsForCreate: false, hasForgottenId: false });
});
