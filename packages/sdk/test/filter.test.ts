import { DatabaseSync } from "node:sqlite";
import { type FilterExpr, type HonuaQuery, compileFilter, createHonua, evaluateFilter, filter } from "@honua/sdk";
import { compileODataFilter } from "@honua/sdk/odata";
import { afterAll, beforeAll, expect, it } from "vitest";

const zoneIsR1 = filter.eq("zone", "R-1");
const isLarge = filter.gt("area", 500);

interface CompiledText {
  readonly name: string;
  readonly expr: FilterExpr;
  readonly sql: string;
  readonly cql2: string;
  readonly odata: string;
}

const COMPILED: readonly CompiledText[] = [
  { name: "eq", expr: zoneIsR1, sql: `"zone" = 'R-1'`, cql2: "zone = 'R-1'", odata: "zone eq 'R-1'" },
  {
    name: "eq a missing value",
    expr: filter.eq("zone", null),
    sql: `"zone" IS NULL`,
    cql2: "zone IS NULL",
    odata: "zone eq null",
  },
  {
    name: "eq a boolean",
    expr: filter.eq("open", true),
    sql: `"open" = TRUE`,
    cql2: "open = TRUE",
    odata: "open eq true",
  },
  {
    name: "neq",
    expr: filter.neq("zone", "R-1"),
    sql: `"zone" <> 'R-1'`,
    cql2: "zone <> 'R-1'",
    odata: "zone ne 'R-1'",
  },
  {
    name: "neq a missing value",
    expr: filter.neq("zone", null),
    sql: `"zone" IS NOT NULL`,
    cql2: "zone IS NOT NULL",
    odata: "zone ne null",
  },
  { name: "gt", expr: isLarge, sql: `"area" > 500`, cql2: "area > 500", odata: "area gt 500" },
  { name: "gte", expr: filter.gte("area", 0.5), sql: `"area" >= 0.5`, cql2: "area >= 0.5", odata: "area ge 0.5" },
  { name: "lt", expr: filter.lt("area", -3), sql: `"area" < -3`, cql2: "area < -3", odata: "area lt -3" },
  { name: "lte", expr: filter.lte("area", 500), sql: `"area" <= 500`, cql2: "area <= 500", odata: "area le 500" },
  {
    name: "in",
    expr: filter.in("zone", ["R-1", "C-2"]),
    sql: `"zone" IN ('R-1', 'C-2')`,
    cql2: "zone IN ('R-1', 'C-2')",
    odata: "zone in ('R-1','C-2')",
  },
  { name: "in an empty list", expr: filter.in("zone", []), sql: "1 = 0", cql2: "1 = 0", odata: "zone in ()" },
  {
    name: "like a start",
    expr: filter.like("zone", "R%"),
    sql: `"zone" LIKE 'R%'`,
    cql2: "zone LIKE 'R%'",
    odata: "startswith(zone,'R')",
  },
  {
    name: "like an end",
    expr: filter.like("zone", "%1"),
    sql: `"zone" LIKE '%1'`,
    cql2: "zone LIKE '%1'",
    odata: "endswith(zone,'1')",
  },
  {
    name: "like a part",
    expr: filter.like("zone", "%-%"),
    sql: `"zone" LIKE '%-%'`,
    cql2: "zone LIKE '%-%'",
    odata: "contains(zone,'-')",
  },
  {
    name: "like without a wildcard",
    expr: filter.like("zone", "R-1"),
    sql: `"zone" LIKE 'R-1'`,
    cql2: "zone LIKE 'R-1'",
    odata: "zone eq 'R-1'",
  },
  {
    name: "between numbers",
    expr: filter.between("area", 10, 20),
    sql: `"area" BETWEEN 10 AND 20`,
    cql2: "area BETWEEN 10 AND 20",
    odata: "(area ge 10 and area le 20)",
  },
  {
    name: "between dates",
    expr: filter.between("sold", "2026-01-01", "2026-06-30"),
    sql: `"sold" BETWEEN '2026-01-01' AND '2026-06-30'`,
    cql2: "sold BETWEEN '2026-01-01' AND '2026-06-30'",
    odata: "(sold ge '2026-01-01' and sold le '2026-06-30')",
  },
  { name: "isNull", expr: filter.isNull("zone"), sql: `"zone" IS NULL`, cql2: "zone IS NULL", odata: "zone eq null" },
  {
    name: "isNotNull",
    expr: filter.isNotNull("zone"),
    sql: `"zone" IS NOT NULL`,
    cql2: "zone IS NOT NULL",
    odata: "zone ne null",
  },
  {
    name: "containsText",
    expr: filter.containsText("zone", "r-1"),
    sql: `LOWER("zone") LIKE LOWER('%r-1%')`,
    cql2: "CASEI(zone) LIKE CASEI('%r-1%')",
    odata: "contains(tolower(zone),tolower('r-1'))",
  },
  {
    name: "the signs of LIKE",
    expr: filter.containsText("zone", "50%_\\'"),
    sql: `POSITION(LOWER('50%_\\''') IN LOWER("zone")) > 0`,
    cql2: "CASEI(zone) LIKE CASEI('%50\\%\\_\\\\''%')",
    odata: "contains(tolower(zone),tolower('50%_\\'''))",
  },
  {
    name: "quotes in a value",
    expr: filter.eq("owner", "O'Brien's ''"),
    sql: `"owner" = 'O''Brien''s '''''`,
    cql2: "owner = 'O''Brien''s '''''",
    odata: "owner eq 'O''Brien''s '''''",
  },
  {
    name: "an OR group inside AND",
    expr: filter.and(filter.or(zoneIsR1, isLarge), filter.isNotNull("owner")),
    sql: `(("zone" = 'R-1' OR "area" > 500) AND "owner" IS NOT NULL)`,
    cql2: "((zone = 'R-1' OR area > 500) AND owner IS NOT NULL)",
    odata: "((zone eq 'R-1' or area gt 500) and owner ne null)",
  },
  {
    name: "NOT over an OR group",
    expr: filter.not(filter.or(zoneIsR1, isLarge)),
    sql: `(NOT (("zone" = 'R-1' OR "area" > 500)))`,
    cql2: "(NOT ((zone = 'R-1' OR area > 500)))",
    odata: "not ((zone eq 'R-1' or area gt 500))",
  },
  {
    name: "a comparison of one field per another",
    expr: filter.gte("people", 5, "area"),
    sql: `("area" > 0 AND "people" >= 5 * "area")`,
    cql2: "(area > 0 AND people >= 5 * area)",
    odata: "(area gt 0 and people ge 5 mul area)",
  },
  { name: "an empty AND group", expr: filter.and(), sql: "1 = 1", cql2: "1 = 1", odata: "1 eq 1" },
  { name: "an empty OR group", expr: filter.or(), sql: "1 = 0", cql2: "1 = 0", odata: "1 eq 0" },
];

