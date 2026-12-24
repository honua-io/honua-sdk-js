import { type HonuaClient, createHonua } from "@honua/sdk";
import {
  type OfflineQueueOptions,
  createOfflineQueue,
  createReplica,
  createReplicaStore,
  syncReplica,
  unregisterReplica,
} from "@honua/sdk/offline";
import { describe, expect, it, vi } from "vitest";
import { createEditServer } from "./support/edit-server.js";
import { webStorage } from "./support/web-storage.js";

const baseUrl = "https://example.org";
const layerUrl = `${baseUrl}/rest/services/Maui/FeatureServer/0`;
const OTHER_CLIENT = { kind: "validation", code: "honua.offline.other_client" };
const well = { adds: [{ type: "Feature" as const, geometry: null, properties: { name: "Well" } }] };
const checkpoint = {
  replicaId: "r-1",
  serviceId: "Demo",
  layers: [0],
  syncModel: "perReplica",
  serverGen: 1,
  createdAt: "now",
} as const;

const signedIn = (address: string | undefined = baseUrl) => createHonua({ baseUrl: address, fetch: vi.fn() });

describe("edits that wait in the browser", () => {
  const storage = webStorage();
  const openQueue = (client: HonuaClient, user: string) => createOfflineQueue(client, { user, storage });

  it("are seen again only by the same user at the same server", () => {
    const batch = openQueue(signedIn(), "ana").enqueue("parks", well);
    expect(openQueue(signedIn(), "ana").pending()).toEqual([batch]);
    expect(openQueue(signedIn("https://EXAMPLE.org:443/"), "ana").pending()).toEqual([batch]);
    const others = [
      openQueue(signedIn(), "ben"),
      openQueue(signedIn("https://other.example.org"), "ana"),
      openQueue(signedIn(`${baseUrl}/tenant`), "ana"),
      openQueue(signedIn(), "ana/x"),
    ];
    for (const queue of others) {
      expect([...queue.pending(), ...queue.unreadable()]).toEqual([]);
      queue.clear();
    }
    expect(openQueue(signedIn(), "ana").size()).toBe(1);
  });

  it("do not give their assigned ids to another user", async () => {
    const own = webStorage();
    const server = createEditServer();
    const client = createHonua({ fetch: server.fetch });
    const layer = await client.open(layerUrl);
    const [ana, ben] = ["ana", "ben"].map((user) => createOfflineQueue(client, { user, storage: own }));
    ana.enqueue(layer.id, { adds: [{ ...well.adds[0], id: "well-a" }] });
    await ana.flush(layer);
    const change = { deletes: ["well-a"] };
    expect(ana.followCreates(layer.id, change).edits.deletes).toEqual([1]);
    expect(ben.followCreates(layer.id, change).edits.deletes).toEqual(["well-a"]);
  });
});

describe("queued edits", () => {
  it("are sent only through the client that they were queued for", async () => {
    const server = createEditServer();
    const [first, second] = [createHonua({ fetch: server.fetch }), createHonua({ fetch: server.fetch })];
    const queue = createOfflineQueue(first, { user: "ana", storage: null });
    const [own, other] = [await first.open(layerUrl), await second.open(layerUrl)];
    const batch = queue.enqueue(own.id, well);
    await expect(queue.flush(other)).rejects.toMatchObject(OTHER_CLIENT);
    await expect(queue.flush(async () => ({ ...own }))).rejects.toMatchObject(OTHER_CLIENT);
    expect(server.requests).toHaveLength(0);
    expect(queue.pending()).toEqual([batch]);
    await queue.flush(own);
    expect(server.rows.size).toBe(1);
  });
});

it.each([undefined, {}, { user: "" }, { user: " " }, { user: 7 }])("needs a user, not %j", (options) => {
  const owner = options as OfflineQueueOptions;
  expect(() => createOfflineQueue(signedIn(), owner)).toThrow("user");
  expect(() => createReplicaStore(signedIn(), owner)).toThrow("user");
});

describe("replica checkpoints", () => {
  it("are seen again only by the same user at the same server", () => {
    const storage = webStorage();
    const open = (client: HonuaClient, user: string) => createReplicaStore(client, { user, storage });
    open(signedIn(), "ana").save(checkpoint);
    expect(open(signedIn(), "ana").list()).toEqual([checkpoint]);
    for (const store of [open(signedIn(), "ben"), open(signedIn("https://other.example.org"), "ana")]) {
      expect(store.get(checkpoint.replicaId)).toBeNull();
      expect(store.list()).toEqual([]);
      store.clear();
    }
    expect(open(signedIn(), "ana").list()).toHaveLength(1);
  });

  it("are used only with the client of their store", async () => {
    const fetch = vi.fn();
    const other = createHonua({ baseUrl, fetch });
    const store = createReplicaStore(signedIn(), { user: "ana", storage: null });
    const { replicaId } = store.save(checkpoint);
    const calls = [
      createReplica(other, "Demo", { replicaName: "crew", layers: [0], store }),
      syncReplica(other, "Demo", { replicaId, store }),
      unregisterReplica(other, "Demo", { replicaId, store }),
    ];
    for (const call of calls) await expect(call).rejects.toMatchObject(OTHER_CLIENT);
    expect(fetch).not.toHaveBeenCalled();
    expect(store.list()).toHaveLength(1);
  });
});
