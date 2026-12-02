import {
  HONUA_DEFAULT_METADATA_STALE_IF_ERROR_MS,
  type HonuaMetadataRequestOptions,
  honuaCacheValidatorFromHeaders,
  honuaMetadataRequestHeaders,
  isHonuaCacheEntryFresh,
  normalizeHonuaMetadataRequestOptions,
  withHonuaCacheState,
  withoutHonuaCacheState,
} from "./cache-state.js";
import { HonuaAbortError, HonuaNetworkError } from "./errors.js";
import { GeoServicesEnvelopeFailure } from "./http-failure-recovery.js";
import {
  DEFAULT_METADATA_CACHE_MAX_ENTRIES,
  MAX_SAFE_REDIRECTS,
  type MetadataCacheEntry,
  REDIRECT_STATUSES,
  applyRequestMutation,
  bufferedResponse,
  cloneRequestContext,
  createMetadataCacheState,
  metadataRefreshErrorId,
  normalizeInterceptorRequestUrl,
  parseResponseBody,
  parseSuccessfulJsonBody,
  preserveResponseSemantics,
  resolveRedirectUrl,
  resolveRequestUrl,
} from "./http-transport-helpers.js";
import { stripQuery } from "./path-utils.js";
import { getCachedPbfDecoder, loadPbfDecoder } from "./pbf-content-type.js";
import { DEFAULT_RETRY_METHODS, isAuthRefreshStatus, toGeoServicesError } from "./request-pipeline.js";
import { readBoundedResponseBytes } from "./response-body.js";
import type {
  HonuaAuthCredentials,
  HonuaErrorContext,
  HonuaRequestContext,
  HonuaRequestInterceptor,
  HonuaResponseContext,
} from "./types.js";
import { authHeadersFromCredentials, awaitAbortable, mergeHeaders } from "./wire-shared.js";

export type RedirectPolicy = "safe-follow" | "error" | "manual" | "preserve-method";

export interface PipelineFetchOptions {
  okStatuses?: readonly number[];
  redirect?: "safe-follow" | "error" | "manual";
  discardErrorBody?: boolean;
  errorBody?: (response: Response, deadlineSignal: AbortSignal | undefined) => Promise<unknown>;
  beforeAttempt?: (request: Readonly<HonuaRequestContext>, attempt: number) => void | Promise<void>;
  beforeReplay?: (
    request: Readonly<HonuaRequestContext>,
    statusCode: number | undefined,
    reason: "authentication" | "retry",
  ) => void | Promise<void>;
  prepareResponse?: (response: Response, deadlineSignal: AbortSignal | undefined) => Promise<Response>;
}

export type NormalizedMetadataOptions = ReturnType<typeof normalizeHonuaMetadataRequestOptions>;

export function validateMaxResponseBytes(value: number | undefined): number | undefined {
  if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0)) {
    throw new TypeError("maxResponseBytes must be a positive safe integer.");
  }
  return value;
}

export function metadataKeyFingerprint(cacheKey: string, maxResponseBytes: number | undefined): string {
  return `metadata:${cacheKey}${maxResponseBytes === undefined ? "" : `:max-response-bytes:${maxResponseBytes}`}`;
}

export function lookupFreshMetadata<T>(
  cache: Map<string, MetadataCacheEntry>,
  keyFingerprint: string,
  options: NormalizedMetadataOptions,
): { readonly cached: MetadataCacheEntry<T> | undefined; readonly freshValue: T | undefined } {
  const cached = cache.get(keyFingerprint) as MetadataCacheEntry<T> | undefined;
  const bypass = options.cache === "bypass";
  const now = Date.now();
  if (bypass || options.refresh || !cached || !isHonuaCacheEntryFresh(cached.cachedAtMs, now, options.ttlMs)) {
    return { cached, freshValue: undefined };
  }
  return {
    cached,
    freshValue: withHonuaCacheState(
      cached.body,
      createMetadataCacheState(cached, "hit", {
        now,
        ttlMs: options.ttlMs,
        staleIfErrorMs: options.staleIfErrorMs,
      }),
    ),
  };
}

export async function buildMetadataRequestContext<T>(input: {
  readonly baseUrl: string;
  readonly path: string;
  readonly metadataOptions: NormalizedMetadataOptions;
  readonly cached: MetadataCacheEntry<T> | undefined;
  readonly composeHeaders: (...headersList: Array<HeadersInit | undefined>) => Promise<Record<string, string>>;
}): Promise<HonuaRequestContext> {
  const bypass = input.metadataOptions.cache === "bypass";
  return {
    url: resolveRequestUrl(input.baseUrl, input.path),
    path: input.path,
    method: "GET",
    init: {
      method: "GET",
      headers: await input.composeHeaders(
        honuaMetadataRequestHeaders({
          accept: "application/json",
          refresh: input.metadataOptions.refresh || Boolean(input.cached),
          bypass,
          validator: input.cached?.validator,
        }),
      ),
    },
  };
}

