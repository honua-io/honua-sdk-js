import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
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
  createHonuaGrpcTelemetryInterceptor,
  tryLoadOpenTelemetryApi,
} from "../src/core/telemetry.js";
import { HonuaClient as BrowserGrpcWebHonuaClient } from "../src/grpc-web.js";
import {
  createMockOtel,
  emptyGrpcQueryResponse,
  finalFeaturePageBytes,
  firstFeaturePageBytes,
  grpcStreamWireResponse,
  grpcTrailerErrorResponse,
} from "./helpers/otel-mock.js";

const DEFAULT_TRACEPARENT = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";

function createGrpcClient(
  fetchFn: typeof fetch,
  overrides: Partial<ConstructorParameters<typeof HonuaClient>[0]> = {},
): HonuaClient {
  return new HonuaClient({
    baseUrl: "https://api.honua.test",
    transport: "grpc-web",
    fetchFn,
    retry: false,
    ...overrides,
  });
}

test("gRPC unary calls emit spans, W3C traceparent/tracestate metadata, and duration metrics", async () => {
  const mock = createMockOtel({ traceState: "honua=tenant-a" });
  const captured: { traceparent: string | null; tracestate: string | null } = { traceparent: null, tracestate: null };
  const client = createGrpcClient(
    vi.fn(async (_input, init) => {
      const headers = new Headers(init?.headers);
      captured.traceparent = headers.get("traceparent");
      captured.tracestate = headers.get("tracestate");
      return emptyGrpcQueryResponse();
    }),
    { telemetry: { tracer: mock.tracer, meter: mock.meter } },
  );

  await client.queryFeatures({ serviceId: "parcels", layerId: 0, where: "1=1" });

  expect(mock.createdInstruments).toEqual([
    HONUA_TELEMETRY_REQUEST_DURATION_METRIC,
    HONUA_TELEMETRY_REQUEST_ERRORS_METRIC,
    HONUA_TELEMETRY_REQUEST_RETRIES_METRIC,
  ]);
  expect(captured).toEqual({ traceparent: DEFAULT_TRACEPARENT, tracestate: "honua=tenant-a" });
  expect(mock.spans[0]).toMatchObject({ name: "honua.grpc.QueryFeatures", kind: 2, status: { code: 1 }, ended: true });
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
  expect(mock.durationRecords[0]?.attributes).toEqual({
    [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: "grpc",
    [HONUA_TELEMETRY_OPERATION_ATTRIBUTE]: "QueryFeatures",
    [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: "0",
  });
  expect(mock.errorCounts).toHaveLength(0);
  expect(mock.retryCounts).toHaveLength(0);
});

test("gRPC retries emit retry counter metrics and track retry attempt count before success", async () => {
  const mock = createMockOtel();
  const seenTraceparents: Array<string | null> = [];
  let attempt = 0;
  const client = createGrpcClient(
    vi.fn(async (_input, init) => {
      seenTraceparents.push(new Headers(init?.headers).get("traceparent"));
      attempt += 1;
      return attempt < 3 ? grpcTrailerErrorResponse(14, "temporarily unavailable") : emptyGrpcQueryResponse();
    }),
    { retry: { maxRetries: 3, baseDelayMs: 1, maxDelayMs: 2 }, telemetry: { tracer: mock.tracer, meter: mock.meter } },
  );

  await client.queryFeatures({ serviceId: "parcels", layerId: 0 });

  expect(seenTraceparents).toEqual([DEFAULT_TRACEPARENT, DEFAULT_TRACEPARENT, DEFAULT_TRACEPARENT]);
  expect(mock.spans).toHaveLength(1);
  expect(mock.spans[0]?.status).toEqual({ code: 1 });
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_RETRY_COUNT_ATTRIBUTE]).toBe(2);
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_RPC_GRPC_STATUS_CODE_ATTRIBUTE]).toBe(0);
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

