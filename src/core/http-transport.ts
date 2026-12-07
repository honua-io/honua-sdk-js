import { GeoServicesEnvelopeFailure } from "./http-failure-recovery.js";
import { AuthCredentialStore } from "./http-transport-auth.js";
import {
  normalizeBaseUrl,
  parseSuccessfulJsonBody,
  preserveResponseSemantics,
  resolveRequestUrl,
} from "./http-transport-helpers.js";
import {
  DEFAULT_MAX_RESPONSE_BYTES,
  type PipelineFetchOptions,
  type RedirectPolicy,
  decodePbfOrFallbackJson,
  evaluateRedirectStep,
  finalizeTextResponse,
  readTextErrorBody,
  resolvePipelineErrorBody,
  validateMaxResponseBytes,
} from "./http-transport-interceptors.js";
import {
  type HonuaMetadataRequestOptions,
  MetadataCacheStore,
  buildMetadataRequestContext,
  metadataKeyFingerprint,
  normalizeHonuaMetadataRequestOptions,
  staleMetadataFallback,
} from "./http-transport-metadata.js";
import { HttpRequestExecutor } from "./http-transport-pipeline.js";
import { isPbfResponse, loadPbfDecoder } from "./pbf-content-type.js";
import type { HonuaJsonRequestPolicy, HonuaProtocolTransport } from "./protocol-transport.js";
import {
  type NormalizedRetryOptions,
  normalizeRetryOptions,
  normalizeTimeoutMs,
  toGeoServicesError,
} from "./request-pipeline.js";
import { readBoundedResponseBytes } from "./response-body.js";
import { type HonuaTelemetryRecorder, createHonuaTelemetryRecorder } from "./telemetry.js";
import { assertSecureCredentialedBaseUrl } from "./transport-security.js";
import type {
  HonuaAuthCredentials,
  HonuaAuthRefreshReason,
  HonuaAuthRevocationContext,
  HonuaClientOptions,
  HonuaRequestContext,
  HonuaRequestInterceptor,
  QueryMethod,
} from "./types.js";

export type { PipelineFetchOptions, RedirectPolicy } from "./http-transport-interceptors.js";

const BINARY_WITH_JSON_FALLBACK_ACCEPT = "application/x-protobuf, application/json;q=0.9";

/** Standalone HTTP/auth/retry/cache transport implementing {@link HonuaProtocolTransport}. */
export class HonuaHttpTransport implements HonuaProtocolTransport {
  public readonly baseUrl: string;
  protected readonly retryOptions: NormalizedRetryOptions | undefined;
  protected readonly timeoutMs: number | undefined;
  protected readonly preferBinary: boolean;
  protected readonly telemetry: HonuaTelemetryRecorder | undefined;
  private readonly fetchFn: typeof fetch;
  private readonly authStore: AuthCredentialStore;
  private readonly interceptors: readonly HonuaRequestInterceptor[];
  private readonly metadataCache = new MetadataCacheStore();
  private readonly executor: HttpRequestExecutor;

  public constructor(options: HonuaClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    assertSecureCredentialedBaseUrl(
      this.baseUrl,
      [
        ...(options.apiKey ? ["apiKey"] : []),
        ...(options.bearerToken ? ["bearerToken"] : []),
        ...(options.auth ? ["auth"] : []),
      ],
      options.allowInsecureHttp === true,
    );
    this.fetchFn = (options.fetchFn ?? fetch).bind(globalThis);
    this.authStore = new AuthCredentialStore(options);
    if (typeof options.auth === "object") options.auth.onInvalidate?.(() => this.metadataCache.clear());
    this.interceptors = options.interceptors ?? [];
    this.timeoutMs = normalizeTimeoutMs(options.timeoutMs);
    this.retryOptions = normalizeRetryOptions(options.retry);
    this.preferBinary = options.preferBinary === true;
    if (this.preferBinary) void loadPbfDecoder().catch(() => undefined);
    this.telemetry = createHonuaTelemetryRecorder(options.telemetry);
    this.executor = new HttpRequestExecutor({
      baseUrl: this.baseUrl,
      timeoutMs: this.timeoutMs,
      retryOptions: this.retryOptions,
      interceptors: this.interceptors,
      hasAuthProvider: this.authStore.hasProvider,
      fetchWithSafeRedirects: (url, init, policy) => this.fetchWithSafeRedirects(url, init, policy),
      refreshUnauthorizedAuth: () => this.authStore.refresh("unauthorized"),
      telemetry: this.telemetry,
    });
  }

