import { expect, test, vi } from "vitest";
import { HonuaClient } from "../src/core/client.js";
import { serializeHonuaError } from "../src/core/error-envelope.js";
import { HonuaHttpError, HonuaRateLimitError, isHonuaError } from "../src/core/errors.js";
import { toGeoServicesError, toHttpError } from "../src/core/request-pipeline.js";
import {
  HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE,
  HONUA_TELEMETRY_FAILURE_CODE_ATTRIBUTE,
  HONUA_TELEMETRY_FAILURE_KIND_ATTRIBUTE,
  HONUA_TELEMETRY_FAILURE_RETRYABLE_ATTRIBUTE,
  HONUA_TELEMETRY_METER_NAME,
  HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE,
  HONUA_TELEMETRY_REQUEST_DURATION_METRIC,
  HONUA_TELEMETRY_REQUEST_ERRORS_METRIC,
  HONUA_TELEMETRY_REQUEST_ID_ATTRIBUTE,
  HONUA_TELEMETRY_REQUEST_RETRIES_METRIC,
  HONUA_TELEMETRY_RETRY_COUNT_ATTRIBUTE,
  HONUA_TELEMETRY_SOURCE_NAME,
  HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE,
  type OtelCounter,
  type OtelHistogram,
  type OtelMeter,
  type OtelSpan,
  type OtelTracer,
  type TelemetryAttributes,
  createHonuaTelemetryInterceptor,
  createHonuaTelemetryRecorder,
  formatW3cTraceparent,
  inferTelemetryProtocol,
  parseW3cTraceparent,
} from "../src/core/telemetry.js";

interface RecordedSpan {
  name: string;
  attributes: Record<string, unknown>;
  status?: { code: number; message?: string };
  exceptions: unknown[];
  ended: boolean;
}

function createSpanForRecord(record: RecordedSpan): OtelSpan {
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
    spanContext() {
      return { traceId: "4bf92f3577b34da6a3ce929d0e0e4736", spanId: "00f067aa0ba902b7", traceFlags: 1 };
    },
    end() {
      record.ended = true;
    },
  };
}