export async function revalidateMetadataNotModified<T>(input: {
  readonly cache: Map<string, MetadataCacheEntry>;
  readonly response: Response;
  readonly runAfter: () => Promise<void>;
  readonly cached: MetadataCacheEntry<T> | undefined;
  readonly keyFingerprint: string;
  readonly metadataOptions: NormalizedMetadataOptions;
}): Promise<{ value: T } | undefined> {
  const { cache, response, runAfter, cached, keyFingerprint, metadataOptions } = input;
  if (response.status !== 304 || !cached || metadataOptions.cache === "bypass") return undefined;
  await runAfter();
  const validator = honuaCacheValidatorFromHeaders(response.headers) ?? cached.validator;
  const updatedEntry: MetadataCacheEntry<T> = {
    ...cached,
    cachedAtMs: Date.now(),
    ...(validator ? { validator } : {}),
  };
  setMetadataCacheEntry(cache, keyFingerprint, updatedEntry);
  return {
    value: withHonuaCacheState(
      updatedEntry.body,
      createMetadataCacheState(updatedEntry, "refreshed", {
        now: Date.now(),
        ttlMs: metadataOptions.ttlMs,
        staleIfErrorMs: metadataOptions.staleIfErrorMs,
        revalidatedAt: new Date().toISOString(),
      }),
    ),
  };
}

export async function storeMetadataResponse<T>(input: {
  readonly cache: Map<string, MetadataCacheEntry>;
  readonly cloneForInterceptors: boolean;
  readonly response: Response;
  readonly runAfter: () => Promise<void>;
  readonly deadlineSignal: AbortSignal | undefined;
  readonly cached: MetadataCacheEntry<T> | undefined;
  readonly keyFingerprint: string;
  readonly metadataOptions: NormalizedMetadataOptions;
}): Promise<T> {
  const { cache, cloneForInterceptors, response, runAfter, deadlineSignal, cached, keyFingerprint, metadataOptions } =
    input;
  const body = await parseSuccessfulJsonBody(cloneForInterceptors ? response.clone() : response, {
    maxResponseBytes: metadataOptions.maxResponseBytes,
    signal: deadlineSignal,
  });
  const envelopeError = toGeoServicesError(response.status, body, response.headers);
  if (envelopeError) throw new GeoServicesEnvelopeFailure(envelopeError);
  await runAfter();
  const cleanBody = withoutHonuaCacheState(body) as T;
  const validator = honuaCacheValidatorFromHeaders(response.headers);
  const sourceUpdatedAt = response.headers.get("last-modified") ?? undefined;
  const entry: MetadataCacheEntry<T> = {
    body: cleanBody,
    cachedAtMs: Date.now(),
    keyFingerprint,
    ...(validator ? { validator } : {}),
    ...(sourceUpdatedAt ? { sourceUpdatedAt } : {}),
  };
  const bypass = metadataOptions.cache === "bypass";
  const status = bypass ? "bypass" : cached ? "refreshed" : "miss";
  if (!bypass) setMetadataCacheEntry(cache, keyFingerprint, entry);
  const meta = {
    now: Date.now(),
    ttlMs: metadataOptions.ttlMs,
    staleIfErrorMs: metadataOptions.staleIfErrorMs,
    ...(status === "refreshed" ? { revalidatedAt: new Date().toISOString() } : {}),
  };
  return withHonuaCacheState(cleanBody, createMetadataCacheState(entry, status, meta));
}

export function staleMetadataFallback<T>(
  cached: MetadataCacheEntry<T> | undefined,
  options: NormalizedMetadataOptions,
  error: unknown,
): T | undefined {
  if (!cached || options.cache === "bypass" || !options.staleIfError) return undefined;
  const staleIfErrorMs = options.staleIfErrorMs ?? HONUA_DEFAULT_METADATA_STALE_IF_ERROR_MS;
  if (Date.now() - cached.cachedAtMs > staleIfErrorMs) return undefined;
  return withHonuaCacheState(
    cached.body,
    createMetadataCacheState(cached, "stale", {
      now: Date.now(),
      ttlMs: options.ttlMs,
      staleIfErrorMs: options.staleIfErrorMs,
      refreshErrorId: metadataRefreshErrorId(error),
    }),
  );
}

export function setMetadataCacheEntry<T>(
  cache: Map<string, MetadataCacheEntry>,
  key: string,
  entry: MetadataCacheEntry<T>,
): void {
  cache.set(key, entry);
  while (cache.size > DEFAULT_METADATA_CACHE_MAX_ENTRIES) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].cachedAtMs - b[1].cachedAtMs)[0];
    if (!oldest) return;
    cache.delete(oldest[0]);
  }
}

