import { type HonuaClient, createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { webStorage } from "./support/web-storage.js";

const HOUR = 3_600_000;
const START = Date.parse("2026-01-01T00:00:00.000Z");
const URL_OF_LAYER = "https://gis.example.org/rest/services/a/FeatureServer/0";
const well = { type: "Feature" as const, id: "well-1", geometry: null, properties: {} };
const later = (hours: number) => vi.setSystemTime(START + hours * HOUR);
const UNKNOWN = { code: "honua.edit.indeterminate", message: expect.stringContaining("Look for its rows") };

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: START }));
afterEach(() => void vi.useRealTimers());

type Answer = "lost" | "applied" | "rolled back" | number;

const resultsOf = (init?: RequestInit) =>
  new URLSearchParams(String(init?.body)).has("deletes") ? "deleteResults" : "addResults";

async function openLayer(answers: Answer[]) {
  const keys: (string | null)[] = [];
  const client = createHonua({
    retries: 0,
    fetch: async (_input, init) => {
      keys.push(new Headers(init?.headers).get("Idempotency-Key"));
      const answer = answers.shift();
      if (answer === "lost") throw new TypeError("connection reset");
      if (typeof answer === "number") return new Response("", { status: answer });
      return Response.json({ [resultsOf(init)]: [{ objectId: 7, success: answer === "applied" }] });
    },
  });
  const source = await client.open(URL_OF_LAYER, { objectIdField: "OBJECTID" });
  return { client, source, keys };
}

function queueOn(client: HonuaClient, entries = new Map<string, string>()) {
  const load = () => createOfflineQueue(client, { user: "ana", storage: webStorage(entries) });
  return { entries, load };
}

it("does not send an unanswered batch again once the server may have forgotten its key, also after a reload", async () => {
  const { client, source, keys } = await openLayer(["lost", "lost"]);
  const { load } = queueOn(client);
  const { id } = load().enqueue(source.id, { adds: [well] });
  later(10);
  await expect(load().replay(source)).rejects.toMatchObject({ kind: "network" });
  later(32);
  await expect(load().replay(source)).rejects.toMatchObject({ kind: "network" });
  expect(keys).toEqual([id, id]);
  later(33);
  await expect(load().replay(source)).rejects.toMatchObject(UNKNOWN);
  expect(load().list()).toMatchObject([{ id, needsReconciliation: true, edits: { adds: [well] } }]);
  later(11);
  await expect(load().replay(source)).rejects.toMatchObject({ code: "honua.edit.indeterminate" });
  expect(keys).toHaveLength(2);
});

it("knows that a batch was sent when the page closed before the answer", async () => {
  const { client, source } = await openLayer([]);
  const { entries, load } = queueOn(client);
  load().enqueue(source.id, { adds: [well] });
  let atClosing = new Map<string, string>();
  const send = source.applyEdits.bind(source);
  source.applyEdits = (...edits) => {
    atClosing = new Map(entries);
    return send(...edits);
  };
  await load()
    .replay(source)
    .catch(() => {});
  const reopened = queueOn(client, atClosing).load();
  expect(reopened.list()).toMatchObject([{ mayBeApplied: true, firstSentAt: "2026-01-01T00:00:00.000Z" }]);
  later(24);
  await expect(reopened.replay(source)).rejects.toMatchObject(UNKNOWN);
});

it.each<Answer>([401, "rolled back"])("starts again with a new age after the answer %s", async (answer) => {
  const { client, source, keys } = await openLayer([answer, "applied"]);
  const { load } = queueOn(client);
  load().enqueue(source.id, { adds: [well] });
  await load()
    .replay(source)
    .catch(() => {});
  expect(load().list()[0]).not.toHaveProperty("mayBeApplied");
  expect(load().list()[0]).not.toHaveProperty("firstSentAt");
  later(48);
  await load().replay(source);
  expect([keys.length, load().size()]).toEqual([2, 0]);
});

it("sends a batch from a storage that has no room left", async () => {
  const { client, source, keys } = await openLayer(["lost", "applied"]);
  const storage = webStorage();
  const load = () => createOfflineQueue(client, { user: "ana", storage });
  load().enqueue(source.id, { deletes: [7] });
  const setItem = storage.setItem;
  storage.setItem = (key, value) => {
    if (value.length > (storage.getItem(key) ?? "").length) throw new DOMException("Full", "QuotaExceededError");
    setItem(key, value);
  };
  await expect(load().replay(source)).rejects.toMatchObject({ kind: "network" });
  expect(load().list()).toMatchObject([{ mayBeApplied: true }]);
  await load().replay(source);
  expect([keys.length, load().size()]).toEqual([2, 0]);
});

it("counts the age of a batch from an attempt that was made before it was queued", async () => {
  const { client, source, keys } = await openLayer(["applied"]);
  const { load } = queueOn(client);
  later(20);
  const firstSentAt = new Date(START).toISOString();
  load().enqueue(source.id, { adds: [well] }, { idempotencyKey: "mine", mayBeApplied: true, firstSentAt });
  later(24);
  await expect(load().replay(source)).rejects.toMatchObject(UNKNOWN);
  expect(keys).toEqual([]);
});
