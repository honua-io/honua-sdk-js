import { type HonuaClient, HonuaValidationError, createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import { expect, it, vi } from "vitest";
import { webStorage } from "./support/web-storage.js";

const layerUrl = "https://services.example.org/rest/services/Maui/FeatureServer/0";

function queueFactory(client: HonuaClient, storage = webStorage()) {
  return () => createOfflineQueue(client, { user: "ana", storage });
}

function feature(id: number, properties: Record<string, unknown> = {}) {
  return { type: "Feature" as const, id, geometry: null, properties };
}

it("rejects conflicting update identifiers before any memory mutation or GeoServices request", async () => {
  const fetch = vi.fn(async () => Response.json({}));
  await using client = createHonua({ fetch });
  const memory = await client.open({ features: [feature(7), feature(42)] });
  const remote = await client.open(layerUrl, { objectIdField: "OBJECTID" });
  for (const source of [memory, remote]) {
    for (const key of ["OBJECTID", "objectid", "ObjectID"]) {
      const edits = { adds: [feature(8)], updates: [feature(7, { [key]: 42 })] };
      await expect(source.applyEdits(edits, { rollbackOnFailure: false })).rejects.toBeInstanceOf(HonuaValidationError);
    }
  }
  expect(await memory.count()).toBe(2);
  expect(fetch).not.toHaveBeenCalled();
});

it("checks a custom ID field from metadata or explicit options and preserves unrelated attributes", async () => {
  let edits = 0;
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (!init?.body) return Response.json({ objectIdField: "RowKey" });
    edits += 1;
    const form = new URLSearchParams(String(init.body));
    expect(JSON.parse(form.get("updates")!)).toEqual([{ attributes: { id: "label", RowKey: 7 } }]);
    return Response.json({ updateResults: [{ objectId: 7, success: true }] });
  });
  await using client = createHonua({ fetch });
  const inferred = await client.open(layerUrl);
  const explicit = await client.open(layerUrl, { objectIdField: "RowKey" });
  for (const source of [inferred, explicit]) {
    await expect(source.applyEdits({ updates: [feature(7, { ROWKEY: 42 })] })).rejects.toThrow("object ID");
    await source.applyEdits({ updates: [feature(7, { id: "label" })] });
  }
  expect(edits).toBe(2);
});

it("checks attribute-only update receipts against the configured object ID field", async () => {
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
    init?.body
      ? Response.json({ updateResults: [{ objectId: 42, success: true }] })
      : Response.json({ features: [{ attributes: { id: "label", RowKey: 7 } }] }),
  );
  await using client = createHonua({ fetch });
  const source = await client.open(layerUrl, { objectIdField: "RowKey" });
  expect((await source.query()).features[0].id).toBe(7);
  await expect(
    source.applyEdits({ updates: [{ type: "Feature", geometry: null, properties: { rowkey: 7 } }] }),
  ).rejects.toMatchObject({ code: "honua.edit.indeterminate" });
});

it("allows null receipt buckets only for operations without submitted rows", async () => {
  const fetch = vi.fn(async () =>
    Response.json({
      addResults: null,
      updateResults: [{ objectId: 7, success: true }],
      deleteResults: null,
    }),
  );
  await using client = createHonua({ fetch });
  const source = await client.open(layerUrl, { objectIdField: "OBJECTID" });
  await expect(source.applyEdits({ updates: [feature(7)] })).resolves.toMatchObject({
    committed: true,
    adds: [],
    updates: [{ id: 7, success: true }],
    deletes: [],
  });
  await expect(source.applyEdits({ updates: [feature(7)], deletes: [8] })).rejects.toMatchObject({
    code: "honua.edit.indeterminate",
  });
});

