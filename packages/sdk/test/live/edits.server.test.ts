import { type EditResult, type HonuaClient, HonuaError, type HonuaSource } from "@honua/sdk";
import { createOfflineQueue, createReplica, createReplicaStore, syncReplica } from "@honua/sdk/offline";
import { addAttachment, deleteAttachments, downloadAttachment, listAttachments } from "@honua/sdk/query";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { INDETERMINATE_EDIT, LOST_REPLY, REFUSED_ONCE, UNAVAILABLE_ONCE, rowNamed } from "./edit-cases.js";
import {
  LAYERS,
  type LayerName,
  SERVICE,
  editOnServer,
  expected,
  forgetUploads,
  resetData,
  storedAttachments,
  storedCount,
  storedRows,
} from "./environment.js";
import {
  type Fault,
  armFault,
  clearFaults,
  clearLogs,
  distinctKeys,
  editRequests,
  proxyRequests,
} from "./fault-proxy.js";
import { connect, objectIdOf, openLayer, sha256 } from "./sources.js";

const { count: seededCount, firstRow } = expected.layers.editable;
const MISSING_ROW = 726999999;
const [UPDATED, DELETED] = [firstRow.id, firstRow.id + 1];

const FAULTS: readonly { readonly name: string; readonly fault: Fault; readonly savedAtFirst: number }[] = [
  { name: "loses the reply after saving", fault: LOST_REPLY, savedAtFirst: 1 },
  { name: "is unavailable once", fault: UNAVAILABLE_ONCE, savedAtFirst: 0 },
  { name: "cuts the connection before saving", fault: REFUSED_ONCE, savedAtFirst: 0 },
];

let client: HonuaClient;
beforeAll(() => {
  client = connect();
});
beforeEach(async () => {
  await clearFaults();
  resetData();
  await clearLogs();
});
afterEach(() => void vi.useRealTimers());
afterAll(async () => {
  await clearFaults();
  resetData();
  await client.dispose();
});

const openEditable = (transport: "geoservices-rest" | "wfs" = "geoservices-rest") =>
  openLayer({ transport, layer: "editable", client });

const wfsId = (objectId: number) => `${SERVICE}.editable.${objectId}`;
const idOnServer = (transport: "geoservices-rest" | "wfs", objectId: number) =>
  transport === "wfs" ? wfsId(objectId) : objectId;

const update = (id: string | number, properties: Record<string, unknown>) => ({
  type: "Feature" as const,
  id,
  properties,
});

const attributesOf = async (id: number | string, layer: LayerName = "editable") =>
  (await storedRows(layer, `objectid = ${id}`))[0]?.attributes;

const outcomesOf = ({ adds, updates, deletes }: EditResult) => [...adds, ...updates, ...deletes];

it.each(["geoservices-rest", "wfs"] as const)("saves adds, updates and deletes over %s", async (transport) => {
  const source = await openEditable(transport);
  const { committed, adds, updates, deletes } = await source.applyEdits({
    adds: [rowNamed("O'Brien & <Sons>")],
    updates: [update(idOnServer(transport, UPDATED), { status: "closed" })],
    deletes: [idOnServer(transport, DELETED)],
  });
  expect(committed).toBe(true);
  expect([...adds, ...updates, ...deletes].map(({ success }) => success)).toEqual([true, true, true]);

  const [added] = await storedRows("editable", "name = 'O''Brien & <Sons>'");
  expect(String(added.attributes.objectid)).toBe(objectIdOf(adds[0]));
  expect(added.attributes).toMatchObject({ status: "new", amount: 1 });
  expect(added.geometry?.x).toBeCloseTo(-157.8, 9);
  expect(added.geometry?.y).toBeCloseTo(21.3, 9);
  expect(await attributesOf(UPDATED)).toMatchObject({ status: "closed", name: firstRow.name, amount: firstRow.amount });
  expect(await attributesOf(DELETED)).toBeUndefined();
  expect(await storedCount("editable")).toBe(seededCount);
});