function createMockOtel() {
  const spans: RecordedSpan[] = [];
  const durationRecords: Array<{ value: number; attributes?: TelemetryAttributes }> = [];
  const errorCounts: Array<{ value: number; attributes?: TelemetryAttributes }> = [];
  const retryCounts: Array<{ value: number; attributes?: TelemetryAttributes }> = [];
  const createdInstruments: string[] = [];

  const tracer: OtelTracer = {
    startSpan(name, options) {
      const record: RecordedSpan = {
        name,
        attributes: { ...(options?.attributes ?? {}) },
        exceptions: [],
        ended: false,
      };
      spans.push(record);
      return createSpanForRecord(record);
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

function honuaNamedOpenTelemetryApi(mock: ReturnType<typeof createMockOtel>) {
  return {
    trace: {
      getTracer: (name: string) => {
        expect(name).toBe(HONUA_TELEMETRY_SOURCE_NAME);
        return mock.tracer;
      },
    },
    metrics: {
      getMeter: (name: string) => {
        expect(name).toBe(HONUA_TELEMETRY_METER_NAME);
        return mock.meter;
      },
    },
  };
}

test("HonuaRateLimitError subclasses HonuaHttpError and parses Retry-After header", () => {
  const headers = new Headers({ "Retry-After": "12", "x-request-id": "req-429" });
  const error = toHttpError(429, { message: "Too many requests" }, headers);

  expect(error).toBeInstanceOf(HonuaRateLimitError);
  expect(error).toBeInstanceOf(HonuaHttpError);
  expect(isHonuaError(error)).toBe(true);
  expect(error.statusCode).toBe(429);
  expect(error.name).toBe("HonuaRateLimitError");
  expect(error.receipt?.kind).toBe("throttled");
  expect(error.receipt?.retryable).toBe(true);
  if (error instanceof HonuaRateLimitError) {
    expect(error.retryAfterMs).toBe(12_000);
    expect(error.retryAfterSeconds).toBe(12);
  }
  const serialized = serializeHonuaError(error);
  expect(serialized.name).toBe("HonuaRateLimitError");
  expect(serialized.code).toBe("core.http.transient");
});

test("HonuaRateLimitError extracts retryAfterSeconds from body, options, and GeoServices 429 envelopes", () => {
  const fromBody = toHttpError(429, { error: { code: 429, message: "Rate limited", retryAfterSeconds: 5 } });
  expect(fromBody).toBeInstanceOf(HonuaRateLimitError);
  if (fromBody instanceof HonuaRateLimitError) {
    expect(fromBody.retryAfterSeconds).toBe(5);
    expect(fromBody.retryAfterMs).toBe(5_000);
  }

  const explicit = new HonuaRateLimitError("Slow down", undefined, { retryAfterMs: 2_500 });
  expect(explicit.retryAfterMs).toBe(2_500);
  expect(explicit.retryAfterSeconds).toBe(2.5);

  const geoErr = toGeoServicesError(
    200,
    { error: { code: 429, message: "Quota" } },
    new Headers({ "Retry-After": "3" }),
  );
  expect(geoErr).toBeInstanceOf(HonuaRateLimitError);
  expect(geoErr).toBeInstanceOf(HonuaHttpError);
  if (geoErr instanceof HonuaRateLimitError) {
    expect(geoErr.retryAfterSeconds).toBe(3);
  }
});

test("HonuaClient throws HonuaRateLimitError when retries are exhausted on 429", async () => {
  const fetchFn = vi.fn(async () => {
    return new Response(JSON.stringify({ message: "Rate limit exceeded" }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": "4" },
    });
  });
  const client = new HonuaClient({ baseUrl: "https://api.honua.test", fetchFn, retry: false });

  await expect(client.listServices()).rejects.toBeInstanceOf(HonuaRateLimitError);
  try {
    await client.listServices();
  } catch (error) {
    expect(error).toBeInstanceOf(HonuaHttpError);
    expect((error as HonuaRateLimitError).retryAfterSeconds).toBe(4);
  }
});

test("telemetry helpers support zero-overhead disablement, W3C traceparent, and protocol inference", () => {
  expect(createHonuaTelemetryRecorder(undefined)).toBeUndefined();
  expect(createHonuaTelemetryRecorder(false)).toBeUndefined();
  expect(createHonuaTelemetryRecorder({})).toBeUndefined();

  const header = formatW3cTraceparent({
    traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
    spanId: "00f067aa0ba902b7",
    traceFlags: 1,
  });
  expect(header).toBe("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
  expect(parseW3cTraceparent(header)).toEqual({
    traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
    spanId: "00f067aa0ba902b7",
    traceFlags: 1,
  });
  expect(
    formatW3cTraceparent({ traceId: "00000000000000000000000000000000", spanId: "00f067aa0ba902b7", traceFlags: 1 }),
  ).toBeUndefined();
  expect(parseW3cTraceparent("invalid")).toBeUndefined();

  expect(inferTelemetryProtocol("/rest/services/parcels/FeatureServer/0/query")).toBe("featureserver");
  expect(inferTelemetryProtocol("/rest/services/basemap/VectorTileServer/tile/1/2/3.pbf")).toBe("vector-tiles");
  expect(inferTelemetryProtocol("/ogc/features/collections")).toBe("ogc-features");
  expect(inferTelemetryProtocol("/v1/spec/plan")).toBe("spec");
  expect(inferTelemetryProtocol("/api/v1/temporal/svc/0/as-of")).toBe("temporal");
  expect(inferTelemetryProtocol("/terrain/dem/tile.json")).toBe("terrain");
  expect(inferTelemetryProtocol("/api/scenes")).toBe("scenes");
});

test("HonuaClient records OpenTelemetry spans, duration histogram, and W3C traceparent", async () => {
  const mock = createMockOtel();
  let capturedTraceparent: string | null = null;
  const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    capturedTraceparent = new Headers(init?.headers).get("traceparent");
    return new Response(JSON.stringify({ features: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const client = new HonuaClient({
    baseUrl: "https://api.honua.test",
    fetchFn,
    telemetry: { tracer: mock.tracer, meter: mock.meter },
  });
  await client.queryFeatures({ serviceId: "parcels", layerId: 0, where: "1=1" });

  expect(mock.createdInstruments).toEqual([
    HONUA_TELEMETRY_REQUEST_DURATION_METRIC,
    HONUA_TELEMETRY_REQUEST_ERRORS_METRIC,
    HONUA_TELEMETRY_REQUEST_RETRIES_METRIC,
  ]);
  expect(capturedTraceparent).toBe("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]).toBe("featureserver");
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]).toBe("200");
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_RETRY_COUNT_ATTRIBUTE]).toBe(0);
  expect(mock.spans[0]?.status?.code).toBe(1);
  expect(mock.spans[0]?.ended).toBe(true);
  expect(mock.durationRecords[0]?.attributes).toEqual({
    [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: "featureserver",
    [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: "200",
  });
  expect(mock.errorCounts).toHaveLength(0);
  expect(mock.retryCounts).toHaveLength(0);
});

test("HonuaClient records OpenTelemetry error counter and error span status on failed requests", async () => {
  const mock = createMockOtel();
  const fetchFn = vi.fn(async () => {
    return new Response(JSON.stringify({ message: "Throttled" }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": "1", "x-request-id": "req-http-429" },
    });
  });

  const client = new HonuaClient({
    baseUrl: "https://api.honua.test",
    fetchFn,
    retry: false,
    telemetry: { openTelemetryApi: honuaNamedOpenTelemetryApi(mock) },
  });

  await expect(client.ogcFeatures().collections()).rejects.toBeInstanceOf(HonuaRateLimitError);
  expect(mock.spans[0]?.status?.code).toBe(2);
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]).toBe("core.http.transient");
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]).toBe("429");
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_FAILURE_KIND_ATTRIBUTE]).toBe("throttled");
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_FAILURE_CODE_ATTRIBUTE]).toBe("rate_limit_exceeded");
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_FAILURE_RETRYABLE_ATTRIBUTE]).toBe(true);
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_REQUEST_ID_ATTRIBUTE]).toBe("req-http-429");
  expect(mock.errorCounts[0]?.attributes).toEqual({
    [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: "ogc-features",
    [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: "429",
    [HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]: "core.http.transient",
  });
});

