import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { describe, expect, it, vi } from "vitest";
import { runDeepContracts } from "../../src/certification/lifecycle.js";

const featurePage = (id: number, nextCursor?: string) => ({
  structuredContent: { features: [{ id }], ...(nextCursor === undefined ? {} : { nextCursor }) },
});

async function queryPagination(results: unknown[], sourceRef?: string) {
  const callTool = vi.fn();
  for (const result of results) callTool.mockResolvedValueOnce(result);
  const contracts = await runDeepContracts({
    client: { callTool } as unknown as Client,
    advertisedToolNames: new Set(["honua_query_features"]),
    sourceRef,
    isDisposableBackend: false,
    env: {},
  });
  return { contract: contracts.find((contract) => contract.contract === "query-pagination"), callTool };
}

describe("query-pagination result integrity", () => {
  it.each([null, [], 7, "feature"].map((feature) => ({ feature })))(
    "rejects malformed first-page feature $feature before skipping",
    async ({ feature }) => {
      const { contract, callTool } = await queryPagination([{ structuredContent: { features: [feature] } }]);
      expect(contract?.status).toBe("failed");
      expect(callTool).toHaveBeenCalledTimes(1);
    },
  );

  it.each([null, [], 7, "feature"].map((feature) => ({ feature })))(
    "rejects malformed later-page feature $feature",
    async ({ feature }) => {
      const { contract } = await queryPagination([
        featurePage(1, "one"),
        { structuredContent: { features: [feature] } },
      ]);
      expect(contract?.status).toBe("failed");
    },
  );
});

describe("query-pagination result integrity", () => {
  it("skips a valid structured single feature without an identifier projection", async () => {
    const { contract } = await queryPagination([
      { structuredContent: { features: [{ attributes: { label: "entry" } }] } },
    ]);
    expect(contract?.status).toBe("skipped");
  });

  it.each([
    ["tool error", { isError: true, structuredContent: { code: "permission_denied" } }],
    ["error with features", { isError: true, ...featurePage(3) }],
    ["missing structured content", { content: [{ type: "text", text: "unavailable" }] }],
    ["missing features", { structuredContent: {} }],
    ["null features", { structuredContent: { features: null } }],
    ["invalid cursor", { structuredContent: { features: [{ id: 3 }], nextCursor: 3 } }],
  ])("rejects %s after successful pages", async (_name, terminal) => {
    const { contract, callTool } = await queryPagination([featurePage(1, "one"), featurePage(2, "two"), terminal]);
    expect(contract?.status).toBe("failed");
    expect(callTool).toHaveBeenCalledTimes(3);
  });
});

describe("query-pagination result integrity", () => {
  it("uses an explicit neutral source reference instead of GeoServices addressing", async () => {
    const { contract, callTool } = await queryPagination([featurePage(1)], "ogc-features:observations");
    expect(contract?.status).toBe("skipped");
    expect(callTool).toHaveBeenCalledWith({
      name: "honua_query_features",
      arguments: { source: "ogc-features:observations", limit: 2 },
    });
  });

  it("rejects repeated neutral IDs even when objectid attributes change", async () => {
    const { contract } = await queryPagination(
      [
        { features: [{ id: "same", attributes: { objectid: 1 } }], nextCursor: "one" },
        { features: [{ id: "same", attributes: { objectid: 2 } }] },
      ].map((page) => ({ content: [{ type: "text", text: JSON.stringify(page) }] })),
      "ogc-features:observations",
    );
    expect(contract?.status).toBe("failed");
  });

  it("prefers valid neutral IDs over empty objectid attributes", async () => {
    const { contract } = await queryPagination(
      [
        { structuredContent: { features: [{ id: "first", attributes: { objectid: "" } }], nextCursor: "one" } },
        { structuredContent: { features: [{ id: "second", attributes: { objectid: "" } }] } },
      ],
      "ogc-features:observations",
    );
    expect(contract?.status).toBe("passed");
  });

  it("falls back to valid native feature IDs when objectid is invalid", async () => {
    const { contract } = await queryPagination([
      { structuredContent: { features: [{ id: 1, attributes: { objectid: "" } }], nextCursor: "one" } },
      { structuredContent: { features: [{ id: 2, attributes: { objectid: true } }] } },
    ]);
    expect(contract?.status).toBe("passed");
  });
});

