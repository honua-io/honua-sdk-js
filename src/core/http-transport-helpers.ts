import { lifetimeBoundedSkew } from "./auth/token-endpoint.js";
import type { HonuaCacheValidator } from "./cache-state.js";
import { createHonuaCacheState } from "./cache-state.js";
import { HonuaAuthError, HonuaHttpError, HonuaNetworkError, HonuaTimeoutError } from "./errors.js";
import { trimTrailingSlashes } from "./path-utils.js";
import { readBoundedResponseBytes } from "./response-body.js";
import type {
  HonuaAuthCredentials,
  HonuaAuthCredentialsProvider,
  HonuaAuthProvider,
  HonuaAuthRefreshReason,
  HonuaClientOptions,
  HonuaRequestContext,
  HonuaRequestMutation,
} from "./types.js";
import { mergeHeaders } from "./wire-shared.js";

export const MAX_SAFE_REDIRECTS = 20;
export const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
export const DEFAULT_AUTH_REFRESH_SKEW_MS = 60_000;
export const DEFAULT_METADATA_CACHE_MAX_ENTRIES = 256;

export interface NormalizedAuthProvider {
  getCredentials: HonuaAuthCredentialsProvider;
  revokeCredentials?: HonuaAuthProvider["revokeCredentials"];
  onInvalidate?: HonuaAuthProvider["onInvalidate"];
}

export interface CachedAuthCredentials {
  credentials: HonuaAuthCredentials;
  expiresAtMs: number | undefined;
  receivedAtMs?: number;
}

export interface MetadataCacheEntry<T = unknown> {
  body: T;
  cachedAtMs: number;
  keyFingerprint: string;
  validator?: HonuaCacheValidator;
  sourceUpdatedAt?: string;
}

interface PreservedResponseSemantics {
  readonly url: string;
  readonly type: Response["type"];
  readonly redirected: boolean;
}

export function normalizeBaseUrl(baseUrl: string): string {
  return trimTrailingSlashes(baseUrl);
}

export function normalizePath(path: string): string {
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  return path.startsWith("/") ? path : `/${path}`;
}

export function isAbsoluteHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

export function isProtocolRelativeUrl(value: string): boolean {
  return value.startsWith("//") || value.startsWith("/\\");
}

export function resolveRequestUrl(baseUrl: string, path: string): string {
  if (isAbsoluteHttpUrl(path)) {
    if (!isAbsoluteHttpUrl(baseUrl)) {
      throw new Error("Absolute request URLs are not allowed when baseUrl is relative.");
    }
    const baseOrigin = new URL(baseUrl).origin;
    const requestUrl = new URL(path);
    if (requestUrl.origin !== baseOrigin) {
      throw new Error(`Cross-origin request URL is not allowed: ${path}`);
    }
    return requestUrl.toString();
  }
  if (!isAbsoluteHttpUrl(baseUrl) && isProtocolRelativeUrl(path)) {
    throw new Error(`Protocol-relative request URL is not allowed: ${path}`);
  }
  return `${baseUrl}${path}`;
}

/** Check a URL already built from `baseUrl`; keep absolute URLs on the base origin. */
export function guardTransportRequestUrl(baseUrl: string, url: string): string {
  if (isAbsoluteHttpUrl(url)) return resolveRequestUrl(baseUrl, url);
  if (isProtocolRelativeUrl(url)) {
    throw new Error(`Protocol-relative request URL is not allowed: ${url}`);
  }
  return url;
}

/** Resolve a redirect `Location` against the source URL and enforce base-origin containment. */
export function resolveRedirectUrl(baseUrl: string, fromUrl: string, location: string | null): string {
  if (!location) {
    throw new Error("Redirect response is missing a Location header.");
  }
  let target: URL;
  try {
    target = new URL(location, fromUrl);
  } catch {
    throw new Error(`Redirect response has an invalid Location header: ${location}`);
  }
  return resolveRequestUrl(baseUrl, target.toString());
}

export function normalizeInterceptorRequestUrl(baseUrl: string, url: string): string {
  if (isAbsoluteHttpUrl(url)) return resolveRequestUrl(baseUrl, url);
  if (!isAbsoluteHttpUrl(baseUrl)) {
    if (isProtocolRelativeUrl(url)) {
      throw new Error(`Protocol-relative request URL is not allowed: ${url}`);
    }
    return url;
  }
  return resolveRequestUrl(baseUrl, normalizePath(url));
}