test("gRPC terminal rejections record gRPC status codes and Honua failure-receipt attributes", async () => {
  const mock = createMockOtel();
  const client = createGrpcClient(
    vi.fn(async () =>
      grpcTrailerErrorResponse(7, "layer forbidden", {
        "honua-error-kind": "authorization",
        "honua-error-code": "layer_forbidden",
        "honua-retryable": "false",
        "honua-correlation-id": "corr-grpc-403",
      }),
    ),
    { retry: { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 2 }, telemetry: { tracer: mock.tracer, meter: mock.meter } },
  );

  await expect(client.queryFeatures({ serviceId: "parcels", layerId: 0 })).rejects.toBeInstanceOf(HonuaGrpcError);

  expect(mock.spans[0]?.status?.code).toBe(2);
  expect(mock.spans[0]?.exceptions).toHaveLength(1);
  expect(mock.spans[0]?.ended).toBe(true);
  expect(mock.spans[0]?.attributes).toMatchObject({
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
  expect(mock.errorCounts[0]?.attributes).toEqual({
    [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: "grpc",
    [HONUA_TELEMETRY_OPERATION_ATTRIBUTE]: "QueryFeatures",
    [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: "7",
    [HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]: "core.grpc.rejected",
  });
});

test("gRPC exhausted retries emit retry metrics, error counter, and failure-receipt attributes", async () => {
  const mock = createMockOtel();
  const client = createGrpcClient(
    vi.fn(async () =>
      grpcTrailerErrorResponse(8, "quota exceeded", {
        "honua-error-kind": "throttled",
        "honua-error-code": "quota_exceeded",
        "honua-retryable": "true",
        "x-request-id": "req-grpc-429",
      }),
    ),
    { retry: { maxRetries: 1, baseDelayMs: 1, maxDelayMs: 2 }, telemetry: { tracer: mock.tracer, meter: mock.meter } },
  );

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

test("gRPC server-streaming calls complete and close spans on success and early break", async () => {
  const mock = createMockOtel();
  const page1 = firstFeaturePageBytes(1n, "OBJECTID");
  const page2 = finalFeaturePageBytes(2n);
  const client = createGrpcClient(
    vi.fn(async () => grpcStreamWireResponse([page1, page2], ["grpc-status: 0"])),
    { telemetry: { tracer: mock.tracer, meter: mock.meter } },
  );

  const batches: unknown[][] = [];
  for await (const batch of client.queryFeaturesStream({ serviceId: "parcels", layerId: 0 })) {
    batches.push(batch);
  }
  expect(batches).toHaveLength(2);
  expect(mock.spans[0]).toMatchObject({ name: "honua.grpc.QueryFeaturesStream", status: { code: 1 }, ended: true });
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_RPC_GRPC_STATUS_CODE_ATTRIBUTE]).toBe(0);

  for await (const _batch of client.queryFeaturesStream({ serviceId: "parcels", layerId: 0 })) {
    break;
  }
  expect(mock.spans[1]).toMatchObject({ status: { code: 1 }, ended: true });
});

test("gRPC server-streaming mid-stream errors record status, receipt, and error counter", async () => {
  const mock = createMockOtel();
  const page1 = firstFeaturePageBytes(1n, "OBJECTID");
  const client = createGrpcClient(
    vi.fn(async () =>
      grpcStreamWireResponse(
        [page1],
        ["grpc-status: 13", "grpc-message: stream%20broken", "honua-correlation-id: corr-stream-500"],
      ),
    ),
    { telemetry: { tracer: mock.tracer, meter: mock.meter } },
  );

  const consume = async () => {
    for await (const _batch of client.queryFeaturesStream({ serviceId: "parcels", layerId: 0 })) {
      // Drain until trailer error.
    }
  };
  await expect(consume()).rejects.toBeInstanceOf(HonuaGrpcError);

  expect(mock.spans[0]?.status?.code).toBe(2);
  expect(mock.spans[0]?.ended).toBe(true);
  expect(mock.spans[0]?.attributes).toMatchObject({
    [HONUA_TELEMETRY_RPC_GRPC_STATUS_CODE_ATTRIBUTE]: 13,
    [HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]: "core.grpc.rejected",
    [HONUA_TELEMETRY_REQUEST_ID_ATTRIBUTE]: "corr-stream-500",
  });
  expect(mock.errorCounts).toHaveLength(1);
});

function createPropagatingOtelApi(mock: ReturnType<typeof createMockOtel>): OpenTelemetryApiLike {
  return {
    trace: {
      getTracer(name) {
        expect(name).toBe(HONUA_TELEMETRY_SOURCE_NAME);
        return mock.tracer;
      },
      setSpan: (_ctx, span) => ({ span }),
    },
    metrics: {
      getMeter(name) {
        expect(name).toBe(HONUA_TELEMETRY_METER_NAME);
        return mock.meter;
      },
    },
    context: { active: () => ({ active: true }) },
    propagation: {
      inject(_ctx, carrier, setter) {
        if (!setter) return;
        Reflect.apply(setter.set, setter, [
          carrier,
          "traceparent",
          "00-11111111111111111111111111111111-2222222222222222-01",
        ]);
        Reflect.apply(setter.set, setter, [carrier, "tracestate", "vendor=custom"]);
      },
    },
  };
}

test("openTelemetryApi propagator works with @honua/sdk-js/grpc-web client", async () => {
  const mock = createMockOtel();
  const seen = { traceparent: null as string | null, tracestate: null as string | null };
  const browserClient = new BrowserGrpcWebHonuaClient({
    baseUrl: "https://api.honua.test",
    fetchFn: async (_input, init) => {
      const headers = new Headers(init?.headers);
      seen.traceparent = headers.get("traceparent");
      seen.tracestate = headers.get("tracestate");
      return emptyGrpcQueryResponse();
    },
    retry: false,
    telemetry: { openTelemetryApi: createPropagatingOtelApi(mock) },
  });

  await browserClient.queryFeatures({ serviceId: "parcels", layerId: 0 });
  expect(seen).toEqual({
    traceparent: "00-11111111111111111111111111111111-2222222222222222-01",
    tracestate: "vendor=custom",
  });
});

test("standalone gRPC telemetry interceptor preserves caller metadata and honors propagateTraceContext: false", async () => {
  const mock = createMockOtel();
  const standalone = createHonuaGrpcTelemetryInterceptor({ tracer: mock.tracer, meter: mock.meter });
  const callerReq = {
    service: { typeName: "geospatial.v1.FeatureService" },
    method: { name: "DescribeLayer" },
    stream: false,
    header: new Headers({
      traceparent: "00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01",
      tracestate: "caller=1",
    }),
  };
  await standalone(async () => ({ ok: true }))(callerReq);
  expect(callerReq.header.get("traceparent")).toBe("00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01");
  expect(callerReq.header.get("tracestate")).toBe("caller=1");

  const noPropagate = createHonuaGrpcTelemetryInterceptor({ tracer: mock.tracer, propagateTraceContext: false });
  const unpropagatedReq = { method: { name: "DescribeService" }, stream: false, header: new Headers() };
  await noPropagate(async () => ({ ok: true }))(unpropagatedReq);
  expect(unpropagatedReq.header.has("traceparent")).toBe(false);
  expect(unpropagatedReq.header.has("tracestate")).toBe(false);
});

test("gRPC telemetry stays strictly zero-overhead no-op when OpenTelemetry is absent or disabled", async () => {
  expect(await tryLoadOpenTelemetryApi()).toBeUndefined();
  const seenHeaders: Headers[] = [];
  const client = createGrpcClient(async (_input, init) => {
    seenHeaders.push(new Headers(init?.headers));
    return emptyGrpcQueryResponse();
  });

  const opts = (
    client as unknown as { connectTransportOptions(): { interceptors: unknown[] } }
  ).connectTransportOptions();
  expect(opts.interceptors).toHaveLength(1);

  await client.queryFeatures({ serviceId: "parcels", layerId: 0 });
  expect(seenHeaders[0]?.has("traceparent")).toBe(false);
  expect(seenHeaders[0]?.has("tracestate")).toBe(false);

  const noop = createHonuaGrpcTelemetryInterceptor({});
  const req = { method: { name: "QueryFeatures" }, stream: false, header: new Headers() };
  await expect(noop(async () => ({ ok: true }))(req)).resolves.toEqual({ ok: true });

  const audited = [
    "../src/core/telemetry.ts",
    "../src/core/telemetry-types.ts",
    "../src/core/telemetry-grpc.ts",
    "../src/core/client-grpc.ts",
    "../src/grpc-web.ts",
  ];
  for (const relativePath of audited) {
    const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
    expect(source).not.toMatch(/^\s*import\s+.*["']@opentelemetry\/api["']/m);
  }
});
