import { isHonuaSdkError } from "./error-envelope.js";
import { HonuaAuthError, HonuaHttpError } from "./errors.js";
import type { HonuaRequestContext, HonuaRequestInterceptor } from "./types.js";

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

/** OpenTelemetry `SpanKind.CLIENT` numeric value (`2`). */
const OTEL_SPAN_KIND_CLIENT = 2;
/** OpenTelemetry `SpanStatusCode.OK` numeric value (`1`). */
const OTEL_SPAN_STATUS_OK = 1;
/** OpenTelemetry `SpanStatusCode.ERROR` numeric value (`2`). */
const OTEL_SPAN_STATUS_ERROR = 2;

const W3C_TRACE_ID_REGEX = /^[0-9a-f]{32}$/i;
const W3C_SPAN_ID_REGEX = /^[0-9a-f]{16}$/i;
const ZERO_TRACE_ID = "00000000000000000000000000000000";
const ZERO_SPAN_ID = "0000000000000000";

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

/**
 * Format an OpenTelemetry {@link OtelSpanContext} as a W3C Trace Context `traceparent` header
 * (`00-<traceId>-<spanId>-<flags>`). Returns `undefined` when the context is invalid or all-zero.
 */
export function formatW3cTraceparent(spanContext: OtelSpanContext | undefined): string | undefined {
  if (!spanContext) return undefined;
  const traceId = spanContext.traceId.toLowerCase();
  const spanId = spanContext.spanId.toLowerCase();
  if (!W3C_TRACE_ID_REGEX.test(traceId) || traceId === ZERO_TRACE_ID) return undefined;
  if (!W3C_SPAN_ID_REGEX.test(spanId) || spanId === ZERO_SPAN_ID) return undefined;
  const flags = (Number.isFinite(spanContext.traceFlags) ? Math.trunc(spanContext.traceFlags) & 0xff : 0)
    .toString(16)
    .padStart(2, "0");
  return `00-${traceId}-${spanId}-${flags}`;
}

/** Parse a W3C `traceparent` header into an {@link OtelSpanContext}, or `undefined` if invalid. */
export function parseW3cTraceparent(header: string | undefined): OtelSpanContext | undefined {
  if (!header) return undefined;
  const match = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i.exec(header.trim());
  if (!match) return undefined;
  const [, version, rawTraceId, rawSpanId, rawFlags] = match;
  if (version === "ff") return undefined;
  const traceId = rawTraceId.toLowerCase();
  const spanId = rawSpanId.toLowerCase();
  if (traceId === ZERO_TRACE_ID || spanId === ZERO_SPAN_ID) return undefined;
  return {
    traceId,
    spanId,
    traceFlags: Number.parseInt(rawFlags, 16),
  };
}

const PROTOCOL_SUBSTRINGS: ReadonlyArray<readonly [string, string]> = [
  ["/vectortileserver", "vector-tiles"],
  ["/versionmanagementserver", "version-management"],
  ["/gpserver", "geoprocessing"],
  ["/imageserver", "imageserver"],
  ["/mapserver", "mapserver"],
  ["/featureserver", "featureserver"],
  ["/geometryserver", "geometry"],
];

const PROTOCOL_PREFIXES: ReadonlyArray<readonly [string, string]> = [
  ["/ogc/features", "ogc-features"],
  ["/ogc/tiles", "ogc-tiles"],
  ["/ogc/maps", "ogc-maps"],
  ["/ogc/records", "ogc-records"],
  ["/ogc/processes", "ogc-processes"],
  ["/stac", "stac"],
  ["/wfs", "wfs"],
  ["/wms", "wms"],
  ["/wmts", "wmts"],
  ["/odata", "odata"],
  ["/v1/spec", "spec"],
  ["/terrain", "terrain"],
  ["/api/v1/temporal", "temporal"],
  ["/static/", "static-map"],
  ["/api/scenes", "scenes"],
  ["/api/v1/admin", "admin"],
];

/** Infer the canonical `honua.sdk.protocol` tag from an outbound request path. */
export function inferTelemetryProtocol(pathOrUrl: string): string {
  const pathname = stripQueryAndOrigin(pathOrUrl).toLowerCase();
  for (const [needle, label] of PROTOCOL_SUBSTRINGS) {
    if (pathname.includes(needle)) return label;
  }
  for (const [prefix, label] of PROTOCOL_PREFIXES) {
    if (pathname.startsWith(prefix)) return label;
  }
  return "http";
}

/**
 * Dynamically load `@opentelemetry/api` if it is installed in the host environment.
 * Returns `undefined` without throwing when the optional package is absent.
 */
