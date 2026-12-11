import {
  HonuaAbortError,
  HonuaAuthError,
  HonuaHttpError,
  HonuaNetworkError,
  HonuaRateLimitError,
  HonuaTimeoutError,
  createFailureReceipt,
  parseRetryAfterMs,
} from "./errors.js";
import type { HonuaOptions } from "./types.js";

const RETRYABLE_STATUSES = new Set([408, 429, 502, 503, 504]);
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRIES = 2;

export interface HttpRequestOptions {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: BodyInit | null;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly retries?: number;
}

export interface HttpTransport {
  readonly baseUrl?: string;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly timeoutMs: number;
  readonly retries: number;
  resolveUrl(pathOrUrl: string): string;
  buildHeaders(extra?: Readonly<Record<string, string>>): Promise<Record<string, string>>;
  request(url: string, options?: HttpRequestOptions): Promise<Response>;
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

export function createHttpTransport(options: HonuaOptions = {}): HttpTransport {
  const rawBase = options.baseUrl ?? options.url;
  const baseUrl = rawBase ? rawBase.replace(/\/+$/, "") : undefined;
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
    return `${baseUrl}/${pathOrUrl.replace(/^\/+/, "")}`;
  }

  async function buildHeaders(extra?: Readonly<Record<string, string>>): Promise<Record<string, string>> {
    const merged: Record<string, string> = {};
    if (options.headers) {
      Object.assign(merged, options.headers);
    }
    if (options.apiKey) {
      merged["X-API-Key"] = options.apiKey;
    }
    if (options.token) {
      const tokenValue = typeof options.token === "function" ? await options.token() : options.token;
      if (tokenValue) {
        merged.Authorization = tokenValue.startsWith("Bearer ") ? tokenValue : `Bearer ${tokenValue}`;
      }
    }
    if (extra) {
      Object.assign(merged, extra);
    }
    return merged;
  }

  async function request(urlOrPath: string, req: HttpRequestOptions = {}): Promise<Response> {
    const url = resolveUrl(urlOrPath);
    const method = req.method ?? "GET";
    const maxRetries = req.retries ?? retries;
    const effectiveTimeout = req.timeoutMs ?? timeoutMs;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (req.signal?.aborted) {
        throw new HonuaAbortError();
      }
      const headers = await buildHeaders(req.headers);
      const controller = new AbortController();
      let timedOut = false;

      const onCallerAbort = () => controller.abort(req.signal?.reason);
      req.signal?.addEventListener("abort", onCallerAbort, { once: true });

      const timer =
        effectiveTimeout > 0
          ? setTimeout(() => {
              timedOut = true;
              controller.abort();
            }, effectiveTimeout)
          : undefined;

      try {
        const response = await fetchImpl(url, {
          method,
          headers,
          body: req.body,
          signal: controller.signal,
        });

        if (response.ok) {
          return response;
        }

        const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
        const shouldRetry = RETRYABLE_STATUSES.has(response.status) && attempt < maxRetries;
        if (shouldRetry) {
          const delay = retryAfterMs ?? Math.min(2_000, 150 * 2 ** attempt);
          await sleep(delay, req.signal);
          continue;
        }

        const body = await readErrorBody(response);
        const msg =
          typeof body === "object" && body !== null && "message" in body && typeof (body as any).message === "string"
            ? (body as any).message
            : response.statusText || `HTTP ${response.status}`;

        const combinedHeaders: Record<string, string> = { ...headers };
        response.headers.forEach((v, k) => {
          combinedHeaders[k] = v;
        });

        if (response.status === 401 || response.status === 403) {
          throw new HonuaAuthError(msg, {
            status: response.status,
            body,
            url,
            method,
            headers: combinedHeaders,
          });
        }
        if (response.status === 429) {
          throw new HonuaRateLimitError(msg, {
            body,
            url,
            method,
            headers: combinedHeaders,
            retryAfterMs,
          });
        }
        throw new HonuaHttpError(response.status, msg, {
          body,
          url,
          method,
          headers: combinedHeaders,
          retryAfterMs,
        });
      } catch (err) {
        if (
          err instanceof HonuaHttpError ||
          err instanceof HonuaAbortError ||
          err instanceof HonuaTimeoutError ||
          err instanceof HonuaNetworkError
        ) {
          throw err;
        }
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
        req.signal?.removeEventListener("abort", onCallerAbort);
      }
    }

    throw new HonuaNetworkError("Exhausted retry budget");
  }

  async function json<T = unknown>(urlOrPath: string, req: HttpRequestOptions = {}): Promise<T> {
    const response = await request(urlOrPath, {
      ...req,
      headers: { Accept: "application/json", ...req.headers },
    });
    return (await response.json()) as T;
  }

  return {
    baseUrl,
    fetchImpl,
    timeoutMs,
    retries,
    resolveUrl,
    buildHeaders,
    request,
    json,
  };
}
