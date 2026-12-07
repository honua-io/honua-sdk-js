import { readFileSync } from "node:fs";
import { create, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it, vi } from "vitest";
import { HonuaClient } from "../src/core/client.js";
import { HonuaGrpcError } from "../src/core/errors.js";
import {
  HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE,
  HONUA_TELEMETRY_FAILURE_CODE_ATTRIBUTE,
  HONUA_TELEMETRY_FAILURE_KIND_ATTRIBUTE,
  HONUA_TELEMETRY_FAILURE_RETRYABLE_ATTRIBUTE,
  HONUA_TELEMETRY_METER_NAME,
  HONUA_TELEMETRY_OPERATION_ATTRIBUTE,
  HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE,
  HONUA_TELEMETRY_REQUEST_DURATION_METRIC,
  HONUA_TELEMETRY_REQUEST_ERRORS_METRIC,
  HONUA_TELEMETRY_REQUEST_ID_ATTRIBUTE,
  HONUA_TELEMETRY_REQUEST_RETRIES_METRIC,
  HONUA_TELEMETRY_RETRY_COUNT_ATTRIBUTE,
  HONUA_TELEMETRY_RPC_GRPC_STATUS_CODE_ATTRIBUTE,
  HONUA_TELEMETRY_RPC_METHOD_ATTRIBUTE,
  HONUA_TELEMETRY_RPC_SERVICE_ATTRIBUTE,
  HONUA_TELEMETRY_RPC_SYSTEM_ATTRIBUTE,
  HONUA_TELEMETRY_SOURCE_NAME,
  HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE,
  type OpenTelemetryApiLike,
  type OtelCounter,
  type OtelHistogram,
  type OtelMeter,
  type OtelSpan,
  type OtelSpanContext,
  type OtelTracer,
  type TelemetryAttributes,
  createHonuaGrpcTelemetryInterceptor,
  tryLoadOpenTelemetryApi,
} from "../src/core/telemetry.js";
import { FeaturePageSchema, QueryFeaturesResponseSchema } from "../src/gen/geospatial/v1/feature_service_pb.js";
import { HonuaClient as BrowserGrpcWebHonuaClient } from "../src/grpc-web.js";
import { wireResponse } from "./helpers/grpc-wire.js";

interface RecordedSpan {
  name: string;
  kind?: number;
  attributes: Record<string, unknown>;
  status?: { code: number; message?: string };
  exceptions: unknown[];
  ended: boolean;
}

function grpcFrame(bytes: Uint8Array, flags = 0): Uint8Array {
  const framed = new Uint8Array(bytes.length + 5);
  framed[0] = flags;
  new DataView(framed.buffer).setUint32(1, bytes.length);
  framed.set(bytes, 5);
  return framed;
}

function concatBytes(chunks: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }
  return combined;
}

function grpcTrailerErrorResponse(
  code: number,
  message: string,
  extraTrailers: Readonly<Record<string, string>> = {},
): Response {
  const lines = [
    `grpc-status: ${code}`,
    `grpc-message: ${encodeURIComponent(message)}`,
    ...Object.entries(extraTrailers).map(([k, v]) => `${k}: ${v}`),
  ];
  const trailerFrame = grpcFrame(new TextEncoder().encode(`${lines.join("\r\n")}\r\n`), 128);
  return new Response(concatBytes([trailerFrame]), {
    status: 200,
    headers: { "content-type": "application/grpc-web+proto" },
  });
}

function grpcStreamWireResponse(pages: readonly Uint8Array[], trailerLines: readonly string[]): Response {
  const frames = pages.map((page) => grpcFrame(page, 0));
  frames.push(grpcFrame(new TextEncoder().encode(`${trailerLines.join("\r\n")}\r\n`), 128));
  return new Response(concatBytes(frames), {
    status: 200,
    headers: { "content-type": "application/grpc-web+proto" },
  });
}

function emptyQueryResponse(): Response {
  return wireResponse(
    toBinary(
      QueryFeaturesResponseSchema,
      create(QueryFeaturesResponseSchema, { objectIdFieldName: "OBJECTID", features: [] }),
    ),
  );
}

function createSpanForRecord(record: RecordedSpan, spanContext: OtelSpanContext): OtelSpan {
  return {
    setAttribute(key, value) {
      record.attributes[key] = value;
    },
    setStatus(status) {
      record.status = status;
    },
    recordException(exception) {
      record.exceptions.push(exception);
    },
    spanContext: () => spanContext,
    end() {
      record.ended = true;
    },
  };
}

