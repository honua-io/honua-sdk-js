import { expect, test } from "vitest";
import type { ExecutableCrsBinding } from "../../src/contract/schema.js";
import {
  FILTER_BUILDER_MAX_LIST_VALUES,
  type HonuaFilterBuilderDraft,
  type HonuaFilterBuilderField,
  applyFilterBuilder,
  compileFilterBuilder,
  filterBuilderOperatorsFor,
} from "../../src/controls/filter-builder.js";
import { createFilterRegistry, projectFilterRegistryToQuery } from "../../src/filter-registry/index.js";
import { semanticFilterFromCql2Json, semanticFilterToCql2Json } from "../../src/query-planner/index.js";

const fields: readonly HonuaFilterBuilderField[] = [
  { name: "population", type: "number" },
  { name: "zone", type: "string" },
  { name: "vacant", type: "boolean" },
  { name: "observed", type: "datetime" },
];
const base = { fields, sourceId: "parcels", ownerId: "zoning" };

const lonLat = [
  { name: "longitude", abbreviation: "lon", direction: "east", unit: "degree" },
  { name: "latitude", abbreviation: "lat", direction: "north", unit: "degree" },
] as const;
const crs84: ExecutableCrsBinding = {
  definition: {
    kind: "authority",
    authority: "OGC",
    code: "CRS84",
    definitionAxisOrder: { state: "known", source: "crs-definition", axes: lonLat },
  },
  coordinateOrder: { state: "known", source: "encoding", axes: lonLat },
  provenance: { method: "standard-default" },
};

function draft(overrides: Partial<HonuaFilterBuilderDraft>): HonuaFilterBuilderDraft {
  return { ...base, rows: [], ...overrides };
}

test("each type offers only the operators CQL2 can express for it", () => {
  expect(filterBuilderOperatorsFor({ name: "population", type: "number" })).toEqual([
    "eq",
    "ne",
    "lt",
    "lte",
    "gt",
    "gte",
    "between",
    "in",
    "is-null",
    "is-not-null",
  ]);
  expect(filterBuilderOperatorsFor({ name: "zone", type: "string" })).toContain("like");
  expect(filterBuilderOperatorsFor({ name: "zone", type: "string" })).toContain("in");
  expect(filterBuilderOperatorsFor({ name: "zone", type: "string" })).not.toContain("between");
  expect(filterBuilderOperatorsFor({ name: "vacant", type: "boolean" })).toEqual([
    "eq",
    "ne",
    "is-null",
    "is-not-null",
  ]);
  expect(filterBuilderOperatorsFor({ name: "observed", type: "datetime" })).not.toContain("in");
});

test("a field's own operator list narrows its type's operators and cannot widen them", () => {
  const field: HonuaFilterBuilderField = { name: "zone", type: "string", operators: ["eq", "in", "between"] };
  expect(filterBuilderOperatorsFor(field)).toEqual(["eq", "in"]);
  expect(() =>
    compileFilterBuilder(draft({ fields: [field], rows: [{ field: "zone", operator: "ne", value: "R1" }] })),
  ).toThrow(/operator offered for this field/);
});

test.each([
  { field: "zone", operator: "between", values: ["a", "b"] },
  { field: "observed", operator: "in", values: ["2026-01-01T00:00:00Z"] },
  { field: "vacant", operator: "lt", value: "true" },
  { field: "population", operator: "like", value: "1%" },
  { field: "population", operator: "between", values: ["9", "1"] },
  { field: "population", operator: "between", values: ["1"] },
  { field: "population", operator: "in", values: [] },
  { field: "population", operator: "in", values: ["1", "x"] },
  {
    field: "population",
    operator: "in",
    values: Array.from({ length: FILTER_BUILDER_MAX_LIST_VALUES + 1 }, (_, index) => String(index)),
  },
])("refuses a row CQL2 cannot express or that is incomplete: $field $operator", (row) => {
  expect(() => compileFilterBuilder(draft({ rows: [row as HonuaFilterBuilderDraft["rows"][number]] }))).toThrow();
});

