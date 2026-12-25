import { type HonuaClient, createHonua } from "@honua/sdk";
import { createReplica, createReplicaStore, syncReplica } from "@honua/sdk/offline";
import { expect, it, vi } from "vitest";
import { webStorage } from "./support/web-storage.js";

const baseUrl = "https://example.test";
const registration = { replicaName: "field", layers: [0, 1], syncModel: "perLayer" } as const;
const replicaId = "reg-1";
const layerServerGens = [
  { id: 1, serverGen: 12 },
  { id: 0, serverGen: 10 },
];
const layers = [
  { id: 0, serverGen: 10, features: [{ attributes: { OBJECTID: 100 }, geometry: { x: 1, y: 2 } }] },
  { id: 1, serverGen: 12, features: [] },
];
const response = { replicaID: replicaId, syncModel: "perLayer", layerServerGens, layers, exceededTransferLimit: true };
const changes = {
  success: true,
  layerServerGens: [
    { id: 0, serverGen: 14 },
    { id: 1, serverGen: 15 },
  ],
  edits: [{ id: 0, features: { adds: [{ attributes: { OBJECTID: 101 } }] } }],
  fullResyncRequired: true,
};

it("delivers the initial extract before saving a compact per-layer checkpoint", async () => {
  const storage = webStorage();
  await using client = createHonua({ baseUrl, fetch: async () => Response.json(response) });
  const store = createReplicaStore(client, { user: "ana", storage });
  const result = await createReplica(client, "Demo", {
    ...registration,
    store,
    onDownload: async (page) => {
      await Promise.resolve();
      expect(store.get(replicaId)).toBeNull();
      expect(page.initialLayers).toEqual(layers);
      expect(page.exceededTransferLimit).toBe(true);
    },
  });
  expect(result).toMatchObject({ replicaId, serverGen: 10, layerServerGens, initialLayers: layers });
  const restored = createReplicaStore(client, { user: "ana", storage }).get(replicaId);
  expect(restored).toMatchObject({ ...registration, serverGen: 10, layerServerGens, exceededTransferLimit: true });
  expect(restored).not.toHaveProperty("initialLayers");
});

function replicaSyncClient() {
  return createHonua({
    baseUrl,
    fetch: async (input, init) => {
      if (String(input).endsWith("/createReplica")) return Response.json(response);
      const request = JSON.parse(String(init?.body));
      expect(request).toMatchObject({ replicaServerGen: 10, replicaID: replicaId });
      return Response.json(request.syncDirection === "upload" ? { ...changes, edits: [] } : changes);
    },
  });
}

it("retains the last applied generation through a failed download and a subsequent upload", async () => {
  const storage = webStorage();
  await using client = replicaSyncClient();
  await createReplica(client, "Demo", { ...registration, store: createReplicaStore(client, { user: "ana", storage }) });
  const store = createReplicaStore(client, { user: "ana", storage });
  const options = { replicaId, store, direction: "download" } as const;
  await expect(
    syncReplica(client, "Demo", {
      ...options,
      onDownload: async () => {
        throw new Error("disk full");
      },
    }),
  ).rejects.toThrow("disk full");
  expect(createReplicaStore(client, { user: "ana", storage }).get(replicaId)?.serverGen).toBe(10);
  const onDownload = vi.fn();
  await syncReplica(client, "Demo", { ...options, direction: "upload", onDownload });
  expect(onDownload).not.toHaveBeenCalled();
  expect(createReplicaStore(client, { user: "ana", storage }).get(replicaId)).toMatchObject({
    serverGen: 10,
    layerServerGens,
    exceededTransferLimit: true,
  });
  const result = await syncReplica(client, "Demo", {
    ...options,
    onDownload: (page) => {
      expect(store.get(replicaId)?.serverGen).toBe(10);
      expect(page.fullResyncRequired).toBe(true);
      expect(page.edits).toEqual([{ id: 0, adds: [{ attributes: { OBJECTID: 101 } }], updates: [], deletes: [] }]);
    },
  });
  expect(result.exceededTransferLimit).toBe(false);
  expect(createReplicaStore(client, { user: "ana", storage }).get(replicaId)).toMatchObject({
    serverGen: 14,
    layerServerGens: changes.layerServerGens,
    exceededTransferLimit: false,
  });
});

it("returns per-layer generations for stateless syncs", async () => {
  await using client = createHonua({
    baseUrl,
    fetch: async () => Response.json({ ...changes, exceededTransferLimit: true }),
  });
  const sync = await syncReplica(client, "Demo", { replicaId, replicaServerGen: 10 });
  expect(sync).toMatchObject({ serverGen: 14, layerServerGens: changes.layerServerGens, exceededTransferLimit: true });
});

