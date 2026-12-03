import { describe, expect, it, vi } from "vitest";
import { HonuaClient } from "../src/core/client.js";
import { serializeHonuaError } from "../src/core/error-envelope.js";
import { isHonuaError } from "../src/core/errors.js";
import {
  HonuaSpecClient,
  HonuaSpecError,
  type SpecApplyEvent,
  type SpecDocumentRequest,
  createSpecClient,
} from "../src/core/spec.js";

const SAMPLE_DOC: SpecDocumentRequest = {
  grammarVersion: "1.0",
  processFamilyVersion: "1.0",
  specId: "parcel-pipeline",
  nodes: [
    {
      id: "load-parcels",
      kind: "Dataset",
      op: "source.load",
      inputs: { table: "parcels" },
    },
    {
      id: "buffer-parcels",
      kind: "Compute",
      op: "geometry.buffer",
      inputs: { input: "@load-parcels" },
      parameters: { distanceMeters: "100" },
    },
  ],
};

function sseStreamResponse(events: readonly SpecApplyEvent[], headers: Record<string, string> = {}): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const evt of events) {
        const frame = `id: ${evt.sequence}\nevent: ${evt.kind}\ndata: ${JSON.stringify(evt)}\n\n`;
        controller.enqueue(encoder.encode(frame));
      }
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream",
      ...headers,
    },
  });
}

