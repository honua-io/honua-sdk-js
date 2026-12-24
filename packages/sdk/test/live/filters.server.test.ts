import type { FilterExpr, HonuaClient, HonuaQuery } from "@honua/sdk";
import { filter } from "@honua/sdk";
import { queryAll } from "@honua/sdk/query";
import { afterAll, beforeAll, expect, it } from "vitest";
import { rowNamed } from "./edit-cases.js";
import { type LayerName, resetData, storedRows } from "./environment.js";
import { type Transport, connect, idsHash, openLayer } from "./sources.js";

const TRANSPORTS = ["geoservices-rest", "ogc-features", "odata", "grpc", "wfs"] as const;

interface FilterCase {
  readonly name: string;
  readonly layer: LayerName;
  readonly expr: FilterExpr;
  /** The same condition, written by hand for the server. */
  readonly where: string;
  readonly selectsNothing?: true;
  /** Transports that still select other rows. The case must fail there until that is fixed. */
  readonly broken?: readonly Transport[];
}

const isOpen = filter.eq("status", "open");
const isCheap = filter.lt("amount", 100);

/** OData counts a missing value as different from every text, and SQL leaves the row out. */
const KEEPS_MISSING_VALUES: readonly Transport[] = ["odata"];

const CASES: readonly FilterCase[] = [
  { name: "eq", layer: "editable", expr: isOpen, where: "status = 'open'" },
  { name: "neq", layer: "editable", expr: filter.neq("status", "open"), where: "status <> 'open'" },
  { name: "gt", layer: "editable", expr: filter.gt("amount", 500.5), where: "amount > 500.5" },
  { name: "gte", layer: "editable", expr: filter.gte("priority", 3), where: "priority >= 3" },
  { name: "lt", layer: "editable", expr: isCheap, where: "amount < 100" },
  { name: "lte", layer: "editable", expr: filter.lte("priority", 2), where: "priority <= 2" },
  {
    name: "in",
    layer: "editable",
    expr: filter.in("name", ["editable 1", "editable 2", "absent"]),
    where: "name IN ('editable 1', 'editable 2')",
  },
  { name: "in an empty list", layer: "editable", expr: filter.in("name", []), where: "1 = 0", selectsNothing: true },
  {
    name: "like a start",
    layer: "editable",
    expr: filter.like("name", "editable 1%"),
    where: "name LIKE 'editable 1%'",
  },
  { name: "like an end", layer: "editable", expr: filter.like("name", "%7"), where: "name LIKE '%7'" },
  {
    name: "like in another case",
    layer: "editable",
    expr: filter.like("name", "Editable 1%"),
    where: "name LIKE 'Editable 1%'",
    selectsNothing: true,
  },
  {
    name: "between",
    layer: "editable",
    expr: filter.between("amount", 20.5, 102.5),
    where: "amount BETWEEN 20.5 AND 102.5",
  },
  { name: "isNull", layer: "edge", expr: filter.isNull("note"), where: "note IS NULL" },
  { name: "isNotNull", layer: "edge", expr: filter.isNotNull("note"), where: "note IS NOT NULL" },
  { name: "an empty text", layer: "edge", expr: filter.eq("note", ""), where: "note = ''" },
  {
    name: "neq beside missing values",
    layer: "edge",
    expr: filter.neq("note", "note 2"),
    where: "note <> 'note 2'",
    broken: KEEPS_MISSING_VALUES,
  },
  {
    name: "NOT beside missing values",
    layer: "edge",
    expr: filter.not(filter.eq("note", "note 2")),
    where: "NOT (note = 'note 2')",
    broken: KEEPS_MISSING_VALUES,
  },
  { name: "quotes", layer: "editable", expr: filter.eq("name", "O'Brien's ''"), where: "name = 'O''Brien''s '''''" },
  {
    name: "an OR group inside AND",
    layer: "editable",
    expr: filter.and(filter.or(isOpen, isCheap), filter.gte("priority", 3)),
    where: "(status = 'open' OR amount < 100) AND priority >= 3",
  },
  {
    name: "NOT over an OR group",
    layer: "editable",
    expr: filter.not(filter.or(isOpen, isCheap)),
    where: "NOT (status = 'open' OR amount < 100)",
  },
  { name: "an empty AND group", layer: "editable", expr: filter.and(), where: "1 = 1" },
  { name: "an empty OR group", layer: "editable", expr: filter.or(), where: "1 = 0", selectsNothing: true },
  {
    name: "between dates",
    layer: "points_50k",
    expr: filter.between("observed_at", "2026-01-02T00:00:00Z", "2026-01-02T12:00:00Z"),
    where: "observed_at BETWEEN TIMESTAMP '2026-01-02 00:00:00' AND TIMESTAMP '2026-01-02 12:00:00'",
  },
];

