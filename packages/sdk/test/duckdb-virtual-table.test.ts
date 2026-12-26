import { HonuaCapabilityNotSupportedError, HonuaValidationError, filter } from "@honua/sdk";
import type { WidgetAggregationProvider } from "@honua/ui";
import type { Polygon } from "geojson";
import { expect, it, vi } from "vitest";
import {
  type DuckDbConnectionLike,
  type DuckDbResultTableLike,
  buildWhereClause,
  compileFilterToSql,
  createDuckDbAggregationProvider,
  createDuckDbVirtualTable,
  detectDuckDbFormat,
  quoteIdent,
  quoteSqlLiteral,
} from "../src/duckdb/index.js";

function createMockConnection(handler?: (sql: string) => DuckDbResultTableLike | readonly Record<string, unknown>[]): {
  readonly connection: DuckDbConnectionLike;
  readonly queries: string[];
} {
  const queries: string[] = [];
  const connection: DuckDbConnectionLike = {
    query: vi.fn(async (sql: string) => {
      queries.push(sql);
      return handler ? handler(sql) : [];
    }),
  };
  return { connection, queries };
}

function asArrowTable(rows: readonly Record<string, unknown>[]): DuckDbResultTableLike {
  return {
    toArray: () => rows.map((row) => ({ toJSON: () => row })),
  };
}

it("registers parquet, csv, and expanded geojson views and drops on dispose", async () => {
  const cases = [
    {
      url: "https://data.example/parcels.parquet?v=1",
      format: "parquet",
      sql: "CREATE OR REPLACE VIEW \"assets\" AS SELECT * FROM read_parquet('https://data.example/parcels.parquet?v=1')",
    },
    {
      url: "https://data.example/metrics.csv#sheet",
      format: "csv",
      sql: "CREATE OR REPLACE VIEW \"assets\" AS SELECT * FROM read_csv_auto('https://data.example/metrics.csv#sheet')",
    },
    {
      url: "https://data.example/zones.geojson",
      format: "geojson",
      sql: "CREATE OR REPLACE VIEW \"assets\" AS SELECT f.id AS id, f.properties.*, f.geometry AS geom FROM (SELECT UNNEST(features) AS f FROM read_json_auto('https://data.example/zones.geojson'))",
    },
  ] as const;

  for (const entry of cases) {
    const { connection, queries } = createMockConnection();
    const vt = createDuckDbVirtualTable({ connection, tableName: "assets", url: entry.url });
    expect(vt.format).toBe(entry.format);
    await vt.register();
    await vt.dispose();
    expect(queries[0]).toBe(entry.sql);
    expect(queries[1]).toBe('DROP VIEW IF EXISTS "assets"');
  }
});

it("supports asyncDispose, explicit format override, and normalized querySql", async () => {
  const { connection, queries } = createMockConnection(() => asArrowTable([{ id: 7n, label: "Maui" }]));
  const vt = createDuckDbVirtualTable({
    connection,
    tableName: "custom_view",
    url: "https://data.example/stream-endpoint",
    format: "geoparquet",
  });
  const rows = await vt.querySql('SELECT id, label FROM "custom_view"');
  await vt[Symbol.asyncDispose]();

  expect(rows).toHaveLength(1);
  expect(rows[0]["id"]).toBe(7);
  expect(rows[0]["label"]).toBe("Maui");
  expect(Object.getPrototypeOf(rows[0])).toBeNull();
  expect(queries[1]).toBe('DROP VIEW IF EXISTS "custom_view"');
});

it("rejects unknown URL extensions without explicit format", () => {
  expect(() => detectDuckDbFormat("https://data.example/dataset.bin")).toThrow(HonuaValidationError);
});

