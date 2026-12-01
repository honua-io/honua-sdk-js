/**
 * Minimal shared HTTP helper for the third-party geocoding / routing provider
 * adapters. Mirrors the request semantics of the SDK's core clients — timeout
 * composition and the typed error envelope (`HonuaTimeoutError`,
 * `HonuaAbortError`, `HonuaNetworkError`, `HonuaHttpError`) — without pulling
 * the full request pipeline into these small subpath bundles.
 *
 * Unlike `HonuaGeocodingClient`, provider adapters never attach Honua
 * credentials, so the default fetch redirect behavior is safe here.
 *
 * @packageDocumentation
 */

import {
  HonuaAbortError,
  HonuaAuthError,
  HonuaHttpError,
  HonuaNetworkError,
  HonuaTimeoutError,
} from "../core/errors.js";

/** Transport options shared by every provider adapter. @experimental */
export interface ProviderTransportOptions {
  /** Custom fetch implementation (testing, interception, auth bridges). */
  fetchFn?: typeof fetch;
  /** Per-request timeout in milliseconds. */
  timeoutMs?: number;
}

/** @internal */
export interface ProviderRequestInit extends ProviderTransportOptions {
  /** Extra request headers (e.g. a Nominatim-policy `User-Agent`). */
  headers?: Record<string, string>;
  /** Label used in error messages, e.g. `"nominatim geocode"`. */
  label: string;
  /** Caller cancellation, composed with the provider timeout. */
  signal?: AbortSignal;
}

/**
 * GET a JSON document with the SDK's typed error mapping.
 *
 * @internal
 */
export async function providerGetJson<T>(url: string, init: ProviderRequestInit): Promise<T> {
  return providerRequestJson<T>(url, { method: "GET" }, init);
}

/**
 * POST a JSON body and read a JSON document with the same typed error mapping as {@link providerGetJson}.
 *
 * @internal
 */
export async function providerPostJson<T>(url: string, body: unknown, init: ProviderRequestInit): Promise<T> {
  return providerRequestJson<T>(
    url,
    { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } },
    init,
  );
}

interface ProviderRequestShape {
  readonly method: "GET" | "POST";
  readonly body?: string;
  readonly headers?: Record<string, string>;
}

async function providerRequestJson<T>(url: string, shape: ProviderRequestShape, init: ProviderRequestInit): Promise<T> {
  // Bind to `globalThis` at call time: invoking an unbound `window.fetch`
  // throws "TypeError: Illegal invocation" in browsers.
  const fetchFn = (init.fetchFn ?? fetch).bind(globalThis);
  const controller = new AbortController();
  if (init.signal?.aborted) throw new HonuaAbortError();
  const abortFromCaller = () => controller.abort();
  init.signal?.addEventListener("abort", abortFromCaller, { once: true });
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  if (init.timeoutMs !== undefined) {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, init.timeoutMs);
  }

  try {
    const response = await fetchFn(url, {
      method: shape.method,
      headers: { Accept: "application/json", ...shape.headers, ...init.headers },
      ...(shape.body === undefined ? {} : { body: shape.body }),
      signal: controller.signal,
    });
    return await readProviderResponse<T>(response, init.label);
  } catch (err: unknown) {
    throw providerRequestFailure(err, { aborted: controller.signal.aborted, timedOut, init });
  } finally {
    init.signal?.removeEventListener("abort", abortFromCaller);
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }
}

interface ProviderRequestState {
  readonly aborted: boolean;
  readonly timedOut: boolean;
  readonly init: ProviderRequestInit;
}

/** The typed SDK error for a failed provider request: timeout, abort, HTTP or network. */
function providerRequestFailure(err: unknown, { aborted, timedOut, init }: ProviderRequestState): Error {
  if (aborted) {
    return timedOut && !init.signal?.aborted && init.timeoutMs !== undefined
      ? new HonuaTimeoutError(init.timeoutMs)
      : new HonuaAbortError();
  }
  if (err instanceof Error && err.name === "AbortError") return new HonuaAbortError();
  if (err instanceof HonuaHttpError || err instanceof HonuaAuthError || err instanceof HonuaNetworkError) return err;
  return new HonuaNetworkError(
    err instanceof Error
      ? `${init.label} request failed: ${err.message}`
      : `${init.label} request failed due to a network error`,
    err,
  );
}

async function readProviderResponse<T>(response: Response, label: string): Promise<T> {
  if (!response.ok) {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = await response.text().catch(() => null);
    }
    throw new HonuaHttpError(response.status, `${label} request failed with status ${response.status}`, body, {
      responseHeaders: response.headers,
    });
  }
  try {
    return (await response.json()) as T;
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    throw new HonuaNetworkError(`${label} response was not valid JSON`, err);
  }
}

/** Strip trailing slashes so adapters can join paths deterministically. @internal */
export function trimProviderBaseUrl(baseUrl: string): string {
  let end = baseUrl.length;
  while (end > 0 && baseUrl[end - 1] === "/") {
    end -= 1;
  }
  const trimmed = baseUrl.slice(0, end);
  if (!trimmed) {
    throw new Error("Provider baseUrl must be a non-empty URL (no default third-party endpoint is baked in).");
  }
  return trimmed;
}

/** Stringify provider attributes to the contract `Record<string, string | null>` shape. @internal */
export function stringifyProviderAttributes(attrs: Record<string, unknown>): Record<string, string | null> {
  const result: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined) {
      continue;
    }
    result[key] = value === null ? null : String(value);
  }
  return result;
}