function createMockOtel(options: { readonly traceState?: string } = {}) {
  const spans: RecordedSpan[] = [];
  const durationRecords: Array<{ value: number; attributes?: TelemetryAttributes }> = [];
  const errorCounts: Array<{ value: number; attributes?: TelemetryAttributes }> = [];
  const retryCounts: Array<{ value: number; attributes?: TelemetryAttributes }> = [];
  const createdInstruments: string[] = [];

  const spanContext: OtelSpanContext = {
    traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
    spanId: "00f067aa0ba902b7",
    traceFlags: 1,
    ...(options.traceState ? { traceState: options.traceState } : {}),
  };

  const tracer: OtelTracer = {
    startSpan(name, spanOptions) {
      const record: RecordedSpan = {
        name,
        kind: spanOptions?.kind,
        attributes: { ...(spanOptions?.attributes ?? {}) },
        exceptions: [],
        ended: false,
      };
      spans.push(record);
      return createSpanForRecord(record, spanContext);
    },
  };
  const histogram: OtelHistogram = {
    record: (value, attributes) => durationRecords.push({ value, attributes }),
  };
  const errorCounter: OtelCounter = {
    add: (value, attributes) => errorCounts.push({ value, attributes }),
  };
  const retryCounter: OtelCounter = {
    add: (value, attributes) => retryCounts.push({ value, attributes }),
  };
  const meter: OtelMeter = {
    createHistogram(name) {
      createdInstruments.push(name);
      return histogram;
    },
    createCounter(name) {
      createdInstruments.push(name);
      return name === HONUA_TELEMETRY_REQUEST_RETRIES_METRIC ? retryCounter : errorCounter;
    },
  };
  return { tracer, meter, spans, durationRecords, errorCounts, retryCounts, createdInstruments };
}