it("compiles every FilterExpr operator accurately", () => {
  expect(compileFilterToSql(filter.eq("status", "open"))).toBe("\"status\" = 'open'");
  expect(compileFilterToSql(filter.eq("status", null))).toBe('"status" IS NULL');
  expect(compileFilterToSql(filter.neq("status", "closed"))).toBe("\"status\" <> 'closed'");
  expect(compileFilterToSql(filter.neq("status", null))).toBe('"status" IS NOT NULL');
  expect(compileFilterToSql(filter.gt("score", 10))).toBe('"score" > 10');
  expect(compileFilterToSql(filter.gte("score", 10))).toBe('"score" >= 10');
  expect(compileFilterToSql(filter.lt("score", 50))).toBe('"score" < 50');
  expect(compileFilterToSql(filter.lte("score", 50))).toBe('"score" <= 50');
  expect(compileFilterToSql(filter.like("name", "%Harbor%"))).toBe("\"name\" LIKE '%Harbor%'");
  expect(compileFilterToSql(filter.between("year", 2020, 2025))).toBe('"year" BETWEEN 2020 AND 2025');
  expect(compileFilterToSql(filter.isNull("deleted_at"))).toBe('"deleted_at" IS NULL');
  expect(compileFilterToSql(filter.isNotNull("geom"))).toBe('"geom" IS NOT NULL');
  expect(compileFilterToSql(filter.lt("people", 5, "area"))).toBe('("area" > 0 AND "people" < 5 * "area")');
});

it("compiles in, and, or, and not expressions including edge cases", () => {
  expect(compileFilterToSql(filter.in("tier", ["A", "B"]))).toBe("\"tier\" IN ('A', 'B')");
  expect(compileFilterToSql(filter.in("tier", ["A", null]))).toBe('("tier" IN (\'A\') OR "tier" IS NULL)');
  expect(compileFilterToSql(filter.in("tier", []))).toBe("1 = 0");

  const compound = filter.and(
    filter.or(filter.eq("kind", "solar"), filter.eq("kind", "wind")),
    filter.not(filter.eq("retired", true)),
  );
  expect(compileFilterToSql(compound)).toBe('(("kind" = \'solar\' OR "kind" = \'wind\') AND (NOT ("retired" = TRUE)))');
});

it("escapes SQL injection payloads in literals and identifiers and rejects control chars", () => {
  const evilLiteral = "O'Brien'; DROP TABLE parcels; --";
  expect(quoteSqlLiteral(evilLiteral)).toBe("'O''Brien''; DROP TABLE parcels; --'");
  expect(quoteIdent('col"name; DROP TABLE x;--')).toBe('"col""name; DROP TABLE x;--"');

  expect(() => quoteIdent("")).toThrow(HonuaValidationError);
  expect(() => quoteIdent("   ")).toThrow(HonuaValidationError);
  expect(() => quoteIdent(`bad${String.fromCharCode(0)}id`)).toThrow(HonuaValidationError);
  expect(() => quoteIdent("bad\nid")).toThrow(HonuaValidationError);
  expect(() => quoteSqlLiteral(Number.NaN)).toThrow(HonuaValidationError);
  expect(() => quoteSqlLiteral(Number.POSITIVE_INFINITY)).toThrow(HonuaValidationError);
});

it("combines filters, lng/lat extent, and searchText in buildWhereClause", () => {
  const clause = buildWhereClause(
    {
      filter: filter.eq("island", "Maui"),
      where: filter.gte("acres", 5),
      extent: [-156.7, 20.5, -155.9, 21.1],
      searchText: "O'Brien",
    },
    { lngField: "lng", latField: "lat", searchFields: ["name", "owner"] },
  );

  expect(clause).toBe(
    'WHERE "island" = \'Maui\' AND "acres" >= 5 AND ("lng" >= -156.7 AND "lng" <= -155.9 AND "lat" >= 20.5 AND "lat" <= 21.1) AND (contains(lower(CAST("name" AS VARCHAR)), lower(\'O\'\'Brien\')) OR contains(lower(CAST("owner" AS VARCHAR)), lower(\'O\'\'Brien\')))',
  );
});

it("uses ST_Intersects_Extent when geometryColumn is configured and respects ignoreFilters", () => {
  const clause = buildWhereClause(
    {
      filter: filter.eq("island", "Maui"),
      where: filter.eq("active", true),
      extent: [-157, 20, -156, 21],
      searchText: "harbor",
      ignoreFilters: true,
    },
    { geometryColumn: "geom", searchFields: ["name"] },
  );

  expect(clause).toBe('WHERE "active" = TRUE AND ST_Intersects_Extent("geom", ST_MakeEnvelope(-157, 20, -156, 21))');
});