  public get serverBaseUrl(): string {
    return this.baseUrl;
  }

  public refreshAuthCredentials(reason: HonuaAuthRefreshReason = "manual"): Promise<HonuaAuthCredentials | undefined> {
    return this.authStore.refresh(reason);
  }

  public getAuthHeaders(): Promise<Record<string, string>> {
    return this.authStore.composeHeaders();
  }

  public getAuthToken(): Promise<string | undefined> {
    return this.authStore.getAuthToken();
  }

  public clearAuthCredentials(): void {
    this.authStore.clear();
  }

  public revokeAuthCredentials(context: HonuaAuthRevocationContext = { reason: "manual" }): Promise<void> {
    return this.authStore.revoke(context);
  }

  public clearMetadataCache(options: { keyPrefix?: string } = {}): void {
    this.metadataCache.clear(options.keyPrefix);
  }

  public composeHeaders(...headersList: Array<HeadersInit | undefined>): Promise<Record<string, string>> {
    return this.authStore.composeHeaders(...headersList);
  }

  /** Header composition for one request; a failure reaches error interceptors and telemetry like a failed send. */
  private async composeRequestHeaders(
    target: { readonly path: string; readonly method: QueryMethod },
    ...headersList: Array<HeadersInit | undefined>
  ): Promise<Record<string, string>> {
    try {
      return await this.composeHeaders(...headersList);
    } catch (error) {
      const { path, method } = target;
      await this.executor.reportUnsentRequestFailure(
        { url: resolveRequestUrl(this.baseUrl, path), path, method, init: { method } },
        error,
      );
      throw error;
    }
  }

  public pipelineRequestJson<T = unknown>(
    method: QueryMethod,
    path: string,
    ...rest: [init?: { headers?: HeadersInit; body?: BodyInit | null }, signal?: AbortSignal]
  ): Promise<T> {
    return this.requestJson<T>(method, path, rest[0], rest[1]);
  }

  public async requestJson<T = unknown>(
    method: QueryMethod,
    path: string,
    ...rest: [init?: RequestInit, callerSignal?: AbortSignal, policy?: HonuaJsonRequestPolicy]
  ): Promise<T> {
    const [init, callerSignal, policy] = rest;
    const request: HonuaRequestContext = {
      url: resolveRequestUrl(this.baseUrl, path),
      path,
      method,
      init: {
        method,
        headers: await this.composeRequestHeaders({ path, method }, { Accept: "application/json" }, init?.headers),
        body: init?.body,
      },
    };
    return this.executor.execute<T>(request, {
      callerSignal,
      deadlineThroughFinalize: true,
      readOnlyQuery: policy?.readOnlyQuery,
      redirect: policy?.readOnlyQuery ? "preserve-method" : undefined,
      finalize: async ({ response, runAfter }) => {
        const body = await parseSuccessfulJsonBody(this.hasAfterInterceptors() ? response.clone() : response);
        const envelopeError = toGeoServicesError(response.status, body, response.headers);
        if (envelopeError) throw new GeoServicesEnvelopeFailure(envelopeError);
        await runAfter();
        return body as T;
      },
    });
  }

