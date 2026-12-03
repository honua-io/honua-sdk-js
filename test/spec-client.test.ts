import { expect, test, vi } from "vitest";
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
    { id: "load-parcels", kind: "Dataset", op: "source.load", inputs: { table: "parcels" } },
    {
      id: "buffer-parcels",
      kind: "Compute",
      op: "geometry.buffer",
      inputs: { input: "@load-parcels" },
      parameters: { distanceMeters: "100" },
    },
  ],
};

const SAMPLE_APPLY_EVENTS: readonly SpecApplyEvent[] = [
  { sequence: 1, kind: "ApplyStarted", applyToken: "apply-tok-42", timestamp: "2026-12-03T00:00:00.000Z" },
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
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream", ...headers } });
}

test("HonuaSpecClient validates spec DSL via POST /v1/spec/validate", async () => {
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe("https://api.honua.test/v1/spec/validate");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ text: "dataset parcels {}", includeCanonicalJson: true });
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
  expect(result.operatorCapabilityVersion).toBe("1.0.0");
});

test("HonuaSpecClient compiles a spec document into a DAG plan via POST /v1/spec/plan", async () => {
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe("https://api.honua.test/v1/spec/plan");
    expect(init?.method).toBe("POST");
    const sent = JSON.parse(String(init?.body)) as SpecDocumentRequest;
    expect(sent.specId).toBe("parcel-pipeline");
    return new Response(
      JSON.stringify({
        planId: "plan-001",
        grammarVersion: "1.0",
        processFamilyVersion: "1.0",
        nodes: [
          { nodeId: "load-parcels", kind: "Dataset", dependsOn: [], contentHash: "sha256-aaa", cost: {}, warnings: [] },
          {
            nodeId: "buffer-parcels",
            kind: "Compute",
            dependsOn: ["load-parcels"],
            contentHash: "sha256-bbb",
            cost: {},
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
  expect(plan.nodes[1]?.dependsOn).toEqual(["load-parcels"]);
});

test("HonuaSpecClient streams SSE events from POST /v1/spec/apply and tracks live status()", async () => {
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe("https://api.honua.test/v1/spec/apply");
    expect(new Headers(init?.headers).get("accept")).toContain("text/event-stream");
    return sseStreamResponse(SAMPLE_APPLY_EVENTS, { "X-Spec-Apply-Token": "apply-tok-42" });
  });

  const spec = new HonuaSpecClient({ baseUrl: "https://api.honua.test", fetchFn });
  const stream = await spec.apply(SAMPLE_DOC);
  expect(stream.applyToken).toBe("apply-tok-42");

  const received: SpecApplyEvent[] = [];
  for await (const evt of stream.events) received.push(evt);
  expect(received).toHaveLength(4);

  const liveStatus = stream.status();
  expect(liveStatus.state).toBe("completed");
  expect(liveStatus.lastSequence).toBe(4);
  expect(liveStatus.nodes["load-parcels"]?.state).toBe("succeeded");
  expect(await spec.status("apply-tok-42")).toEqual(liveStatus);
  stream.close();
});

test("closing an apply stream cancels the active reader while a read is pending", async () => {
  const cancelBody = vi.fn();
  const fetchFn = vi.fn(async () => {
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const first = SAMPLE_APPLY_EVENTS[0];
        controller.enqueue(encoder.encode(`event: ${first?.kind}\ndata: ${JSON.stringify(first)}\n\n`));
      },
      cancel: cancelBody,
    });
    return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  });

  const spec = new HonuaSpecClient({ baseUrl: "https://api.honua.test", fetchFn });
  const stream = await spec.apply(SAMPLE_DOC);
  const iterator = stream.events[Symbol.asyncIterator]();
  expect((await iterator.next()).value?.kind).toBe("ApplyStarted");

  const pending = iterator.next();
  stream.close();

  await vi.waitFor(() => expect(cancelBody).toHaveBeenCalledTimes(1), { timeout: 1_000 });
  await expect(pending).resolves.toEqual({ done: true, value: undefined });
});

test("HonuaSpecClient cancels in-flight apply runs and fetches cached artifacts", async () => {
  const payload = new Uint8Array([1, 2, 3, 4, 5]);
  const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith("/apply")) {
      return sseStreamResponse(
        [{ sequence: 1, kind: "ApplyStarted", applyToken: "tok-cancel", timestamp: "2026-12-03T00:00:00.000Z" }],
        { "X-Spec-Apply-Token": "tok-cancel" },
      );
    }
    if (url.endsWith("/cancel")) {
      return new Response(JSON.stringify({ applyToken: "tok-cancel", cancelled: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(payload, {
      status: 200,
      headers: { "Content-Type": "application/x-arrow; charset=binary", "X-Spec-Content-Hash": "sha256:abc" },
    });
  });

  const spec = new HonuaSpecClient({ baseUrl: "https://api.honua.test", fetchFn });
  const stream = await spec.apply(SAMPLE_DOC);
  expect(await stream.cancel()).toEqual({ applyToken: "tok-cancel", cancelled: true });
  expect((await spec.status("tok-cancel")).state).toBe("cancelled");

  const artifact = await spec.getArtifact("sha256:abc");
  expect(artifact.contentHash).toBe("sha256:abc");
  expect(artifact.contentType).toBe("application/x-arrow");
  expect(Array.from(artifact.content)).toEqual([1, 2, 3, 4, 5]);
});

test("HonuaSpecClient maps server SpecProblem responses into HonuaSpecError and queries remote status", async () => {
  const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).includes("/status/")) {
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
    }
    return new Response(
      JSON.stringify({
        type: "urn:honua:spec:unknown-kind",
        title: "Spec document rejected",
        status: 400,
        detail: "Node 'bad-node' declares unrecognised resource kind.",
        code: "unknown-kind",
        nodeId: "bad-node",
      }),
      { status: 400, headers: { "Content-Type": "application/problem+json" } },
    );
  });

  const spec = new HonuaSpecClient({ baseUrl: "https://api.honua.test", fetchFn, retry: false });
  await expect(spec.plan(SAMPLE_DOC)).rejects.toThrow(HonuaSpecError);
  try {
    await spec.plan(SAMPLE_DOC);
  } catch (error) {
    expect(isHonuaError(error)).toBe(true);
    const specErr = error as HonuaSpecError;
    expect(specErr.problem?.code).toBe("unknown-kind");
    expect(serializeHonuaError(specErr).code).toBe("core.spec.rejected");
  }
  expect((await spec.status("remote-token-9")).state).toBe("running");
});
