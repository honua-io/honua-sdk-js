import { assertSafeOriginUrl, createHonuaMcpServer } from "@honua/mcp";
import { createAgentPlan, createExecutionReceipt, signAgentApproval, verifyAgentApproval } from "@honua/mcp/safety";
import { describe, expect, it } from "vitest";

describe("@honua/mcp offline server, OriginGuard, and cryptographic safety", () => {
  it("boots offline without HONUA_BASE_URL and serves docs search with compact annotated tools", async () => {
    const server = createHonuaMcpServer();
    expect(server.offline).toBe(true);
    const tools = server.listTools();
    expect(tools.length).toBeLessThanOrEqual(15);
    expect(tools.every((t) => typeof t.annotations.readOnlyHint === "boolean")).toBe(true);

    const docs = (await server.callTool("honua_docs_search", { query: "geoparquet" })) as {
      ok: boolean;
      matches: unknown[];
    };
    expect(docs.ok).toBe(true);
    expect(docs.matches.length).toBeGreaterThan(0);

    const remoteErr = (await server.callTool("honua_query_features", {})) as { ok: boolean; code: string };
    expect(remoteErr.ok).toBe(false);
    expect(remoteErr.code).toBe("honua.mcp.server_not_configured");
    await server.dispose();
  });

  it("blocks RFC 6890 private/loopback URLs via OriginGuard", () => {
    expect(() => assertSafeOriginUrl("http://127.0.0.1:8080/data")).toThrow(/OriginGuard/);
    expect(() => assertSafeOriginUrl("http://169.254.169.254/latest/meta-data")).toThrow(/OriginGuard/);
    expect(() => assertSafeOriginUrl("https://user:pass@cdn.honua.io/data.parquet")).toThrow(/credentials/);
    expect(assertSafeOriginUrl("https://cdn.honua.io/maui.parquet").hostname).toBe("cdn.honua.io");
  });

  it("enforces single-use signed AgentApprovalV1 and tamper-evident receipts", () => {
    const secret = "test-signing-secret";
    const nonces = new Set<string>();
    const plan = createAgentPlan("plan-1", "applyEdits", { layer: "parcels" }, "Add 1 parcel");
    const approval = signAgentApproval(plan, secret, "mike@honua.io");

    expect(verifyAgentApproval(plan, approval, secret, nonces)).toEqual({ valid: true });
    // Single-use nonce prevents replay
    expect(verifyAgentApproval(plan, approval, secret, nonces)).toEqual({ valid: false, reason: "replayed-nonce" });

    const receipt = createExecutionReceipt(plan, approval, "committed", secret);
    expect(receipt.digest).toHaveLength(64);
  });
});
