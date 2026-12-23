import { headersWithinOrigin, sameOrigin, withinPageOrigin } from "./credential-scope.js";
import {
  HonuaAbortError,
  HonuaAuthError,
  HonuaError,
  HonuaHttpError,
  HonuaNetworkError,
  HonuaRateLimitError,
  HonuaTimeoutError,
  HonuaValidationError,
  createFailureReceipt,
  parseRetryAfterMs,
} from "./errors.js";
import { fetchWithinScope } from "./redirects.js";
import type { HonuaClient, HonuaFieldFailure, HonuaOptions, HonuaSource } from "./types.js";

const RETRYABLE_STATUSES = new Set([408, 429, 502, 503, 504]);
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRIES = 2;

export interface HttpRequestOptions {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** Address the headers were set for, when it is not the requested one; only its origin receives them. */
  readonly headersFor?: string;
  readonly body?: BodyInit | null;
  readonly signal?: AbortSignal;
  readonly cache?: RequestCache;
  readonly timeoutMs?: number;
  readonly retries?: number;
}

export interface HttpTransport {
  readonly defaultLayerProtocol: "grpc" | "geoservices";
  readonly baseUrl?: string;
  readonly timeoutMs: number;
  readonly retries: number;
  resolveUrl(pathOrUrl: string): string;
  request<T = Response>(
    url: string,
    options?: HttpRequestOptions,
    consume?: (response: Response) => Promise<T>,
  ): Promise<T>;
  json<T = unknown>(url: string, options?: HttpRequestOptions): Promise<T>;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new HonuaAbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new HonuaAbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function extractStructuredErrorBody(body: unknown): {
  readonly code?: string;
  readonly fieldErrors?: readonly HonuaFieldFailure[];
  readonly correlationId?: string;
  readonly requestId?: string;
  readonly details?: Readonly<Record<string, unknown>>;
} {
  if (!body || typeof body !== "object") return {};
  const record = body as Record<string, unknown>;
  const nestedReceipt =
    record.receipt && typeof record.receipt === "object" ? (record.receipt as Record<string, unknown>) : undefined;

  const code =
    typeof record.code === "string"
      ? record.code
      : typeof nestedReceipt?.code === "string"
        ? nestedReceipt.code
        : undefined;

  const rawFieldErrors = Array.isArray(record.fieldErrors)
    ? record.fieldErrors
    : Array.isArray(nestedReceipt?.fieldErrors)
      ? nestedReceipt.fieldErrors
      : undefined;
  const fieldErrors: HonuaFieldFailure[] | undefined = rawFieldErrors
    ?.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map((item) => ({
      ...(typeof item.code === "string" ? { code: item.code } : {}),
      ...(typeof item.path === "string" ? { path: item.path } : {}),
      ...(typeof item.field === "string" ? { field: item.field } : {}),
      ...(typeof item.itemIndex === "number" ? { itemIndex: item.itemIndex } : {}),
      ...(typeof item.message === "string" ? { message: item.message } : {}),
    }));

  const requestId =
    typeof record.requestId === "string"
      ? record.requestId
      : typeof nestedReceipt?.requestId === "string"
        ? nestedReceipt.requestId
        : undefined;
  const correlationId =
    typeof record.correlationId === "string"
      ? record.correlationId
      : typeof nestedReceipt?.correlationId === "string"
        ? nestedReceipt.correlationId
        : requestId;

  const details: Record<string, unknown> = {};
  if (record.details && typeof record.details === "object" && !Array.isArray(record.details)) {
    Object.assign(details, record.details as Record<string, unknown>);
  }
  for (const key of ["serverFeature", "serverVersion", "clientVersion", "expectedVersion", "conflict"] as const) {
    if (key in record && record[key] !== undefined) {
      details[key] = record[key];
    }
  }

  return {
    ...(code ? { code } : {}),
    ...(fieldErrors && fieldErrors.length > 0 ? { fieldErrors } : {}),
    ...(correlationId ? { correlationId } : {}),
    ...(requestId ? { requestId } : {}),
    ...(Object.keys(details).length > 0 ? { details } : {}),
  };
}

async function readErrorBody(response: Response): Promise<unknown> {
  const contentType = response.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("json")) {
      return await response.json();
    }
    return await response.text();
  } catch {
    return undefined;
  }
}

export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
}

