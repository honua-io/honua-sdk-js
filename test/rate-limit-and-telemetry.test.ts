import { describe, expect, it, vi } from "vitest";
import { HonuaClient } from "../src/core/client.js";
import { serializeHonuaError } from "../src/core/error-envelope.js";
import { HonuaHttpError, HonuaRateLimitError, isHonuaError } from "../src/core/errors.js";
import { toGeoServicesError, toHttpError } from "../src/core/request-pipeline.js";
import {
  HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE,
  HONUA_TELEMETRY_METER_NAME,
  HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE,
  HONUA_TELEMETRY_REQUEST_DURATION_METRIC,
  HONUA_TELEMETRY_REQUEST_ERRORS_METRIC,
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

describe("HonuaRateLimitError", () => {
  it("subclasses HonuaHttpError and exposes retryAfterMs and retryAfterSeconds from Retry-After header", () => {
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

  it("extracts retryAfterSeconds from response body and explicit constructor options", () => {
    const fromBody = toHttpError(429, { error: { code: 429, message: "Rate limited", retryAfterSeconds: 5 } });
    expect(fromBody).toBeInstanceOf(HonuaRateLimitError);
    if (fromBody instanceof HonuaRateLimitError) {
      expect(fromBody.retryAfterSeconds).toBe(5);
      expect(fromBody.retryAfterMs).toBe(5_000);
    }

    const explicit = new HonuaRateLimitError("Slow down", undefined, { retryAfterMs: 2_500 });
    expect(explicit.retryAfterMs).toBe(2_500);
    expect(explicit.retryAfterSeconds).toBe(2.5);
  });

  it("returns HonuaRateLimitError for HTTP-200 GeoServices 429 envelopes", () => {
    const headers = new Headers({ "Retry-After": "3" });
    const error = toGeoServicesError(200, { error: { code: 429, message: "Quota exceeded" } }, headers);
    expect(error).toBeInstanceOf(HonuaRateLimitError);
    expect(error).toBeInstanceOf(HonuaHttpError);
    if (error instanceof HonuaRateLimitError) {
      expect(error.retryAfterSeconds).toBe(3);
      expect(error.retryAfterMs).toBe(3_000);
    }
  });

  it("throws HonuaRateLimitError from HonuaClient when retries are exhausted on 429", async () => {
    const fetchFn = vi.fn(async () => {
      return new Response(JSON.stringify({ message: "Rate limit exceeded" }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "4" },
      });
    });

    const client = new HonuaClient({
      baseUrl: "https://api.honua.test",
      fetchFn,
      retry: false,
    });

    await expect(client.listServices()).rejects.toBeInstanceOf(HonuaRateLimitError);
    try {
      await client.listServices();
    } catch (error) {
      expect(error).toBeInstanceOf(HonuaHttpError);
      expect(error).toBeInstanceOf(HonuaRateLimitError);
      expect((error as HonuaRateLimitError).retryAfterSeconds).toBe(4);
    }
  });
});

describe("OpenTelemetry zero-overhead hooks", () => {
  function createMockOtel() {
    const spans: Array<{
      name: string;
      attributes: Record<string, unknown>;
      status?: { code: number; message?: string };
      exceptions: unknown[];
      ended: boolean;
    }> = [];
    const durationRecords: Array<{ value: number; attributes?: TelemetryAttributes }> = [];
    const errorCounts: Array<{ value: number; attributes?: TelemetryAttributes }> = [];

    const tracer: OtelTracer = {
      startSpan(name, options) {
        const record = {
          name,
          attributes: { ...(options?.attributes ?? {}) } as Record<string, unknown>,
          exceptions: [] as unknown[],
          ended: false,
          status: undefined as { code: number; message?: string } | undefined,
        };
        spans.push(record);
        const span: OtelSpan = {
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
            return {
              traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
              spanId: "00f067aa0ba902b7",
              traceFlags: 1,
            };
          },
          end() {
            record.ended = true;
          },
        };
        return span;
      },
    };

    const histogram: OtelHistogram = {
      record(value, attributes) {
        durationRecords.push({ value, attributes });
      },
    };
    const counter: OtelCounter = {
      add(value, attributes) {
        errorCounts.push({ value, attributes });
      },
    };
    const createdInstruments: string[] = [];
    const meter: OtelMeter = {
      createHistogram(name) {
        createdInstruments.push(name);
        return histogram;
      },
      createCounter(name) {
        createdInstruments.push(name);
        return counter;
      },
    };

    return { tracer, meter, spans, durationRecords, errorCounts, createdInstruments };
  }

  it("returns undefined (zero overhead) when telemetry is omitted or disabled", () => {
    expect(createHonuaTelemetryRecorder(undefined)).toBeUndefined();
    expect(createHonuaTelemetryRecorder(false)).toBeUndefined();
    expect(createHonuaTelemetryRecorder({})).toBeUndefined();
  });

  it("formats and parses W3C traceparent headers", () => {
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
      formatW3cTraceparent({
        traceId: "00000000000000000000000000000000",
        spanId: "00f067aa0ba902b7",
        traceFlags: 1,
      }),
    ).toBeUndefined();
    expect(parseW3cTraceparent("invalid")).toBeUndefined();
  });

  it("infers canonical honua.sdk.protocol values from request paths", () => {
    expect(inferTelemetryProtocol("/rest/services/parcels/FeatureServer/0/query")).toBe("featureserver");
    expect(inferTelemetryProtocol("/rest/services/basemap/VectorTileServer/tile/1/2/3.pbf")).toBe("vector-tiles");
    expect(inferTelemetryProtocol("/ogc/features/collections")).toBe("ogc-features");
    expect(inferTelemetryProtocol("/v1/spec/plan")).toBe("spec");
    expect(inferTelemetryProtocol("/api/v1/temporal/svc/0/as-of")).toBe("temporal");
    expect(inferTelemetryProtocol("/terrain/dem/tile.json")).toBe("terrain");
    expect(inferTelemetryProtocol("/api/scenes")).toBe("scenes");
  });

  it("records spans, duration histogram, and W3C traceparent propagation on HonuaClient requests", async () => {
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
    ]);
    expect(capturedTraceparent).toBe("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
    expect(mock.spans).toHaveLength(1);
    expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]).toBe("featureserver");
    expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]).toBe("200");
    expect(mock.spans[0]?.status?.code).toBe(1);
    expect(mock.spans[0]?.ended).toBe(true);
    expect(mock.durationRecords).toHaveLength(1);
    expect(mock.durationRecords[0]?.attributes).toEqual({
      [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: "featureserver",
      [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: "200",
    });
    expect(mock.errorCounts).toHaveLength(0);
  });

  it("records error counter and error span attributes on failed requests", async () => {
    const mock = createMockOtel();
    const fetchFn = vi.fn(async () => {
      return new Response(JSON.stringify({ message: "Throttled" }), {
        status: 429,
        headers: { "Content-Type": "application/json", "Retry-After": "1" },
      });
    });

    const client = new HonuaClient({
      baseUrl: "https://api.honua.test",
      fetchFn,
      retry: false,
      telemetry: {
        openTelemetryApi: {
          trace: {
            getTracer: (name) => {
              expect(name).toBe(HONUA_TELEMETRY_SOURCE_NAME);
              return mock.tracer;
            },
          },
          metrics: {
            getMeter: (name) => {
              expect(name).toBe(HONUA_TELEMETRY_METER_NAME);
              return mock.meter;
            },
          },
        },
      },
    });

    await expect(client.ogcFeatures().collections()).rejects.toBeInstanceOf(HonuaRateLimitError);

    expect(mock.spans).toHaveLength(1);
    expect(mock.spans[0]?.status?.code).toBe(2);
    expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]).toBe("core.http.transient");
    expect(mock.spans[0]?.attributes[HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]).toBe("429");
    expect(mock.spans[0]?.ended).toBe(true);
    expect(mock.errorCounts).toHaveLength(1);
    expect(mock.errorCounts[0]?.value).toBe(1);
    expect(mock.errorCounts[0]?.attributes).toEqual({
      [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: "ogc-features",
      [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: "429",
      [HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]: "core.http.transient",
    });
  });

  it("works cleanly as a standalone HonuaRequestInterceptor without overwriting caller traceparent", async () => {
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
    expect(mock.spans).toHaveLength(1);
    expect(mock.spans[0]?.ended).toBe(true);
  });
});