const unknownOutcome = "Edit outcome unknown. Reconcile with the source before replay.";
const authError = { code: 499, message: "private server message", details: ["private server details"] };
it.each([
  {
    name: "GeoServices authentication error",
    raw: { error: authError },
    message: `GeoServices 499 requires authentication. ${unknownOutcome}`,
  },
  { name: "string code", raw: { error: { ...authError, code: "499" } } },
  { name: "other service code", raw: { error: { ...authError, code: 500 } } },
  { name: "WFS error 499", url: "https://example.org/wfs/parcels", raw: { error: authError } },
  { name: "metadata", raw: { name: "Roads" } },
  { name: "short receipt", raw: { deleteResults: [{ success: true }] } },
  { name: "wrong operation", raw: { adds: [{ success: true }, { success: true }] } },
  { name: "non-boolean", raw: { deletes: [{ success: "false" }, { success: true }] } },
  { name: "top-level error", raw: { error: "unavailable", deletes: [{ success: true }, { success: true }] } },
  {
    name: "misordered rows",
    raw: {
      deleteResults: [
        { objectId: 2, success: true },
        { objectId: 1, success: false },
      ],
    },
  },
  { name: "contradictory success flag", raw: { success: false, deletes: [{ success: true }, { success: true }] } },
  { name: "invalid commit flag", raw: { committed: "true", deletes: [{ success: true }, { success: true }] } },
  {
    name: "conflicting result aliases",
    raw: { deletes: [{ success: true }, { success: true }], deleteResults: [{ success: true }, { success: false }] },
  },
  {
    name: "successful row with an empty error description",
    raw: { deleteResults: [{ success: true, error: { code: 500, description: "" } }, { success: true }] },
  },
  {
    name: "partial commit despite atomic mode",
    raw: { committed: true, deleteResults: [{ success: true }, { success: false }] },
    atomic: true,
  },
])("holds a batch for reconciliation after $name, including across reloads", async (testCase) => {
  const { raw, atomic = false, url = layerUrl, message = unknownOutcome } = testCase;
  const fetch = vi.fn(async () => Response.json(raw));
  await using client = createHonua({ fetch });
  const source = await client.open(url);
  const load = queueFactory(client);
  const queue = load();
  const batch = queue.enqueue(source.id, { deletes: [1, 2] });
  await expect(queue.replay(source, { rollbackOnFailure: atomic })).rejects.toMatchObject({
    code: "honua.edit.indeterminate",
    message,
    retryable: false,
  });
  const restored = load();
  expect(restored.pending()).toEqual([{ ...batch, needsReconciliation: true }]);
  await expect(restored.flush(source)).rejects.toThrow("Reconcile");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(restored.remove(batch.id)).toBe(true);
});

it("leaves conflicting update receipts and ambiguous partial WFS counts intact", async () => {
  const fetch = vi.fn(async (url: RequestInfo | URL) =>
    String(url).includes("wfs")
      ? new Response("<TransactionSummary><totalUpdated>1</totalUpdated></TransactionSummary>")
      : Response.json({
          updateResults: [
            { objectId: 17, success: true },
            { objectId: 2, success: false },
          ],
        }),
  );
  await using client = createHonua({ fetch });
  for (const url of [layerUrl, "https://example.org/wfs/parcels"]) {
    const source = await client.open(url);
    const queue = queueFactory(client)();
    queue.enqueue(source.id, { updates: [feature(1), feature(2)] });
    await expect(queue.flush(source, { rollbackOnFailure: false })).rejects.toThrow("Reconcile");
    expect(queue.pending()[0].edits.updates).toHaveLength(2);
  }
});

it("serializes overlapping flush and replay without removing a failed successor", async () => {
  const ids: number[] = [];
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const id = Number(new URLSearchParams(String(init?.body)).get("deletes"));
    ids.push(id);
    return Response.json({ deleteResults: [{ objectId: id, success: id === 1 }] });
  });
  await using client = createHonua({ fetch });
  const source = await client.open(layerUrl, { objectIdField: "OBJECTID" });
  const load = queueFactory(client);
  const queue = load();
  queue.enqueue(source.id, { deletes: [1] });
  const second = queue.enqueue(source.id, { deletes: [2] });
  await Promise.all([queue.replay(source), queue.flush(source)]);
  expect(ids).toEqual([1, 2]);
  expect(load().pending()).toEqual([second]);
});

it("sends the next batch when the one before it was removed in flight", async () => {
  const sent: string[] = [];
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    sent.push(new Headers(init?.headers).get("Idempotency-Key")!);
    queue.remove(first.id);
    return Response.json({ deletes: [{ success: true }] });
  });
  await using client = createHonua({ fetch });
  const load = queueFactory(client);
  const queue = load();
  const source = await client.open(layerUrl, { objectIdField: "OBJECTID" });
  const first = queue.enqueue(source.id, { deletes: [1] });
  const second = queue.enqueue(source.id, { deletes: [2] });
  await queue.flush(source);
  expect(sent).toEqual([first.id, second.id]);
  expect(load().pending()).toEqual([]);
});