it("satisfies WidgetAggregationProvider (aggregate + queryPage) structurally with zero casts", async () => {
  const { connection } = createMockConnection((sql) =>
    sql.startsWith("SELECT COUNT(*)") ? [{ count: 1 }] : [{ id: 1, name: "Maui" }],
  );
  const vt = createDuckDbVirtualTable({
    connection,
    tableName: "parcels",
    url: "https://data.example/parcels.parquet",
  });
  const uiProvider: WidgetAggregationProvider = vt.provider;
  expect(typeof uiProvider.aggregate).toBe("function");
  expect(typeof uiProvider.queryPage).toBe("function");
  const page = await uiProvider.queryPage!({
    offset: 0,
    limit: 10,
    sortBy: "name",
    sortDir: "asc",
    filters: filter.eq("name", "Maui"),
    extent: null,
  });
  expect(page.offset).toBe(0);
  expect(page.limit).toBe(10);
  expect(page.totalCount).toBe(1);
});

it("executes count, sum, avg, min, and max aggregations with BigInt coercion", async () => {
  const { connection, queries } = createMockConnection((sql) => {
    if (sql.includes("SUM(")) return asArrowTable([{ value: 4250.5, count: 12n }]);
    if (sql.includes("AVG(")) return asArrowTable([{ value: 354.2, count: 12n }]);
    if (sql.includes("MIN(")) return asArrowTable([{ value: 15, count: 12n }]);
    if (sql.includes("MAX(")) return asArrowTable([{ value: 980, count: 12n }]);
    return asArrowTable([{ value: 12n, count: 12n }]);
  });
  const provider = createDuckDbAggregationProvider({ connection, tableName: "parcels" });

  const countRes = await provider.aggregate({ kind: "count" });
  const sumRes = await provider.aggregate({ kind: "sum", field: "assessed_value" });
  const avgRes = await provider.aggregate({ kind: "avg", field: "assessed_value" });
  const minRes = await provider.aggregate({ kind: "min", field: "assessed_value" });
  const maxRes = await provider.aggregate({ kind: "max", field: "assessed_value" });

  expect(countRes).toEqual({ value: 12, count: 12, totalCount: 12 });
  expect(sumRes).toEqual({ value: 4250.5, count: 12, totalCount: 12 });
  expect(avgRes).toEqual({ value: 354.2, count: 12, totalCount: 12 });
  expect(minRes).toEqual({ value: 15, count: 12, totalCount: 12 });
  expect(maxRes).toEqual({ value: 980, count: 12, totalCount: 12 });
  expect(queries[0]).toBe('SELECT COUNT(*) AS value, COUNT(*) AS count FROM "parcels"');
  expect(queries[1]).toContain('COALESCE(SUM(CAST("assessed_value" AS DOUBLE)), 0) AS value');
});

it("averages the rows without a group by the number of their values", async () => {
  const { connection, queries } = createMockConnection(() =>
    asArrowTable([
      { stored: null, type: "VARCHAR", value: 40, count: 10n, value_count: 1n },
      { stored: "", type: "VARCHAR", value: 10, count: 10n, value_count: 9n },
    ]),
  );
  const provider = createDuckDbAggregationProvider({ connection, tableName: "parcels" });
  const answer = await provider.aggregate({ kind: "groupBy", field: "zoning", stat: "avg", valueField: "area" });
  expect(answer?.groups).toEqual([{ category: "Unknown", storedValues: [null, ""], value: 13, count: 20 }]);
  expect(queries[0]).toContain('COUNT("area") AS value_count');
});

it.each(["min", "max", "avg"] as const)("answers %s over no rows with null", async (kind) => {
  const { connection, queries } = createMockConnection(() => asArrowTable([{ value: null, count: 0n }]));
  const provider = createDuckDbAggregationProvider({ connection, tableName: "parcels" });
  expect(await provider.aggregate({ kind, field: "area" })).toEqual({ value: null, count: 0, totalCount: 0 });
  await provider.aggregate({ kind: "timeseries", field: "sold", stat: kind, valueField: "area" });
  expect(queries.join()).not.toContain(`COALESCE(${kind.toUpperCase()}`);
});

