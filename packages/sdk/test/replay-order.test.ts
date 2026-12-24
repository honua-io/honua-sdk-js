import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { HonuaAbortError, HonuaValidationError, createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import { expect, it, vi } from "vitest";

const row = (id: number) => ({ type: "Feature" as const, id, geometry: null, properties: {} });

async function openTwo() {
  const client = createHonua();
  const queue = createOfflineQueue(client, { user: "ana", storage: null });
  const [a, b] = await Promise.all(["a", "b"].map((id) => client.open({ id, features: [] })));
  return { queue, a, b };
}

it("sends the batches of every source when their replays start at once", async () => {
  const { queue, a, b } = await openTwo();
  for (const { id } of [a, b]) queue.enqueue(id, { adds: [row(1)] });
  const results = await Promise.all([a, b].map((source) => queue.replay(source)));
  expect(results.map((batches) => batches.length)).toEqual([1, 1]);
  expect([await a.count(), await b.count(), queue.size()]).toEqual([1, 1, 0]);
});

it("runs a replay after an earlier one that failed", async () => {
  const { queue, a, b } = await openTwo();
  for (const { id } of [a, b]) queue.enqueue(id, { adds: [row(1)] });
  a.applyEdits = vi.fn().mockRejectedValue(new Error("no"));
  const results = await Promise.allSettled([a, b].map((source) => queue.replay(source)));
  expect(results.map(({ status }) => status)).toEqual(["rejected", "fulfilled"]);
  expect(await b.count()).toBe(1);
});

it("uses the options of each call", async () => {
  const { queue, a } = await openTwo();
  queue.enqueue(a.id, { adds: [row(1)] });
  const send = vi.spyOn(a, "applyEdits").mockRejectedValueOnce(new Error("no"));
  const cancelled = queue.replay(a, { rollbackOnFailure: false });
  await Promise.allSettled([cancelled, queue.replay(a)]);
  expect(send.mock.calls.map(([, options]) => options?.rollbackOnFailure)).toEqual([false, true]);
});

it("does not keep the results of earlier replays", async () => {
  setFlagsFromString("--expose-gc");
  const collectGarbage: () => void = runInNewContext("gc");
  const { queue, a } = await openTwo();
  const results: WeakRef<object>[] = [];
  for (let id = 1; id <= 5; id += 1) {
    queue.enqueue(a.id, { adds: [row(id)] });
    results.push(new WeakRef(await queue.replay(a)));
  }
  await new Promise((resolve) => setTimeout(resolve));
  collectGarbage();
  expect(results.slice(0, 4).filter((result) => result.deref())).toEqual([]);
});

it("gives up a replay that is cancelled while it waits for another", async () => {
  const { queue, a, b } = await openTwo();
  for (const { id } of [a, b]) queue.enqueue(id, { adds: [row(1)] });
  let finish = () => {};
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const send = a.applyEdits.bind(a);
  a.applyEdits = async (...edits) => {
    await finished;
    return send(...edits);
  };
  const first = queue.replay(a);
  await expect(queue.replay(b, { signal: AbortSignal.abort() })).rejects.toThrow(HonuaAbortError);
  finish();
  await first;
  expect([await a.count(), await b.count(), queue.size()]).toEqual([1, 0, 1]);
  await queue.replay(b);
  expect(await b.count()).toBe(1);
});

it("sends a later change of the same row when the one before it was removed and failed", async () => {
  const { queue, a } = await openTwo();
  const first = queue.enqueue(a.id, { deletes: [1] });
  queue.enqueue(a.id, { deletes: [1] });
  const send = vi.spyOn(a, "applyEdits").mockImplementation(async () => {
    queue.remove(first.id);
    throw new HonuaValidationError("no");
  });
  await expect(queue.replay(a)).rejects.toThrow("no");
  expect(send).toHaveBeenCalledTimes(2);
});

it("sends the other batches when one is removed while it is sent", async () => {
  const { queue, a } = await openTwo();
  const first = queue.enqueue(a.id, { adds: [row(1)] });
  queue.enqueue(a.id, { adds: [row(2)] });
  const send = a.applyEdits.bind(a);
  a.applyEdits = async (edits, options) => {
    queue.remove(first.id);
    return send(edits, options);
  };
  await queue.replay(a);
  expect([await a.count(), queue.size()]).toEqual([2, 0]);
});
