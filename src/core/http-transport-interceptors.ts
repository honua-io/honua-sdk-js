import { HonuaAbortError, HonuaNetworkError } from "./errors.js";
import {
  MAX_SAFE_REDIRECTS,
  REDIRECT_STATUSES,
  applyRequestMutation,
  bufferedResponse,
  cloneRequestContext,
  normalizeInterceptorRequestUrl,
  parseResponseBody,
  preserveResponseSemantics,
  resolveRedirectUrl,
} from "./http-transport-helpers.js";
import { stripQuery } from "./path-utils.js";
import { getCachedPbfDecoder, loadPbfDecoder } from "./pbf-content-type.js";
import { DEFAULT_RETRY_METHODS, isAuthRefreshStatus } from "./request-pipeline.js";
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

/**
 * Default finite response-body ceiling (64 MiB) applied to transport byte,
 * text, and PBF reads when the caller does not specify `maxResponseBytes`.
 */
export const DEFAULT_MAX_RESPONSE_BYTES = 64 * 1024 * 1024;

export function validateMaxResponseBytes(value: number | undefined): number | undefined {
  if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0)) {
    throw new TypeError("maxResponseBytes must be a positive safe integer.");
  }
  return value;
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
  const limit = maxBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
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
      await readBoundedResponseBytes(response, DEFAULT_MAX_RESPONSE_BYTES, deadlineSignal),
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
  readonly maxResponseBytes?: number;
  readonly requestFallbackJson: (path: string, signal: AbortSignal | undefined) => Promise<unknown>;
}): Promise<unknown> {
  try {
    const maxBytes = validateMaxResponseBytes(spec.maxResponseBytes) ?? DEFAULT_MAX_RESPONSE_BYTES;
    const buffer = await readBoundedResponseBytes(spec.response, maxBytes, spec.deadlineSignal);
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