describe("HonuaSpecClient", () => {
  it("validates spec DSL or canonical JSON via POST /v1/spec/validate", async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.honua.test/v1/spec/validate");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({
        text: "dataset parcels {}",
        includeCanonicalJson: true,
      });
      return new Response(
        JSON.stringify({
          isValid: true,
          diagnostics: [],
          canonicalJson: '{"nodes":[]}',
          grammar: "honua-spec-v1",
          operatorCapabilityVersion: "1.0.0",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const spec = createSpecClient({ baseUrl: "https://api.honua.test", fetchFn });
    const result = await spec.validate({ text: "dataset parcels {}", includeCanonicalJson: true });
    expect(result.isValid).toBe(true);
    expect(result.diagnostics).toEqual([]);
    expect(result.operatorCapabilityVersion).toBe("1.0.0");
  });

  it("compiles a spec document into a DAG plan via POST /v1/spec/plan", async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.honua.test/v1/spec/plan");
      expect(init?.method).toBe("POST");
      const sent = JSON.parse(String(init?.body)) as SpecDocumentRequest;
      expect(sent.specId).toBe("parcel-pipeline");
      expect(sent.nodes).toHaveLength(2);
      return new Response(
        JSON.stringify({
          planId: "plan-001",
          grammarVersion: "1.0",
          processFamilyVersion: "1.0",
          nodes: [
            {
              nodeId: "load-parcels",
              kind: "Dataset",
              op: "source.load",
              dependsOn: [],
              contentHash: "sha256-aaa",
              cost: { estimatedRows: 1000, estimatedBytes: 65536, estimatedDurationMs: 120 },
              warnings: [],
            },
            {
              nodeId: "buffer-parcels",
              kind: "Compute",
              op: "geometry.buffer",
              dependsOn: ["load-parcels"],
              contentHash: "sha256-bbb",
              cost: { estimatedRows: 1000, estimatedBytes: 131072, estimatedDurationMs: 450 },
              warnings: [],
            },
          ],
          warnings: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const client = new HonuaClient({ baseUrl: "https://api.honua.test", fetchFn });
    const plan = await client.spec().plan(SAMPLE_DOC);
    expect(plan.planId).toBe("plan-001");
    expect(plan.nodes.map((node) => node.nodeId)).toEqual(["load-parcels", "buffer-parcels"]);
    expect(plan.nodes[1]?.dependsOn).toEqual(["load-parcels"]);
  });

  it("streams SSE events from POST /v1/spec/apply and tracks live status()", async () => {
    const eventsPayload: SpecApplyEvent[] = [
      {
        sequence: 1,
        kind: "ApplyStarted",
        applyToken: "apply-tok-42",
        timestamp: "2026-12-03T00:00:00.000Z",
      },
      {
        sequence: 2,
        kind: "Running",
        applyToken: "apply-tok-42",
        nodeId: "load-parcels",
        timestamp: "2026-12-03T00:00:01.000Z",
      },
      {
        sequence: 3,
        kind: "Succeeded",
        applyToken: "apply-tok-42",
        nodeId: "load-parcels",
        contentHash: "sha256-aaa",
        actualCost: { rows: 1000, bytes: 65536, durationMs: 95 },
        timestamp: "2026-12-03T00:00:02.000Z",
      },
      {
        sequence: 4,
        kind: "ApplyCompleted",
        applyToken: "apply-tok-42",
        timestamp: "2026-12-03T00:00:03.000Z",
        summary: {
          totalNodes: 1,
          cachedNodes: 0,
          ranNodes: 1,
          failedNodes: 0,
          skippedNodes: 0,
          totalDurationMs: 120,
          cancelled: false,
        },
      },
    ];

    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe("https://api.honua.test/v1/spec/apply");
      const headers = new Headers(init?.headers);
      expect(headers.get("accept")).toContain("text/event-stream");
      return sseStreamResponse(eventsPayload, { "X-Spec-Apply-Token": "apply-tok-42" });
    });

    const spec = new HonuaSpecClient({ baseUrl: "https://api.honua.test", fetchFn });
    const stream = await spec.apply(SAMPLE_DOC);
    expect(stream.applyToken).toBe("apply-tok-42");

    const received: SpecApplyEvent[] = [];
    for await (const evt of stream.events) {
      received.push(evt);
    }

    expect(received).toHaveLength(4);
    const liveStatus = stream.status();
    expect(liveStatus.state).toBe("completed");
    expect(liveStatus.lastSequence).toBe(4);
    expect(liveStatus.nodes["load-parcels"]?.state).toBe("succeeded");
    expect(liveStatus.nodes["load-parcels"]?.contentHash).toBe("sha256-aaa");
    expect(liveStatus.summary?.ranNodes).toBe(1);

    const queriedStatus = await spec.status("apply-tok-42");
    expect(queriedStatus).toEqual(liveStatus);
    stream.close();
  });

  it("cancels an in-flight apply run via POST /v1/spec/cancel and updates tracked status", async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/apply")) {
        return sseStreamResponse(
          [
            {
              sequence: 1,
              kind: "ApplyStarted",
              applyToken: "tok-cancel",
              timestamp: "2026-12-03T00:00:00.000Z",
            },
          ],
          { "X-Spec-Apply-Token": "tok-cancel" },
        );
      }
      expect(url).toBe("https://api.honua.test/v1/spec/cancel");
      expect(JSON.parse(String(init?.body))).toEqual({ applyToken: "tok-cancel" });
      return new Response(JSON.stringify({ applyToken: "tok-cancel", cancelled: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const spec = new HonuaSpecClient({ baseUrl: "https://api.honua.test", fetchFn });
    const stream = await spec.apply(SAMPLE_DOC);
    const cancelResult = await stream.cancel();
    expect(cancelResult).toEqual({ applyToken: "tok-cancel", cancelled: true });
    expect((await spec.status("tok-cancel")).state).toBe("cancelled");
  });

  it("retrieves a cached artifact by content hash via GET /v1/spec/artifact/{hash}", async () => {
    const payload = new Uint8Array([1, 2, 3, 4, 5]);
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe("https://api.honua.test/v1/spec/artifact/sha256%3Aabc");
      return new Response(payload, {
        status: 200,
        headers: {
          "Content-Type": "application/x-arrow; charset=binary",
          "X-Spec-Content-Hash": "sha256:abc",
        },
      });
    });

    const spec = new HonuaSpecClient({ baseUrl: "https://api.honua.test", fetchFn });
    const artifact = await spec.getArtifact("sha256:abc");
    expect(artifact.contentHash).toBe("sha256:abc");
    expect(artifact.contentType).toBe("application/x-arrow");
    expect(Array.from(artifact.content)).toEqual([1, 2, 3, 4, 5]);
  });

  it("maps server SpecProblem responses into tagged HonuaSpecError instances", async () => {
    const fetchFn = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          type: "urn:honua:spec:unknown-kind",
          title: "Spec document rejected",
          status: 400,
          detail: "Node 'bad-node' declares unrecognised resource kind.",
          code: "unknown-kind",
          nodeId: "bad-node",
          remedy: "Set 'kind' to one of: Compute, Report, Dataset, Service, App.",
        }),
        { status: 400, headers: { "Content-Type": "application/problem+json" } },
      );
    });

    const spec = new HonuaSpecClient({ baseUrl: "https://api.honua.test", fetchFn, retry: false });
    await expect(spec.plan(SAMPLE_DOC)).rejects.toThrow(HonuaSpecError);

    try {
      await spec.plan(SAMPLE_DOC);
    } catch (error) {
      expect(error).toBeInstanceOf(HonuaSpecError);
      expect(isHonuaError(error)).toBe(true);
      const specErr = error as HonuaSpecError;
      expect(specErr.statusCode).toBe(400);
      expect(specErr.code).toBe("core.spec.rejected");
      expect(specErr.problem?.code).toBe("unknown-kind");
      expect(specErr.problem?.nodeId).toBe("bad-node");
      const serialized = serializeHonuaError(specErr);
      expect(serialized.name).toBe("HonuaSpecError");
      expect(serialized.code).toBe("core.spec.rejected");
    }
  });

  it("queries GET /v1/spec/status/{token} when the apply token was not initiated locally", async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe("https://api.honua.test/v1/spec/status/remote-token-9");
      return new Response(
        JSON.stringify({
          applyToken: "remote-token-9",
          state: "running",
          lastSequence: 2,
          nodes: {},
          diagnostics: [],
          updatedAt: "2026-12-03T00:00:05.000Z",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const spec = new HonuaSpecClient({ baseUrl: "https://api.honua.test", fetchFn });
    const status = await spec.status("remote-token-9");
    expect(status.applyToken).toBe("remote-token-9");
    expect(status.state).toBe("running");
  });
});