it("moves a row over WFS", async () => {
  const source = await openEditable("wfs");
  const moved = { ...update(wfsId(UPDATED), {}), geometry: { type: "Point" as const, coordinates: [-155.5, 19.6] } };
  await source.applyEdits({ updates: [moved] });
  const [{ geometry }] = await storedRows("editable", `objectid = ${UPDATED}`);
  expect(geometry?.x).toBeCloseTo(-155.5, 9);
  expect(geometry?.y).toBeCloseTo(19.6, 9);
});

const BATCH_WITH_BAD_ROW = {
  adds: [rowNamed("beside a bad row")],
  updates: [update(UPDATED, { status: "closed" }), update(MISSING_ROW, { status: "closed" })],
  deletes: [DELETED],
};

it("rolls a batch back when one row is refused", async () => {
  const result = await (await openEditable()).applyEdits(BATCH_WITH_BAD_ROW);
  expect(result.committed).toBe(false);
  expect(result.updates[1]).toMatchObject({ id: MISSING_ROW, success: false });
  expect(await storedCount("editable")).toBe(seededCount);
  expect(await storedCount("editable", "name = 'beside a bad row'")).toBe(0);
  expect((await attributesOf(UPDATED)).status).toBe(firstRow.status);
});

it("saves the good rows of a batch without rollback and names the bad one", async () => {
  const result = await (await openEditable()).applyEdits(BATCH_WITH_BAD_ROW, { rollbackOnFailure: false });
  expect(result.committed).toBe(true);
  const refused = outcomesOf(result).filter(({ success }) => !success);
  expect(refused.map(({ id }) => Number(id))).toEqual([MISSING_ROW]);
  expect(await storedCount("editable", "name = 'beside a bad row'")).toBe(1);
  expect((await attributesOf(UPDATED)).status).toBe("closed");
  expect(await attributesOf(DELETED)).toBeUndefined();
});

it("reports a refused WFS transaction and leaves the layer as it was", async () => {
  const source = await openEditable("wfs");
  const refused = source.applyEdits({
    adds: [rowNamed("in a refused transaction")],
    updates: [update(wfsId(UPDATED), { no_such_field: 1 })],
  });
  await expect(refused).rejects.toBeInstanceOf(HonuaError);
  expect(await storedCount("editable")).toBe(seededCount);
});

const addOnce = (source: HonuaSource, name: string, idempotencyKey?: string) =>
  source.applyEdits({ adds: [rowNamed(name)] }, { idempotencyKey });

it.each(
  (["geoservices-rest", "wfs"] as const).flatMap((transport) => FAULTS.map((entry) => ({ transport, ...entry }))),
)("never repeats an edit without a key when $transport $name", async ({ transport, fault, savedAtFirst }) => {
  const source = await openEditable(transport);
  if (transport === "wfs") await armFault({ ...fault, match: { method: "POST", path: "/wfs$" } });
  else await armFault(fault);
  await expect(addOnce(source, "sent once")).rejects.toMatchObject({ code: INDETERMINATE_EDIT });
  expect(await storedCount("editable", "name = 'sent once'")).toBe(savedAtFirst);
});

it.each(FAULTS)("saves a keyed edit once when the server $name", async ({ fault, savedAtFirst }) => {
  const source = await openEditable();
  const key = crypto.randomUUID();
  await armFault(fault);
  await expect(addOnce(source, "keyed", key)).rejects.toMatchObject({ retryable: true });
  expect(await storedCount("editable", "name = 'keyed'")).toBe(savedAtFirst);
  const { adds } = await addOnce(source, "keyed", key);
  const rows = await storedRows("editable", "name = 'keyed'");
  expect(rows.map(({ attributes }) => String(attributes.objectid))).toEqual([String(adds[0].id)]);
});

it.each(FAULTS)("replays queued edits in order and once when the server $name", async ({ fault }) => {
  const source = await openEditable();
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  queue.enqueue(source.id, { adds: [rowNamed("queued")] });
  queue.enqueue(source.id, { updates: [update(UPDATED, { status: "first" })] });
  queue.enqueue(source.id, { updates: [update(UPDATED, { status: "second" })], deletes: [DELETED] });
  await armFault(fault);
  await expect(queue.replay(source)).rejects.toMatchObject({ retryable: true });
  expect(queue.size()).toBe(3);
  await queue.replay(source);

  expect(queue.size()).toBe(0);
  expect(await storedCount("editable", "name = 'queued'")).toBe(1);
  expect((await attributesOf(UPDATED)).status).toBe("second");
  expect(await storedCount("editable")).toBe(seededCount);
  expect(distinctKeys(await editRequests())).toBe(3);
});

