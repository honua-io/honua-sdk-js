import {
  applyFailureReceiptAttributes,
  buildGrpcSpanAttributes,
  buildGrpcTelemetryInterceptor,
  classifyTelemetryErrorType,
  collectMissingGrpcTraceMetadata,
  extractTelemetryStatusCode,
  normalizeGrpcTelemetryError,
} from "./telemetry-grpc.js";
import {
  HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE,
  HONUA_TELEMETRY_METER_NAME,
  HONUA_TELEMETRY_OPERATION_ATTRIBUTE,
  HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE,
  HONUA_TELEMETRY_REQUEST_DURATION_METRIC,
  HONUA_TELEMETRY_REQUEST_ERRORS_METRIC,
  HONUA_TELEMETRY_REQUEST_RETRIES_METRIC,
  HONUA_TELEMETRY_RETRY_COUNT_ATTRIBUTE,
  HONUA_TELEMETRY_RPC_GRPC_STATUS_CODE_ATTRIBUTE,
  HONUA_TELEMETRY_SOURCE_NAME,
  HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE,
  type HonuaGrpcInterceptor,
  type HonuaGrpcTelemetryRequestContext,
  type HonuaTelemetryOptions,
  type HonuaTelemetryRecorder,
  type HonuaTelemetrySpanHandle,
  type OpenTelemetryApiLike,
  type OtelCounter,
  type OtelHistogram,
  type OtelMeter,
  type OtelSpan,
  type OtelSpanContext,
  type OtelTextMapPropagator,
  type TelemetryAttributeValue,
} from "./telemetry-types.js";
import type { HonuaRequestContext, HonuaRequestInterceptor } from "./types.js";

export { collectMissingGrpcTraceMetadata };
export * from "./telemetry-types.js";

const OTEL_SPAN_KIND_CLIENT = 2;
const OTEL_SPAN_STATUS_OK = 1;
const OTEL_SPAN_STATUS_ERROR = 2;
const W3C_TRACE_ID_REGEX = /^[0-9a-f]{32}$/i;
const W3C_SPAN_ID_REGEX = /^[0-9a-f]{16}$/i;
const ZERO_TRACE_ID = "00000000000000000000000000000000";
const ZERO_SPAN_ID = "0000000000000000";
const EMPTY_TRACE_HEADERS: Readonly<Record<string, string>> = Object.freeze({});

/** Format an {@link OtelSpanContext} as a W3C `traceparent` header (`00-<traceId>-<spanId>-<flags>`). */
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
  return { traceId, spanId, traceFlags: Number.parseInt(rawFlags, 16) };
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

/** Dynamically load `@opentelemetry/api` if installed; returns `undefined` when absent. */
export async function tryLoadOpenTelemetryApi(): Promise<OpenTelemetryApiLike | undefined> {
  try {
    const moduleName = "@opentelemetry/api";
    const loaded = (await import(/* @vite-ignore */ moduleName)) as OpenTelemetryApiLike;
    return loaded && typeof loaded === "object" ? loaded : undefined;
  } catch {
    return undefined;
  }
}

function createTelemetryMeters(meter: OtelMeter | undefined) {
  return {
    durationHistogram: meter?.createHistogram(HONUA_TELEMETRY_REQUEST_DURATION_METRIC, {
      unit: "s",
      description: "Duration of outbound Honua SDK client requests.",
    }),
    errorCounter: meter?.createCounter(HONUA_TELEMETRY_REQUEST_ERRORS_METRIC, {
      unit: "{error}",
      description: "Number of failed outbound Honua SDK client requests.",
    }),
    retryCounter: meter?.createCounter(HONUA_TELEMETRY_REQUEST_RETRIES_METRIC, {
      unit: "{retry}",
      description: "Number of retried outbound Honua SDK client requests.",
    }),
  };
}

/** Create a zero-dependency OpenTelemetry recorder aligned with `.NET` `HonuaTelemetry`. */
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

  const propagateTraceContext = options.propagateTraceContext !== false;
  const meters = createTelemetryMeters(meter);

  return {
    startRequest(request: Readonly<HonuaRequestContext>): HonuaTelemetrySpanHandle {
      const protocol = options.protocol ?? inferTelemetryProtocol(request.path);
      const span = tracer?.startSpan(`honua.${protocol}.${request.method.toLowerCase()}`, {
        kind: OTEL_SPAN_KIND_CLIENT,
        attributes: { [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: protocol, "http.request.method": request.method },
      });
      const traceHeaders = propagateTraceContext ? collectTraceHeaders(span, propagator, api) : EMPTY_TRACE_HEADERS;
      return buildTelemetrySpanHandle({ protocol, span, traceHeaders, ...meters });
    },
    startGrpcRequest(request: Readonly<HonuaGrpcTelemetryRequestContext>): HonuaTelemetrySpanHandle {
      const protocol = options.protocol ?? "grpc";
      const operation = request.method || "unknown";
      const span = tracer?.startSpan(`honua.${protocol}.${operation}`, {
        kind: OTEL_SPAN_KIND_CLIENT,
        attributes: buildGrpcSpanAttributes(protocol, operation, request),
      });
      const traceHeaders = propagateTraceContext ? collectTraceHeaders(span, propagator, api) : EMPTY_TRACE_HEADERS;
      return buildTelemetrySpanHandle({ protocol, operation, isGrpc: true, span, traceHeaders, ...meters });
    },
  };
}