it("executes groupBy aggregations with stat and valueField", async () => {
  const { connection, queries } = createMockConnection(() =>
    asArrowTable([
      { stored: "Residential", type: "VARCHAR", value: 3200, count: 8n },
      { stored: "Agricultural", type: "VARCHAR", value: 1050, count: 4n },
      { stored: null, type: "VARCHAR", value: 300, count: 2n },
      { stored: "", type: "VARCHAR", value: 200, count: 1n },
    ]),
  );
  const provider = createDuckDbAggregationProvider({ connection, tableName: "parcels" });

  const grouped = await provider.aggregate({
    kind: "groupBy",
    field: "zoning",
    stat: "sum",
    valueField: "assessed_value",
  });

  expect(grouped).toEqual({
    groups: [
      { category: "Residential", storedValues: ["Residential"], value: 3200, count: 8 },
      { category: "Agricultural", storedValues: ["Agricultural"], value: 1050, count: 4 },
      { category: "Unknown", storedValues: [null, ""], value: 500, count: 3 },
    ],
  });
  expect(queries[0]).toContain("GROUP BY 1, 2 ORDER BY value DESC, stored ASC");
});

it.each([
  ["7", "BIGINT", 7],
  ["1.5", "DECIMAL(18,3)", 1.5],
  ["9007199254740993", "BIGINT", "9007199254740993"],
  ["9007199254740992", "BIGINT", "9007199254740992"],
  ["2026-01-05 08:00:00", "TIMESTAMP", "2026-01-05T08:00:00Z"],
  ["2026-01-05 08:00:00.25", "TIMESTAMP_NS", "2026-01-05T08:00:00.250Z"],
  ["2026-01-05 08:00:00+02", "TIMESTAMP WITH TIME ZONE", "2026-01-05T06:00:00Z"],
  ["2026-01-05 08:00:00+05:30", "TIMESTAMP WITH TIME ZONE", "2026-01-05T02:30:00Z"],
  ["infinity", "TIMESTAMP", "infinity"],
  ["true", "BOOLEAN", true],
  ["7", "VARCHAR", "7"],
  ["2026-01-05", "DATE", "2026-01-05"],
  ["1 day", "INTERVAL", "1 day"],
  ["1.500", "DECIMAL(18,3)", 1.5],
  ["0.30000000000000004", "DOUBLE", 0.30000000000000004],
  ["123456789012345.123", "DECIMAL(18,3)", "123456789012345.123"],
  ["12345678901234567890.00", "DECIMAL(38,2)", "12345678901234567890"],
  ["-7.000", "DECIMAL(18,3)", -7],
  ["0.1", "FLOAT", 0.10000000149011612],
  ["0.012345678901234", "DECIMAL(18,15)", 0.012345678901234],
  ["1.2345678901234568e-05", "DOUBLE", 1.2345678901234568e-5],
  ["Infinity", "DOUBLE", "Infinity"],
])("reads the stored value %s of the type %s", async (stored, type, expected) => {
  const { connection } = createMockConnection(() => asArrowTable([{ stored, type, value: 1, count: 1n }]));
  const provider = createDuckDbAggregationProvider({ connection, tableName: "parcels" });
  const grouped = await provider.aggregate({ kind: "groupBy", field: "zoning" });
  expect(grouped?.groups).toEqual([{ category: String(expected), storedValues: [expected], value: 1, count: 1 }]);
});