/** Keep relative endpoints relative and leave the query and fragment intact. */
export function operationPath(base: string, operation: string): string {
  if (!operation) return base;
  const split = base.search(/[?#]/);
  const path = trimTrailingSlashes(split < 0 ? base : base.slice(0, split));
  const suffix = split < 0 ? "" : base.slice(split);
  const hostOnly = /^(?:\w+:)?\/\/[^/]+$/.test(path);
  const present = !hostOnly && path.toLowerCase().endsWith(`/${operation.toLowerCase()}`);
  return (present ? path : `${path}/${operation}`) + suffix;
}

export function operationUrl(base: string, operation: string): URL {
  return new URL(operationPath(base, operation));
}

function trimLeadingSlashes(value: string): string {
  let start = 0;
  while (start < value.length && value.charCodeAt(start) === 47) {
    start += 1;
  }
  return start === 0 ? value : value.slice(start);
}

export function trimSlashes(value: string): string {
  return trimLeadingSlashes(trimTrailingSlashes(value));
}

const CLIENT_TRANSPORTS = new WeakMap<object, HttpTransport>();

export function bindClientTransport(client: HonuaClient, transport: HttpTransport): void {
  CLIENT_TRANSPORTS.set(client, transport);
}

export function clientTransport(client: HonuaClient): HttpTransport {
  const transport = CLIENT_TRANSPORTS.get(client);
  if (!transport) throw new HonuaValidationError("Expected the client returned by createHonua()");
  return transport;
}

/** How a source reaches its address, for tiles and statistics requested on its behalf. */
export interface SourceAccess {
  readonly transport: HttpTransport;
  readonly headers?: Readonly<Record<string, string>>;
}

const SOURCE_ACCESS = new WeakMap<object, SourceAccess>();

export function withSourceAccess<S extends HonuaSource<any>>(source: S, access: SourceAccess): S {
  SOURCE_ACCESS.set(source, access);
  return source;
}

export const sourceAccess = (source: HonuaSource<any>): SourceAccess | undefined => SOURCE_ACCESS.get(source);

export function createHttpTransport(options: HonuaOptions = {}): HttpTransport {
  const rawBase = options.baseUrl ?? options.url;
  const baseUrl = rawBase ? trimTrailingSlashes(rawBase) : undefined;
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = options.retries ?? DEFAULT_RETRIES;

  function resolveUrl(pathOrUrl: string): string {
    if (/^(?:https?|wss?):\/\//i.test(pathOrUrl)) {
      return pathOrUrl;
    }
    if (!baseUrl) {
      return pathOrUrl;
    }
    return `${baseUrl}/${trimLeadingSlashes(pathOrUrl)}`;
  }

  async function signInHeaders(): Promise<Record<string, string>> {
    const merged: Record<string, string> = { ...options.headers };
    if (options.apiKey) {
      merged["X-API-Key"] = options.apiKey;
    }
    if (options.token) {
      const tokenValue = typeof options.token === "function" ? await options.token() : options.token;
      if (tokenValue) {
        merged.Authorization = tokenValue.startsWith("Bearer ") ? tokenValue : `Bearer ${tokenValue}`;
      }
    }
    return merged;
  }

  async function buildHeaders(target: string, requested: string, req: HttpRequestOptions) {
    const isConfiguredServer = baseUrl ? sameOrigin(target, baseUrl) : withinPageOrigin(target);
    const signIn = isConfiguredServer ? await signInHeaders() : {};
    return { ...signIn, ...headersWithinOrigin(req.headers, req.headersFor ?? requested, target) };
  }

  async function executeRequest<T>(
    urlOrPath: string,
    req: HttpRequestOptions = {},
    consume?: (response: Response) => Promise<T>,
  ): Promise<T> {
    const requestedUrl = resolveUrl(urlOrPath);
    const method = req.method ?? "GET";
    const maxRetries = req.retries ?? retries;
    const effectiveTimeout = req.timeoutMs ?? timeoutMs;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (req.signal?.aborted) {
        throw new HonuaAbortError();
      }
      let url = requestedUrl;
      let headers = await buildHeaders(url, requestedUrl, req);
      let timedOut = false;
      let keepSignalConnected = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onCallerAbort: (() => void) | undefined;
      let fetchSignal: AbortSignal | undefined = req.signal;

      if (effectiveTimeout > 0) {
        const timeoutController = new AbortController();
        timer = setTimeout(() => {
          timedOut = true;
          timeoutController.abort();
        }, effectiveTimeout);

        if (req.signal) {
          if (typeof AbortSignal.any === "function") {
            fetchSignal = AbortSignal.any([req.signal, timeoutController.signal]);
          } else {
            onCallerAbort = () => timeoutController.abort(req.signal?.reason);
            req.signal.addEventListener("abort", onCallerAbort, { once: true });
            fetchSignal = timeoutController.signal;
          }
        } else {
          fetchSignal = timeoutController.signal;
        }
      }

      try {
        const response = await fetchWithinScope({
          url,
          headers,
          init: { method, body: req.body, signal: fetchSignal, ...(req.cache ? { cache: req.cache } : {}) },
          fetchImpl,
          headersFor: async (target) => {
            headers = await buildHeaders(target, requestedUrl, req);
            url = target;
            return headers;
          },
        });

        if (response.ok) {
          if (consume) {
            return await consume(response);
          }
          keepSignalConnected = true;
          return response as unknown as T;
        }

        const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
        const shouldRetry = RETRYABLE_STATUSES.has(response.status) && attempt < maxRetries;
        if (shouldRetry) {
          const delay = retryAfterMs ?? Math.min(2_000, 150 * 2 ** attempt);
          await sleep(delay, req.signal);
          continue;
        }

        const body = await readErrorBody(response);
        const structured = extractStructuredErrorBody(body);
        const msg =
          typeof body === "object" && body !== null && "message" in body && typeof (body as any).message === "string"
            ? (body as any).message
            : response.statusText || `HTTP ${response.status}`;

        const combinedHeaders: Record<string, string> = { ...headers };
        response.headers.forEach((v, k) => {
          combinedHeaders[k] = v;
        });

        const sharedErrorOpts = {
          body,
          url,
          method,
          headers: combinedHeaders,
          ...(structured.code ? { code: structured.code } : {}),
          ...(structured.fieldErrors ? { fieldErrors: structured.fieldErrors } : {}),
          ...(structured.correlationId ? { correlationId: structured.correlationId } : {}),
          ...(structured.requestId ? { requestId: structured.requestId } : {}),
          ...(structured.details ? { details: structured.details } : {}),
        };

        if (response.status === 401 || response.status === 403) {
          throw new HonuaAuthError(msg, {
            ...sharedErrorOpts,
            status: response.status,
          });
        }
        if (response.status === 429) {
          throw new HonuaRateLimitError(msg, {
            ...sharedErrorOpts,
            retryAfterMs,
          });
        }
        throw new HonuaHttpError(response.status, msg, {
          ...sharedErrorOpts,
          retryAfterMs,
        });
      } catch (err) {
        if (err instanceof HonuaError) throw err;
        if (req.signal?.aborted) {
          throw new HonuaAbortError("Request aborted", { cause: err });
        }
        if (timedOut) {
          if (attempt < maxRetries) {
            await sleep(Math.min(2_000, 150 * 2 ** attempt), req.signal);
            continue;
          }
          throw new HonuaTimeoutError(effectiveTimeout, {
            cause: err,
            receipt: createFailureReceipt({
              kind: "timeout",
              code: "honua.timeout",
              retryable: true,
              url,
              method,
              headers,
            }),
          });
        }
        if (attempt < maxRetries) {
          await sleep(Math.min(2_000, 150 * 2 ** attempt), req.signal);
          continue;
        }
        throw new HonuaNetworkError(err instanceof Error ? err.message : "Network request failed", {
          cause: err,
          receipt: createFailureReceipt({
            kind: "network",
            code: "honua.network",
            retryable: true,
            url,
            method,
            headers,
          }),
        });
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (onCallerAbort && !keepSignalConnected) {
          req.signal?.removeEventListener("abort", onCallerAbort);
        }
      }
    }

    throw new HonuaNetworkError("Exhausted retry budget");
  }

  function json<T = unknown>(urlOrPath: string, req: HttpRequestOptions = {}): Promise<T> {
    return executeRequest<T>(
      urlOrPath,
      {
        ...req,
        headers: { Accept: "application/json", ...req.headers },
      },
      (response) => response.json() as Promise<T>,
    );
  }

  return {
    baseUrl,
    defaultLayerProtocol: options.transport === "grpc-web" ? "grpc" : "geoservices",
    timeoutMs,
    retries,
    resolveUrl,
    request: executeRequest,
    json,
  };
}