it("keeps only the row that the server refuses in the queue", async () => {
  const source = await openEditable();
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  queue.enqueue(source.id, BATCH_WITH_BAD_ROW);
  await queue.replay(source, { rollbackOnFailure: false });
  await queue.replay(source, { rollbackOnFailure: false });
  expect(queue.list().map(({ edits }) => edits.updates?.map(({ id }) => id))).toEqual([[MISSING_ROW]]);
  expect(queue.list()[0].edits).toMatchObject({ adds: [], deletes: [] });
  expect(await storedCount("editable", "name = 'beside a bad row'")).toBe(1);
  expect((await attributesOf(UPDATED)).status).toBe("closed");
  expect(await attributesOf(DELETED)).toBeUndefined();
});

it("changes the row that the server created for a queued feature", async () => {
  const source = await openEditable();
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  queue.enqueue(source.id, { adds: [{ ...rowNamed("drawn offline"), id: "local-1" }] });
  queue.enqueue(source.id, { updates: [update("local-1", { status: "checked" })] });
  await queue.replay(source);
  expect(queue.size()).toBe(0);
  const rows = await storedRows("editable", "name = 'drawn offline'");
  expect(rows.map(({ attributes }) => attributes.status)).toEqual(["checked"]);
  expect(await storedCount("editable")).toBe(seededCount + 1);
});

it("replays over WFS, and sends no batch again whose reply was lost", async () => {
  const source = await openEditable("wfs");
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  queue.enqueue(source.id, { updates: [update(wfsId(UPDATED), { status: "closed" })] });
  await queue.replay(source);
  expect((await attributesOf(UPDATED)).status).toBe("closed");

  queue.enqueue(source.id, { adds: [rowNamed("queued over WFS")] });
  await armFault({ ...LOST_REPLY, match: { method: "POST", path: "/wfs$" } });
  await expect(queue.replay(source)).rejects.toMatchObject({ code: INDETERMINATE_EDIT });
  await clearFaults();
  await expect(queue.replay(source)).rejects.toMatchObject({ code: INDETERMINATE_EDIT });
  expect(queue.size()).toBe(1);
  expect(await storedCount("editable", "name = 'queued over WFS'")).toBe(1);
});

async function startReplica() {
  const store = createReplicaStore(client, { user: "ana", storage: null });
  const { replicaId, initialLayers } = await createReplica(client, SERVICE, {
    replicaName: `edits ${crypto.randomUUID()}`,
    layers: [LAYERS.replica],
    syncModel: "perLayer",
    store,
  });
  return { store, replicaId, rows: initialLayers[0].features as { attributes: { objectid: number } }[] };
}

const REPLICA_ROW = 727000100;

it.each(FAULTS)("uploads replica edits once when the server $name", async ({ fault }) => {
  const { store, replicaId, rows } = await startReplica();
  expect(rows).toHaveLength(expected.layers.replica.count);
  const added = { attributes: { globalid: crypto.randomUUID(), name: "offline", status: "new", amount: 1 } };
  const edits = [
    {
      id: LAYERS.replica,
      adds: [{ ...added, geometry: { x: -157.8, y: 21.3 } }],
      updates: [{ attributes: { objectid: REPLICA_ROW, status: "offline" } }],
      deletes: [REPLICA_ROW + 1],
    },
  ];
  await armFault(fault);
  await expect(syncReplica(client, SERVICE, { replicaId, store, edits })).rejects.toBeInstanceOf(HonuaError);
  expect(store.get(replicaId)?.pendingUpload).toBeDefined();
  await syncReplica(client, SERVICE, { replicaId, store });

  expect(store.get(replicaId)?.pendingUpload).toBeUndefined();
  expect(await storedCount("replica", "name = 'offline'")).toBe(1);
  expect((await attributesOf(REPLICA_ROW, "replica")).status).toBe("offline");
  expect(await attributesOf(REPLICA_ROW + 1, "replica")).toBeUndefined();
  expect(distinctKeys(await editRequests())).toBe(1);
});