test("serialise to CQL2 text and JSON and project through the shared registry", () => {
  const registry = createFilterRegistry();
  const projection = applyFilterBuilder(
    registry,
    draft({
      rows: [
        { field: "population", operator: "between", values: ["100", "5000"] },
        { field: "zone", operator: "in", values: ["R1", "O'Hara", "R1"] },
      ],
    }),
  );
  expect(projection.cql2).toBe("(population BETWEEN 100 AND 5000) AND (zone IN ('R1', 'O''Hara'))");
  expect(projection.cql2Json).toEqual({
    op: "and",
    args: [
      { op: "between", args: [{ property: "population" }, 100, 5000] },
      { op: "in", args: [{ property: "zone" }, ["R1", "O'Hara"]] },
    ],
  });
  expect(projection.clauses.map(({ operator, value }) => ({ operator, value }))).toEqual([
    { operator: "between", value: [100, 5000] },
    { operator: "in", value: ["R1", "O'Hara"] },
  ]);
  const { query } = projectFilterRegistryToQuery(registry.snapshot, { sourceId: "parcels" });
  expect(query.where).toContain("population BETWEEN 100 AND 5000");
  expect(query.where).toContain("zone IN ('R1', 'O''Hara')");
});

test("numeric lists keep numbers in both encodings", () => {
  const projection = compileFilterBuilder(
    draft({ rows: [{ field: "population", operator: "in", values: ["1", "2"] }] }),
  );
  expect(projection.cql2).toBe("population IN (1, 2)");
  expect(projection.cql2Json).toEqual({ op: "in", args: [{ property: "population" }, [1, 2]] });
});

test("CQL2 JSON keeps sub-millisecond precision when it shifts a timestamp to UTC", () => {
  const precise = compileFilterBuilder(
    draft({ rows: [{ field: "observed", operator: "gte", value: "2026-03-01T09:30:00.123456+09:30" }] }),
  );
  expect(precise.cql2Json?.args[1]).toEqual({ timestamp: "2026-03-01T00:00:00.123456Z" });
});

test("CQL2 JSON is absent when the draft has no filter", () => {
  expect(compileFilterBuilder(draft({})).cql2Json).toBeUndefined();
});

test("encodes every builder construct in a form the strict CQL2 JSON importer accepts", () => {
  const projection = compileFilterBuilder(
    draft({
      rows: [
        { field: "population", operator: "gte", value: "10" },
        { field: "zone", operator: "like", value: "R%" },
        { field: "vacant", operator: "eq", value: "true" },
        { field: "zone", operator: "is-not-null" },
        { field: "population", operator: "between", values: ["1", "9"] },
        { field: "zone", operator: "in", values: ["R1", "R2"] },
      ],
      time: { field: "observed", start: "2026-01-01T10:00:00+10:00", end: "2026-02-01T00:00:00Z" },
    }),
  );
  expect(projection.cql2Json?.args).toContainEqual({
    op: "t_intersects",
    args: [{ property: "observed" }, { interval: ["2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z"] }],
  });
  expect(projection.cql2Json?.args).toContainEqual({
    op: "not",
    args: [{ op: "isNull", args: [{ property: "zone" }] }],
  });
  const imported = semanticFilterFromCql2Json(projection.cql2Json);
  expect(semanticFilterToCql2Json(imported)).toEqual(projection.cql2Json);
});

test("encodes the extent as a CQL2 bbox and timestamps in their tagged form", () => {
  const projection = compileFilterBuilder(
    draft({
      rows: [{ field: "observed", operator: "lt", value: "2026-03-01T00:00:00Z" }],
      extent: [-158, 20, -157, 22],
      context: { protocol: "ogc-api", geometryProperty: "shape" },
    }),
  );
  expect(projection.cql2Json).toEqual({
    op: "and",
    args: [
      { op: "<", args: [{ property: "observed" }, { timestamp: "2026-03-01T00:00:00Z" }] },
      { op: "s_intersects", args: [{ property: "shape" }, { bbox: [-158, 20, -157, 22] }] },
    ],
  });
  const spatial = projection.cql2Json?.args[1];
  expect(
    semanticFilterToCql2Json(semanticFilterFromCql2Json(spatial, { filterCrs: crs84 }), { filterCrs: crs84 }),
  ).toEqual(spatial);
});