it.each(COMPILED)("compiles $name for each protocol", ({ expr, sql, cql2, odata }) => {
  expect(compileFilter(expr, "sql")).toBe(sql);
  expect(compileFilter(expr, "cql2")).toBe(cql2);
  expect(compileODataFilter(expr)).toBe(odata);
});

it("compiles every operator", () => {
  const compiled = new Set(COMPILED.map(({ expr }) => expr.op));
  expect([...compiled].sort()).toEqual(Object.keys(filter).sort());
});

it.each(["R_1", "R%1"])("refuses the pattern %s, which OData cannot express", (pattern) => {
  expect(() => compileODataFilter(filter.like("zone", pattern))).toThrow(/does not support/);
});

const SEED = 20_260_105;
const GENERATED_FILTERS = 500;
const MAX_DEPTH = 4;
const WORDS = ["", "R-1", "r-2", "O'Brien", "''", "a_b", "50%", "Ōpūnake"];
const DAYS = ["2025-12-31", "2026-01-01", "2026-02-28", "2026-06-30"];
const AREAS = [-3, 0, 0.5, 10, 500];

/** A small linear congruential generator, so that a failure repeats. */
function createRandom(seed: number) {
  let state = seed;
  const below = (limit: number): number => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  };
  return { below, pick: <T>(values: readonly T[]): T => values[below(values.length)] };
}

