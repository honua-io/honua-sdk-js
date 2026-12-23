import { redactHeaders, redactText, redactUrl } from "./redaction.js";
import type { FailureKind, HonuaFailureReceipt, HonuaFieldFailure } from "./types.js";

const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 502, 503, 504]);

export interface HonuaErrorOptions extends ErrorOptions {
  readonly kind?: FailureKind;
  readonly code?: string;
  readonly retryable?: boolean;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly receipt?: HonuaFailureReceipt;
}

export function classifyHttpStatus(status: number): FailureKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 408) return "timeout";
  if (status === 409) return "conflict";
  if (status === 422 || status === 400) return "validation";
  if (status === 429) return "rate_limit";
  if (status === 501) return "capability";
  return "http";
}

export function parseRetryAfterMs(headerValue: string | null | undefined): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return undefined;
}

export function createFailureReceipt(input: {
  readonly kind: FailureKind;
  readonly code: string;
  readonly retryable?: boolean;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly correlationId?: string;
  readonly requestId?: string;
  readonly url?: string;
  readonly method?: string;
  readonly headers?: Headers | Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly fieldErrors?: readonly HonuaFieldFailure[];
  readonly details?: Readonly<Record<string, unknown>>;
}): HonuaFailureReceipt {
  const safeHeaders = input.headers ? redactHeaders(input.headers) : undefined;
  const correlationId =
    input.correlationId ??
    input.requestId ??
    safeHeaders?.["x-request-id"] ??
    safeHeaders?.["x-correlation-id"] ??
    undefined;
  const requestId = input.requestId ?? correlationId;
  return {
    kind: input.kind,
    code: input.code,
    retryable: input.retryable ?? (input.status !== undefined && RETRYABLE_HTTP_STATUSES.has(input.status)),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.retryAfterMs !== undefined ? { retryAfterMs: input.retryAfterMs } : {}),
    ...(correlationId ? { correlationId } : {}),
    ...(requestId ? { requestId } : {}),
    ...(input.url ? { url: redactUrl(input.url) } : {}),
    ...(input.method ? { method: input.method } : {}),
    ...(safeHeaders && Object.keys(safeHeaders).length > 0 ? { headers: safeHeaders } : {}),
    fieldErrors: input.fieldErrors ?? [],
    ...(input.details && Object.keys(input.details).length > 0 ? { details: input.details } : {}),
    timestamp: new Date().toISOString(),
  };
}

export class HonuaError extends Error {
  readonly kind: FailureKind;
  readonly code: string;
  readonly retryable: boolean;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly receipt: HonuaFailureReceipt;

  constructor(message: string, options: HonuaErrorOptions = {}) {
    super(redactText(message), options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "HonuaError";
    this.kind = options.kind ?? options.receipt?.kind ?? "http";
    this.code = options.code ?? options.receipt?.code ?? "honua.error";
    this.retryable = options.retryable ?? options.receipt?.retryable ?? false;
    this.status = options.status ?? options.receipt?.status;
    this.retryAfterMs = options.retryAfterMs ?? options.receipt?.retryAfterMs;
    this.receipt =
      options.receipt ??
      createFailureReceipt({
        kind: this.kind,
        code: this.code,
        retryable: this.retryable,
        status: this.status,
        retryAfterMs: this.retryAfterMs,
      });
  }
}

export interface HonuaHttpErrorOptions extends Omit<HonuaErrorOptions, "status"> {
  readonly body?: unknown;
  readonly url?: string;
  readonly method?: string;
  readonly headers?: Headers | Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly fieldErrors?: readonly HonuaFieldFailure[];
  readonly correlationId?: string;
  readonly requestId?: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

export class HonuaHttpError extends HonuaError {
  readonly body?: unknown;