export async function tryLoadOpenTelemetryApi(): Promise<OpenTelemetryApiLike | undefined> {
  try {
    const moduleName = "@opentelemetry/api";
    const loaded = (await import(/* @vite-ignore */ moduleName)) as OpenTelemetryApiLike;
    return loaded && typeof loaded === "object" ? loaded : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Create a zero-dependency OpenTelemetry recorder aligned with `.NET` `HonuaTelemetry`
 * (`Honua.Sdk` source/meter, `honua.sdk.protocol`, `honua.client.request.duration`,
 * `honua.client.request.errors`, and W3C `traceparent` header propagation).
 *
 * Returns `undefined` when neither a tracer, meter, propagator, nor OpenTelemetry API handle is supplied.
 */
export function createHonuaTelemetryRecorder(
  options: HonuaTelemetryOptions | false | undefined,
): HonuaTelemetryRecorder | undefined {
  if (!options) return undefined;
  const scopeName = options.instrumentationName ?? HONUA_TELEMETRY_SOURCE_NAME;
  const api = options.openTelemetryApi;
  const tracer = options.tracer ?? api?.trace?.getTracer(scopeName);
  const meter = options.meter ?? api?.metrics?.getMeter(options.instrumentationName ?? HONUA_TELEMETRY_METER_NAME);
  const propagator = options.propagator ?? api?.propagation;
  if (!tracer && !meter && !propagator) return undefined;

  const durationHistogram = meter?.createHistogram(HONUA_TELEMETRY_REQUEST_DURATION_METRIC, {
    unit: "s",
    description: "Duration of outbound Honua SDK client requests.",
  });
  const errorCounter = meter?.createCounter(HONUA_TELEMETRY_REQUEST_ERRORS_METRIC, {
    unit: "{error}",
    description: "Number of failed outbound Honua SDK client requests.",
  });
  const propagateTraceContext = options.propagateTraceContext !== false;

  return {
    startRequest(request: Readonly<HonuaRequestContext>): HonuaTelemetrySpanHandle {
      const protocol = options.protocol ?? inferTelemetryProtocol(request.path);
      const operationName = `honua.${protocol}.${request.method.toLowerCase()}`;
      const span = tracer?.startSpan(operationName, {
        kind: OTEL_SPAN_KIND_CLIENT,
        attributes: {
          [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: protocol,
          "http.request.method": request.method,
        },
      });
      const traceHeaders = propagateTraceContext ? collectTraceHeaders(span, propagator, api) : EMPTY_TRACE_HEADERS;
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        span?.end();
      };

      return {
        traceHeaders,
        recordSuccess(statusCode: number, durationMs: number): void {
          const statusText = String(statusCode);
          span?.setAttribute(HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE, statusText);
          span?.setStatus({ code: OTEL_SPAN_STATUS_OK });
          durationHistogram?.record(toDurationSeconds(durationMs), {
            [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: protocol,
            [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: statusText,
          });
          finish();
        },
        recordError(error: unknown, durationMs: number, explicitStatusCode?: number): void {
          const errorType = classifyTelemetryErrorType(error);
          const statusCode = explicitStatusCode ?? extractTelemetryStatusCode(error);
          const statusText = statusCode !== undefined ? String(statusCode) : undefined;
          span?.setAttribute(HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE, errorType);
          if (statusText !== undefined) {
            span?.setAttribute(HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE, statusText);
          }
          span?.recordException?.(error);
          span?.setStatus({
            code: OTEL_SPAN_STATUS_ERROR,
            message: error instanceof Error ? error.message : String(error),
          });
          const baseAttributes: Record<string, TelemetryAttributeValue> = {
            [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: protocol,
            ...(statusText !== undefined ? { [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: statusText } : {}),
          };
          durationHistogram?.record(toDurationSeconds(durationMs), baseAttributes);
          errorCounter?.add(1, {
            ...baseAttributes,
            [HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]: errorType,
          });
          finish();
        },
        end(): void {
          finish();
        },
      };
    },
  };
}

/**
 * Create a {@link HonuaRequestInterceptor} that instruments outbound requests with OpenTelemetry
 * spans, metrics, and W3C `traceparent` propagation.
 */
export function createHonuaTelemetryInterceptor(options: HonuaTelemetryOptions): HonuaRequestInterceptor {
  const recorder = createHonuaTelemetryRecorder(options);
  if (!recorder) return {};
  const inflight = new Map<string, HonuaTelemetrySpanHandle[]>();

  const popHandle = (key: string): HonuaTelemetrySpanHandle | undefined => {
    const list = inflight.get(key);
    if (!list || list.length === 0) return undefined;
    const handle = list.shift();
    if (list.length === 0) inflight.delete(key);
    return handle;
  };

  return {
    before(context) {
      const handle = recorder.startRequest(context);
      const key = `${context.method}\u0000${context.url}`;
      const list = inflight.get(key) ?? [];
      list.push(handle);
      inflight.set(key, list);
      const nextHeaders = applyTraceHeaders(context.init.headers, handle.traceHeaders);
      if (!nextHeaders) return undefined;
      return { init: { ...context.init, headers: nextHeaders } };
    },
    after(context) {
      const key = `${context.request.method}\u0000${context.request.url}`;
      popHandle(key)?.recordSuccess(context.response.status, context.durationMs);
    },
    error(context) {
      const key = `${context.request.method}\u0000${context.request.url}`;
      popHandle(key)?.recordError(context.error, context.durationMs ?? 0);
    },
  };
}

/** Merge trace headers into a `HeadersInit` without overwriting caller-provided `traceparent`/`tracestate`. */
export function applyTraceHeaders(
  existing: HeadersInit | undefined,
  traceHeaders: Readonly<Record<string, string>>,
): Record<string, string> | undefined {
  const entries = Object.entries(traceHeaders);
  if (entries.length === 0) return undefined;
  const merged = normalizeHeaderRecord(existing);
  const existingKeys = new Set(Object.keys(merged).map((key) => key.toLowerCase()));
  let changed = false;
  for (const [key, value] of entries) {
    if (!value || existingKeys.has(key.toLowerCase())) continue;
    merged[key] = value;
    changed = true;
  }
  return changed ? merged : undefined;
}

function collectTraceHeaders(
  span: OtelSpan | undefined,
  propagator: OtelTextMapPropagator | undefined,
  api: OpenTelemetryApiLike | undefined,
): Readonly<Record<string, string>> {
  const carrier: Record<string, string> = {};
  if (propagator) {
    const activeContext = api?.context?.active?.();
    const spanContext = span && api?.trace?.setSpan ? api.trace.setSpan(activeContext, span) : activeContext;
    try {
      propagator.inject(spanContext, carrier, {
        set(target, key, value) {
          target[key.toLowerCase()] = value;
        },
      });
    } catch {
      // Ignore propagator failures so telemetry never breaks data-plane requests.
    }
  }
  if (!carrier.traceparent && span?.spanContext) {
    populateTraceCarrierFromSpanContext(carrier, span.spanContext());
  }
  return Object.keys(carrier).length > 0 ? Object.freeze(carrier) : EMPTY_TRACE_HEADERS;
}

function populateTraceCarrierFromSpanContext(carrier: Record<string, string>, ctx: OtelSpanContext | undefined): void {
  const traceparent = formatW3cTraceparent(ctx);
  if (traceparent) carrier.traceparent = traceparent;
  if (!carrier.tracestate && ctx?.traceState) {
    const serialized = typeof ctx.traceState === "string" ? ctx.traceState : ctx.traceState.serialize();
    if (serialized) carrier.tracestate = serialized;
  }
}

function normalizeHeaderRecord(headers: HeadersInit | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headers) return result;
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      result[key] = value;
    });
  } else if (Array.isArray(headers)) {
    for (const [key, value] of headers) result[key] = value;
  } else {
    for (const [key, value] of Object.entries(headers)) result[key] = value;
  }
  return result;
}

function classifyTelemetryErrorType(error: unknown): string {
  if (isHonuaSdkError(error)) return error.code;
  if (error instanceof Error && error.name) return error.name;
  return "unknown";
}

function extractTelemetryStatusCode(error: unknown): number | undefined {
  if (error instanceof HonuaHttpError) return error.statusCode;
  if (error instanceof HonuaAuthError && error.statusCode !== undefined) return error.statusCode;
  if (isHonuaSdkError(error) && error.receipt?.transportStatus !== undefined) {
    return error.receipt.transportStatus;
  }
  return undefined;
}

function toDurationSeconds(durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs < 0) return 0;
  return durationMs / 1_000;
}

function stripQueryAndOrigin(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) {
    try {
      return new URL(pathOrUrl).pathname;
    } catch {
      // Fall through to string splitting.
    }
  }
  const queryIndex = pathOrUrl.indexOf("?");
  return queryIndex >= 0 ? pathOrUrl.slice(0, queryIndex) : pathOrUrl;
}

const EMPTY_TRACE_HEADERS: Readonly<Record<string, string>> = Object.freeze({});