test("createHonuaTelemetryInterceptor preserves caller-supplied traceparent headers", async () => {
  const mock = createMockOtel();
  let seenTraceparent: string | null = null;
  const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    seenTraceparent = new Headers(init?.headers).get("traceparent");
    return new Response(JSON.stringify({ services: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const client = new HonuaClient({
    baseUrl: "https://api.honua.test",
    fetchFn,
    interceptors: [
      {
        before(ctx) {
          return {
            init: {
              ...ctx.init,
              headers: {
                ...(ctx.init.headers as Record<string, string>),
                traceparent: "00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01",
              },
            },
          };
        },
      },
      createHonuaTelemetryInterceptor({ tracer: mock.tracer, meter: mock.meter }),
    ],
  });

  await client.listServices();
  expect(seenTraceparent).toBe("00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01");
  expect(mock.spans[0]?.ended).toBe(true);
});

test("HonuaClient telemetry reports the status of the attempt that ended the request", async () => {
  const mock = createMockOtel();
  const statuses = [503, 400];
  const fetchFn = vi.fn(async () => {
    return new Response(JSON.stringify({ message: "Rejected" }), {
      status: statuses.shift() ?? 500,
      headers: { "Content-Type": "application/json" },
    });
  });

  const client = new HonuaClient({
    baseUrl: "https://api.honua.test",
    fetchFn,
    retry: { maxRetries: 1, baseDelayMs: 0 },
    telemetry: { tracer: mock.tracer, meter: mock.meter },
  });

  const error = await client
    .ogcFeatures()
    .collections()
    .catch((caught: unknown) => caught);
  expect(fetchFn).toHaveBeenCalledTimes(2);
  expect((error as HonuaHttpError).statusCode).toBe(400);
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]).toBe("400");
  expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_RETRY_COUNT_ATTRIBUTE]).toBe(1);
  expect(mock.retryCounts).toHaveLength(1);
  expect(mock.retryCounts[0]?.attributes?.[HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]).toBe("503");
  expect(mock.errorCounts).toHaveLength(1);
  expect(mock.errorCounts[0]?.attributes?.[HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]).toBe("400");
});

function createSequencedTracer() {
  const spans: Array<{ readonly spanId: string; readonly attributes: Record<string, unknown> }> = [];
  const tracer: OtelTracer = {
    startSpan() {
      const record = { spanId: (spans.length + 1).toString(16).padStart(16, "0"), attributes: {} };
      spans.push(record);
      return {
        setAttribute(key: string, value: unknown) {
          (record.attributes as Record<string, unknown>)[key] = value;
        },
        setStatus() {},
        spanContext: () => ({ traceId: "4bf92f3577b34da6a3ce929d0e0e4736", spanId: record.spanId, traceFlags: 1 }),
        end() {},
      };
    },
  };
  return { tracer, spans };
}

test("createHonuaTelemetryInterceptor keeps overlapping identical requests on their own spans", async () => {
  const { tracer, spans } = createSequencedTracer();
  let releaseFirst: () => void = () => undefined;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const fetchFn = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const spanId = new Headers(init?.headers).get("traceparent")?.split("-")[2];
    if (spanId === spans[0]?.spanId) {
      await firstGate;
      return new Response(JSON.stringify({ message: "Unavailable" }), { status: 503 });
    }
    return new Response(JSON.stringify({ services: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  const client = new HonuaClient({
    baseUrl: "https://api.honua.test",
    fetchFn,
    retry: false,
    interceptors: [createHonuaTelemetryInterceptor({ tracer })],
  });

  const first = client.listServices().catch((caught: unknown) => caught);
  const second = client.listServices();
  await second;
  releaseFirst();
  expect(await first).toBeInstanceOf(HonuaHttpError);

  expect(fetchFn).toHaveBeenCalledTimes(2);
  expect(spans[0]?.attributes[HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]).toBe("503");
  expect(spans[1]?.attributes[HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]).toBe("200");
});