type Random = ReturnType<typeof createRandom>;

const COMPARISONS = ["eq", "neq", "gt", "gte", "lt", "lte"] as const;

function generateCondition({ below, pick }: Random): FilterExpr {
  const [field, values] = pick<readonly [string, readonly (string | number)[]]>([
    ["zone", WORDS],
    ["sold", DAYS],
    ["area", AREAS],
  ]);
  switch (below(5)) {
    case 0:
      return filter.in(
        field,
        values.filter(() => below(2) === 0),
      );
    case 1:
      return filter.between(field, pick(values), pick(values));
    case 2:
      return filter.like("zone", pick(["R%", "%1", "%'%", "%-%", "_-_", "%"]));
    case 3:
      return pick([filter.isNull("note"), filter.isNotNull("note")]);
    default:
      return filter[pick(COMPARISONS)](field, pick(values));
  }
}

function generateFilter(random: Random, depth = MAX_DEPTH): FilterExpr {
  if (depth === 0 || random.below(4) === 0) return generateCondition(random);
  const children = Array.from({ length: random.below(4) }, () => generateFilter(random, depth - 1));
  switch (random.below(3)) {
    case 0:
      return filter.not(generateFilter(random, depth - 1));
    case 1:
      return filter.or(...children);
    default:
      return filter.and(...children);
  }
}

interface Row extends Record<string, string | number | null> {
  readonly id: number;
}

const ROWS: readonly Row[] = WORDS.flatMap((zone, i) =>
  AREAS.map((area, j) => ({
    id: i * AREAS.length + j,
    zone,
    area,
    sold: DAYS[(i + j) % DAYS.length],
    note: (i + j) % 3 === 0 ? null : `note ${j}`,
  })),
);

let database: DatabaseSync;
beforeAll(() => {
  database = new DatabaseSync(":memory:");
  // Servers tell upper from lower case in LIKE, and this database does so only when asked.
  database.exec("PRAGMA case_sensitive_like = ON");
  database.exec("CREATE TABLE parcels (id INTEGER, zone TEXT, area REAL, sold TEXT, note TEXT)");
  const insert = database.prepare("INSERT INTO parcels VALUES (?, ?, ?, ?, ?)");
  for (const { id, zone, area, sold, note } of ROWS)
    insert.run(id, zone as string, area as number, sold as string, note as string | null);
});
afterAll(() => database.close());

const idsInDatabase = (where: string) =>
  database
    .prepare(`SELECT id FROM parcels WHERE ${where} ORDER BY id`)
    .all()
    .map(({ id }) => id);
const idsInMemory = (expr: FilterExpr) => ROWS.filter((row) => evaluateFilter(row, expr)).map(({ id }) => id);

it("selects the same rows in memory and in a database for generated nested filters", () => {
  const random = createRandom(SEED);
  const partialSelections = Array.from({ length: GENERATED_FILTERS }, () => {
    const expr = generateFilter(random);
    const ids = idsInMemory(expr);
    for (const dialect of ["sql", "cql2"] as const) {
      const where = compileFilter(expr, dialect);
      expect(ids, where).toEqual(idsInDatabase(where));
    }
    return ids.length > 0 && ids.length < ROWS.length;
  }).filter(Boolean);
  expect(partialSelections.length).toBeGreaterThan(GENERATED_FILTERS / 4);
});

