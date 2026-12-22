import { createHonua } from "@honua/sdk";
import { createReplica, createReplicaStore, syncReplica } from "@honua/sdk/offline";
import { expect, it, vi } from "vitest";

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

function createStorage() {
  const backing = new Map<string, string>();
  return {
    getItem: (key: string) => backing.get(key) ?? null,
    setItem: (key: string, value: string) => backing.set(key, value),
    removeItem: (key: string) => backing.delete(key),
  };
}

it("delivers the initial extract before saving a compact per-layer checkpoint", async () => {
  const storage = createStorage();
  const store = createReplicaStore({ storage });
  await using client = createHonua({ baseUrl, fetch: async () => Response.json(response) });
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
  const restored = createReplicaStore({ storage }).get(replicaId);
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
  const storage = createStorage();
  await using client = replicaSyncClient();
  await createReplica(client, "Demo", { ...registration, store: createReplicaStore({ storage }) });
  const store = createReplicaStore({ storage });
  const options = { replicaId, store, direction: "download" } as const;
  await expect(
    syncReplica(client, "Demo", {
      ...options,
      onDownload: async () => {
        throw new Error("disk full");
      },
    }),
  ).rejects.toThrow("disk full");
  expect(createReplicaStore({ storage }).get(replicaId)?.serverGen).toBe(10);
  const onDownload = vi.fn();
  await syncReplica(client, "Demo", { ...options, direction: "upload", onDownload });
  expect(onDownload).not.toHaveBeenCalled();
  expect(createReplicaStore({ storage }).get(replicaId)).toMatchObject({
    serverGen: 10,
    layerServerGens,
    exceededTransferLimit: true,
  });
  const result = await syncReplica(client, "Demo", {
    ...options,
    onDownload: (page) => {
      expect(store.get(replicaId)?.serverGen).toBe(10);
      expect(page.fullResyncRequired).toBe(true);
      expect(page.edits).toEqual(changes.edits);
    },
  });
  expect(result.exceededTransferLimit).toBe(false);
  expect(createReplicaStore({ storage }).get(replicaId)).toMatchObject({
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
  const store = createReplicaStore({ storage: null });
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
  const store = createReplicaStore({ storage: null });
  await using client = createHonua({ baseUrl, fetch: async () => Response.json({ ...response, ...invalid }) });
  const onDownload = vi.fn();
  await expect(createReplica(client, "Demo", { ...registration, store, onDownload })).rejects.toThrow(/replica/i);
  expect(onDownload).not.toHaveBeenCalled();
  expect(store.list()).toEqual([]);
});

it("rejects a sync missing one of the previously registered generations", async () => {
  const store = createReplicaStore({ storage: null });
  await using client = createHonua({
    baseUrl,
    fetch: async (input) =>
      String(input).endsWith("/createReplica")
        ? Response.json(response)
        : Response.json({ success: true, layerServerGens: [changes.layerServerGens[0]] }),
  });
  await createReplica(client, "Demo", { ...registration, store });
  await expect(syncReplica(client, "Demo", { replicaId, store })).rejects.toThrow(/incomplete/i);
  expect(store.get(replicaId)?.layerServerGens).toEqual(layerServerGens);
});

it("does not create a download checkpoint from an upload-only response", async () => {
  const store = createReplicaStore({ storage: null });
  await using client = createHonua({
    baseUrl,
    fetch: async () => Response.json({ success: true, serverGen: "20" }),
  });
  const sync = await syncReplica(client, "Demo", { replicaId, direction: "upload", store });
  expect(sync.serverGen).toBe(20);
  expect(store.get(replicaId)).toBeNull();
});