  constructor(status: number, message: string, options: HonuaHttpErrorOptions = {}) {
    const kind = options.kind ?? classifyHttpStatus(status);
    const retryable = options.retryable ?? RETRYABLE_HTTP_STATUSES.has(status);
    const code = options.code ?? `honua.http.${status}`;
    const receipt =
      options.receipt ??
      createFailureReceipt({
        kind,
        code,
        retryable,
        status,
        retryAfterMs: options.retryAfterMs,
        correlationId: options.correlationId,
        requestId: options.requestId,
        url: options.url,
        method: options.method,
        headers: options.headers,
        fieldErrors: options.fieldErrors,
        details: options.details,
      });
    super(message, {
      ...options,
      kind,
      code,
      retryable,
      status,
      receipt,
    });
    this.name = "HonuaHttpError";
    this.body = options.body;
  }
}

/** GeoServices REST can return a failure envelope with HTTP 200. */
export function rejectServiceError(
  body: Readonly<Record<string, unknown>>,
  request: { readonly method: string; readonly url?: string },
): void {
  if (body.error == null) return;
  const { code, message } = Object(body.error) as { readonly code?: unknown; readonly message?: unknown };
  const status = typeof code === "number" ? code : 502;
  throw new HonuaHttpError(status, typeof message === "string" ? message : "GeoServices request failed", {
    ...request,
    body,
  });
}

export class HonuaAuthError extends HonuaHttpError {
  constructor(message: string, options: Omit<HonuaHttpErrorOptions, "kind"> & { readonly status?: number } = {}) {
    super(options.status ?? 401, message, {
      ...options,
      kind: "auth",
      code: options.code ?? "honua.auth.unauthorized",
      retryable: false,
    });
    this.name = "HonuaAuthError";
  }
}

export class HonuaRateLimitError extends HonuaHttpError {
  constructor(message = "Rate limit exceeded", options: Omit<HonuaHttpErrorOptions, "kind"> = {}) {
    super(429, message, {
      ...options,
      kind: "rate_limit",
      code: options.code ?? "honua.http.rate_limit",
      retryable: true,
    });
    this.name = "HonuaRateLimitError";
  }
}

export class HonuaTimeoutError extends HonuaError {
  readonly timeoutMs: number;

  constructor(timeoutMs: number, options: Omit<HonuaErrorOptions, "kind"> = {}) {
    super(`Request timed out after ${timeoutMs}ms`, {
      ...options,
      kind: "timeout",
      code: options.code ?? "honua.timeout",
      retryable: true,
      receipt:
        options.receipt ??
        createFailureReceipt({
          kind: "timeout",
          code: options.code ?? "honua.timeout",
          retryable: true,
        }),
    });
    this.name = "HonuaTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export class HonuaNetworkError extends HonuaError {
  constructor(message: string, options: Omit<HonuaErrorOptions, "kind"> = {}) {
    super(message, {
      ...options,
      kind: "network",
      code: options.code ?? "honua.network",
      retryable: true,
      receipt:
        options.receipt ??
        createFailureReceipt({
          kind: "network",
          code: options.code ?? "honua.network",
          retryable: true,
        }),
    });
    this.name = "HonuaNetworkError";
  }
}

export class HonuaAbortError extends HonuaError {
  constructor(message = "Request aborted", options: Omit<HonuaErrorOptions, "kind"> = {}) {
    super(message, {
      ...options,
      kind: "aborted",
      code: options.code ?? "honua.aborted",
      retryable: false,
      receipt:
        options.receipt ??
        createFailureReceipt({
          kind: "aborted",
          code: options.code ?? "honua.aborted",
          retryable: false,
        }),
    });
    this.name = "HonuaAbortError";
  }
}

export class HonuaCapabilityNotSupportedError extends HonuaError {
  readonly capability: string;
  readonly protocol: string;
  readonly sourceId?: string;

  constructor(capability: string, protocol: string, sourceId?: string) {
    const suffix = sourceId ? ` on source "${sourceId}"` : "";
    super(`Capability "${capability}" is not supported by protocol "${protocol}"${suffix}`, {
      kind: "capability",
      code: "honua.capability.unsupported",
      retryable: false,
      receipt: createFailureReceipt({
        kind: "capability",
        code: "honua.capability.unsupported",
        retryable: false,
      }),
    });
    this.name = "HonuaCapabilityNotSupportedError";
    this.capability = capability;
    this.protocol = protocol;
    this.sourceId = sourceId;
  }
}

export class HonuaValidationError extends HonuaError {
  constructor(message: string, options: Omit<HonuaErrorOptions, "kind"> = {}) {
    super(message, {
      ...options,
      kind: "validation",
      code: options.code ?? "honua.validation",
      retryable: false,
      receipt:
        options.receipt ??
        createFailureReceipt({
          kind: "validation",
          code: options.code ?? "honua.validation",
          retryable: false,
        }),
    });
    this.name = "HonuaValidationError";
  }
}

export function isHonuaError(value: unknown): value is HonuaError {
  return value instanceof HonuaError;
}
