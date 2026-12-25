import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { HonuaAbortError, HonuaValidationError, createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import { describe, expect, it, vi } from "vitest";

/** A replay in memory waits for nothing outside, so one that has not ended after these turns never ends. */
const TURNS = 1_000;
async function manyTurns(turns = TURNS): Promise<"stuck"> {
  for (let turn = 0; turn < turns; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  return "stuck";
}
const unlessStuck = <T>(work: Promise<T>): Promise<T | "stuck"> => Promise.race([work, manyTurns()]);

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

it("lets a resolver wait for the replay of another source, and then sends its own batch", async () => {
  const { queue, a, b } = await openTwo();
  for (const { id } of [a, b]) queue.enqueue(id, { adds: [row(1)] });
  const nested: number[] = [];
  const replay = queue.replay(async (id) => {
    if (id === a.id) nested.push((await queue.replay(b)).length);
    return id === a.id ? a : b;
  });
  expect(await unlessStuck(replay)).toHaveLength(1);
  expect(nested).toEqual([1]);
  expect([await a.count(), await b.count(), queue.size()]).toEqual([1, 1, 0]);
});

it("does not send a batch twice when a replay runs while its resolver works", async () => {
  const { queue, a } = await openTwo();
  queue.enqueue(a.id, { adds: [row(1)] });
  const other = { rollbackOnFailure: false };
  const nested: unknown[] = [];
  const results = await queue.replay(async () => {
    nested.push(queue.replay(a, other));
    return a;
  });
  expect(await nested[0]).toHaveLength(1);
  expect([results.length, await a.count(), queue.size()]).toEqual([0, 1, 0]);
});

it("does not send a batch whose outcome a nested replay left unknown", async () => {
  const { queue, a } = await openTwo();
  queue.enqueue(a.id, { adds: [row(1)] });
  const send = vi
    .spyOn(a, "applyEdits")
    .mockRejectedValue(new HonuaValidationError("unknown", { code: "honua.edit.indeterminate" }));
  const outer = queue.replay(async () => {
    await queue.replay(a, { rollbackOnFailure: false }).catch(() => {});
    return a;
  });
  await expect(outer).rejects.toThrow("Reconcile");
  expect(send).toHaveBeenCalledTimes(1);
});

it("does not wait for itself when a resolver asks for the same replay", async () => {
  const { queue, a } = await openTwo();
  queue.enqueue(a.id, { adds: [row(1)] });
  const resolve = async () => {
    expect(await queue.replay(resolve)).toEqual([]);
    return a;
  };
  expect(await unlessStuck(queue.replay(resolve))).toHaveLength(1);
  expect(await a.count()).toBe(1);
});

it("lets a resolver wait for a replay that was already waiting behind its own", async () => {
  const { queue, a, b } = await openTwo();
  for (const { id } of [a, b]) queue.enqueue(id, { adds: [row(1)] });
  const outer = queue.replay(async (id) => {
    if (id === a.id) await queue.replay(b);
    return id === a.id ? a : b;
  });
  const waiting = queue.replay(b);
  expect(await unlessStuck(outer)).toHaveLength(1);
  expect(await waiting).toEqual([]);
  expect([await a.count(), await b.count(), queue.size()]).toEqual([1, 1, 0]);
});

it("keeps the order of the edits of a row that a nested replay left behind", async () => {
  const { queue, a } = await openTwo();
  const edit = (id: number, status: string) => ({ ...row(id), properties: { status } });
  queue.enqueue(a.id, { updates: [edit(1, "old"), edit(2, "old")] });
  queue.enqueue(a.id, { updates: [edit(1, "new")] });
  const sent: unknown[] = [];
  let refusals = 1;
  a.applyEdits = async ({ updates = [] }) => {
    const rows = updates.map(({ id, properties }) => {
      const success = id !== 1 || refusals-- <= 0;
      sent.push([id, properties?.status, success]);
      return { id, success };
    });
    return { committed: true, rollbackOnFailure: false, adds: [], updates: rows, deletes: [] };
  };
  let nested: Promise<unknown> | undefined;
  await queue.replay(async () => {
    nested ??= queue.replay(a, { rollbackOnFailure: false });
    await nested;
    return a;
  });
  expect(sent).toEqual([
    [1, "old", false],
    [2, "old", true],
    [1, "old", true],
    [1, "new", true],
  ]);
  expect(queue.size()).toBe(0);
});

it.each(Array.from({ length: 12 }, (_, pauses) => [pauses]))(
  "sends a batch once when the resolver leaves a replay behind that asks again after %i pauses",
  async (pauses) => {
    const { queue, a, b } = await openTwo();
    queue.enqueue(a.id, { adds: [row(1)] });
    let [running, most] = [0, 0];
    const send = a.applyEdits.bind(a);
    a.applyEdits = async (edits, options) => {
      running += 1;
      most = Math.max(most, running);
      await manyTurns(20);
      running -= 1;
      return send(edits, options);
    };
    const leftBehind: Promise<unknown>[] = [];
    await queue.replay(() => {
      leftBehind.push(
        (async () => {
          await queue.replay(b);
          for (let pause = 0; pause < pauses; pause += 1) await null;
          await queue.replay(a);
        })(),
      );
      return a;
    });
    await Promise.all(leftBehind);
    expect([most, await a.count(), queue.size()]).toEqual([1, 1, 0]);
  },
);

describe("two resolvers that wait for the replay of each other", () => {
  async function replayBoth(beforeAsking: () => unknown, options: () => object = () => ({})) {
    const { queue, a, b } = await openTwo();
    for (const { id } of [a, b]) queue.enqueue(id, { adds: [row(1)] });
    const resolvers = [a, b].map((own, index) => async (id: string) => {
      if (id !== own.id) return id === a.id ? a : b;
      const pause = beforeAsking();
      if (pause) await pause;
      await queue.replay(resolvers[1 - index], options());
      return own;
    });
    const replay = queue.replay(resolvers[0]).then(
      () => "finished",
      (error) => error.code,
    );
    return { outcome: await unlessStuck(replay), queue, a, b };
  }

  it("finishes when both ask at once", async () => {
    const { outcome, queue, a, b } = await replayBoth(() => undefined);
    expect(outcome).toBe("finished");
    expect([await a.count(), await b.count(), queue.size()]).toEqual([1, 1, 0]);
  });

  it("finishes when each call has options of its own", async () => {
    const { outcome } = await replayBoth(
      () => undefined,
      () => ({ signal: new AbortController().signal }),
    );
    expect(outcome).toBe("finished");
  });

  it("fails with an SDK error when they ask after an await of their own", async () => {
    const { outcome, queue, a, b } = await replayBoth(() => Promise.resolve());
    expect(outcome).toBe("honua.offline.circular_replay");
    expect([await a.count(), await b.count(), queue.size()]).toEqual([1, 1, 0]);
  });
});

it("runs a replay with other options that a resolver asks for", async () => {
  const { queue, a } = await openTwo();
  queue.enqueue(a.id, { adds: [row(1)] });
  const applyEdits = vi.spyOn(a, "applyEdits");
  let nested: unknown;
  const resolver = async () => {
    nested ??= await queue.replay(resolver, { rollbackOnFailure: false });
    return a;
  };
  await unlessStuck(queue.replay(resolver));
  expect(nested).toHaveLength(1);
  expect(applyEdits.mock.calls.map(([, options]) => options?.rollbackOnFailure)).toEqual([false]);
});