export function isReplayableReadOnlyQuery(
  initial: HonuaRequestContext,
  current: HonuaRequestContext,
  flag: true | undefined,
): boolean {
  return (
    flag === true &&
    current.method === "POST" &&
    current.method === initial.method &&
    current.url === initial.url &&
    typeof current.init.body === "string"
  );
}

export function resolvePipelineErrorBody(options: PipelineFetchOptions) {
  if (options.errorBody) return { errorBody: options.errorBody };
  if (!options.discardErrorBody) return {};
  return {
    errorBody: (response: Response) => {
      void response.body?.cancel().catch(() => undefined);
      return Promise.resolve({});
    },
  };
}

export async function readAttemptErrorBody(input: {
  readonly response: Response;
  readonly deadlineSignal: AbortSignal | undefined;
  readonly deadlineThroughFinalize: boolean;
  readonly errorBody?: (response: Response, deadlineSignal: AbortSignal | undefined) => Promise<unknown>;
}): Promise<unknown> {
  const { response, deadlineSignal, deadlineThroughFinalize, errorBody } = input;
  const read = errorBody
    ? errorBody(response, deadlineThroughFinalize ? deadlineSignal : undefined)
    : parseResponseBody(response.clone());
  return deadlineThroughFinalize ? awaitAbortable(read, deadlineSignal) : read;
}

export async function readTextErrorBody(input: {
  readonly response: Response;
  readonly acceptHeader: string;
  readonly maxBytes: number | undefined;
  readonly deadlineSignal: AbortSignal | undefined;
}): Promise<unknown> {
  const { response, acceptHeader, maxBytes, deadlineSignal } = input;
  const limit = maxBytes ?? Number.MAX_SAFE_INTEGER;
  const text = new TextDecoder().decode(await readBoundedResponseBytes(response.clone(), limit, deadlineSignal));
  const contentType = response.headers.get("content-type") ?? acceptHeader;
  return text ? { raw: text, contentType } : {};
}

export async function finalizeTextResponse(input: {
  readonly response: Response;
  readonly runAfter: (prepared?: Response) => Promise<void>;
  readonly deadlineSignal: AbortSignal | undefined;
  readonly acceptHeader: string;
  readonly maxBytes: number | undefined;
}): Promise<{ text: string; contentType: string; status: number }> {
  const { response, runAfter, deadlineSignal, acceptHeader, maxBytes } = input;
  if (maxBytes === undefined) {
    await runAfter();
    const text = new TextDecoder().decode(
      await readBoundedResponseBytes(response, Number.MAX_SAFE_INTEGER, deadlineSignal),
    );
    return { text, contentType: response.headers.get("content-type") ?? acceptHeader, status: response.status };
  }
  const bytes = await readBoundedResponseBytes(response, maxBytes, deadlineSignal);
  await runAfter(preserveResponseSemantics(bufferedResponse(response, bytes), response));
  return {
    text: new TextDecoder().decode(bytes),
    contentType: response.headers.get("content-type") ?? acceptHeader,
    status: response.status,
  };
}

export async function evaluateRedirectStep(input: {
  readonly baseUrl: string;
  readonly currentUrl: string;
  readonly currentInit: RequestInit;
  readonly response: Response;
  readonly redirectPolicy: RedirectPolicy;
  readonly redirects: number;
}): Promise<
  | { readonly done: true; readonly response: Response }
  | { readonly done: false; readonly nextUrl: string; readonly nextInit: RequestInit }
> {
  const { baseUrl, currentUrl, currentInit, response, redirectPolicy, redirects } = input;
  if (redirectPolicy === "error") return checkDisallowedRedirect(response, currentUrl);
  if (response.type === "opaqueredirect") {
    throw new HonuaNetworkError(
      "Refusing to follow an opaque cross-origin redirect; the request's API key would be leaked to the redirect target.",
      undefined,
    );
  }
  if (!REDIRECT_STATUSES.has(response.status) || redirectPolicy === "manual") {
    return { done: true, response };
  }
  if (redirects >= MAX_SAFE_REDIRECTS) {
    throw new HonuaNetworkError(`Exceeded the maximum of ${MAX_SAFE_REDIRECTS} redirects.`, undefined);
  }
  const nextUrl = resolveRedirectUrl(baseUrl, currentUrl, response.headers.get("location"));
  const method = (currentInit.method ?? "GET").toUpperCase();
  const downgradeToGet =
    response.status === 303 ||
    ((response.status === 301 || response.status === 302) && method !== "GET" && method !== "HEAD");
  if (redirectPolicy === "preserve-method" && downgradeToGet && method !== "GET" && method !== "HEAD") {
    return { done: true, response };
  }
  await response.body?.cancel().catch(() => undefined);
  return {
    done: false,
    nextUrl,
    nextInit: downgradeToGet ? { ...currentInit, method: "GET", body: null } : currentInit,
  };
}