it("reuses the idempotency key on retry and generates a new key after a drained queue reload", async () => {
  const keys: string[] = [];
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    keys.push(new Headers(init?.headers).get("Idempotency-Key")!);
    return Response.json({ deletes: [{ success: keys.length > 1 }] });
  });
  await using client = createHonua({ fetch });
  const source = await client.open(layerUrl, { objectIdField: "OBJECTID" });
  const load = queueFactory(client);
  const first = load().enqueue(source.id, { deletes: [10] });
  await load().flush(source);
  await load().flush(source);
  expect(load().size()).toBe(0);
  const second = load().enqueue(source.id, { deletes: [20] });
  await load().flush(source);
  expect(keys).toEqual([first.id, first.id, second.id]);
  expect(first.id).not.toBe(second.id);
});

it("keeps only rejected operations under a new key after a partial commit", async () => {
  const keys: string[] = [];
  const requests: URLSearchParams[] = [];
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    keys.push(new Headers(init?.headers).get("Idempotency-Key")!);
    requests.push(new URLSearchParams(String(init?.body)));
    const rows = keys.length === 1 ? [{ success: true }, { success: false }] : [{ success: true }];
    return Response.json({ success: keys.length > 1, addResults: rows, updateResults: rows, deleteResults: rows });
  });
  await using client = createHonua({ fetch });
  const source = await client.open(layerUrl, { objectIdField: "OBJECTID" });
  const load = queueFactory(client);
  const first = load().enqueue(source.id, {
    adds: [feature(10), feature(20)],
    updates: [feature(3), feature(4)],
    deletes: [1, 2],
  });
  await load().flush(source, { rollbackOnFailure: false });
  const [remaining] = load().pending();
  expect(remaining.edits).toEqual({ adds: [feature(20)], updates: [feature(4)], deletes: [2] });
  expect(remaining.id).not.toEqual(first.id);
  await load().flush(source);
  expect(keys).toEqual([first.id, remaining.id]);
  expect(requests[1].get("deletes")).toBe("2");
  expect(JSON.parse(requests[1].get("adds")!)).toEqual([{ attributes: { OBJECTID: 20 } }]);
  expect(JSON.parse(requests[1].get("updates")!)).toEqual([{ attributes: { OBJECTID: 4 } }]);
  expect(load().size()).toBe(0);
});

it("keeps projected business IDs separate from the layer key and rejects updates without a target", async () => {
  const fetch = vi.fn(async () =>
    Response.json({
      objectIdFieldName: "RowKey",
      exceededTransferLimit: false,
      features: [
        { attributes: { id: 42, name: "Projected" } },
        { attributes: { id: 12, OBJECTID: 17, FID: 5 } },
        { attributes: { id: 42, ROWKEY: 0 } },
      ],
    }),
  );
  await using client = createHonua({ fetch });
  const source = await client.open(layerUrl);
  const { features } = await source.query({ fields: ["id", "name"] });
  expect(features.map((row) => row.id)).toEqual([undefined, undefined, 0]);
  expect(features[0].properties.id).toBe(42);
  await expect(source.applyEdits({ updates: [features[0]] })).rejects.toThrow("object ID");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("rejects targetless memory updates before applying other rows even in best-effort mode", async () => {
  const row = (name: string) => ({ type: "Feature" as const, geometry: null, properties: { name } });
  await using client = createHonua();
  const features = [row("first"), row("second")];
  const source = await client.open({ features });
  const edits = { adds: [row("extra")], updates: [row("targetless")] };
  await expect(source.applyEdits(edits, { rollbackOnFailure: false })).rejects.toThrow("object ID");
  expect((await source.query()).features).toEqual(features);
});

it("correlates partial receipts against the private enqueue snapshot even when callers reorder adds", async () => {
  const adds = [feature(1, { name: "A" }), feature(2, { name: "B" })];
  const sent: string[][] = [];
  const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    const rows = JSON.parse(new URLSearchParams(String(init?.body)).get("adds")!);
    sent.push(rows.map((r: { attributes: { name: string } }) => r.attributes.name));
    adds.reverse();
    const addResults = sent.length === 1 ? [{ success: true }, { success: false }] : [{ success: true }];
    return Response.json({ addResults });
  });
  await using client = createHonua({ fetch });
  const load = queueFactory(client);
  const queue = load();
  const source = await client.open(layerUrl, { objectIdField: "OBJECTID" });
  const batch = queue.enqueue(source.id, { adds });
  for (const visible of [batch, queue.list()[0], queue.pending(source.id)[0]]) {
    visible.edits.adds![0].properties!.name = "changed";
  }
  adds[1].properties.name = "also changed";
  await queue.flush(source, { rollbackOnFailure: false });
  expect(load().pending()[0].edits.adds).toEqual([feature(2, { name: "B" })]);
  await load().flush(source);
  expect(sent).toEqual([["A", "B"], ["B"]]);
  expect(load().size()).toBe(0);
});