  public async requestBinaryWithJsonFallback<T = unknown>(
    method: QueryMethod,
    path: string,
    ...rest: [params: URLSearchParams, callerSignal?: AbortSignal]
  ): Promise<T> {
    const [params, callerSignal] = rest;
    const request: HonuaRequestContext = {
      url: resolveRequestUrl(this.baseUrl, path),
      path,
      method,
      init: {
        method,
        headers: await this.composeRequestHeaders({ path, method }, { Accept: BINARY_WITH_JSON_FALLBACK_ACCEPT }),
      },
    };
    return this.executor.execute<T>(request, {
      callerSignal,
      deadlineThroughFinalize: true,
      finalize: async ({ response, request: currentRequest, runAfter, deadlineSignal }) => {
        if (isPbfResponse(response)) {
          await runAfter();
          return (await decodePbfOrFallbackJson({
            response,
            path,
            params,
            deadlineSignal,
            fallbackSignal: deadlineSignal ?? callerSignal ?? currentRequest.init.signal ?? undefined,
            requestFallbackJson: (fallbackPath, signal) => this.requestJson("GET", fallbackPath, undefined, signal),
          })) as T;
        }
        const body = await parseSuccessfulJsonBody(this.hasAfterInterceptors() ? response.clone() : response, {
          signal: deadlineSignal,
        });
        const envelopeError = toGeoServicesError(response.status, body, response.headers);
        if (envelopeError) throw new GeoServicesEnvelopeFailure(envelopeError);
        await runAfter();
        return body as T;
      },
    });
  }

  public async requestText(
    method: QueryMethod,
    path: string,
    options?: {
      accept?: string;
      contentType?: string;
      body?: BodyInit;
      signal?: AbortSignal;
      maxResponseBytes?: number;
    },
  ): Promise<{ text: string; contentType: string; status: number }> {
    const maxBytes = validateMaxResponseBytes(options?.maxResponseBytes);
    const acceptHeader = options?.accept ?? "*/*";
    const headers: Record<string, string> = { Accept: acceptHeader };
    if (options?.contentType) headers["Content-Type"] = options.contentType;
    const request: HonuaRequestContext = {
      url: resolveRequestUrl(this.baseUrl, path),
      path,
      method,
      init: {
        method,
        headers: await this.composeRequestHeaders({ path, method }, headers),
        ...(options?.body !== undefined ? { body: options.body } : {}),
      },
    };
    return this.executor.execute(request, {
      callerSignal: options?.signal,
      deadlineThroughFinalize: true,
      errorBody: (response, deadlineSignal) => readTextErrorBody({ response, acceptHeader, maxBytes, deadlineSignal }),
      finalize: ({ response, runAfter, deadlineSignal }) =>
        finalizeTextResponse({ response, runAfter, deadlineSignal, acceptHeader, maxBytes }),
    });
  }

  public async requestBytes(
    method: QueryMethod,
    path: string,
    ...rest:
      | [accept: string | undefined, init?: RequestInit, callerSignal?: AbortSignal]
      | [
          accept: string | undefined,
          init?: RequestInit,
          callerSignal?: AbortSignal,
          options?: { maxResponseBytes?: number },
        ]
  ): Promise<{ bytes: Uint8Array; contentType: string; empty: boolean }> {
    const [accept, init, callerSignal, options] = rest;
    const maxBytes = validateMaxResponseBytes(options?.maxResponseBytes) ?? DEFAULT_MAX_RESPONSE_BYTES;
    const acceptHeader = accept ?? "application/octet-stream";
    const request: HonuaRequestContext = {
      url: resolveRequestUrl(this.baseUrl, path),
      path,
      method,
      init: {
        method,
        headers: await this.composeRequestHeaders({ path, method }, { Accept: acceptHeader }, init?.headers),
        body: init?.body,
      },
    };
    return this.executor.execute(request, {
      callerSignal,
      deadlineThroughFinalize: true,
      finalize: async ({ response, runAfter, deadlineSignal }) => {
        await runAfter();
        const bytes = await readBoundedResponseBytes(response, maxBytes, deadlineSignal);
        return {
          bytes,
          contentType: response.headers.get("content-type") ?? acceptHeader,
          empty: response.status === 204 || bytes.byteLength === 0,
        };
      },
    });
  }

