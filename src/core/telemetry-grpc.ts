import { isHonuaSdkError } from "./error-envelope.js";
import { HonuaAuthError, HonuaGrpcError, HonuaHttpError } from "./errors.js";
import {
  HONUA_TELEMETRY_FAILURE_CODE_ATTRIBUTE,
  HONUA_TELEMETRY_FAILURE_KIND_ATTRIBUTE,
  HONUA_TELEMETRY_FAILURE_RETRYABLE_ATTRIBUTE,
  HONUA_TELEMETRY_OPERATION_ATTRIBUTE,
  HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE,
  HONUA_TELEMETRY_REQUEST_ID_ATTRIBUTE,
  HONUA_TELEMETRY_RPC_METHOD_ATTRIBUTE,
  HONUA_TELEMETRY_RPC_SERVICE_ATTRIBUTE,
  HONUA_TELEMETRY_RPC_SYSTEM_ATTRIBUTE,
  type HonuaGrpcInterceptor,
  type HonuaGrpcTelemetryRequestContext,
  type HonuaTelemetryRecorder,
  type HonuaTelemetrySpanHandle,
  type OtelSpan,
  type TelemetryAttributeValue,
} from "./telemetry-types.js";

/**
 * Derive a {@link HonuaGrpcError} from a raw Connect-RPC error purely for telemetry
 * status and failure-receipt extraction, without replacing the error rethrown to callers.
 */
export function normalizeGrpcTelemetryError(error: unknown): unknown {
  if (isHonuaSdkError(error)) return error;
  if (!(error instanceof Error) || !("code" in error)) return error;
  const candidate = error as Record<string, unknown>;
  if (typeof candidate.code !== "number") return error;
  return new HonuaGrpcError(candidate.code, error.message, "rawMessage" in error ? candidate.rawMessage : undefined, {
    initialMetadata: candidate.headers ?? candidate.initialMetadata,
    trailingMetadata: candidate.trailers ?? candidate.trailer ?? candidate.metadata,
  });
}

/** Attach normalized Honua failure-receipt attributes to a failed span when available. */
export function applyFailureReceiptAttributes(span: OtelSpan | undefined, error: unknown): void {
  if (!span || !isHonuaSdkError(error)) return;
  const receipt = error.receipt;
  if (receipt) {
    span.setAttribute(HONUA_TELEMETRY_FAILURE_KIND_ATTRIBUTE, receipt.kind);
    if (receipt.code) span.setAttribute(HONUA_TELEMETRY_FAILURE_CODE_ATTRIBUTE, receipt.code);
  }
  span.setAttribute(HONUA_TELEMETRY_FAILURE_RETRYABLE_ATTRIBUTE, receipt ? receipt.retryable : error.retryable);
  const requestId = receipt?.correlationId ?? error.requestId;
  if (requestId) span.setAttribute(HONUA_TELEMETRY_REQUEST_ID_ATTRIBUTE, requestId);
}

/** Build initial span attributes for an outbound gRPC call. */
export function buildGrpcSpanAttributes(
  protocol: string,
  operation: string,
  request: Readonly<HonuaGrpcTelemetryRequestContext>,
): Record<string, TelemetryAttributeValue> {
  return {
    [HONUA_TELEMETRY_PROTOCOL_ATTRIBUTE]: protocol,
    [HONUA_TELEMETRY_OPERATION_ATTRIBUTE]: operation,
    [HONUA_TELEMETRY_RPC_SYSTEM_ATTRIBUTE]: "grpc",
    [HONUA_TELEMETRY_RPC_METHOD_ATTRIBUTE]: operation,
    ...(request.service ? { [HONUA_TELEMETRY_RPC_SERVICE_ATTRIBUTE]: request.service } : {}),
  };
}

/** Classify an error into a stable `error.type` attribute value. */
export function classifyTelemetryErrorType(error: unknown): string {
  if (isHonuaSdkError(error)) return error.code;
  if (error instanceof Error && error.name) return error.name;
  return "unknown";
}

/** Extract an HTTP or gRPC numeric status code from a typed SDK error when present. */
export function extractTelemetryStatusCode(error: unknown): number | undefined {
  if (error instanceof HonuaHttpError) return error.statusCode;
  if (error instanceof HonuaAuthError && error.statusCode !== undefined) return error.statusCode;
  if (error instanceof HonuaGrpcError) return error.grpcCode;
  if (isHonuaSdkError(error)) {
    if (error.receipt?.transportStatus !== undefined) return error.receipt.transportStatus;
    if (typeof error.receipt?.protocolCode === "number") return error.receipt.protocolCode;
  }
  return undefined;
}

/** Return W3C trace metadata entries not already present in gRPC/Connect request headers. */
export function collectMissingGrpcTraceMetadata(
  existing: Headers | undefined,
  traceHeaders: Readonly<Record<string, string>>,
): ReadonlyArray<readonly [string, string]> {
  if (!existing) return [];
  return Object.entries(traceHeaders).filter(([key, value]) => Boolean(value) && !existing.has(key));
}

/** Build a Connect-RPC interceptor backed by an existing {@link HonuaTelemetryRecorder}. */
export function buildGrpcTelemetryInterceptor(
  recorder: HonuaTelemetryRecorder,
  activeHandles?: WeakMap<object, HonuaTelemetrySpanHandle>,
): HonuaGrpcInterceptor {
  const startGrpc = recorder.startGrpcRequest;
  if (!startGrpc) return (next) => (req) => next(req);
  return (next) => async (req) => {
    const handle = startGrpc({
      service: req.service?.typeName,
      method: req.method?.name ?? "unknown",
      stream: req.stream,
    });
    const startTime = performance.now();
    for (const [key, value] of collectMissingGrpcTraceMetadata(req.header, handle.traceHeaders)) {
      req.header?.set(key, value);
    }
    activeHandles?.set(req, handle);
    try {
      const response = await next(req);
      activeHandles?.delete(req);
      return finalizeGrpcResponse(response, handle, startTime);
    } catch (error) {
      activeHandles?.delete(req);
      handle.recordError(error, performance.now() - startTime);
      handle.end();
      throw error;
    }
  };
}

function finalizeGrpcResponse<Res>(response: Res, handle: HonuaTelemetrySpanHandle, startTime: number): Res {
  if (isStreamResponse(response)) {
    return { ...response, message: instrumentGrpcStream(response.message, handle, startTime) } as Res;
  }
  handle.recordSuccess(0, performance.now() - startTime);
  handle.end();
  return response;
}

function isStreamResponse(
  response: unknown,
): response is { readonly stream: true; readonly message: AsyncIterable<unknown> } {
  if (!response || typeof response !== "object") return false;
  const candidate = response as { stream?: unknown; message?: unknown };
  return (
    candidate.stream === true &&
    candidate.message != null &&
    typeof (candidate.message as { [Symbol.asyncIterator]?: unknown })[Symbol.asyncIterator] === "function"
  );
}

async function* instrumentGrpcStream<T>(
  source: AsyncIterable<T>,
  handle: HonuaTelemetrySpanHandle,
  startTime: number,
): AsyncGenerator<T, void, undefined> {
  let failed = false;
  try {
    for await (const item of source) {
      yield item;
    }
  } catch (error) {
    failed = true;
    handle.recordError(error, performance.now() - startTime);
    throw error;
  } finally {
    if (!failed) handle.recordSuccess(0, performance.now() - startTime);
    handle.end();
  }
}