it("executes histogram and timeseries aggregations", async () => {
  const { connection, queries } = createMockConnection((sql) =>
    sql.includes("bin_idx")
      ? asArrowTable([
          { bin_idx: 0, min: 0, max: 500, count: 7n },
          { bin_idx: 1, min: 500, max: 1000, count: 5n },
        ])
      : asArrowTable([
          { time: "2025-01-01T00:00:00Z", value: 100, count: 3n, label: "Jan" },
          { time: 1738368000000n, value: 250, count: 5n },
        ]),
  );
  const provider = createDuckDbAggregationProvider({ connection, tableName: "parcels" });

  const hist = await provider.aggregate({ kind: "histogram", field: "acres", bins: 2 });
  const ts = await provider.aggregate({
    kind: "timeseries",
    field: "recorded_at",
    stat: "sum",
    valueField: "assessed_value",
    bins: 6,
  });

  expect(hist).toEqual({
    bins: [
      { min: 0, max: 500, count: 7 },
      { min: 500, max: 1000, count: 5 },
    ],
  });
  expect(ts).toEqual({
    points: [
      { time: Date.parse("2025-01-01T00:00:00Z"), label: "Jan", value: 100, count: 3 },
      { time: 1738368000000, value: 250, count: 5 },
    ],
  });
  expect(queries[0]).toContain('WITH filtered AS (SELECT CAST("acres" AS DOUBLE) AS v');
  expect(queries[1]).toContain('epoch_ms(TRY_CAST("recorded_at" AS TIMESTAMP))');
});

it("aborts immediately when AbortSignal is already aborted", async () => {
  const { connection, queries } = createMockConnection();
  const provider = createDuckDbAggregationProvider({ connection, tableName: "parcels" });
  const ac = new AbortController();
  ac.abort();
  await expect(provider.aggregate({ kind: "count", signal: ac.signal })).rejects.toThrow();
  expect(queries).toHaveLength(0);
});

it("queries sorted pages with LIMIT/OFFSET, COUNT(*), and point geometries", async () => {
  const { connection, queries } = createMockConnection((sql) => {
    if (sql.startsWith("SELECT COUNT(*)")) return asArrowTable([{ count: 250n }]);
    return asArrowTable([
      { parcel_id: "TMK-1", name: "Lahaina", acres: 12.5, lng: -156.68, lat: 20.88 },
      { parcel_id: "TMK-2", name: "Kihei", acres: 4.2, lng: -156.45, lat: 20.76 },
    ]);
  });
  const provider = createDuckDbAggregationProvider({
    connection,
    tableName: "parcels",
    idField: "parcel_id",
    lngField: "lng",
    latField: "lat",
  });

  const page = await provider.queryPage({
    fields: ["name", "acres"],
    sortBy: "acres",
    sortDir: "desc",
    limit: 2,
    offset: 20,
    filters: filter.gte("acres", 1),
  });

  expect(page.totalCount).toBe(250);
  expect(page.offset).toBe(20);
  expect(page.limit).toBe(2);
  expect(page.features).toHaveLength(2);
  expect(page.features[0]).toEqual({
    type: "Feature",
    id: "TMK-1",
    geometry: { type: "Point", coordinates: [-156.68, 20.88] },
    properties: expect.objectContaining({ parcel_id: "TMK-1", name: "Lahaina", acres: 12.5 }),
  });
  expect(queries[0]).toBe(
    'SELECT "name", "acres", "parcel_id", "lng", "lat" FROM "parcels" WHERE "acres" >= 1 ORDER BY "acres" DESC, "parcel_id" ASC LIMIT 2 OFFSET 20',
  );
  expect(queries[1]).toBe('SELECT COUNT(*) AS count FROM "parcels" WHERE "acres" >= 1');
});

it("parses geometryColumn GeoJSON and strips prototype-polluting keys", async () => {
  const pollutedRow = JSON.parse(
    '{"id":1,"name":"Safe","__proto__":{"polluted":true},"constructor":"bad","prototype":"bad","geom":"{\\"type\\":\\"Point\\",\\"coordinates\\":[-156.5,20.8]}"}',
  ) as Record<string, unknown>;
  const { connection } = createMockConnection((sql) =>
    sql.startsWith("SELECT COUNT(*)") ? [{ count: 1 }] : [pollutedRow],
  );
  const provider = createDuckDbAggregationProvider({
    connection,
    tableName: "zones",
    geometryColumn: "geom",
  });

  const page = await provider.queryPage({ limit: 10, offset: 0 });
  const feat = page.features[0];
  const props = feat.properties as Record<string, unknown>;

  expect(feat.id).toBe(1);
  expect(feat.geometry).toEqual({ type: "Point", coordinates: [-156.5, 20.8] });
  expect(Object.getPrototypeOf(props)).toBeNull();
  expect(props["name"]).toBe("Safe");
  expect("geom" in props).toBe(false);
  expect("__proto__" in props).toBe(false);
  expect("constructor" in props).toBe(false);
  expect("prototype" in props).toBe(false);
  expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
});