it.each([
  ["neq", filter.neq("note", "note 1")],
  ["not", filter.not(filter.eq("note", "note 1"))],
  ["not in", filter.not(filter.in("note", ["note 1"]))],
  ["not in a list with a missing value", filter.not(filter.in("note", ["note 1", null]))],
  ["in a list with a missing value", filter.in("note", ["note 1", null])],
  ["not in an empty list", filter.not(filter.in("note", []))],
  ["not like", filter.not(filter.like("note", "note 1%"))],
  ["containsText", filter.containsText("note", "NOTE 1")],
  ["not containsText", filter.not(filter.containsText("note", "NOTE 1"))],
  ["not between", filter.not(filter.between("note", "note 1", "note 3"))],
  ["not greater", filter.not(filter.gt("note", "note 3"))],
  ["not greater than a missing value", filter.not({ op: "gt", field: "note", value: null })],
  ["not null", filter.not(filter.isNull("note"))],
  ["not neq null", filter.not(filter.neq("note", null))],
  ["not of all", filter.not(filter.and(filter.eq("note", "note 1"), filter.gt("id", 5)))],
  ["not of any", filter.not(filter.or(filter.eq("note", "note 1"), filter.gt("id", 5)))],
  ["not greater per a value that can be zero", filter.not(filter.gt("id", 0.5, "area"))],
  ["not twice", filter.not(filter.not(filter.eq("note", "note 1")))],
])("selects the same rows with missing values for %s", (_name, expr) => {
  expect(idsInMemory(expr)).toEqual(idsInDatabase(compileFilter(expr)));
});

it.each(["gt", "gte", "lt", "lte"] as const)("selects the same rows for %s of one field per another", (operator) => {
  const expr = filter[operator]("id", 2, "area");
  expect(idsInMemory(expr)).toEqual(idsInDatabase(compileFilter(expr)));
  expect(idsInMemory(expr)).not.toEqual(idsInMemory(filter[operator]("id", 2)));
  for (const properties of [{ id: 4 }, { id: 4, area: null }, { id: null, area: 1 }, { id: 4, area: 0 }]) {
    expect(evaluateFilter(properties, expr)).toBe(false);
  }
});

it.each([
  "note <> 'note 1'",
  "NOT note = 'note 1'",
  "NOT (note = 'note 1' AND id > 5)",
  "NOT (note = 'note 1' OR id > 5)",
  "NOT NOT note = 'note 1'",
  "NOT note > 'note 3'",
  "note NOT IN ('note 1')",
  "note NOT IN ('note 1', NULL)",
  "note IN ('note 1', NULL)",
  "note NOT LIKE 'note 1%'",
  "note NOT BETWEEN 'note 1' AND 'note 3'",
  "area NOT BETWEEN NULL AND 10",
  "NOT note IS NULL",
  "NOT note IS NOT NULL",
  "NOT note = NULL",
])("selects the same rows with missing values for the text %s", async (where) => {
  await using client = createHonua();
  const features = ROWS.map((properties) => ({ type: "Feature" as const, geometry: null, properties }));
  const { features: selected } = await (await client.open({ features })).query({ where });
  expect(selected.map(({ properties }) => properties.id)).toEqual(idsInDatabase(where));
});

it("tells upper from lower case in LIKE and not in ILIKE", async () => {
  await using client = createHonua();
  const names = ["Road", "road", "ROAD"];
  const source = await client.open({
    features: names.map((name) => ({ type: "Feature", geometry: null, properties: { name } })),
  });
  const matching = async (query: HonuaQuery) =>
    (await source.query(query)).features.map(({ properties }) => properties.name);
  expect(await matching({ filter: filter.like("name", "r%") })).toEqual(["road"]);
  expect(await matching({ where: "name LIKE 'r%'" })).toEqual(["road"]);
  expect(await matching({ where: "name NOT LIKE 'R%'" })).toEqual(["road"]);
  expect(await matching({ where: "name ILIKE 'r%'" })).toEqual(names);
});

it.each([
  ["moments >= '2026-01-05' AND moments < '2026-01-06'", [2]],
  ["moments = '2026-01-05T12:00:00Z'", [2]],
  ["moments <> '2026-01-05T14:00:00+02:00'", [1, 3]],
])("compares moments in milliseconds with the days and instants in %s", async (where, ids) => {
  await using client = createHonua();
  const moments = [Date.UTC(2026, 0, 4), Date.UTC(2026, 0, 5, 12), Date.UTC(2026, 0, 6)];
  const features = moments.map((moment, index) => ({
    type: "Feature" as const,
    geometry: null,
    properties: { id: index + 1, moments: moment },
  }));
  const { features: selected } = await (await client.open({ features })).query({ where });
  expect(selected.map(({ properties }) => properties.id)).toEqual(ids);
});