async function checkDisallowedRedirect(
  response: Response,
  currentUrl: string,
): Promise<{ readonly done: true; readonly response: Response }> {
  const wasRedirect =
    response.type === "opaqueredirect" ||
    response.redirected ||
    REDIRECT_STATUSES.has(response.status) ||
    (response.url !== "" && response.url !== currentUrl);
  if (wasRedirect) {
    await response.body?.cancel().catch(() => undefined);
    throw new HonuaNetworkError("Redirects are not allowed for this bounded request.", undefined);
  }
  return { done: true, response };
}

export async function runBeforeInterceptors(
  baseUrl: string,
  interceptors: readonly HonuaRequestInterceptor[],
  request: HonuaRequestContext,
): Promise<HonuaRequestContext> {
  let next: HonuaRequestContext = {
    ...cloneRequestContext(request),
    url: normalizeInterceptorRequestUrl(baseUrl, request.url),
  };
  for (const interceptor of interceptors) {
    const mutation = await interceptor.before?.(cloneRequestContext(next));
    if (!mutation) continue;
    next = applyRequestMutation(next, mutation);
    next = { ...next, url: normalizeInterceptorRequestUrl(baseUrl, next.url) };
  }
  return next;
}

export async function runAfterInterceptors(
  interceptors: readonly HonuaRequestInterceptor[],
  input: {
    readonly request: HonuaRequestContext;
    readonly response: Response;
    readonly durationMs: number;
    readonly deadlineSignal?: AbortSignal;
  },
): Promise<void> {
  for (const interceptor of interceptors) {
    if (!interceptor.after) continue;
    if (input.deadlineSignal?.aborted) throw new HonuaAbortError();
    const context: HonuaResponseContext = {
      request: cloneRequestContext(input.request),
      response: input.response.clone(),
      durationMs: input.durationMs,
    };
    await interceptor.after(context);
    if (input.deadlineSignal?.aborted) throw new HonuaAbortError();
  }
}

export async function runErrorInterceptors(
  interceptors: readonly HonuaRequestInterceptor[],
  context: HonuaErrorContext,
): Promise<void> {
  for (const interceptor of interceptors) {
    try {
      await interceptor.error?.(context);
    } catch {
      // Preserve original request failure.
    }
  }
}

export async function runErrorInterceptorsConcurrently(
  interceptors: readonly HonuaRequestInterceptor[],
  context: HonuaErrorContext,
): Promise<void> {
  await Promise.all(
    interceptors.map(async (interceptor) => {
      try {
        await interceptor.error?.(context);
      } catch {
        // Preserve terminal request failure.
      }
    }),
  );
}

export async function decodePbfOrFallbackJson(spec: {
  readonly response: Response;
  readonly path: string;
  readonly params: URLSearchParams;
  readonly fallbackSignal: AbortSignal | undefined;
  readonly deadlineSignal: AbortSignal | undefined;
  readonly requestFallbackJson: (path: string, signal: AbortSignal | undefined) => Promise<unknown>;
}): Promise<unknown> {
  try {
    const buffer = await readBoundedResponseBytes(spec.response, Number.MAX_SAFE_INTEGER, spec.deadlineSignal);
    const decode = getCachedPbfDecoder() ?? (await loadPbfDecoder());
    return decode(buffer);
  } catch (error) {
    if (spec.deadlineSignal?.aborted) throw error;
    spec.params.set("f", "json");
    return spec.requestFallbackJson(`${stripQuery(spec.path)}?${spec.params.toString()}`, spec.fallbackSignal);
  }
}

export async function refreshReplaySafeAuth(input: {
  readonly request: HonuaRequestContext;
  readonly statusCode: number;
  readonly readOnlyQuery?: boolean;
  readonly hasAuthProvider: boolean;
  readonly resolveFresh: () => Promise<HonuaAuthCredentials | undefined>;
}): Promise<HonuaRequestContext | undefined> {
  if (
    !isAuthRefreshStatus(input.statusCode) ||
    !input.hasAuthProvider ||
    (!DEFAULT_RETRY_METHODS.has(input.request.method) && !input.readOnlyQuery)
  ) {
    return undefined;
  }
  const credentials = await input.resolveFresh();
  if (!credentials) return undefined;
  return {
    ...input.request,
    init: {
      ...input.request.init,
      headers: mergeHeaders(input.request.init.headers, authHeadersFromCredentials(credentials)),
    },
  };
}

export { normalizeHonuaMetadataRequestOptions, type HonuaMetadataRequestOptions };
