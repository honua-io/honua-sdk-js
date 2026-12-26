import { redactHeaders, redactText, redactUrl } from "./redaction.js";
import type { FailureKind, HonuaFailureReceipt, HonuaFieldFailure } from "./types.js";

const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 502, 503, 504]);

export interface HonuaErrorOptions extends ErrorOptions {
  readonly kind?: FailureKind;
  readonly code?: string;
  readonly retryable?: boolean;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly url?: string;
  readonly method?: string;
  readonly headers?: Headers | Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly fieldErrors?: readonly HonuaFieldFailure[];
  readonly correlationId?: string;
  readonly requestId?: string;
  /** Extra facts for the receipt. */
  readonly details?: Readonly<Record<string, unknown>>;
  readonly receipt?: HonuaFailureReceipt;
}

/** Whether a status asks for a new sign-in, rather than saying that this user may not have something. */
export const isTokenRefusal = (status = 0): boolean => [401, 498, 499].includes(status);

export function classifyHttpStatus(status: number): FailureKind {
  if (status === 401 || status === 403 || status === 498 || status === 499) return "auth";
  if (status === 404 || status === 410) return "not_found";
  if (status === 408 || status === 504) return "timeout";
  if (status === 409) return "conflict";
  if (status === 422 || status === 400) return "validation";
  if (status === 429) return "rate_limit";
  if (status === 501) return "capability";
  return "http";
}

export function parseRetryAfterMs(headerValue: string | null | undefined): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;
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

export function createFailureReceipt(
  input: HonuaErrorOptions & { readonly kind: FailureKind; readonly code: string },
): HonuaFailureReceipt {
  const safeHeaders = input.headers ? redactHeaders(input.headers) : undefined;
  const correlationId =
    input.correlationId ??
    input.requestId ??
    safeHeaders?.["x-request-id"] ??
    safeHeaders?.["x-correlation-id"] ??
    undefined;
  const { kind, code, status, retryAfterMs, method, details } = input;
  const known = {
    status,
    retryAfterMs,
    correlationId,
    requestId: input.requestId ?? correlationId,
    url: input.url && redactUrl(input.url),
    method,
    headers: safeHeaders,
    details,
  };
  const isKnown = ([, value]: [string, unknown]) =>
    value !== undefined && value !== "" && (typeof value !== "object" || Object.keys(value as object).length > 0);
  return {
    kind,
    code,
    retryable: input.retryable ?? RETRYABLE_HTTP_STATUSES.has(status ?? 0),
    ...Object.fromEntries(Object.entries(known).filter(isKnown)),
    fieldErrors: input.fieldErrors ?? [],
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
    const { kind, code, retryable, status, retryAfterMs } = this;
    this.receipt = options.receipt ?? createFailureReceipt({ ...options, kind, code, retryable, status, retryAfterMs });
  }
}

export interface HonuaHttpErrorOptions extends Omit<HonuaErrorOptions, "status"> {
  readonly body?: unknown;
  readonly serverCode?: string;
  readonly serverDetails?: readonly string[];
}

export class HonuaHttpError extends HonuaError {
  readonly #body: unknown;
  /** Error code as the server sent it, such as `498` or `InvalidParameterValue`. */
  readonly serverCode?: string;
  /** Explanations the server added to its message; they are part of `message` too. */
  readonly serverDetails: readonly string[];

  constructor(status: number, message: string, options: HonuaHttpErrorOptions = {}) {
    super(message, {
      ...options,
      status,
      kind: options.kind ?? classifyHttpStatus(status),
      code: options.code ?? `honua.http.${status}`,
      retryable: options.retryable ?? RETRYABLE_HTTP_STATUSES.has(status),
    });
    this.name = "HonuaHttpError";
    this.#body = options.body;
    this.serverCode = options.serverCode;
    this.serverDetails = options.serverDetails ?? [];
  }

  /** The reply as the server sent it. It may hold credentials, so it is left out when the error is logged. */
  get body(): unknown {
    return this.#body;
  }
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
    });
    this.name = "HonuaValidationError";
  }
}

export function isHonuaError(value: unknown): value is HonuaError {
  return value instanceof HonuaError;
}

export function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new HonuaAbortError(undefined, { cause: signal.reason });
}
