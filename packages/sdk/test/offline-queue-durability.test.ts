import { createHonua } from "@honua/sdk";
import { HonuaOfflineStorageError, createOfflineQueue } from "@honua/sdk/offline";
import { afterEach, expect, it, vi } from "vitest";
import { createEditServer } from "./support/edit-server.js";
import { webStorage } from "./support/web-storage.js";

const layerUrl = "https://services.example.org/rest/services/Maui/FeatureServer/0";
const add = (name: string) => ({
  adds: [{ type: "Feature" as const, geometry: null, properties: { name } }],
});
const update = (id: number, name: string) => ({
  updates: [{ type: "Feature" as const, id, properties: { name } }],
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("keeps the edits of two tabs that share a queue", () => {
  const storage = webStorage();
  const [first, second] = [createOfflineQueue({ storage }), createOfflineQueue({ storage })];
  const batches = [first.enqueue("a", add("one")), second.enqueue("a", add("two")), first.enqueue("a", add("three"))];
  const reloaded = createOfflineQueue({ storage });
  for (const queue of [first, second, reloaded]) expect(queue.pending()).toEqual(batches);
  expect(second.remove(batches[0].id)).toBe(true);
  expect(first.size()).toBe(2);
});

it("does not overwrite a batch another tab saves while this one is saving", () => {
  const entries = new Map<string, string>();
  const storage = webStorage(entries);
  const other = createOfflineQueue({ storage });
  let interleave = () => void other.enqueue("a", add("other tab"));
  const interrupted = {
    ...webStorage(entries),
    get length() {
      return entries.size;
    },
    setItem(key: string, value: string) {
      const run = interleave;
      interleave = () => {};
      run();
      entries.set(key, value);
    },
  };
  createOfflineQueue({ storage: interrupted }).enqueue("a", add("this tab"));
  const names = other.pending().map((batch) => batch.edits.adds?.[0].properties?.name);
  expect(names.sort()).toEqual(["other tab", "this tab"]);
});

it("throws a typed error and queues nothing when the storage is full", () => {
  const quota = new DOMException("exceeded the quota", "QuotaExceededError");
  const storage = Object.assign(webStorage(), {
    setItem: () => {
      throw quota;
    },
  });
  const queue = createOfflineQueue({ storage });
  let error: unknown;
  try {
    queue.enqueue("a", add("one"));
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(HonuaOfflineStorageError);
  expect(error).toMatchObject({ kind: "storage", code: "honua.offline.storage", retryable: false, cause: quota });
  expect(queue.size()).toBe(0);
});

it("throws a typed error when browser storage is missing or cannot list its keys", () => {
  vi.stubGlobal("localStorage", undefined);
  expect(() => createOfflineQueue().enqueue("a", add("one"))).toThrow(HonuaOfflineStorageError);
  const { key: _key, ...incomplete } = webStorage();
  const queue = createOfflineQueue({ storage: incomplete as ReturnType<typeof webStorage> });
  expect(() => queue.enqueue("a", add("one"))).toThrow(HonuaOfflineStorageError);
  expect(() => queue.size()).toThrow(HonuaOfflineStorageError);
});

it("sets unreadable data aside and keeps it until it is removed", async () => {
  const entries = new Map([
    ["edits", '[{"id":"old"}]'],
    ["edits/0000000000000001-a", "{broken"],
    ["edits/0000000000000002-b", '{"id":"no edits","sourceId":"a"}'],
  ]);
  const original = new Map(entries);
  const queue = createOfflineQueue({ storage: webStorage(entries), storageKey: "edits" });
  const batch = queue.enqueue("a", add("one"));
  expect(queue.pending()).toEqual([batch]);
  expect(queue.unreadable()).toEqual([...original].map(([id, value]) => ({ id, value })));
  queue.clear();
  expect(entries).toEqual(original);
  expect(queue.remove("edits/0000000000000001-a")).toBe(true);
  expect(queue.unreadable()).toHaveLength(2);
});

it("keeps the order of batches queued in the same millisecond beside an unreadable entry", () => {
  vi.spyOn(Date, "now").mockReturnValue(1);
  const queue = createOfflineQueue({ storage: webStorage(new Map([["edits/zzz", "{broken"]])), storageKey: "edits" });
  const batches = Array.from({ length: 12 }, (_, index) => queue.enqueue("a", add(`edit ${index}`)));
  expect(queue.pending()).toEqual(batches);
});

it("replays independent batches past a rejected one and holds the batches that depend on it", async () => {
  const server = createEditServer([{ OBJECTID: 1, name: "one" }]);
  await using client = createHonua({ fetch: server.fetch });
  const source = await client.open(layerUrl);
  const queue = createOfflineQueue({ storage: webStorage() });
  const rejected = queue.enqueue(source.id, update(99, "missing"));
  const dependent = queue.enqueue(source.id, { updates: update(99, "again").updates, deletes: [1] });
  const alsoDependent = queue.enqueue(source.id, update(1, "after the held delete"));
  queue.enqueue(source.id, add("two"));
  const results = await queue.flush(source);
  expect(results.map(({ result }) => result.committed)).toEqual([false, true]);
  expect(queue.pending()).toEqual([rejected, dependent, alsoDependent]);
  expect([...server.rows.values()].map((row) => row.name)).toEqual(["one", "two"]);
});

it.each([400, 409, 500])("continues past a batch refused with HTTP %i and reports the refusal", async (status) => {
  const server = createEditServer();
  let calls = 0;
  await using client = createHonua({
    fetch: async (input, init) => {
      calls += 1;
      return calls === 1
        ? Response.json({ error: { code: status, message: "Refused by the layer" } }, { status })
        : server.fetch(input, init);
    },
  });
  const source = await client.open(layerUrl);
  const queue = createOfflineQueue({ storage: webStorage() });
  const refused = queue.enqueue(source.id, add("refused"));
  queue.enqueue(source.id, add("accepted"));
  await expect(queue.flush(source)).rejects.toMatchObject({ status, message: "Refused by the layer" });
  expect(queue.pending()).toMatchObject([refused]);
  expect([...server.rows.values()].map((row) => row.name)).toEqual(["accepted"]);
});

it.each([401, 503])("stops at HTTP %i, which would refuse the other batches as well", async (status) => {
  const fetch = vi.fn(async () => new Response("", { status }));
  await using client = createHonua({ fetch });
  const source = await client.open(layerUrl);
  const queue = createOfflineQueue({ storage: webStorage() });
  queue.enqueue(source.id, add("one"));
  queue.enqueue(source.id, add("two"));
  await expect(queue.flush(source)).rejects.toMatchObject({ status });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(queue.size()).toBe(2);
});

it("applies a batch once when the page reloads after the server saved it", async () => {
  const server = createEditServer();
  await using client = createHonua({ fetch: server.fetch });
  const source = await client.open(layerUrl);
  const storage = webStorage();
  const beforeReload = createOfflineQueue({ storage });
  const batch = beforeReload.enqueue(source.id, add("one"));
  beforeReload.enqueue(source.id, add("two"));
  const neverAnswered = {
    ...source,
    applyEdits: (...args: Parameters<typeof source.applyEdits>) =>
      source.applyEdits(...args).then(() => new Promise<never>(() => {})),
  };
  void beforeReload.flush(neverAnswered);
  await vi.waitFor(() => expect(server.rows.size).toBe(1));

  const afterReload = createOfflineQueue({ storage });
  expect(afterReload.size()).toBe(2);
  await afterReload.flush(source);
  expect([...server.rows.values()].map((row) => row.name)).toEqual(["one", "two"]);
  expect(server.requests.slice(0, 2).map(({ key }) => key)).toEqual([batch.id, batch.id]);
  expect(afterReload.size()).toBe(0);
});

it("replays an edit under the key of its first attempt", async () => {
  const server = createEditServer();
  await using client = createHonua({ fetch: server.fetch });
  const source = await client.open(layerUrl);
  server.loseReplies(1);
  await expect(source.applyEdits(add("one"), { idempotencyKey: "first-attempt" })).rejects.toMatchObject({
    kind: "network",
  });
  const queue = createOfflineQueue({ storage: webStorage() });
  expect(queue.enqueue(source.id, add("one"), { idempotencyKey: "first-attempt" }).id).toBe("first-attempt");
  await queue.flush(source);
  expect(server.rows.size).toBe(1);
});

it.each(["by default", "explicitly"])("lets one tab replay at a time when localStorage is used %s", async (choice) => {
  vi.stubGlobal("localStorage", webStorage());
  const options = choice === "explicitly" ? { storage: localStorage } : {};
  let tail: Promise<unknown> = Promise.resolve();
  const request = vi.fn((_name: string, _options: unknown, run: () => Promise<unknown>) => {
    tail = tail.then(run);
    return tail;
  });
  vi.stubGlobal("navigator", { locks: { request } });
  const applyEdits = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { rollbackOnFailure: true, committed: true, adds: [{ success: true }], updates: [], deletes: [] };
  });
  await using client = createHonua();
  const source = { ...(await client.open({ id: "a", features: [] })), applyEdits };
  const tabs = [createOfflineQueue(options), createOfflineQueue(options)];
  tabs[0].enqueue("a", add("one"));
  await Promise.all(tabs.map((queue) => queue.flush(source)));
  expect(request).toHaveBeenCalledTimes(2);
  expect(applyEdits).toHaveBeenCalledTimes(1);
});