const addsNamed = (name: string) => [
  {
    id: LAYERS.replica,
    adds: [{ attributes: { name, status: "new", amount: 1 }, geometry: { x: -157.8, y: 21.3 } }],
  },
];
const rowsNamed = (name: string) => storedRows("replica", `name = '${name}'`);

describe("a replica upload without a store and a key", () => {
  const start = async (name: string) => {
    const { replicaId } = await startReplica();
    const send = (options: object = {}) =>
      syncReplica(client, SERVICE, { replicaId, direction: "upload", edits: addsNamed(name), ...options });
    return { replicaId, send };
  };

  it.each(FAULTS)("is saved once when the server $name and the call is made again", async ({ fault, savedAtFirst }) => {
    const { replicaId, send } = await start("no key");
    await armFault(fault);
    await expect(send()).rejects.toMatchObject({ retryable: true });
    expect(await rowsNamed("no key")).toHaveLength(savedAtFirst);
    await syncReplica(client, SERVICE, { replicaId, direction: "download" });

    const { addResults } = await send();
    const rows = await rowsNamed("no key");
    expect(rows).toHaveLength(1);
    const { objectid, globalid } = rows[0].attributes;
    const [{ adds }] = addResults;
    expect(adds).toMatchObject([{ id: objectid, success: true }]);
    expect(adds[0].globalId?.replace(/[{}]/g, "").toLowerCase()).toBe(String(globalid).toLowerCase());
    expect(distinctKeys(await editRequests())).toBe(0);
  });

  it("counts as a repeat when it is meant twice, unless each one has a key", async () => {
    const { send } = await start("meant twice");
    await send();
    await send();
    expect(await rowsNamed("meant twice")).toHaveLength(1);
    await send({ idempotencyKey: crypto.randomUUID() });
    await send({ idempotencyKey: crypto.randomUUID() });
    expect(await rowsNamed("meant twice")).toHaveLength(3);
  });
});

describe("after the server has forgotten an upload", () => {
  const HOUR = 3_600_000;
  const letADayPass = () => {
    forgetUploads();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 24 * HOUR });
  };

  it("a stored replica upload is not sent again", async () => {
    const { store, replicaId } = await startReplica();
    await armFault(LOST_REPLY);
    const edits = addsNamed("a day ago");
    await expect(syncReplica(client, SERVICE, { replicaId, store, edits })).rejects.toMatchObject({ retryable: true });
    letADayPass();
    await expect(syncReplica(client, SERVICE, { replicaId, store })).rejects.toMatchObject({
      code: "honua.replica.upload_outcome_unknown",
    });
    expect(await rowsNamed("a day ago")).toHaveLength(1);
    expect(store.get(replicaId)?.pendingUpload?.edits).toEqual(edits);
  });

  it("a queued batch is not sent again", async () => {
    const source = await openEditable();
    const queue = createOfflineQueue(client, { user: "ana", storage: null });
    queue.enqueue(source.id, { adds: [rowNamed("a day ago")] });
    await armFault(LOST_REPLY);
    await expect(queue.replay(source)).rejects.toMatchObject({ retryable: true });
    letADayPass();
    await expect(queue.replay(source)).rejects.toMatchObject({ code: INDETERMINATE_EDIT });
    expect(await storedCount("editable", "name = 'a day ago'")).toBe(1);
    expect(queue.list()).toMatchObject([{ needsReconciliation: true }]);
  });
});

it("downloads what changed on the server since the replica was made", async () => {
  const { store, replicaId } = await startReplica();
  editOnServer();
  const changed = await storedRows("replica", "status = 'server-edited'");
  expect(changed).not.toHaveLength(0);
  const { edits } = await syncReplica(client, SERVICE, { replicaId, store, direction: "download" });
  const received = edits.flatMap(({ adds, updates }) => [...adds, ...updates]) as unknown as typeof changed;
  const statuses = new Map(received.map(({ attributes }) => [Number(attributes.objectid), attributes.status]));
  for (const { attributes } of changed) expect(statuses.get(Number(attributes.objectid))).toBe("server-edited");
});