let client: HonuaClient;
beforeAll(async () => {
  resetData();
  client = connect();
  const editable = await openLayer({ transport: "geoservices-rest", layer: "editable", client });
  const { committed } = await editable.applyEdits({ adds: [rowNamed("O'Brien's ''"), rowNamed("OBriens")] });
  expect(committed).toBe(true);
});
afterAll(async () => {
  resetData();
  await client.dispose();
});

for (const { name, layer, expr, where, selectsNothing = false, broken = [] } of CASES) {
  for (const transport of TRANSPORTS) {
    const register = broken.includes(transport) ? it.fails : it;
    register(`selects the rows of ${name} over ${transport}`, async () => {
      const source = await openLayer({ transport, layer, client });
      const { features } = await queryAll(source, { filter: expr });
      const stored = (await storedRows(layer, where)).map(({ attributes }) => ({ id: String(attributes.objectid) }));
      expect(stored.length === 0).toBe(selectsNothing);
      expect(features).toHaveLength(stored.length);
      expect(idsHash(features)).toBe(idsHash(stored));
      expect(await source.count({ filter: expr })).toBe(stored.length);
    });
  }
}

const NAMES = Array.from({ length: 1_200 }, (_, index) => `editable ${index + 1}`);

it.each([
  ["a list longer than one request", { filter: filter.in("name", NAMES) }, "name LIKE 'editable %'"],
  ["a ratio", { filter: filter.gt("amount", 40, "priority") }, "priority > 0 AND amount > 40 * priority"],
  ["a condition as text", { where: "amount < 100" }, "amount < 100"],
  [
    "a condition as text beside a filter",
    { where: "amount < 100", filter: isOpen },
    "amount < 100 AND status = 'open'",
  ],
])("selects the rows of %s over wfs", async (_name, query, where) => {
  const source = await openLayer({ transport: "wfs", layer: "editable", client });
  const stored = (await storedRows("editable", where)).map(({ attributes }) => ({ id: String(attributes.objectid) }));
  expect(stored.length).toBeGreaterThan(0);
  expect(idsHash((await queryAll(source, query)).features)).toBe(idsHash(stored));
  expect(await source.count(query)).toBe(stored.length);
});

it("selects the rows of a filter inside a box over wfs", async () => {
  const [wfs, layer] = await Promise.all(
    (["wfs", "geoservices-rest"] as const).map((transport) => openLayer({ transport, layer: "editable", client })),
  );
  const [west, south, east, north] = (await layer.extent({ filter: isOpen }))!;
  const query: HonuaQuery = { filter: isOpen, bbox: [west, south, (west + east) / 2, north] };
  const expected = await layer.count(query);
  expect(expected).toBeGreaterThan(0);
  expect(expected).toBeLessThan(await layer.count({ filter: isOpen }));
  expect(await wfs.count(query)).toBe(expected);
  expect(idsHash((await queryAll(wfs, query)).features)).toBe(idsHash((await queryAll(layer, query)).features));
});