it("leaves no checkpoint if the initial per-replica download cannot be applied", async () => {
  await using client = createHonua({
    baseUrl,
    fetch: async () => Response.json({ replicaID: replicaId, serverGen: 10, layers }),
  });
  const store = createReplicaStore(client, { user: "ana", storage: null });
  await expect(
    createReplica(client, "Demo", {
      ...registration,
      syncModel: "perReplica",
      store,
      onDownload: async (page) => {
        expect(page.initialLayers).toEqual(layers);
        throw new Error("disk full");
      },
    }),
  ).rejects.toThrow("disk full");
  expect(store.list()).toEqual([]);
});

it.each([
  { layerServerGens: undefined },
  { layerServerGens: [layerServerGens[0]] },
  { layerServerGens: [layerServerGens[0], layerServerGens[0]] },
  { layerServerGens: [layerServerGens[0], { id: 2, serverGen: 8 }] },
  { layerServerGens: [layerServerGens[0], { id: 0, serverGen: -1 }] },
  { layerServerGens: [layerServerGens[0], { id: 0, serverGen: null }] },
  { layers: [{ id: 0, features: [null] }] },
])("rejects invalid per-layer responses before applying or saving them (%j)", async (invalid) => {
  await using client = createHonua({ baseUrl, fetch: async () => Response.json({ ...response, ...invalid }) });
  const store = createReplicaStore(client, { user: "ana", storage: null });
  const onDownload = vi.fn();
  await expect(createReplica(client, "Demo", { ...registration, store, onDownload })).rejects.toThrow(/replica/i);
  expect(onDownload).not.toHaveBeenCalled();
  expect(store.list()).toEqual([]);
});

it("rejects a sync missing one of the previously registered generations", async () => {
  await using client = createHonua({
    baseUrl,
    fetch: async (input) =>
      String(input).endsWith("/createReplica")
        ? Response.json(response)
        : Response.json({ success: true, layerServerGens: [changes.layerServerGens[0]] }),
  });
  const store = createReplicaStore(client, { user: "ana", storage: null });
  await createReplica(client, "Demo", { ...registration, store });
  await expect(syncReplica(client, "Demo", { replicaId, store })).rejects.toThrow(/incomplete/i);
  expect(store.get(replicaId)?.layerServerGens).toEqual(layerServerGens);
});

it("does not create a download checkpoint from an upload-only response", async () => {
  await using client = createHonua({
    baseUrl,
    fetch: async () => Response.json({ success: true, serverGen: "20" }),
  });
  const store = createReplicaStore(client, { user: "ana", storage: null });
  const sync = await syncReplica(client, "Demo", { replicaId, direction: "upload", store });
  expect(sync.serverGen).toBe(20);
  expect(store.get(replicaId)).toBeNull();
});

/** A server with one change per generation that sends two of them in each reply. */
function pagedServer(newest: number) {
  const askedFrom: number[] = [];
  const fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    const from = JSON.parse(String(init?.body)).replicaServerGen as number;
    askedFrom.push(from);
    const serverGen = Math.min(from + 2, newest);
    const deleteIds = Array.from({ length: serverGen - from }, (_, index) => from + index + 1);
    const edits = [{ id: 0, deletes: deleteIds.length, deleteIds }];
    return Response.json({ success: true, serverGen, edits, exceededTransferLimit: serverGen < newest });
  };
  return { askedFrom, fetch };
}

function checkpointAt(client: HonuaClient, serverGen: number, storage = webStorage()) {
  const store = createReplicaStore(client, { user: "ana", storage });
  store.save({ replicaId, serviceId: "Demo", layers: [0], syncModel: "perReplica", serverGen, createdAt: "now" });
  return { storage, store };
}

it("keeps the generation of the last complete download until every page is applied, also across a reload", async () => {
  const server = pagedServer(15);
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const { storage, store } = checkpointAt(client, 10);
  const applied: unknown[] = [];
  const download = (target: typeof store) =>
    syncReplica(client, "Demo", {
      replicaId,
      store: target,
      direction: "download",
      onDownload: ({ edits }) => void applied.push(...edits[0].deletes),
    });
  await download(store);
  expect(store.get(replicaId)).toMatchObject({
    serverGen: 10,
    exceededTransferLimit: true,
    resumeFrom: { serverGen: 12 },
  });

  const reloaded = createReplicaStore(client, { user: "ana", storage });
  await download(reloaded);
  expect(reloaded.get(replicaId)).toMatchObject({ serverGen: 10, resumeFrom: { serverGen: 14 } });
  await download(reloaded);
  expect(reloaded.get(replicaId)).toMatchObject({ serverGen: 15, exceededTransferLimit: false });
  expect(reloaded.get(replicaId)).not.toHaveProperty("resumeFrom");
  expect(applied).toEqual([11, 12, 13, 14, 15]);
  expect(server.askedFrom).toEqual([10, 12, 14]);
});

