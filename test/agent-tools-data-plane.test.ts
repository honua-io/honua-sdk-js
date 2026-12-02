import { expect, it, vi } from "vitest";
import { createDataPlaneAgentTools } from "../src/agent-tools/index.js";
import { type Capability, type Query, type Result, type Source, capabilities } from "../src/contract/index.js";

const SAMPLE_FEATURES = [
  {
    attributes: { objectId: 1, zone: "North", area: 100, apiKey: "secret-should-redact" },
    geometry: { x: -122.4, y: 37.8 },
  },
  {
    attributes: { objectId: 2, zone: "North", area: 250 },
    geometry: { type: "Point", coordinates: [-122.3, 37.7] },
  },
  {
    attributes: { objectId: 3, zone: "South", area: 50 },
    geometry: { type: "Point", coordinates: [-122.2, 37.6] },
  },
];

const SAMPLE_AGGREGATES = [
  { zone: "North", sum_area: 350 },
  { zone: "South", sum_area: 50 },
];
const SAMPLE_FIELDS = [
  { name: "zone", type: "string" },
  { name: "area", type: "double" },
];

function createMockSource(id: string, caps: readonly Capability[]): Source {
  const capSet = capabilities(caps);
  const descriptor = {
    id,
    protocol: "geoservices-feature-service",
    capabilities: capSet,
    schema: { fields: SAMPLE_FIELDS },
  } as unknown as Source["descriptor"];
  return {
    descriptor,
    capabilities: capSet,
    query: vi.fn(
      async (req?: Query): Promise<Result> => ({
        features: SAMPLE_FEATURES.slice(0, req?.pagination?.limit ?? SAMPLE_FEATURES.length),
        exceededTransferLimit: false,
        totalCount: SAMPLE_FEATURES.length,
      }),
    ),
    queryAll: vi.fn(async () => ({ features: SAMPLE_FEATURES, exceededTransferLimit: false })),
    queryAggregate: vi.fn(async () => ({
      features: [],
      exceededTransferLimit: false,
      aggregateRows: SAMPLE_AGGREGATES,
    })),
    queryExtent: vi.fn(async () => ({ extent: { xmin: -122.4, ymin: 37.6, xmax: -122.2, ymax: 37.8 }, count: 3 })),
    stream: vi.fn() as unknown as Source["stream"],
    queryObjectIds: vi.fn(async () => [1, 2, 3]),
    applyEdits: vi.fn() as unknown as Source["applyEdits"],
    queryRelated: vi.fn() as unknown as Source["queryRelated"],
    attachments: {} as Source["attachments"],
    protocol: () => undefined,
    adapter: () => undefined,
  };
}

it("inspects schema, queries with bbox and redaction, and summarizes via server aggregation", async () => {
  const source = createMockSource("parcels", ["query", "queryAggregate", "queryExtent"]);
  const tools = createDataPlaneAgentTools(source, { maxQueryFeatures: 2 });

  const schemaRes = await tools.execute("inspectSourceSchema", { includeExtent: true });
  expect(schemaRes.status).toBe("ok");
  expect((schemaRes.data as { fields: unknown[] }).fields).toHaveLength(2);

  const queryRes = await tools.execute("querySourceFeatures", { bbox: [-123, 37, -122, 38], limit: 50 });
  expect(queryRes.status).toBe("ok");
  const queryData = queryRes.data as { count: number; features: Array<{ attributes: Record<string, unknown> }> };
  expect(queryData.count).toBe(2);
  expect(queryData.features[0]?.attributes).not.toHaveProperty("apiKey");

  const summaryRes = await tools.execute("summarizeSourceFeatures", {
    groupBy: ["zone"],
    field: "area",
    operation: "sum",
  });
  expect(summaryRes.status).toBe("ok");
  expect((summaryRes.data as { degraded: boolean; rows: unknown[] }).degraded).toBe(false);
});

it("falls back to bounded client-side summary and exports CSV and GeoJSON", async () => {
  const source = createMockSource("sensors", ["query"]);
  const tools = createDataPlaneAgentTools(source);

  const summary = await tools.execute("summarizeSourceFeatures", {
    groupBy: ["zone"],
    field: "area",
    operation: "avg",
  });
  expect(summary.status).toBe("ok");
  const summaryData = summary.data as { degraded: boolean; rows: Array<Record<string, unknown>> };
  expect(summaryData.degraded).toBe(true);
  expect(summaryData.rows).toEqual([
    { zone: "North", avg_area: 175 },
    { zone: "South", avg_area: 50 },
  ]);

  const csvExport = await tools.execute("exportSourceFeatures", { format: "csv" });
  expect(csvExport.status).toBe("ok");
  const csvContent = (csvExport.data as { content: string }).content;
  expect(csvContent).toContain("zone,area,lat,lon");
  expect(csvContent).toContain("1,North,100,37.8,-122.4");

  const geojsonExport = await tools.execute("exportSourceFeatures", { format: "geojson", limit: 1 });
  const exported = geojsonExport.data as {
    featureCount: number;
    collection: { features: Array<{ geometry: { type: string; coordinates: number[] } }> };
  };
  expect(exported.featureCount).toBe(1);
  expect(exported.collection.features[0]?.geometry).toEqual({ type: "Point", coordinates: [-122.4, 37.8] });
});

it("enforces allowedSourceIds, maxResponseBytes, and exports provider tool definitions", async () => {
  const sourceA = createMockSource("public-layer", ["query"]);
  const sourceB = createMockSource("restricted-layer", ["query"]);
  const tools = createDataPlaneAgentTools(
    { "public-layer": sourceA, "restricted-layer": sourceB },
    { allowedSourceIds: ["public-layer"], maxResponseBytes: 64 },
  );
  expect(tools.listSourceIds()).toEqual(["public-layer"]);
  const denied = await tools.execute("querySourceFeatures", { sourceId: "restricted-layer" });
  expect(denied.status).toBe("denied");

  const tooLarge = await tools.execute("querySourceFeatures", { sourceId: "public-layer" });
  expect(tooLarge.status).toBe("error");
  expect(tooLarge.error).toContain("maxResponseBytes");

  expect(tools.toMcpTools()).toHaveLength(4);
  expect(tools.toOpenAiTools()).toHaveLength(4);
  expect(tools.toAnthropicTools()).toHaveLength(4);
});
