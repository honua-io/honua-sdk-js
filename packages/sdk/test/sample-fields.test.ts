import { type FilterExpr, HonuaNetworkError, HonuaValidationError, evaluateFilter } from "@honua/sdk";
import { sampleFields } from "@honua/sdk/query";
import { expect, it, vi } from "vitest";
import { openPointLayer } from "./support/point-layer.js";

const EMPTY = Array.from({ length: 40 }, (_, index) => `empty${index}`);
const FILLED = ["empty7", "empty31"];

/** A layer whose first rows have no value in 40 fields. Two of them have one in a later row. */
function openSparseLayer(refused?: RegExp) {
  const { source } = openPointLayer(1);
  const nothing = Object.fromEntries(EMPTY.map((name) => [name, null]));
  const properties = [
    ...Array.from({ length: 100 }, () => nothing),
    ...FILLED.map((name) => ({ ...nothing, [name]: 1 })),
  ];
  const rows = properties.map((row, id) => ({ type: "Feature" as const, id, geometry: null, properties: row }));
  const answer = async ({ filter, limit }: { filter?: FilterExpr; limit?: number }) => {
    if (filter && refused?.test(JSON.stringify(filter))) throw new HonuaValidationError("refused");
    const features = rows.filter((row) => !filter || evaluateFilter(row, filter)).slice(0, limit);
    return { features } as unknown as Awaited<ReturnType<typeof source.query>>;
  };
  return { source, query: vi.spyOn(source, "query").mockImplementation((query = {}) => answer(query)) };
}

it("looks for all empty fields of a layer at once", async () => {
  const { source, query } = openSparseLayer();
  expect((await sampleFields(source)).map(({ name }) => name)).toEqual(FILLED);
  expect(query.mock.calls.length).toBeLessThanOrEqual(3);
});

it("finds the other fields when the server refuses to filter by one", async () => {
  const { source } = openSparseLayer(/"empty30"/);
  expect((await sampleFields(source)).map(({ name }) => name).sort()).toEqual([...FILLED].sort());
});

it("asks a server a limited number of times when it refuses every filter", async () => {
  const { source, query } = openSparseLayer(/empty/);
  expect(await sampleFields(source)).toEqual([]);
  expect(query.mock.calls.length).toBeLessThan(40);
});

it("stops when a server finds rows for a field and sends no value of it", async () => {
  const { source } = openPointLayer(1);
  const row = { type: "Feature" as const, id: 1, geometry: null, properties: { name: "Mill", ratio: null } };
  const page = { ...(await source.query()), features: [row] };
  const query = vi.spyOn(source, "query").mockResolvedValue(page as never);
  expect(await sampleFields(source)).toEqual([{ name: "name", type: "string" }]);
  expect(query).toHaveBeenCalledTimes(2);
});

it("keeps the fields of the first rows when the server has no time to look for others", async () => {
  const { layer, source } = openPointLayer(300);
  const page = await source.query({ limit: 64 });
  const query = vi.spyOn(source, "query").mockRejectedValue(new HonuaNetworkError("connection lost"));
  query.mockResolvedValueOnce(page);
  const names = (await sampleFields(source)).map(({ name }) => name);
  expect(names).toEqual(Object.keys(layer.rows[0].attributes).filter((name) => name !== "remark"));
  expect(query).toHaveBeenCalledTimes(2);
});
