import { type HonuaSource, createHonua } from "@honua/sdk";
import type { Feature, Geometry } from "geojson";
import { describe, expect, it } from "vitest";

type Row = Feature<Geometry | null, Record<string, unknown>>;

const row = (id?: number | string): Row => ({
  type: "Feature",
  ...(id !== undefined && { id }),
  geometry: null,
  properties: {},
});
const openRows = (ids: readonly (number | string)[]): Promise<HonuaSource> =>
  createHonua().open({ features: ids.map((id) => row(id)) });

describe("ids of features that are added without one", () => {
  it.each([
    ["whole numbers", [1, 7], [8, 9]],
    ["the largest number that is held exactly", [Number.MAX_SAFE_INTEGER], ["9007199254740992", "9007199254740993"]],
    ["digits above 2^53", ["9007199254740993"], ["9007199254740994", "9007199254740995"]],
    ["a number above 2^53", [2 ** 60], ["1152921504606846977", "1152921504606846978"]],
    ["digits below 2^53", ["41"], [42, 43]],
    ["names", ["harbor", "1.5e3", ""], [1, 2]],
    ["numbers that are not counted", [-4, 2.5], [1, 2]],
  ])("follow %s", { timeout: 2_000 }, async (_kind, stored, added) => {
    const source = await openRows(stored);
    const { adds } = await source.applyEdits({ adds: [row(), row()] });
    expect(adds.map(({ id }) => id)).toEqual(added);
    expect((await source.query()).features.map(({ id }) => id)).toEqual([...stored, ...added]);
  });

  it("follow an id that the application gave to an earlier addition", async () => {
    const source = await openRows([1]);
    const { adds } = await source.applyEdits({ adds: [row("9007199254740993"), row()] });
    expect(adds.map(({ id }) => id)).toEqual(["9007199254740993", "9007199254740994"]);
  });

  it("leave room for the ids that the application gives in the same batch", async () => {
    const source = await openRows([]);
    const { adds } = await source.applyEdits({ adds: [row(), row(1), row(), row("7")] });
    expect(adds.map(({ id }) => id)).toEqual([8, 1, 9, "7"]);
  });
});

it("replaces a row by adding one with the id that the same edits delete", async () => {
  const source = await openRows([1, 2]);
  const added = { ...row(1), properties: { isNew: true } };
  const { committed } = await source.applyEdits({ adds: [added], deletes: [1] });
  expect(committed).toBe(true);
  expect((await source.query({})).features.map(({ id, properties }) => [id, properties?.isNew])).toEqual([
    [2, undefined],
    [1, true],
  ]);
});

describe("an addition with an id that is taken", () => {
  it.each<[string, readonly number[], readonly Row[]]>([
    ["by a stored row", [1], [row(1)]],
    ["by the same batch", [], [row(1), row(1)]],
  ])("%s fails, and nothing is stored", async (_kind, stored, adds) => {
    const source = await openRows(stored);
    const result = await source.applyEdits({ adds });
    expect(result.committed).toBe(false);
    expect(result.adds.at(-1)).toEqual({ id: 1, success: false, error: "Feature id is already in use" });
    expect(await source.count()).toBe(stored.length);
  });
});

it("changes a row of a large source at once", { timeout: 2_000 }, async () => {
  const source = await openRows(Array.from({ length: 50_000 }, (_, id) => id));
  for (let round = 0; round < 500; round += 1) await source.applyEdits({ updates: [{ id: 1, properties: { round } }] });
  expect((await source.query({ limit: 2 })).features[1].properties).toEqual({ round: 499 });
});