it("skips batches for another source in a direct flush and preserves them for the resolver", async () => {
  const sent: string[] = [];
  const fetch = vi.fn(async (url: RequestInfo | URL) => {
    sent.push(String(url));
    return Response.json({ deleteResults: [{ success: true }] });
  });
  await using client = createHonua({ fetch });
  const source = await client.open(layerUrl, { objectIdField: "OBJECTID" });
  const other = await client.open(layerUrl.replace("Maui", "Other"), { id: "other-parcels" });
  const load = queueFactory(client);
  const queue = load();
  queue.enqueue(source.id, { deletes: [1] });
  const remaining = queue.enqueue(other.id, { deletes: [2] });
  expect(await queue.flush(source)).toHaveLength(1);
  expect(await queue.replay(source)).toEqual([]);
  expect(load().pending()).toEqual([remaining]);
  expect(sent).toEqual([`${layerUrl}/applyEdits`]);
  await load().replay((id) => (id === other.id ? other : source));
  expect(sent[1]).toBe(`${other.url}/applyEdits`);
  expect(load().size()).toBe(0);
});

it.each([layerUrl, "https://example.org/wfs/parcels"])(
  "holds edits after unreadable successful responses from %s",
  async (url) => {
    const fetch = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError("Network disconnected"));
            },
          }),
        ),
    );
    await using client = createHonua({ fetch });
    const source = await client.open(url);
    const load = queueFactory(client);
    const batch = load().enqueue(source.id, { adds: [feature(1)] });
    await expect(load().flush(source)).rejects.toMatchObject({ code: "honua.edit.indeterminate", retryable: false });
    expect(load().pending()).toEqual([{ ...batch, needsReconciliation: true }]);
    await expect(load().flush(source)).rejects.toThrow("Reconcile");
    expect(fetch).toHaveBeenCalledTimes(1);
  },
);

it.each([
  ["/rest/services/Demo/FeatureServer/1", "/rest/services/Demo/FeatureServer/1/applyEdits"],
  [
    "rest/services/Demo/FeatureServer/1/?tenant=a%2Fb#x",
    "rest/services/Demo/FeatureServer/1/applyEdits?tenant=a%2Fb#x",
  ],
  [
    "/rest/services/Demo/FeatureServer/1/applyEdits?tenant=a",
    "/rest/services/Demo/FeatureServer/1/applyEdits?tenant=a",
  ],
])("sends a relative edit endpoint for %s", async (path, expected) => {
  const fetch = vi.fn(async () => Response.json({ deleteResults: [{ success: true }] }));
  await using client = createHonua({ fetch });
  const source = await client.open(path);
  await source.applyEdits({ deletes: [1] });
  expect(fetch).toHaveBeenCalledWith(expected, expect.objectContaining({ method: "POST" }));
});

const partialWfs =
  '<TransactionResponse><TransactionSummary><totalInserted>1</totalInserted></TransactionSummary><InsertResults><Feature><ResourceId rid="parcels.7"/></Feature></InsertResults></TransactionResponse>';
it.each([
  { name: "partial insert in default mode", rollbackOnFailure: undefined, body: partialWfs },
  { name: "partial insert in best-effort mode", rollbackOnFailure: false, body: partialWfs },
  {
    name: "truncated summary",
    rollbackOnFailure: true,
    body: "<TransactionResponse><TransactionSummary><totalInserted>2</totalInserted>",
  },
])("requires WFS reconciliation across reloads for $name", async ({ body, rollbackOnFailure }) => {
  const fetch = vi.fn(async () => new Response(body));
  await using client = createHonua({ fetch });
  const source = await client.open("https://example.org/wfs/parcels");
  const load = queueFactory(client);
  const batch = load().enqueue(source.id, { adds: [feature(1), feature(2)] });
  await expect(load().flush(source, { rollbackOnFailure })).rejects.toThrow("Reconcile");
  expect(load().pending()).toEqual([{ ...batch, needsReconciliation: true }]);
  await expect(load().flush(source)).rejects.toThrow("Reconcile");
  expect(fetch).toHaveBeenCalledTimes(1);
});