interface SpanHandleDeps {
  readonly protocol: string;
  readonly operation?: string;
  readonly isGrpc?: boolean;
  readonly span: OtelSpan | undefined;
  readonly traceHeaders: Readonly<Record<string, string>>;
  readonly durationHistogram: OtelHistogram | undefined;
  readonly errorCounter: OtelCounter | undefined;
  readonly retryCounter: OtelCounter | undefined;
}

function buildTelemetrySpanHandle(deps: SpanHandleDeps): HonuaTelemetrySpanHandle {
  let finished = false;
  let retryCount = 0;
  const finish = () => {
    if (finished) return;
    finished = true;
    deps.span?.end();
  };
  return {
    traceHeaders: deps.traceHeaders,
    recordRetry(error?: unknown, explicitStatusCode?: number): void {
      retryCount += 1;
      recordTelemetryRetry(deps, { retryCount, error, explicitStatusCode });
    },
    recordSuccess(statusCode: number, durationMs: number): void {
      recordTelemetrySuccess(deps, { statusCode, durationMs, retryCount });
      finish();
    },
    recordError(error: unknown, durationMs: number, explicitStatusCode?: number): void {
      recordTelemetryFailure(deps, { error, durationMs, explicitStatusCode, retryCount });
      finish();
    },
    end: finish,
  };
}