it("compiles spatialFilters with ST_Intersects and throws when geometryColumn is omitted", async () => {
  const area: Polygon = {
    type: "Polygon",
    coordinates: [
      [
        [-157, 20],
        [-156, 20],
        [-156, 21],
        [-157, 21],
        [-157, 20],
      ],
    ],
  };
  const expected = `ST_Intersects("geom", ST_GeomFromGeoJSON('${JSON.stringify(area)}'))`;
  expect(buildWhereClause({ spatialFilters: [area] }, { geometryColumn: "geom" })).toBe(`WHERE ${expected}`);
  expect(buildWhereClause({ spatialFilters: [area], ignoreFilters: true })).toBe("");
  expect(() => buildWhereClause({ spatialFilters: [area] })).toThrow(HonuaCapabilityNotSupportedError);

  const { connection, queries } = createMockConnection((sql) =>
    sql.startsWith("SELECT COUNT(*)") ? [{ count: 1 }] : [{ id: 1, value: 10, count: 1 }],
  );
  const withGeom = createDuckDbAggregationProvider({ connection, tableName: "zones", geometryColumn: "geom" });
  await withGeom.aggregate({ kind: "count", spatialFilters: [area] });
  await withGeom.queryPage({ limit: 5, offset: 0, spatialFilters: [area] });
  expect(queries[0]).toContain(`WHERE ${expected}`);
  expect(queries[1]).toContain(`WHERE ${expected}`);
  expect(queries[2]).toContain(`WHERE ${expected}`);

  const withoutGeom = createDuckDbAggregationProvider({ connection, tableName: "zones" });
  await expect(withoutGeom.aggregate({ kind: "count", spatialFilters: [area] })).rejects.toThrow(
    HonuaCapabilityNotSupportedError,
  );
  await expect(withoutGeom.queryPage({ limit: 5, offset: 0, spatialFilters: [area] })).rejects.toThrow(
    HonuaCapabilityNotSupportedError,
  );
});

it.each([
  ["an extent", { extent: [170, -20, 180, -10] }],
  ["a search", { searchText: "harbor" }],
] as const)("refuses %s that the table is not configured for", async (_name, request) => {
  const { connection, queries } = createMockConnection();
  const provider = createDuckDbAggregationProvider({ connection, tableName: "assets" });
  await expect(provider.aggregate({ kind: "metric", stat: "count", ...request })).rejects.toThrow(
    HonuaCapabilityNotSupportedError,
  );
  await expect(provider.queryPage(request)).rejects.toThrow(HonuaCapabilityNotSupportedError);
  expect(queries).toEqual([]);
});

const EAST = '("lng" >= 170 AND "lng" <= 190 AND "lat" >= -20 AND "lat" <= -10)';
const WEST = '("lng" >= -190 AND "lng" <= -170 AND "lat" >= -20 AND "lat" <= -10)';

it.each([
  ["with its west side east of its east side", [170, -20, -170, -10], `(${EAST} OR ${WEST})`],
  ["that passes 180 degrees", [170, -20, 190, -10], `(${EAST} OR ${WEST})`],
  ["that passes -180 degrees", [-190, -20, -170, -10], `(${WEST} OR ${EAST})`],
] as const)("selects both sides of the antimeridian for an extent %s", (_name, extent, sql) => {
  expect(buildWhereClause({ extent }, { lngField: "lng", latField: "lat" })).toBe(`WHERE ${sql}`);
  expect(buildWhereClause({ extent }, { geometryColumn: "geom" })).toContain(
    'ST_Intersects_Extent("geom", ST_MakeEnvelope(170, -20, 190, -10))',
  );
});