describe("query-pagination result integrity", () => {
  it("preserves native objectid identity when explicit IDs differ", async () => {
    const { contract } = await queryPagination([
      { structuredContent: { features: [{ id: "first", attributes: { OBJECTID: 3 } }], nextCursor: "one" } },
      { structuredContent: { features: [{ id: "second", attributes: { OBJECTID: 3 } }] } },
    ]);
    expect(contract?.status).toBe("failed");
  });

  it("preserves the resolved scratch target and native layer key", async () => {
    const callTool = vi.fn().mockResolvedValue({ structuredContent: { features: [] } });
    await runDeepContracts({
      client: { callTool } as unknown as Client,
      advertisedToolNames: new Set(["honua_query_features"]),
      layerKey: "serviceLayerIndex",
      isDisposableBackend: false,
      env: { HONUA_MCP_EDIT_SERVICE_ID: "scratch", HONUA_MCP_EDIT_LAYER_ID: "7" },
    });
    expect(callTool).toHaveBeenCalledWith({
      name: "honua_query_features",
      arguments: { serviceId: "scratch", serviceLayerIndex: 7, limit: 2 },
    });
  });
});

describe("query-pagination result integrity", () => {
  it("rejects a first-page tool error instead of skipping pagination", async () => {
    const { contract } = await queryPagination([{ isError: true }]);
    expect(contract?.status).toBe("failed");
  });

  it("preserves a valid empty terminal page", async () => {
    const { contract } = await queryPagination([
      featurePage(0, "one"),
      featurePage(2, "two"),
      { structuredContent: { features: [], nextCursor: null } },
    ]);
    expect(contract?.status).toBe("passed");
  });

  it("skips a valid single-page result", async () => {
    const { contract } = await queryPagination([{ structuredContent: { features: [] } }]);
    expect(contract?.status).toBe("skipped");
  });
});

describe("query-pagination result integrity", () => {
  it("reads standalone JSON text without claiming output-schema validation", async () => {
    const { contract } = await queryPagination([
      { content: [{ type: "text", text: JSON.stringify({ features: [{ id: 1 }] }) }] },
    ]);
    expect(contract?.status).toBe("skipped");
  });

  it("pages JSON text when the target does not advertise structured output", async () => {
    const pages = [featurePage(1, "one"), featurePage(2)];
    const { contract } = await queryPagination(
      pages.map((page) => ({
        content: [{ type: "text", text: JSON.stringify(page.structuredContent) }],
      })),
    );
    expect(contract?.status).toBe("passed");
  });

  it("does not replace malformed structured content with valid text", async () => {
    const { contract } = await queryPagination([
      {
        structuredContent: {},
        content: [{ type: "text", text: JSON.stringify({ features: [] }) }],
      },
    ]);
    expect(contract?.status).toBe("failed");
  });
});

describe("query-pagination result integrity", () => {
  it.each([undefined, null, "", " ", true, {}, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects an invalid feature identifier %s",
    async (id) => {
      const { contract } = await queryPagination([
        featurePage(1, "one"),
        { structuredContent: { features: [{ id }] } },
      ]);
      expect(contract?.status).toBe("failed");
    },
  );

  it("rejects missing identifiers in JSON text pages", async () => {
    const { contract } = await queryPagination([
      featurePage(1, "one"),
      { content: [{ type: "text", text: JSON.stringify({ features: [{}] }) }] },
    ]);
    expect(contract?.status).toBe("failed");
  });
  it("skips a single valid text page without an identifier projection", async () => {
    const { contract } = await queryPagination([
      { content: [{ type: "text", text: JSON.stringify({ features: [{ attributes: { label: "entry" } }] }) }] },
    ]);
    expect(contract?.status).toBe("skipped");
  });
});