export async function parseResponseBody(
  response: Response,
  options: { readonly maxResponseBytes?: number; readonly mode?: "strict-json" | "permissive" } = {},
): Promise<unknown> {
  const text =
    options.maxResponseBytes === undefined
      ? await response.text()
      : new TextDecoder().decode(await readBoundedResponseBytes(response, options.maxResponseBytes));
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    if (options.mode === "strict-json") {
      throw new HonuaHttpError(
        response.status,
        "Expected a JSON response",
        { raw: text },
        { responseHeaders: response.headers },
      );
    }
    return { raw: text };
  }
}

const DEFAULT_JSON_RESPONSE_MAX_BYTES = 64 * 1024 * 1024;

export async function parseSuccessfulJsonBody(
  response: Response,
  options: { readonly maxResponseBytes?: number; readonly signal?: AbortSignal } = {},
): Promise<unknown> {
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_JSON_RESPONSE_MAX_BYTES;
  const prepared = options.signal
    ? bufferedResponse(response, await readBoundedResponseBytes(response, maxResponseBytes, options.signal))
    : response;
  return parseResponseBody(prepared, { maxResponseBytes, mode: "strict-json" });
}

export function bufferedResponse(source: Response, bytes: Uint8Array): Response {
  const body = source.status === 204 || source.status === 205 || source.status === 304 ? null : bytes.slice();
  return new Response(body, {
    status: source.status,
    statusText: source.statusText,
    headers: source.headers,
  });
}

export function applyRequestMutation(
  request: HonuaRequestContext,
  mutation: HonuaRequestMutation,
): HonuaRequestContext {
  const nextInit =
    mutation.init === undefined
      ? request.init
      : {
          ...request.init,
          ...mutation.init,
          headers: mergeHeaders(request.init.headers, mutation.init.headers),
        };
  return {
    url: mutation.url ?? request.url,
    path: request.path,
    method: mutation.method ?? request.method,
    init: { ...nextInit, method: mutation.method ?? request.method },
  };
}

export function cloneRequestContext(request: HonuaRequestContext): HonuaRequestContext {
  return {
    ...request,
    init: {
      ...request.init,
      headers: mergeHeaders(request.init.headers),
    },
  };
}

export function preserveResponseSemantics(response: Response, source: Response): Response {
  return decorateResponseSemantics(
    response,
    Object.freeze({ url: source.url, type: source.type, redirected: source.redirected }),
  );
}

function decorateResponseSemantics(response: Response, semantics: PreservedResponseSemantics): Response {
  const nativeClone = response.clone.bind(response);
  Object.defineProperties(response, {
    url: { configurable: true, value: semantics.url },
    type: { configurable: true, value: semantics.type },
    redirected: { configurable: true, value: semantics.redirected },
    clone: {
      configurable: true,
      value: () => decorateResponseSemantics(nativeClone(), semantics),
    },
  });
  return response;
}

export function normalizeAuthProvider(
  auth: HonuaClientOptions["auth"] | undefined,
): NormalizedAuthProvider | undefined {
  if (!auth) return undefined;
  if (typeof auth === "function") return { getCredentials: auth };
  return {
    getCredentials: (context) => auth.getCredentials(context),
    ...(auth.revokeCredentials ? { revokeCredentials: auth.revokeCredentials.bind(auth) } : {}),
    ...(auth.onInvalidate ? { onInvalidate: auth.onInvalidate.bind(auth) } : {}),
  };
}

export function normalizeAuthRefreshSkewMs(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_AUTH_REFRESH_SKEW_MS;
  return Math.max(0, Math.trunc(value));
}