it("keeps the applied pages when an upload runs between them", async () => {
  const server = pagedServer(15);
  await using client = createHonua({ baseUrl, fetch: server.fetch });
  const { store } = checkpointAt(client, 10);
  await syncReplica(client, "Demo", { replicaId, store, direction: "download", onDownload: () => {} });
  const partway = store.get(replicaId);
  expect(partway).toMatchObject({ serverGen: 10, resumeFrom: { serverGen: 12 } });
  await syncReplica(client, "Demo", { replicaId, store, direction: "upload", edits: [{ id: 0, deletes: [1] }] });
  expect(store.get(replicaId)).toEqual(partway);
  expect(server.askedFrom).toEqual([10, 12]);
});

it("accepts an upload reply that only counts the changes", async () => {
  const reply = { success: true, serverGen: 20, edits: [{ id: 0, adds: 1 }] };
  await using client = createHonua({ baseUrl, fetch: async () => Response.json(reply) });
  const { store } = checkpointAt(client, 10);
  const edits = [{ id: 0, adds: [{ attributes: { name: "new" } }] }];
  await syncReplica(client, "Demo", { replicaId, store, direction: "upload", edits });
  expect(store.get(replicaId)?.pendingUpload).toBeUndefined();
});

it.each([
  { adds: 2, addFeatures: [{ attributes: { OBJECTID: 1 } }] },
  { updates: "1" },
  { deletes: 3, deleteIds: [1, 2] },
  { adds: 2, features: { adds: [{ attributes: { OBJECTID: 1 } }], updates: [], deleteIds: [] } },
  { features: { adds: [] }, addFeatures: [{}] },
  { objectIds: { adds: [1] } },
  {},
])("does not deliver a reply that lacks announced changes or advance past it (%j)", async (changed) => {
  const reply = { success: true, serverGen: 20, edits: [{ id: 0, ...changed }] };
  await using client = createHonua({ baseUrl, fetch: async () => Response.json(reply) });
  const { store } = checkpointAt(client, 10);
  const onDownload = vi.fn();
  const attempt = syncReplica(client, "Demo", { replicaId, store, direction: "download", onDownload });
  await expect(attempt).rejects.toMatchObject({ code: "honua.replica.incomplete_reply" });
  expect(onDownload).not.toHaveBeenCalled();
  expect(store.get(replicaId)?.serverGen).toBe(10);
});

it.each([
  ["no edits at all", {}],
  ["no edits and a full resync", { fullResyncRequired: true }],
  ["a layer in no known form and a full resync", { fullResyncRequired: true, edits: [{ id: 0 }] }],
])("does not take a reply with %s for a download", async (_name, changed) => {
  const reply = { success: true, serverGen: 20, ...changed };
  await using client = createHonua({ baseUrl, fetch: async () => Response.json(reply) });
  const { store } = checkpointAt(client, 10);
  const onDownload = vi.fn();
  const attempt = syncReplica(client, "Demo", { replicaId, store, direction: "download", onDownload });
  await expect(attempt).rejects.toMatchObject({ code: "honua.replica.incomplete_reply" });
  expect(onDownload).not.toHaveBeenCalled();
  expect(store.get(replicaId)?.serverGen).toBe(10);
});

const [added, updated] = [101, 102].map((OBJECTID) => ({ attributes: { OBJECTID } }));
const spatialReference = { wkid: 4326 };
const ownNames = {
  ...{ adds: 1, updates: 1, deletes: 2, spatialReference },
  ...{ addFeatures: [added], updateFeatures: [updated], deleteIds: [7, 8] },
};
const standardNames = { features: { adds: [added], updates: [updated], deleteIds: [7, 8] } };

it.each([
  ["the names of the server", { serverGen: 20 }, ownNames],
  ["the standard names", { replicaServerGen: 20 }, { ...standardNames, spatialReference }],
  ["both", { serverGen: 20, replicaServerGen: 20 }, { ...ownNames, ...standardNames }],
])("delivers each change once and in one form when the reply uses %s", async (_name, generations, layer) => {
  const reply = { success: true, ...generations, edits: [{ id: 0, ...layer }] };
  await using client = createHonua({ baseUrl, fetch: async () => Response.json(reply) });
  const { store } = checkpointAt(client, 10);
  const { edits } = await syncReplica(client, "Demo", { replicaId, store, direction: "download" });
  expect(edits).toEqual([{ id: 0, adds: [added], updates: [updated], deletes: [7, 8], spatialReference }]);
  expect(store.get(replicaId)?.serverGen).toBe(20);
});

it("reads the generation of a new replica under its standard name", async () => {
  const reply = { replicaID: replicaId, replicaServerGen: 10, layers };
  await using client = createHonua({ baseUrl, fetch: async () => Response.json(reply) });
  const created = await createReplica(client, "Demo", { replicaName: "field", layers: [0, 1] });
  expect(created.serverGen).toBe(10);
});