it("keeps an extent beyond degrees in one part", () => {
  expect(buildWhereClause({ extent: [400, 0, 500, 50] }, { lngField: "x", latField: "y" })).toBe(
    'WHERE ("x" >= 400 AND "x" <= 500 AND "y" >= 0 AND "y" <= 50)',
  );
});

it("refuses a page whose geometry column is not WKB", async () => {
  const { connection } = createMockConnection(() => asArrowTable([{ count: 1, geom: new Uint8Array([9, 9, 9]) }]));
  const provider = createDuckDbAggregationProvider({ connection, tableName: "assets", geometryColumn: "geom" });
  await expect(provider.queryPage()).rejects.toThrow('DuckDB column "geom" is not readable WKB');
});

it("reads the geometry of a WKB column", async () => {
  const wkb = new DataView(new ArrayBuffer(21));
  wkb.setUint8(0, 1);
  wkb.setUint32(1, 1, true);
  wkb.setFloat64(5, -156.5, true);
  wkb.setFloat64(13, 20.75, true);
  const geom = new Uint8Array(wkb.buffer);
  const { connection } = createMockConnection((sql) =>
    asArrowTable(sql.startsWith("SELECT COUNT(*)") ? [{ count: 1 }] : [{ id: 1, name: "Harbor", geom }]),
  );
  const provider = createDuckDbAggregationProvider({ connection, tableName: "assets", geometryColumn: "geom" });
  const { features } = await provider.queryPage();
  expect(features[0].geometry).toEqual({ type: "Point", coordinates: [-156.5, 20.75] });
  expect(features[0].properties).toEqual({ id: 1, name: "Harbor" });
});

it("keeps the empty bins of a histogram", async () => {
  const { connection } = createMockConnection(() =>
    asArrowTable([
      { bin_idx: 0, min: 0, max: 10, count: 4n },
      { bin_idx: 3, min: 30, max: 40, count: 2n },
    ]),
  );
  const provider = createDuckDbAggregationProvider({ connection, tableName: "assets" });
  const result = await provider.aggregate({ kind: "histogram", field: "depth", bins: 5 });
  expect(result?.bins).toEqual([
    { min: 0, max: 10, count: 4 },
    { min: 10, max: 20, count: 0 },
    { min: 20, max: 30, count: 0 },
    { min: 30, max: 40, count: 2 },
    { min: 40, max: 50, count: 0 },
  ]);
});

it("refuses a page whose geometry column holds WKT", async () => {
  const { connection } = createMockConnection(() => asArrowTable([{ count: 1, geom: "POINT (-156.5 20.8)" }]));
  const provider = createDuckDbAggregationProvider({ connection, tableName: "assets", geometryColumn: "geom" });
  await expect(provider.queryPage()).rejects.toThrow('DuckDB column "geom" is not readable GeoJSON');
});

it("looks for a small extent only where it is, in a system that is not in degrees", async () => {
  const { connection, queries } = createMockConnection(() => asArrowTable([]));
  const local = { connection, tableName: "assets", lngField: "x", latField: "y" };
  await createDuckDbAggregationProvider({ ...local, crs: "EPSG:32604" }).queryPage({ extent: [150, 0, 200, 50] });
  expect(queries.join()).toContain('"x" >= 150 AND "x" <= 200');
  expect(queries.join()).not.toContain('"x" >= -210');
  queries.length = 0;
  await createDuckDbAggregationProvider({ ...local, crs: "EPSG:4326" }).queryPage({ extent: [150, 0, 200, 50] });
  expect(queries.join()).toContain('"x" >= -210');
});

it("reads a row without a shape beside others, also from a column of text", async () => {
  const shapes = ["null", " ", null, '{"type":"Point","coordinates":[1,2]}'];
  const { connection } = createMockConnection(() => asArrowTable(shapes.map((geom) => ({ count: 4, geom }))));
  const provider = createDuckDbAggregationProvider({ connection, tableName: "assets", geometryColumn: "geom" });
  const { features } = await provider.queryPage();
  expect(features.map(({ geometry }) => geometry?.type ?? null)).toEqual([null, null, null, "Point"]);
});