export function normalizeAuthExpiresAtMs(expiresAt: HonuaAuthCredentials["expiresAt"]): number | undefined {
  if (expiresAt === undefined) return undefined;
  if (expiresAt instanceof Date) return Number.isFinite(expiresAt.getTime()) ? expiresAt.getTime() : undefined;
  if (typeof expiresAt === "number") return Number.isFinite(expiresAt) ? expiresAt : undefined;
  const parsed = Date.parse(expiresAt);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function isAuthCredentialsExpiring(cached: CachedAuthCredentials, skewMs: number): boolean {
  if (cached.expiresAtMs === undefined) return false;
  return cached.expiresAtMs - Date.now() <= lifetimeBoundedSkew(skewMs, cached.receivedAtMs, cached.expiresAtMs);
}

export function resolveAuthRefreshReason(cached: CachedAuthCredentials | undefined): HonuaAuthRefreshReason {
  return cached ? "expired" : "initial";
}

export function createMetadataCacheState(
  entry: MetadataCacheEntry,
  status: "hit" | "miss" | "stale" | "refreshed" | "bypass",
  options: {
    now: number;
    ttlMs?: number;
    staleIfErrorMs?: number;
    revalidatedAt?: string;
    refreshErrorId?: string;
  },
) {
  return createHonuaCacheState({
    scope: "metadata",
    status,
    keyFingerprint: entry.keyFingerprint,
    ageMs: Math.max(0, options.now - entry.cachedAtMs),
    ...(options.ttlMs !== undefined ? { ttlMs: options.ttlMs } : {}),
    ...(options.staleIfErrorMs !== undefined ? { staleIfErrorMs: options.staleIfErrorMs } : {}),
    ...(options.revalidatedAt ? { revalidatedAt: options.revalidatedAt } : {}),
    ...(entry.sourceUpdatedAt ? { sourceUpdatedAt: entry.sourceUpdatedAt } : {}),
    ...(entry.validator ? { validator: entry.validator } : {}),
    ...(options.refreshErrorId ? { refreshErrorId: options.refreshErrorId } : {}),
  });
}

export function metadataRefreshErrorId(error: unknown): string {
  if (error instanceof HonuaHttpError) return `http-${error.statusCode}`;
  if (error instanceof HonuaAuthError && error.statusCode !== undefined) return `http-${error.statusCode}`;
  if (error instanceof HonuaTimeoutError) return "timeout";
  if (error instanceof HonuaNetworkError) return "network";
  if (error instanceof Error && error.name) return error.name;
  return "unknown";
}

export function mergePathWithQueryParams(path: string, additionalParams: URLSearchParams): string {
  if (additionalParams.size === 0) return path;
  const hashIndex = path.indexOf("#");
  const hash = hashIndex >= 0 ? path.slice(hashIndex) : "";
  const withoutHash = hashIndex >= 0 ? path.slice(0, hashIndex) : path;
  const queryIndex = withoutHash.indexOf("?");
  const basePath = queryIndex >= 0 ? withoutHash.slice(0, queryIndex) : withoutHash;
  const existingQuery = queryIndex >= 0 ? withoutHash.slice(queryIndex + 1) : "";
  const merged = new URLSearchParams(existingQuery);
  for (const [key, value] of additionalParams.entries()) {
    merged.set(key, value);
  }
  const nextQuery = merged.toString();
  const withQuery = nextQuery.length > 0 ? `${basePath}?${nextQuery}` : basePath;
  return `${withQuery}${hash}`;
}

export interface DeadlineResponseInput {
  readonly response: Response;
  readonly signal: AbortSignal | undefined;
  readonly dispose: () => void;
  readonly abortError: () => Error;
}

/** Keep raw response consumption inside the original request deadline without buffering. */
export function responseWithDeadline(input: DeadlineResponseInput): { response: Response; cancel: () => void } {
  const { response, signal, dispose, abortError } = input;
  if (!response.body) return { response, cancel: dispose };
  const reader = response.body.getReader();
  let finished = false;
  let controller: ReadableStreamDefaultController<Uint8Array>;
  const cleanup = () => {
    if (finished) return;
    finished = true;
    signal?.removeEventListener("abort", abort);
    dispose();
  };
  const abort = () => {
    if (finished) return;
    cleanup();
    controller.error(abortError());
    void reader.cancel().catch(() => undefined);
  };
  const body = createDeadlineStream(reader, signal, {
    cleanup,
    abort,
    onController: (c) => {
      controller = c;
    },
  });
  const prepared = preserveResponseSemantics(
    new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers }),
    response,
  );
  return { response: prepared, cancel: abort };
}

function createDeadlineStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal | undefined,
  hooks: {
    readonly cleanup: () => void;
    readonly abort: () => void;
    readonly onController: (controller: ReadableStreamDefaultController<Uint8Array>) => void;
  },
): ReadableStream<Uint8Array> {
  let done = false;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      hooks.onController(controller);
      signal?.addEventListener("abort", hooks.abort, { once: true });
      if (signal?.aborted) hooks.abort();
    },
    async pull(controller) {
      try {
        const next = await reader.read();
        if (next.done) {
          done = true;
          hooks.cleanup();
          controller.close();
        } else {
          controller.enqueue(next.value);
        }
      } catch (error) {
        if (!done) {
          hooks.cleanup();
          controller.error(error);
        }
      }
    },
    async cancel(reason) {
      done = true;
      hooks.cleanup();
      await reader.cancel(reason);
    },
  });
}