describe("HonuaClient gRPC OpenTelemetry instrumentation", () => {
  it("emits spans, W3C traceparent/tracestate metadata, and duration metrics on unary gRPC calls", async () => {
    const mock = createMockOtel({ traceState: "honua=tenant-a" });
    let capturedTraceparent: string | null = null;
    let capturedTracestate: string | null = null;

    const fetchFn: typeof fetch = vi.fn(async (_input, init) => {
      const headers = new Headers(init?.headers);
      capturedTraceparent = headers.get("traceparent");
      capturedTracestate = headers.get("tracestate");
      return emptyQueryResponse();
    });

    const client = new HonuaClient({
      baseUrl: "https://api.honua.test",
      transport: "grpc-web",
      fetchFn,
      retry: false,
      telemetry: { tracer: mock.tracer, meter: mock.meter },
    });

    await client.queryFeatures({ serviceId: "parcels", layerId: 0, where: "1=1" });

    expect(mock.createdInstruments).toEqual([
      HONUA_TELEMETRY_REQUEST_DURATION_METRIC,
      HONUA_TELEMETRY_REQUEST_ERRORS_METRIC,
      HONUA_TELEMETRY_REQUEST_RETRIES_METRIC,
    ]);
    expect(capturedTraceparent).toBe("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
    expect(capturedTracestate).toBe("honua=tenant-a");

    expect(mock.spans).toHaveLength(1);
    expect(mock.spans[0]).toMatchObject({
      name: "honua.grpc.QueryFeatures",
      kind: 2,
      status: { code: 1 },
      ended: true,
    });
    expect(mock.spans[0]?.attributes).toMatchObject({
      [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: "grpc",
      [HONUA_TELEMETRY_OPERATION_ATTRIBUTE]: "QueryFeatures",
      [HONUA_TELEMETRY_RPC_SYSTEM_ATTRIBUTE]: "grpc",
      [HONUA_TELEMETRY_RPC_SERVICE_ATTRIBUTE]: "geospatial.v1.FeatureService",
      [HONUA_TELEMETRY_RPC_METHOD_ATTRIBUTE]: "QueryFeatures",
      [HONUA_TELEMETRY_RPC_GRPC_STATUS_CODE_ATTRIBUTE]: 0,
      [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: "0",
      [HONUA_TELEMETRY_RETRY_COUNT_ATTRIBUTE]: 0,
    });
    expect(mock.durationRecords).toHaveLength(1);
    expect(mock.durationRecords[0]?.value).toBeGreaterThanOrEqual(0);
    expect(mock.durationRecords[0]?.attributes).toEqual({
      [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: "grpc",
      [HONUA_TELEMETRY_OPERATION_ATTRIBUTE]: "QueryFeatures",
      [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: "0",
    });
    expect(mock.errorCounts).toHaveLength(0);
    expect(mock.retryCounts).toHaveLength(0);
  });

  it("tracks gRPC retry attempts and emits retry counter metrics before eventual success", async () => {
    const mock = createMockOtel();
    const seenTraceparents: Array<string | null> = [];
    let attempt = 0;

    const fetchFn: typeof fetch = vi.fn(async (_input, init) => {
      seenTraceparents.push(new Headers(init?.headers).get("traceparent"));
      attempt += 1;
      if (attempt < 3) {
        return grpcTrailerErrorResponse(14, "temporarily unavailable");
      }
      return emptyQueryResponse();
    });

    const client = new HonuaClient({
      baseUrl: "https://api.honua.test",
      transport: "grpc-web",
      fetchFn,
      retry: { maxRetries: 3, baseDelayMs: 1, maxDelayMs: 2 },
      telemetry: { tracer: mock.tracer, meter: mock.meter },
    });

    await client.queryFeatures({ serviceId: "parcels", layerId: 0 });

    expect(attempt).toBe(3);
    expect(seenTraceparents).toEqual([
      "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
      "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
      "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
    ]);
    expect(mock.spans).toHaveLength(1);
    expect(mock.spans[0]?.status).toEqual({ code: 1 });
    expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_RETRY_COUNT_ATTRIBUTE]).toBe(2);
    expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_RPC_GRPC_STATUS_CODE_ATTRIBUTE]).toBe(0);
    expect(mock.spans[0]?.ended).toBe(true);

    expect(mock.retryCounts).toHaveLength(2);
    expect(mock.retryCounts[0]?.attributes).toEqual({
      [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: "grpc",
      [HONUA_TELEMETRY_OPERATION_ATTRIBUTE]: "QueryFeatures",
      [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: "14",
      [HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]: "core.grpc.transient",
    });
    expect(mock.errorCounts).toHaveLength(0);
    expect(mock.durationRecords).toHaveLength(1);
  });

  it("records gRPC status codes and Honua failure-receipt attributes on terminal rejections", async () => {
    const mock = createMockOtel();
    const fetchFn: typeof fetch = vi.fn(async () =>
      grpcTrailerErrorResponse(7, "layer forbidden", {
        "honua-error-kind": "authorization",
        "honua-error-code": "layer_forbidden",
        "honua-retryable": "false",
        "honua-correlation-id": "corr-grpc-403",
      }),
    );

    const client = new HonuaClient({
      baseUrl: "https://api.honua.test",
      transport: "grpc-web",
      fetchFn,
      retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 2 },
      telemetry: { tracer: mock.tracer, meter: mock.meter },
    });

    await expect(client.queryFeatures({ serviceId: "parcels", layerId: 0 })).rejects.toBeInstanceOf(HonuaGrpcError);

    expect(mock.spans).toHaveLength(1);
    expect(mock.spans[0]?.status?.code).toBe(2);
    expect(mock.spans[0]?.exceptions).toHaveLength(1);
    expect(mock.spans[0]?.ended).toBe(true);
    expect(mock.spans[0]?.attributes).toMatchObject({
      [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: "grpc",
      [HONUA_TELEMETRY_OPERATION_ATTRIBUTE]: "QueryFeatures",
      [HONUA_TELEMETRY_RPC_GRPC_STATUS_CODE_ATTRIBUTE]: 7,
      [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: "7",
      [HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]: "core.grpc.rejected",
      [HONUA_TELEMETRY_RETRY_COUNT_ATTRIBUTE]: 0,
      [HONUA_TELEMETRY_FAILURE_KIND_ATTRIBUTE]: "authorization",
      [HONUA_TELEMETRY_FAILURE_CODE_ATTRIBUTE]: "layer_forbidden",
      [HONUA_TELEMETRY_FAILURE_RETRYABLE_ATTRIBUTE]: false,
      [HONUA_TELEMETRY_REQUEST_ID_ATTRIBUTE]: "corr-grpc-403",
    });
    expect(mock.retryCounts).toHaveLength(0);
    expect(mock.errorCounts).toHaveLength(1);
    expect(mock.errorCounts[0]?.attributes).toEqual({
      [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: "grpc",
      [HONUA_TELEMETRY_OPERATION_ATTRIBUTE]: "QueryFeatures",
      [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: "7",
      [HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]: "core.grpc.rejected",
    });
    expect(mock.durationRecords).toHaveLength(1);
  });

  it("records both retry metrics and terminal failure-receipt attributes when retries are exhausted", async () => {
    const mock = createMockOtel();
    const fetchFn: typeof fetch = vi.fn(async () =>
      grpcTrailerErrorResponse(8, "quota exceeded", {
        "honua-error-kind": "throttled",
        "honua-error-code": "quota_exceeded",
        "honua-retryable": "true",
        "x-request-id": "req-grpc-429",
      }),
    );

    const client = new HonuaClient({
      baseUrl: "https://api.honua.test",
      transport: "grpc-web",
      fetchFn,
      retry: { maxRetries: 1, baseDelayMs: 1, maxDelayMs: 2 },
      telemetry: { tracer: mock.tracer, meter: mock.meter },
    });

    await expect(client.queryFeatures({ serviceId: "parcels", layerId: 0 })).rejects.toBeInstanceOf(HonuaGrpcError);

    expect(mock.spans[0]?.attributes).toMatchObject({
      [HONUA_TELEMETRY_RPC_GRPC_STATUS_CODE_ATTRIBUTE]: 8,
      [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: "8",
      [HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]: "core.grpc.transient",
      [HONUA_TELEMETRY_RETRY_COUNT_ATTRIBUTE]: 1,
      [HONUA_TELEMETRY_FAILURE_KIND_ATTRIBUTE]: "throttled",
      [HONUA_TELEMETRY_FAILURE_CODE_ATTRIBUTE]: "quota_exceeded",
      [HONUA_TELEMETRY_FAILURE_RETRYABLE_ATTRIBUTE]: true,
      [HONUA_TELEMETRY_REQUEST_ID_ATTRIBUTE]: "req-grpc-429",
    });
    expect(mock.retryCounts).toHaveLength(1);
    expect(mock.errorCounts).toHaveLength(1);
    expect(mock.durationRecords).toHaveLength(1);
  });

  it("instruments server-streaming gRPC calls through completion, mid-stream failure, and early break", async () => {
    const mock = createMockOtel();
    const page1 = toBinary(
      FeaturePageSchema,
      create(FeaturePageSchema, {
        objectIdFieldName: "OBJECTID",
        features: [{ id: 1n }],
        isLastPage: false,
      }),
    );
    const page2 = toBinary(FeaturePageSchema, create(FeaturePageSchema, { features: [{ id: 2n }], isLastPage: true }));

    let callIndex = 0;
    const fetchFn: typeof fetch = vi.fn(async () => {
      callIndex += 1;
      if (callIndex === 1) return grpcStreamWireResponse([page1, page2], ["grpc-status: 0"]);
      if (callIndex === 2) {
        return grpcStreamWireResponse(
          [page1],
          ["grpc-status: 13", "grpc-message: stream%20broken", "honua-correlation-id: corr-stream-500"],
        );
      }
      return grpcStreamWireResponse([page1, page2], ["grpc-status: 0"]);
    });

    const client = new HonuaClient({
      baseUrl: "https://api.honua.test",
      transport: "grpc-web",
      fetchFn,
      retry: false,
      telemetry: { tracer: mock.tracer, meter: mock.meter },
    });

    const pages: unknown[][] = [];
    for await (const batch of client.queryFeaturesStream({ serviceId: "parcels", layerId: 0 })) {
      pages.push(batch);
    }
    expect(pages).toHaveLength(2);
    expect(mock.spans[0]).toMatchObject({
      name: "honua.grpc.QueryFeaturesStream",
      status: { code: 1 },
      ended: true,
    });
    expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_RPC_GRPC_STATUS_CODE_ATTRIBUTE]).toBe(0);

    const drainFailure = async () => {
      for await (const _batch of client.queryFeaturesStream({ serviceId: "parcels", layerId: 0 })) {
        // Consume until stream error trailer.
      }
    };
    await expect(drainFailure()).rejects.toBeInstanceOf(HonuaGrpcError);
    expect(mock.spans[1]?.status?.code).toBe(2);
    expect(mock.spans[1]?.ended).toBe(true);
    expect(mock.spans[1]?.attributes).toMatchObject({
      [HONUA_TELEMETRY_RPC_GRPC_STATUS_CODE_ATTRIBUTE]: 13,
      [HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]: "core.grpc.rejected",
      [HONUA_TELEMETRY_REQUEST_ID_ATTRIBUTE]: "corr-stream-500",
    });
    expect(mock.errorCounts).toHaveLength(1);

    for await (const _batch of client.queryFeaturesStream({ serviceId: "parcels", layerId: 0 })) {
      break;
    }
    expect(mock.spans[2]?.ended).toBe(true);
    expect(mock.spans[2]?.status).toEqual({ code: 1 });
  });

  it("uses openTelemetryApi propagator, preserves caller metadata, and supports grpc-web entrypoint", async () => {
    const mock = createMockOtel();
    const openTelemetryApi: OpenTelemetryApiLike = {
      trace: {
        getTracer: (name) => {
          expect(name).toBe(HONUA_TELEMETRY_SOURCE_NAME);
          return mock.tracer;
        },
        setSpan: (_ctx, span) => ({ span }),
      },
      metrics: {
        getMeter: (name) => {
          expect(name).toBe(HONUA_TELEMETRY_METER_NAME);
          return mock.meter;
        },
      },
      context: { active: () => ({ active: true }) },
      propagation: {
        inject(_ctx, carrier, setter) {
          setter?.set(carrier, "traceparent", "00-11111111111111111111111111111111-2222222222222222-01");
          setter?.set(carrier, "tracestate", "vendor=custom");
        },
      },
    };

    let seenTraceparent: string | null = null;
    let seenTracestate: string | null = null;
    const browserClient = new BrowserGrpcWebHonuaClient({
      baseUrl: "https://api.honua.test",
      fetchFn: async (_input, init) => {
        const headers = new Headers(init?.headers);
        seenTraceparent = headers.get("traceparent");
        seenTracestate = headers.get("tracestate");
        return emptyQueryResponse();
      },
      retry: false,
      telemetry: { openTelemetryApi },
    });

    await browserClient.queryFeatures({ serviceId: "parcels", layerId: 0 });
    expect(seenTraceparent).toBe("00-11111111111111111111111111111111-2222222222222222-01");
    expect(seenTracestate).toBe("vendor=custom");

    const standalone = createHonuaGrpcTelemetryInterceptor({ tracer: mock.tracer, meter: mock.meter });
    const req = {
      service: { typeName: "geospatial.v1.FeatureService" },
      method: { name: "DescribeLayer" },
      stream: false,
      header: new Headers({
        traceparent: "00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01",
        tracestate: "caller=1",
      }),
    };
    await standalone(async () => ({ ok: true }))(req);
    expect(req.header.get("traceparent")).toBe("00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01");
    expect(req.header.get("tracestate")).toBe("caller=1");

    const noPropagate = createHonuaGrpcTelemetryInterceptor({
      tracer: mock.tracer,
      propagateTraceContext: false,
    });
    const unpropagatedReq = {
      method: { name: "DescribeService" },
      stream: false,
      header: new Headers(),
    };
    await noPropagate(async () => ({ ok: true }))(unpropagatedReq);
    expect(unpropagatedReq.header.has("traceparent")).toBe(false);
    expect(unpropagatedReq.header.has("tracestate")).toBe(false);
  });

  it("stays strictly zero-overhead no-op when OpenTelemetry is absent or disabled", async () => {
    const loaded = await tryLoadOpenTelemetryApi();
    expect(loaded).toBeUndefined();

    const seenHeaders: Headers[] = [];
    const client = new HonuaClient({
      baseUrl: "https://api.honua.test",
      transport: "grpc-web",
      retry: false,
      fetchFn: async (_input, init) => {
        seenHeaders.push(new Headers(init?.headers));
        return emptyQueryResponse();
      },
    });

    const transportOptions = (
      client as unknown as { connectTransportOptions(): { interceptors: unknown[] } }
    ).connectTransportOptions();
    expect(transportOptions.interceptors).toHaveLength(1);

    await client.queryFeatures({ serviceId: "parcels", layerId: 0 });
    expect(seenHeaders[0]?.has("traceparent")).toBe(false);
    expect(seenHeaders[0]?.has("tracestate")).toBe(false);

    const noopInterceptor = createHonuaGrpcTelemetryInterceptor({});
    const req = { method: { name: "QueryFeatures" }, stream: false, header: new Headers() };
    await expect(noopInterceptor(async () => ({ ok: true }))(req)).resolves.toEqual({ ok: true });
    expect(req.header.has("traceparent")).toBe(false);

    const auditedFiles = [
      "../src/core/telemetry.ts",
      "../src/core/telemetry-types.ts",
      "../src/core/telemetry-grpc.ts",
      "../src/core/client-grpc.ts",
      "../src/grpc-web.ts",
    ];
    for (const relativePath of auditedFiles) {
      const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
      expect(source).not.toMatch(/^\s*import\s+.*["']@opentelemetry\/api["']/m);
    }
  });
});
