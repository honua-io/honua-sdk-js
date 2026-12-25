import { type HonuaClient, createHonua } from "@honua/sdk";
import { type ReplicaCheckpoint, createReplica, createReplicaStore, syncReplica } from "@honua/sdk/offline";
import { afterEach, describe, expect, it, vi } from "vitest";
import { webStorage } from "./support/web-storage.js";

const baseUrl = "https://example.test";
const replicaId = "reg-1";
const layerServerGens = [
  { id: 0, serverGen: 10 },
  { id: 1, serverGen: 12 },
];
const checkpoint: ReplicaCheckpoint = {
  replicaId,
  serviceId: "Demo",
  layers: [0, 1],
  syncModel: "perLayer",
  serverGen: 10,
  layerServerGens,
  createdAt: "2026-01-01T00:00:00.000Z",
};
const newGens = [
  { id: 0, serverGen: 20 },
  { id: 1, serverGen: 20 },
];
const edits = [{ id: 0, adds: [{ attributes: { name: "one" } }] }];
const otherEdits = [{ id: 0, adds: [{ attributes: { name: "two" } }] }];
const upload = { replicaId, direction: "upload" } as const;

type Failure = "lost reply" | (() => Response);

const GLOBAL_ID = "{5E1F}";
const addResultsOf = ({ edits: uploaded = "[]", returnIdsForAdds }: Record<string, unknown>) =>
  returnIdsForAdds &&
  (JSON.parse(String(uploaded)) as typeof edits).map(({ id, adds = [] }) => ({
    id,
    addResults: adds.map((_, index) => ({ objectId: 501 + index, globalId: GLOBAL_ID, success: true })),
  }));

function replicaServer(failures: Failure[] = []) {
  const applied: unknown[] = [];
  const seenKeys = new Set<string>();
  const requests: { readonly key: string | null; readonly body: Record<string, unknown> }[] = [];
  const fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const key = new Headers(init?.headers).get("Idempotency-Key");
    requests.push({ key, body });
    const failure = failures.shift();
    if (typeof failure === "function") return failure();
    // Like Honua Server, which recognises an upload without a key by its content.
    const identity = key ?? JSON.stringify([body.syncDirection, body.edits]);
    if (body.edits && !seenKeys.has(identity)) applied.push(...JSON.parse(String(body.edits)));
    seenKeys.add(identity);
    if (failure) throw new TypeError("connection reset");
    return Response.json({ success: true, layerServerGens: newGens, edits: [], editResults: addResultsOf(body) });
  };
  return { applied, requests, fetch };
}

