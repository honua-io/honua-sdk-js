import { filter } from "@honua/sdk";
import { createHonua } from "@honua/sdk";
import { filterFeaturesBySearch } from "@honua/sdk/cartography";
import { describe, expect, it } from "vitest";
import { buildPageSql } from "../src/duckdb/sql.js";
import { compileFilter } from "../src/filter.js";
import { fieldsOnServer, searchFilter } from "../src/text-search.js";

describe("server search field names", () => {
  it("keeps text fields with spaces and non-ASCII date/number fields and quotes them", () => {
    const fields = [
      { name: "Full Name", type: "string" as const },
      { name: "作成日", type: "date" as const },
      { name: "数量", type: "number" as const },
    ];
    expect(fieldsOnServer(fields)).toEqual(fields);
    const expr = searchFilter("2023", fields)!;
    const sql = compileFilter(expr, "sql");
    expect(sql).toContain('"Full Name"');
    expect(sql).toContain('"作成日"');
    expect(sql).toContain('"数量" = 2023');
    expect(compileFilter(expr, "cql2")).toContain('"Full Name"');
  });
});

const CQL2_FILTER_CONFORMANCE = [
  "http://www.opengis.net/spec/ogcapi-features-3/1.0/conf/features-filter",
  "http://www.opengis.net/spec/cql2/1.0/conf/cql2-text",
];
const CQL2_CASEI_CONFORMANCE = "http://www.opengis.net/spec/cql2/1.0/conf/case-insensitive-comparison";

async function openOgcWithConformance(conformsTo: readonly string[], caseiStatus = 200) {
  const probed: string[] = [];
  const client = createHonua({
    fetch: async (input) => {
      const url = String(input);
      if (url.endsWith("/conformance")) return Response.json({ conformsTo });
      if (url.includes("limit=1") && url.includes("CASEI")) {
        probed.push(url);
        if (caseiStatus !== 200) return new Response("CASEI unsupported", { status: caseiStatus });
      }
      return Response.json({ type: "FeatureCollection", features: [] });
    },
  });
  const source = await client.open("https://ogc.example/ogc/features/collections/parks/items", { protocol: "ogc" });
  return { source, probed };
}

describe("OGC case-insensitive search conformance check", () => {
  it("refuses containsText when a CQL2 server rejects CASEI without declaring it", async () => {
    const { source, probed } = await openOgcWithConformance(CQL2_FILTER_CONFORMANCE, 400);
    await expect(source.query({ filter: filter.containsText("name", "park") })).rejects.toMatchObject({
      name: "HonuaCapabilityNotSupportedError",
    });
    expect(probed).toHaveLength(1);
  });

  it("allows containsText when the server declares case-insensitive-comparison or answers CASEI", async () => {
    const declared = await openOgcWithConformance([...CQL2_FILTER_CONFORMANCE, CQL2_CASEI_CONFORMANCE], 400);
    await expect(declared.source.query({ filter: filter.containsText("name", "park") })).resolves.toMatchObject({
      features: [],
    });
    expect(declared.probed).toHaveLength(0);
    const probed = await openOgcWithConformance(CQL2_FILTER_CONFORMANCE, 200);
    await expect(probed.source.query({ filter: filter.containsText("name", "park") })).resolves.toMatchObject({
      features: [],
    });
    expect(probed.probed).toHaveLength(1);
  });
});

describe("DuckDB searchFields typing", () => {
  it("uses searchFieldTypes so numeric and date searchFields compile typed predicates", () => {
    const { dataSql } = buildPageSql(
      "parks",
      { searchText: "42", limit: 10 },
      { searchFields: ["name", "rank"], searchFieldTypes: { name: "string", rank: "number" } },
    );
    expect(dataSql).toContain('"rank" = 42');
    expect(dataSql).not.toContain('CAST("rank" AS VARCHAR)');
  });
});

describe("date search performance", () => {
  it("matches a year over 10,000 rows with 3 date fields accurately", () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => ({
      type: "Feature" as const,
      id: i,
      geometry: null,
      properties: {
        name: `row-${i}`,
        d1: `202${i % 6}-0${(i % 9) + 1}-15T00:00:00Z`,
        d2: `202${(i + 1) % 6}-0${(i % 9) + 1}-10`,
        d3: Date.UTC(2020 + (i % 6), i % 12, 1),
      },
    }));
    const fields = [
      { name: "name", type: "string" as const },
      { name: "d1", type: "date" as const },
      { name: "d2", type: "date" as const },
      { name: "d3", type: "date" as const },
    ];
    const matched = filterFeaturesBySearch(rows, "2023", fields);
    expect(matched.length).toBe(3335);
  });
});
