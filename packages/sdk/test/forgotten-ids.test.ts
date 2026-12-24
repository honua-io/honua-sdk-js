import { HonuaRateLimitError, type HonuaSource, createHonua } from "@honua/sdk";
import { createOfflineQueue } from "@honua/sdk/offline";
import { describe, expect, it } from "vitest";
import { webStorage } from "./support/web-storage.js";

const LAYER = "roads";
const client = createHonua();
const well = { type: "Feature" as const, id: "well-a", geometry: null, properties: {} };
const deleteWell = { deletes: [well.id] };

function setUp() {
  const storage = webStorage();
  const reload = () => createOfflineQueue(client, { user: "ana", storage });
  const queue = reload();
  const isForgotten = (opened = queue) => opened.followCreates(LAYER, deleteWell).hasForgottenId;
  return { storage, queue, reload, isForgotten };
}

const failingWith = async (error: Error): Promise<HonuaSource> => {
  const source = await client.open({ id: LAYER, features: [] });
  source.applyEdits = () => Promise.reject(error);
  return source;
};

describe("the temporary id of a batch that was removed", () => {
  it("is forgotten, because no server has the feature", () => {
    const { queue, isForgotten } = setUp();
    const { id } = queue.enqueue(LAYER, { adds: [well] });
    expect(isForgotten()).toBe(false);
    expect(queue.remove(id)).toBe(true);
    expect(isForgotten()).toBe(true);
  });
});

describe("the temporary id of a removed batch whose feature can still be found", () => {
  it("is kept when the server may have the feature", async () => {
    const { queue, isForgotten } = setUp();
    queue.remove(queue.enqueue(LAYER, { adds: [well] }, { mayBeApplied: true }).id);
    expect(isForgotten()).toBe(false);
  });

  it("is kept while the batch is on its way to the server", async () => {
    const { queue, isForgotten } = setUp();
    const { id } = queue.enqueue(LAYER, { adds: [well] });
    const source = await client.open({ id: LAYER, features: [] });
    source.applyEdits = async () => {
      queue.remove(id);
      throw new Error("no answer");
    };
    await expect(queue.replay(source)).rejects.toThrow("no answer");
    expect(isForgotten()).toBe(false);
  });

  it("is kept while another batch creates the feature", () => {
    const { queue, isForgotten } = setUp();
    const { id } = queue.enqueue(LAYER, { adds: [well] });
    queue.enqueue(LAYER, { adds: [well] });
    queue.remove(id);
    expect(isForgotten()).toBe(false);
    expect(queue.followCreates(LAYER, deleteWell).waitsForCreate).toBe(true);
  });

  it("is kept for another source, and after a batch that only changed the feature", () => {
    const { queue, isForgotten } = setUp();
    queue.remove(queue.enqueue("paths", { adds: [well] }).id);
    queue.remove(queue.enqueue(LAYER, deleteWell).id);
    expect(isForgotten()).toBe(false);
  });
});

describe("a forgotten temporary id after a reload", () => {
  it.each(["clear", "remove"] as const)("stays forgotten after %s", (discard) => {
    const { queue, reload, isForgotten } = setUp();
    const { id } = queue.enqueue(LAYER, { adds: [well] });
    queue[discard](discard === "remove" ? id : LAYER);
    const reloaded = reload();
    expect(isForgotten(reloaded)).toBe(true);
    expect(reloaded.list()).toEqual([]);
    expect(reloaded.unreadable()).toEqual([]);
  });

  it("names the new feature once it is used again", () => {
    const { queue, reload, isForgotten } = setUp();
    queue.enqueue(LAYER, { adds: [well] });
    queue.clear();
    const reloaded = reload();
    reloaded.enqueue(LAYER, { adds: [well] });
    expect(isForgotten(reload())).toBe(false);
  });
});

it("a batch that the server refused as one too many is known not to be applied", async () => {
  const { queue, isForgotten } = setUp();
  queue.enqueue(LAYER, { adds: [well] });
  await expect(queue.replay(await failingWith(new HonuaRateLimitError("later")))).rejects.toThrow("later");
  expect(queue.list()).toMatchObject([{ edits: { adds: [well] } }]);
  expect(queue.list()[0]).not.toHaveProperty("mayBeApplied");
  queue.clear();
  expect(isForgotten()).toBe(true);
});

it("keeps a limited number of forgotten ids, the latest ones", () => {
  const { storage, queue } = setUp();
  const rounds = 600;
  for (let round = 0; round < rounds; round += 1) {
    queue.enqueue(LAYER, { adds: [{ ...well, id: `well-${round}` }] });
    queue.clear();
  }
  expect(storage.length).toBe(500);
  const isForgotten = (round: number) => queue.followCreates(LAYER, { deletes: [`well-${round}`] }).hasForgottenId;
  expect([rounds - 1, rounds - 500, rounds - 501].map(isForgotten)).toEqual([true, true, false]);
});

it.each(["clear", "remove"] as const)("forgets every id of a large batch after %s", (discard) => {
  const { queue } = setUp();
  const adds = Array.from({ length: 600 }, (_, n) => ({ ...well, id: `well-${n}` }));
  const { id } = queue.enqueue(LAYER, { adds });
  queue[discard](discard === "remove" ? id : LAYER);
  const known = adds.filter((add) => !queue.followCreates(LAYER, { deletes: [add.id] }).hasForgottenId);
  expect(known).toEqual([]);
});