  public async pipelineFetch(
    method: QueryMethod,
    path: string,
    ...rest: [init?: RequestInit, callerSignal?: AbortSignal, options?: PipelineFetchOptions]
  ): Promise<Response> {
    const [init, callerSignal, options = {}] = rest;
    const request: HonuaRequestContext = {
      url: resolveRequestUrl(this.baseUrl, path),
      path,
      method,
      init: {
        ...init,
        method,
        headers: await this.composeRequestHeaders({ path, method }, init?.headers),
        body: init?.body ?? null,
        ...(init?.signal ? { signal: init.signal } : {}),
      },
    };
    return this.executor.execute<Response>(request, {
      callerSignal,
      ...(options.okStatuses ? { okStatuses: options.okStatuses } : {}),
      ...(options.redirect ? { redirect: options.redirect } : {}),
      ...(options.beforeAttempt ? { beforeAttempt: options.beforeAttempt } : {}),
      ...(options.beforeReplay ? { beforeReplay: options.beforeReplay } : {}),
      deadlineThroughFinalize: true,
      streamResponse: options.prepareResponse === undefined,
      ...resolvePipelineErrorBody(options),
      finalize: async ({ response, runAfter, deadlineSignal }) => {
        const candidate = options.prepareResponse ? await options.prepareResponse(response, deadlineSignal) : response;
        const prepared = candidate === response ? response : preserveResponseSemantics(candidate, response);
        await runAfter(prepared);
        return prepared;
      },
    });
  }

  public async requestCachedMetadataJson<T>(
    cacheKey: string,
    path: string,
    options: HonuaMetadataRequestOptions = {},
  ): Promise<T> {
    const metadataOptions = normalizeHonuaMetadataRequestOptions(options);
    const keyFingerprint = metadataKeyFingerprint(cacheKey, metadataOptions.maxResponseBytes);
    const { cached, freshValue } = this.metadataCache.lookupFresh<T>(keyFingerprint, metadataOptions);
    if (freshValue !== undefined) return freshValue;
    const request = await buildMetadataRequestContext({
      baseUrl: this.baseUrl,
      path,
      metadataOptions,
      cached,
      composeHeaders: (...headersList) => this.composeRequestHeaders({ path, method: "GET" }, ...headersList),
    });
    const shared = { cached, keyFingerprint, metadataOptions };
    return this.executor.execute<T>(request, {
      callerSignal: metadataOptions.signal,
      deadlineThroughFinalize: true,
      onTerminalError: (error) => staleMetadataFallback(cached, metadataOptions, error),
      shortCircuit: ({ response, runAfter }) =>
        this.metadataCache.revalidateNotModified({ ...shared, response, runAfter }),
      finalize: ({ response, runAfter, deadlineSignal }) =>
        this.metadataCache.storeResponse({
          ...shared,
          cloneForInterceptors: this.hasAfterInterceptors(),
          response,
          runAfter,
          deadlineSignal,
        }),
    });
  }

  public async fetchWithSafeRedirects(
    url: string,
    init: RequestInit,
    redirectPolicy: RedirectPolicy = "safe-follow",
  ): Promise<Response> {
    let currentUrl = url;
    let currentInit: RequestInit = init;
    for (let redirects = 0; ; redirects += 1) {
      const response = await this.fetchFn(currentUrl, {
        ...currentInit,
        redirect: redirectPolicy === "error" ? "error" : "manual",
      });
      const step = await evaluateRedirectStep({
        baseUrl: this.baseUrl,
        currentUrl,
        currentInit,
        response,
        redirectPolicy,
        redirects,
      });
      if (step.done) return step.response;
      currentUrl = step.nextUrl;
      currentInit = step.nextInit;
    }
  }

  private hasAfterInterceptors(): boolean {
    return this.interceptors.some((interceptor) => interceptor.after !== undefined);
  }
}

/** Create a lightweight standalone {@link HonuaProtocolTransport} without pulling in {@link HonuaClient}. */
export function createProtocolTransport(options: HonuaClientOptions): HonuaHttpTransport {
  return new HonuaHttpTransport(options);
}
