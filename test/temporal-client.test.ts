import { describe, expect, it, vi } from "vitest";
import { HonuaTemporalClient, createHonuaTemporalClient } from "../src/honua.js";

const LAYER = { serviceId: "parcels", layerId: 0 };

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

const READ_RESPONSES = {
  capabilities: {
    serviceId: "parcels",
    layerId: 0,
    supportsHistory: true,
    supportsAsOf: true,
    cursorKind: "Generation",
    currentGeneration: 42,
    deferred: { supportsDiff: true, supportsTimeline: true, supportsAttribution: true, supportsRollback: true },
  },
  asOf: {
    serviceId: "parcels",
    layerId: 0,
    requestedCursorKind: "Timestamp",
    resolvedGeneration: 30,
    currentGeneration: 42,
    features: [{ objectId: 1, operation: "Update", changedAt: "2026-10-01T00:00:00.000Z" }],
  },
  diff: {
    serviceId: "parcels",
    layerId: 0,
    from: { kind: "Generation", generation: 10 },
    to: { kind: "Generation", generation: 42 },
    summary: { added: 1, removed: 0, attributeChanged: 2, geometryChanged: 0, total: 3 },
    changes: [],
  },
  timeline: {
    serviceId: "parcels",
    layerId: 0,
    objectId: 99,
    currentGeneration: 42,
    revisions: [{ generation: 12, operation: "Insert", changedAt: "2026-09-01T00:00:00.000Z" }],
  },
};

function makeReadFetch(urls: string[]): typeof fetch {
  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    urls.push(url);
    if (url.endsWith("/capabilities")) return jsonResponse(READ_RESPONSES.capabilities);
    if (url.includes("/as-of")) return jsonResponse(READ_RESPONSES.asOf);
    if (url.includes("/diff")) return jsonResponse(READ_RESPONSES.diff);
    return jsonResponse(READ_RESPONSES.timeline);
  });
}

function makeRollbackFetch(bodies: Record<string, unknown>[]): typeof fetch {
  return vi.fn<typeof fetch>(async (input, init) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    if (String(input).endsWith("/rollback/plan")) {
      return jsonResponse({
        serviceId: "parcels",
        layerId: 0,
        targetCheckpoint: { kind: "Generation", generation: 15 },
        currentGeneration: 42,
        state: "Supported",
        affectedFeatureCount: 5,
        validationFindings: [],
        compatibilityFindings: [],
        requiresApproval: true,
      });
    }
    return jsonResponse(
      {
        jobId: "rb-1",
        serviceId: "parcels",
        layerId: 0,
        targetCheckpoint: { kind: "Generation", generation: 15 },
        status: "Queued",
      },
      202,
    );
  });
}

describe("HonuaTemporalClient", () => {
  it("calls capabilities, queryAsOf, diff, and featureTimeline with exact server routes", async () => {
    const urls: string[] = [];
    const client = createHonuaTemporalClient({ baseUrl: "https://honua.example", fetchFn: makeReadFetch(urls) });
    expect((await client.capabilities(LAYER)).currentGeneration).toBe(42);
    expect((await client.queryAsOf(LAYER, { timestamp: "2026-10-01T00:00:00Z", limit: 50 })).resolvedGeneration).toBe(
      30,
    );
    expect((await client.diff(LAYER, { from: 10, to: 42, limit: 25, cursor: "c1" })).summary.total).toBe(3);
    expect((await client.featureTimeline(LAYER, 99, { limit: 10 })).revisions).toHaveLength(1);
    expect(urls).toEqual([
      "https://honua.example/api/v1/temporal/services/parcels/layers/0/capabilities",
      "https://honua.example/api/v1/temporal/services/parcels/layers/0/as-of?timestamp=2026-10-01T00%3A00%3A00Z&limit=50",
      "https://honua.example/api/v1/temporal/services/parcels/layers/0/diff?from=10&to=42&limit=25&cursor=c1",
      "https://honua.example/api/v1/temporal/services/parcels/layers/0/features/99/timeline?limit=10",
    ]);
  });

  it("plans and executes governed rollback and refuses non-Supported or unapproved plans", async () => {
    const bodies: Record<string, unknown>[] = [];
    const client = new HonuaTemporalClient({ baseUrl: "https://honua.example", fetchFn: makeRollbackFetch(bodies) });
    const plan = await client.planRollback(LAYER, 15);
    expect(plan.affectedFeatureCount).toBe(5);
    await expect(client.executeRollback(LAYER, { checkpoint: 15, approved: false, plan })).rejects.toThrow(/approval/);
    await expect(
      client.executeRollback(LAYER, { checkpoint: 15, approved: true, plan: { ...plan, state: "Unsupported" } }),
    ).rejects.toThrow(/non-supported/);
    const job = await client.executeRollback(LAYER, { checkpoint: 15, approved: true, reason: "audit restore", plan });
    expect(job.jobId).toBe("rb-1");
    expect(bodies[1]).toEqual({
      checkpoint: { kind: "Generation", generation: 15 },
      approved: true,
      reason: "audit restore",
    });
  });
});

describe("HonuaTemporalClient rollback checkpoint validation", () => {
  it("rejects empty or whitespace-only rollback checkpoints before numeric conversion", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const client = new HonuaTemporalClient({ baseUrl: "https://honua.example", fetchFn });
    await expect(client.planRollback(LAYER, "")).rejects.toThrow(TypeError);
    await expect(client.executeRollback(LAYER, { checkpoint: "   ", approved: true })).rejects.toThrow(TypeError);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