function baseMetricAttributes(deps: SpanHandleDeps, statusText?: string): Record<string, TelemetryAttributeValue> {
  return {
    [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: deps.protocol,
    ...(deps.operation ? { [HONUA_TELEMETRY_OPERATION_ATTRIBUTE]: deps.operation } : {}),
    ...(statusText !== undefined ? { [HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE]: statusText } : {}),
  };
}

function recordTelemetryRetry(
  deps: SpanHandleDeps,
  retry: { readonly retryCount: number; readonly error?: unknown; readonly explicitStatusCode?: number },
): void {
  const normalized = deps.isGrpc ? normalizeGrpcTelemetryError(retry.error) : retry.error;
  const statusCode = retry.explicitStatusCode ?? extractTelemetryStatusCode(normalized);
  const statusText = statusCode !== undefined ? String(statusCode) : undefined;
  const errorType = normalized !== undefined ? classifyTelemetryErrorType(normalized) : undefined;
  deps.span?.setAttribute(HONUA_TELEMETRY_RETRY_COUNT_ATTRIBUTE, retry.retryCount);
  deps.retryCounter?.add(1, {
    ...baseMetricAttributes(deps, statusText),
    ...(errorType ? { [HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]: errorType } : {}),
  });
}

function recordTelemetrySuccess(
  deps: SpanHandleDeps,
  outcome: { readonly statusCode: number; readonly durationMs: number; readonly retryCount: number },
): void {
  const statusText = String(outcome.statusCode);
  deps.span?.setAttribute(HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE, statusText);
  deps.span?.setAttribute(HONUA_TELEMETRY_RETRY_COUNT_ATTRIBUTE, outcome.retryCount);
  if (deps.isGrpc) deps.span?.setAttribute(HONUA_TELEMETRY_RPC_GRPC_STATUS_CODE_ATTRIBUTE, outcome.statusCode);
  deps.span?.setStatus({ code: OTEL_SPAN_STATUS_OK });
  deps.durationHistogram?.record(toDurationSeconds(outcome.durationMs), baseMetricAttributes(deps, statusText));
}

function recordTelemetryFailure(
  deps: SpanHandleDeps,
  failure: {
    readonly error: unknown;
    readonly durationMs: number;
    readonly explicitStatusCode?: number;
    readonly retryCount: number;
  },
): void {
  const normalized = deps.isGrpc ? normalizeGrpcTelemetryError(failure.error) : failure.error;
  const errorType = classifyTelemetryErrorType(normalized);
  const statusCode = failure.explicitStatusCode ?? extractTelemetryStatusCode(normalized);
  const statusText = statusCode !== undefined ? String(statusCode) : undefined;
  deps.span?.setAttribute(HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE, errorType);
  deps.span?.setAttribute(HONUA_TELEMETRY_RETRY_COUNT_ATTRIBUTE, failure.retryCount);
  if (statusText !== undefined) deps.span?.setAttribute(HONUA_TELEMETRY_STATUS_CODE_ATTRIBUTE, statusText);
  if (deps.isGrpc && statusCode !== undefined) {
    deps.span?.setAttribute(HONUA_TELEMETRY_RPC_GRPC_STATUS_CODE_ATTRIBUTE, statusCode);
  }
  applyFailureReceiptAttributes(deps.span, normalized);
  deps.span?.recordException?.(failure.error);
  deps.span?.setStatus({
    code: OTEL_SPAN_STATUS_ERROR,
    message: failure.error instanceof Error ? failure.error.message : String(failure.error),
  });
  const baseAttributes = baseMetricAttributes(deps, statusText);
  deps.durationHistogram?.record(toDurationSeconds(failure.durationMs), baseAttributes);
  deps.errorCounter?.add(1, { ...baseAttributes, [HONUA_TELEMETRY_ERROR_TYPE_ATTRIBUTE]: errorType });
}

const TELEMETRY_REQUEST_ID = Symbol("honua.telemetry.requestId");

type CorrelatedRequestInit = RequestInit & { readonly [TELEMETRY_REQUEST_ID]?: number };

/**
 * Create a {@link HonuaRequestInterceptor} that instruments outbound requests with OpenTelemetry.
 * Each request carries its own correlation id on its `RequestInit` (a symbol key, so it never
 * reaches the wire), which keeps overlapping identical requests on their own spans.
 */
export function createHonuaTelemetryInterceptor(options: HonuaTelemetryOptions): HonuaRequestInterceptor {
  const recorder = createHonuaTelemetryRecorder(options);
  if (!recorder) return {};
  const inflight = new Map<number, HonuaTelemetrySpanHandle>();
  let nextRequestId = 0;
  const takeHandle = (request: HonuaRequestContext): HonuaTelemetrySpanHandle | undefined => {
    const requestId = (request.init as CorrelatedRequestInit)[TELEMETRY_REQUEST_ID];
    if (requestId === undefined) return undefined;
    const handle = inflight.get(requestId);
    inflight.delete(requestId);
    return handle;
  };
  return {
    before(context) {
      const handle = recorder.startRequest(context);
      nextRequestId += 1;
      inflight.set(nextRequestId, handle);
      const headers = applyTraceHeaders(context.init.headers, handle.traceHeaders) ?? context.init.headers;
      const init: CorrelatedRequestInit = { ...context.init, headers, [TELEMETRY_REQUEST_ID]: nextRequestId };
      return { init };
    },
    after(context) {
      takeHandle(context.request)?.recordSuccess(context.response.status, context.durationMs);
    },
    error(context) {
      takeHandle(context.request)?.recordError(context.error, context.durationMs ?? 0);
    },
  };
}

/**
 * Create a Connect-RPC / gRPC-Web interceptor that instruments outbound unary and
 * server-streaming RPCs with OpenTelemetry spans, metrics, and W3C metadata propagation.
 */
export function createHonuaGrpcTelemetryInterceptor(options: HonuaTelemetryOptions): HonuaGrpcInterceptor {
  const recorder = createHonuaTelemetryRecorder(options);
  if (!recorder) return (next) => (req) => next(req);
  return buildGrpcTelemetryInterceptor(recorder);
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
        set(_unusedCarrier, key, value) {
          carrier[key.toLowerCase()] = value;
        },
      });
    } catch {
      // Ignore propagator failures so telemetry never breaks data-plane requests.
    }
  }
  if (!carrier.traceparent && span?.spanContext) {
    Object.assign(carrier, buildSpanContextTraceHeaders(span.spanContext(), carrier.tracestate));
  }
  return Object.keys(carrier).length > 0 ? Object.freeze(carrier) : EMPTY_TRACE_HEADERS;
}

function buildSpanContextTraceHeaders(
  ctx: OtelSpanContext | undefined,
  existingTracestate: string | undefined,
): Record<string, string> {
  const result: Record<string, string> = {};
  const traceparent = formatW3cTraceparent(ctx);
  if (traceparent) result.traceparent = traceparent;
  if (!existingTracestate && ctx?.traceState) {
    const serialized = typeof ctx.traceState === "string" ? ctx.traceState : ctx.traceState.serialize();
    if (serialized) result.tracestate = serialized;
  }
  return result;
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
