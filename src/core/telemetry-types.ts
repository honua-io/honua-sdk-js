import type { HonuaRequestContext } from "./types.js";

/** OpenTelemetry tracer/instrumentation scope name matching `.NET` `HonuaTelemetry.SourceName`. */
export const HONUA_TELEMETRY_SOURCE_NAME = "Honua.Sdk";

/** OpenTelemetry meter name matching `.NET` `HonuaTelemetry.MeterName`. */
export const HONUA_TELEMETRY_METER_NAME = "Honua.Sdk";

/** Histogram instrument name recording outbound SDK request duration in seconds. */
export const HONUA_TELEMETRY_REQUEST_DURATION_METRIC = "honua.client.request.duration";

/** Counter instrument name recording failed outbound SDK requests. */
export const HONUA_TELEMETRY_REQUEST_ERRORS_METRIC = "honua.client.request.errors";

/** Semantic attribute recording the SDK protocol family (e.g. `featureserver`, `ogc-features`, `spec`). */
export const HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE = "honua.sdk.protocol";

/** Semantic attribute recording the HTTP or transport status code. */
export const HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE = "honua.sdk.status_code";

/** Semantic attribute recording the classified error type on failed spans/metrics. */
export const HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE = "error.type";

export type TelemetryAttributeValue = string | number | boolean;
export type TelemetryAttributes = Readonly<Record<string, TelemetryAttributeValue>>;

/** Structural subset of OpenTelemetry `TraceState`. */
export interface OtelTraceStateLike {
  serialize(): string;
}

/** Structural subset of OpenTelemetry `SpanContext`. */
export interface OtelSpanContext {
  readonly traceId: string;
  readonly spanId: string;
  readonly traceFlags: number;
  readonly traceState?: OtelTraceStateLike | string;
}

/** Structural subset of OpenTelemetry `Span`. */
export interface OtelSpan {
  setAttribute(key: string, value: TelemetryAttributeValue): unknown;
  setAttributes?(attributes: TelemetryAttributes): unknown;
  setStatus(status: { readonly code: number; readonly message?: string }): unknown;
  recordException?(exception: unknown): unknown;
  spanContext?(): OtelSpanContext;
  end(endTime?: number): void;
}

/** Structural subset of OpenTelemetry `Tracer`. */
export interface OtelTracer {
  startSpan(
    name: string,
    options?: {
      readonly kind?: number;
      readonly attributes?: TelemetryAttributes;
    },
    context?: unknown,
  ): OtelSpan;
}

/** Structural subset of OpenTelemetry `Histogram`. */
export interface OtelHistogram {
  record(value: number, attributes?: TelemetryAttributes): void;
}

/** Structural subset of OpenTelemetry `Counter`. */
export interface OtelCounter {
  add(value: number, attributes?: TelemetryAttributes): void;
}

/** Structural subset of OpenTelemetry `Meter`. */
export interface OtelMeter {
  createHistogram(name: string, options?: { readonly unit?: string; readonly description?: string }): OtelHistogram;
  createCounter(name: string, options?: { readonly unit?: string; readonly description?: string }): OtelCounter;
}

/** Structural subset of OpenTelemetry `TextMapPropagator`. */
export interface OtelTextMapPropagator {
  inject<Carrier>(
    context: unknown,
    carrier: Carrier,
    setter?: { set(carrier: Carrier, key: string, value: string): void },
  ): void;
}

/** Structural subset of `@opentelemetry/api` accepted without a hard dependency. */
export interface OpenTelemetryApiLike {
  readonly trace?: {
    getTracer(name: string, version?: string): OtelTracer;
    setSpan?(context: unknown, span: OtelSpan): unknown;
  };
  readonly metrics?: {
    getMeter(name: string, version?: string): OtelMeter;
  };
  readonly context?: {
    active(): unknown;
  };
  readonly propagation?: OtelTextMapPropagator;
}

/** Configuration for optional zero-overhead OpenTelemetry instrumentation on {@link HonuaClient}. */
export interface HonuaTelemetryOptions {
  /** Pre-configured OpenTelemetry-compatible tracer. */
  readonly tracer?: OtelTracer;
  /** Pre-configured OpenTelemetry-compatible meter. */
  readonly meter?: OtelMeter;
  /** Optional W3C / custom context propagator for outbound header injection. */
  readonly propagator?: OtelTextMapPropagator;
  /** Optional `@opentelemetry/api` module handle (resolved with `Honua.Sdk` source/meter names). */
  readonly openTelemetryApi?: OpenTelemetryApiLike;
  /** Optional instrumentation scope name override (defaults to `"Honua.Sdk"`). */
  readonly instrumentationName?: string;
  /** Optional static protocol label override (otherwise inferred from the request path). */
  readonly protocol?: string;
  /** Whether to inject W3C `traceparent` / `tracestate` headers when absent. Defaults to `true`. */
  readonly propagateTraceContext?: boolean;
}

/** Active request telemetry handle created by {@link HonuaTelemetryRecorder}. */
export interface HonuaTelemetrySpanHandle {
  /** Outbound W3C trace headers to attach if not already set by the caller. */
  readonly traceHeaders: Readonly<Record<string, string>>;
  /** Mark the request as succeeded with an HTTP status code and elapsed duration in milliseconds. */
  recordSuccess(statusCode: number, durationMs: number): void;
  /** Mark the request as failed with an error and elapsed duration in milliseconds. */
  recordError(error: unknown, durationMs: number, statusCode?: number): void;
  /** End the underlying span safely (idempotent). */
  end(): void;
}

/** Zero-dependency telemetry recorder wired into {@link HonuaHttpTransport} when configured. */
export interface HonuaTelemetryRecorder {
  startRequest(request: Readonly<HonuaRequestContext>): HonuaTelemetrySpanHandle;
}