const ATTACHMENT_PAYLOAD = new TextEncoder().encode("0123456789abcdef".repeat(16_384));
const ATTACHMENT_MATCH = { method: "POST", path: "/addAttachment$" };
const MISSING_ATTACHMENT_ID = 726999999;

describe("attachments on the writable layer", () => {
  it("uploads, lists, downloads and deletes an attachment and matches what the server stores", async () => {
    const source = await openEditable();
    const added = await addAttachment(source, {
      objectId: UPDATED,
      name: "payload.txt",
      contentType: "text/plain",
      data: ATTACHMENT_PAYLOAD,
    });
    expect(added.success).toBe(true);

    const listed = await listAttachments(source, UPDATED);
    const stored = await storedAttachments("editable", UPDATED);
    expect(listed).toHaveLength(1);
    expect(stored).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: added.objectId,
      name: "payload.txt",
      contentType: "text/plain",
      size: ATTACHMENT_PAYLOAD.byteLength,
    });
    expect(stored[0]).toMatchObject({
      id: added.objectId,
      name: "payload.txt",
      size: ATTACHMENT_PAYLOAD.byteLength,
    });

    const downloaded = await downloadAttachment(source, { objectId: UPDATED, attachmentId: added.objectId });
    const bytes = new Uint8Array(downloaded.data);
    expect(bytes.byteLength).toBe(ATTACHMENT_PAYLOAD.byteLength);
    expect(sha256(bytes)).toBe(sha256(ATTACHMENT_PAYLOAD));

    const deleted = await deleteAttachments(source, { objectId: UPDATED, attachmentIds: [added.objectId] });
    expect(deleted).toMatchObject([{ objectId: added.objectId, success: true }]);
    expect(await listAttachments(source, UPDATED)).toEqual([]);
    expect(await storedAttachments("editable", UPDATED)).toEqual([]);
  });

  it.each(FAULTS)("does not repeat an attachment upload when the server $name", async ({ fault, savedAtFirst }) => {
    const source = await openEditable();
    await armFault({ ...fault, match: ATTACHMENT_MATCH });
    await expect(
      addAttachment(source, {
        objectId: UPDATED,
        name: "once.txt",
        contentType: "text/plain",
        data: ATTACHMENT_PAYLOAD,
      }),
    ).rejects.toBeInstanceOf(HonuaError);

    const uploadRequests = (await proxyRequests()).filter(
      ({ method, path }) => method === "POST" && /\/addAttachment$/.test(path),
    );
    expect(uploadRequests).toHaveLength(1);
    expect(await storedAttachments("editable", UPDATED)).toHaveLength(savedAtFirst);
  });

  it("refuses downloading an attachment with an invalid token", async () => {
    const source = await openEditable();
    const added = await addAttachment(source, {
      objectId: UPDATED,
      name: "secret.txt",
      contentType: "text/plain",
      data: ATTACHMENT_PAYLOAD,
    });

    const badClient = connect({ apiKey: undefined, token: "not-a-valid-token" });
    try {
      const badSource = await openLayer({ transport: "geoservices-rest", layer: "editable", client: badClient });
      await expect(
        downloadAttachment(badSource, { objectId: UPDATED, attachmentId: added.objectId }),
      ).rejects.toBeInstanceOf(HonuaError);
    } finally {
      await badClient.dispose();
    }
    expect(await storedAttachments("editable", UPDATED)).toHaveLength(1);
  });

  it("reports a refused delete and keeps existing attachments intact", async () => {
    const source = await openEditable();
    const added = await addAttachment(source, {
      objectId: UPDATED,
      name: "keep.txt",
      contentType: "text/plain",
      data: ATTACHMENT_PAYLOAD,
    });

    const results = await deleteAttachments(source, { objectId: UPDATED, attachmentIds: [MISSING_ATTACHMENT_ID] });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ objectId: MISSING_ATTACHMENT_ID, success: false });
    expect(await storedAttachments("editable", UPDATED)).toHaveLength(1);
    expect((await storedAttachments("editable", UPDATED))[0].id).toBe(added.objectId);
  });
});