function openStore(client: HonuaClient, storage = webStorage()) {
  const store = createReplicaStore(client, { user: "ana", storage });
  store.save(checkpoint);
  return { storage, store };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("applies an upload once when its reply is lost and it is retried after a reload", async () => {
  const server = replicaServer(["lost reply"]);
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const { storage, store } = openStore(client);
  await expect(syncReplica(client, "Demo", { ...upload, store, edits })).rejects.toMatchObject({ kind: "network" });
  expect(server.requests).toHaveLength(1);
  const pending = store.get(replicaId)?.pendingUpload;
  expect(pending).toMatchObject({ edits, direction: "upload", idempotencyKey: server.requests[0].key });

  const reloaded = createReplicaStore(client, { user: "ana", storage });
  await syncReplica(client, "Demo", { ...upload, store: reloaded, edits });
  expect(server.requests[1]).toEqual(server.requests[0]);
  expect(server.applied).toEqual(edits);
  expect(reloaded.get(replicaId)).toEqual(checkpoint);

  await syncReplica(client, "Demo", { ...upload, store: reloaded, edits });
  expect(server.applied).toHaveLength(2);
});

it("sends an unconfirmed upload again when the next sync names no edits, and refuses to skip it", async () => {
  const server = replicaServer(["lost reply"]);
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const { store } = openStore(client);
  await expect(syncReplica(client, "Demo", { ...upload, store, edits })).rejects.toThrow();
  await expect(syncReplica(client, "Demo", { ...upload, store, edits: otherEdits })).rejects.toMatchObject({
    code: "honua.replica.upload_unconfirmed",
  });
  await syncReplica(client, "Demo", { replicaId, direction: "download", store });
  expect(store.get(replicaId)).toMatchObject({ serverGen: 20, pendingUpload: { edits } });
  expect((await syncReplica(client, "Demo", { replicaId, store })).direction).toBe("upload");
  expect(server.applied).toEqual(edits);
  expect(store.get(replicaId)?.pendingUpload).toBeUndefined();
});

it.each([200, 400])("shows the server's own error with HTTP %i and accepts corrected edits", async (status) => {
  const error = { code: 400, message: "Uploaded replica edits failed to apply.", details: ["Layer 0: name"] };
  const server = replicaServer([() => Response.json({ error }, { status })]);
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const { store } = openStore(client);
  await expect(syncReplica(client, "Demo", { ...upload, store, edits })).rejects.toMatchObject({
    message: "Uploaded replica edits failed to apply: Layer 0: name",
    status: 400,
    body: { error },
  });
  expect(store.get(replicaId)).toMatchObject(checkpoint);
  await syncReplica(client, "Demo", { ...upload, store, edits: otherEdits });
  expect(server.applied).toEqual(otherEdits);
  expect(server.requests[1].key).not.toBe(server.requests[0].key);
});

it.each([
  [{ success: false }, "success=true"],
  [{ success: false, message: "Layer 0 is read-only" }, "Layer 0 is read-only"],
])("accepts corrected edits after the unsuccessful sync %j", async (reply, message) => {
  const server = replicaServer([() => Response.json(reply)]);
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const { store } = openStore(client);
  await expect(syncReplica(client, "Demo", { ...upload, store, edits })).rejects.toThrow(message);
  await syncReplica(client, "Demo", { ...upload, store, edits: otherEdits });
  expect(server.applied).toEqual(otherEdits);
});

it("refuses a second upload of the replica while one runs", async () => {
  const held = new Set<string>();
  const request = async (name: string, _options: unknown, run: (lock: object | null) => Promise<unknown>) => {
    if (held.has(name)) return run(null);
    held.add(name);
    return run({}).finally(() => held.delete(name));
  };
  vi.stubGlobal("navigator", { locks: { request } });
  const server = replicaServer();
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const { store } = openStore(client);
  const start = () => syncReplica(client, "Demo", { ...upload, store, edits });
  const [first, second] = await Promise.allSettled([start(), start()]);
  expect(first.status).toBe("fulfilled");
  expect(second).toMatchObject({ status: "rejected", reason: { code: "honua.replica.upload_running" } });
  expect(server.applied).toEqual(edits);
  await start();
  expect(server.requests).toHaveLength(2);
});

it("protects a refused upload again once its repeat has no answer", async () => {
  const server = replicaServer([() => new Response("", { status: 400 }), "lost reply"]);
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const { store } = openStore(client);
  await expect(syncReplica(client, "Demo", { ...upload, store, edits })).rejects.toMatchObject({ status: 400 });
  await expect(syncReplica(client, "Demo", { replicaId, store })).rejects.toMatchObject({ kind: "network" });
  await expect(syncReplica(client, "Demo", { ...upload, store, edits: otherEdits })).rejects.toMatchObject({
    code: "honua.replica.upload_unconfirmed",
  });
  await syncReplica(client, "Demo", { replicaId, store });
  expect(server.applied).toEqual(edits);
});

it.each([
  ["a 503", () => new Response("", { status: 503 })],
  ["a dropped connection", "lost reply" as const],
])("sends replica requests once after %s", async (_name, failure) => {
  const server = replicaServer([failure, failure, failure, failure]);
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  await expect(syncReplica(client, "Demo", { ...upload, edits, idempotencyKey: "mine" })).rejects.toThrow();
  await expect(createReplica(client, "Demo", { replicaName: "crew", layers: [0] })).rejects.toThrow();
  expect(server.requests).toHaveLength(2);
  expect(server.requests[0].key).toBe("mine");
});

it("asks for a key when the store cannot keep the upload", async () => {
  const server = replicaServer();
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const store = createReplicaStore(client, { user: "ana", storage: null });
  await expect(syncReplica(client, "Demo", { ...upload, store, edits })).rejects.toThrow("idempotencyKey");
  expect(server.requests).toHaveLength(0);
  await syncReplica(client, "Demo", { ...upload, store, edits, idempotencyKey: "mine" });
  expect(server.applied).toEqual(edits);
});

it("does not send an upload whose key could not be stored", async () => {
  const entries = new Map<string, string>();
  const server = replicaServer();
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const { store } = openStore(client, webStorage(entries));
  vi.spyOn(entries, "set").mockImplementation(() => {
    throw new DOMException("exceeded the quota", "QuotaExceededError");
  });
  await expect(syncReplica(client, "Demo", { ...upload, store, edits })).rejects.toMatchObject({ kind: "storage" });
  expect(server.requests).toHaveLength(0);
});

it("sends the generation of each layer", async () => {
  const server = replicaServer();
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const { store } = openStore(client);
  await syncReplica(client, "Demo", { replicaId, direction: "download", store });
  await syncReplica(client, "Demo", { replicaId, direction: "download", layerServerGens });
  for (const { body } of server.requests) {
    expect(body.replicaServerGen).toBe(10);
    expect(JSON.parse(String(body.layerServerGens))).toEqual(layerServerGens);
  }
  await syncReplica(client, "Demo", { replicaId, direction: "download", store, replicaServerGen: 3 });
  expect(server.requests[2].body).toMatchObject({ replicaServerGen: 3 });
  expect(server.requests[2].body).not.toHaveProperty("layerServerGens");
});

const partway = { serverGen: 10, resumeFrom: { serverGen: 20, layerServerGens: newGens } };
it.each([
  [{ exceededTransferLimit: true }, "more_changes_remain", partway],
  [{ properties: { exceededTransferLimit: true } }, "more_changes_remain", partway],
  [{ fullResyncRequired: true }, "full_resync_required", { serverGen: 20 }],
])("keeps the checkpoint after %j until onDownload confirms it", async (flags, checkpointHeld, confirmed) => {
  await using client = createHonua({
    baseUrl,
    fetch: async () => Response.json({ success: true, layerServerGens: newGens, edits: [], ...flags }),
  });
  const { store } = openStore(client);
  const options = { replicaId, direction: "download", store } as const;
  expect(await syncReplica(client, "Demo", options)).toMatchObject({ checkpointHeld });
  expect(store.get(replicaId)).toEqual(checkpoint);
  expect(await syncReplica(client, "Demo", { ...options, onDownload: () => {} })).not.toHaveProperty("checkpointHeld");
  expect(store.get(replicaId)).toMatchObject(confirmed);
});

it.each([{ success: false }, { success: true }, { error: { code: 500, message: "Sync failed" } }])(
  "keeps the checkpoint after the failed or incomplete reply %j",
  async (reply) => {
    await using client = createHonua({ baseUrl, fetch: async () => Response.json(reply) });
    const { store } = openStore(client);
    await expect(syncReplica(client, "Demo", { replicaId, direction: "download", store })).rejects.toThrow();
    expect(store.get(replicaId)).toEqual(checkpoint);
  },
);

it("reports an unreadable stored checkpoint instead of treating the replica as new", () => {
  const client = createHonua({ baseUrl });
  const key = `honua:replicas/${encodeURIComponent(baseUrl)}/ana/${replicaId}`;
  const entries = new Map([[key, "{broken"]]);
  const store = createReplicaStore(client, { user: "ana", storage: webStorage(entries) });
  expect(() => store.get(replicaId)).toThrow(/unreadable/);
  expect(entries.size).toBe(1);
});

it("sends an upload that nobody can repeat by its key without one, so that the server recognises it", async () => {
  const server = replicaServer(["lost reply"]);
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const send = () => syncReplica(client, "Demo", { ...upload, edits });
  await expect(send()).rejects.toMatchObject({ kind: "network" });
  expect(await send()).not.toHaveProperty("idempotencyKey");
  expect(server.requests.map(({ key }) => key)).toEqual([null, null]);
  expect(server.applied).toEqual(edits);
});

it("returns the key of an upload and the ids that the server gave to its adds", async () => {
  const server = replicaServer(["lost reply"]);
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const { store } = openStore(client);
  const addResults = [{ id: 0, adds: [{ id: 501, globalId: GLOBAL_ID, success: true }] }];
  await expect(syncReplica(client, "Demo", { ...upload, store, edits })).rejects.toThrow();
  const repeated = await syncReplica(client, "Demo", { replicaId, store });
  expect(repeated).toMatchObject({ addResults, idempotencyKey: server.requests[0].key });
  const own = await syncReplica(client, "Demo", { ...upload, edits, idempotencyKey: "mine" });
  expect(own).toMatchObject({ addResults, idempotencyKey: "mine" });
  expect((await syncReplica(client, "Demo", { ...upload, edits: [{ id: 0, deletes: [1] }] })).addResults).toEqual([
    { id: 0, adds: [] },
  ]);
});

it("names the error of an add that the server refused", async () => {
  const refused = { success: false, error: { code: 1003, description: "Name is too long" } };
  const editResults = [{ id: 0, addResults: [{ objectId: 501, success: true }, refused] }];
  const reply = { success: true, serverGen: 20, editResults };
  await using client = createHonua({ baseUrl, fetch: async () => Response.json(reply) });
  const { addResults } = await syncReplica(client, "Demo", { ...upload, edits, rollbackOnFailure: false });
  expect(addResults[0].adds).toEqual([
    { id: 501, success: true },
    { success: false, error: "Name is too long" },
  ]);
});

it("keeps an upload whose reply cannot be read, and gets its ids with the next sync", async () => {
  const unreadable = () => Response.json({ success: true, layerServerGens: newGens, edits: [{ id: 0 }] });
  const server = replicaServer([unreadable]);
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const { store } = openStore(client);
  await expect(syncReplica(client, "Demo", { replicaId, store, edits })).rejects.toMatchObject({
    code: "honua.replica.incomplete_reply",
  });
  const { addResults } = await syncReplica(client, "Demo", { replicaId, store });
  expect(addResults[0].adds).toHaveLength(1);
  expect(server.requests[1].key).toBe(server.requests[0].key);
});

const HOUR = 3_600_000;
const START = Date.parse("2026-01-01T00:00:00.000Z");
const wait = (hours: number) => vi.setSystemTime(START + hours * HOUR);

async function unanswered(failures: Failure[] = ["lost reply"]) {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  const server = replicaServer(failures);
  const client = createHonua({ baseUrl, fetch: server.fetch });
  const { storage, store } = openStore(client);
  const send = (target = store) => syncReplica(client, "Demo", { ...upload, store: target, edits });
  await expect(send()).rejects.toThrow();
  return { server, client, storage, store, send };
}

describe("an upload that had no answer", () => {
  it("is not sent again once the server may have forgotten its key, also after a reload", async () => {
    const { server, client, storage, send } = await unanswered(["lost reply", "lost reply"]);
    wait(22);
    await expect(send()).rejects.toMatchObject({ kind: "network" });
    wait(23);
    const reloaded = createReplicaStore(client, { user: "ana", storage });
    const unknown = {
      code: "honua.replica.upload_outcome_unknown",
      message: expect.stringContaining("Look for its rows"),
    };
    await expect(send(reloaded)).rejects.toMatchObject(unknown);
    await expect(syncReplica(client, "Demo", { replicaId, store: reloaded })).rejects.toMatchObject(unknown);
    expect(server.requests).toHaveLength(2);
    expect(reloaded.get(replicaId)?.pendingUpload).toMatchObject({ edits, firstSentAt: "2026-01-01T00:00:00.000Z" });

    const { pendingUpload, ...settled } = reloaded.get(replicaId)!;
    reloaded.save(settled);
    await syncReplica(client, "Demo", { ...upload, store: reloaded, edits: otherEdits });
    expect(server.applied).toEqual([...edits, ...otherEdits]);
  });
});

describe("the age of an upload that had no answer", () => {
  it("counts as too old when nothing tells it", async () => {
    const { server, store, send } = await unanswered();
    const { pendingUpload, ...rest } = store.get(replicaId)!;
    store.save({ ...rest, pendingUpload: { ...pendingUpload!, firstSentAt: undefined } });
    await expect(send()).rejects.toMatchObject({ code: "honua.replica.upload_outcome_unknown" });
    expect(server.requests).toHaveLength(1);
  });

  it.each([401, 429])("starts when the server took it, and not at a %i before", async (status) => {
    const { server, send } = await unanswered([() => new Response("", { status }), "lost reply"]);
    wait(48);
    await expect(send()).rejects.toMatchObject({ kind: "network" });
    wait(70);
    await send();
    expect(server.applied).toEqual(edits);
  });

  it("stays when a later attempt is turned away", async () => {
    const { server, send } = await unanswered(["lost reply", () => new Response("", { status: 401 })]);
    wait(2);
    await expect(send()).rejects.toMatchObject({ status: 401 });
    wait(24);
    await expect(send()).rejects.toMatchObject({ code: "honua.replica.upload_outcome_unknown" });
    expect(server.requests).toHaveLength(2);
  });

  it.each([
    [0.4, 22, "sent"],
    [5, 1, "honua.replica.upload_outcome_unknown"],
  ])("allows for a clock that was %d hours fast at first", async (fast, hours, outcome) => {
    const { send } = await unanswered();
    wait(hours - fast);
    const isSent = await send().then(
      () => "sent",
      (error: { code?: string }) => error.code,
    );
    expect(isSent).toBe(outcome);
  });
});
