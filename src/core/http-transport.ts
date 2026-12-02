import { HonuaAbortError, type HonuaAuthError, type HonuaHttpError, HonuaTimeoutError } from "./errors.js";
import { GeoServicesEnvelopeFailure, recoverHttpFailure } from "./http-failure-recovery.js";
import {
  type CachedAuthCredentials,
  type MetadataCacheEntry,
  type NormalizedAuthProvider,
  cloneRequestContext,
  isAuthCredentialsExpiring,
  normalizeAuthExpiresAtMs,
  normalizeAuthProvider,
  normalizeAuthRefreshSkewMs,
  normalizeBaseUrl,
  parseSuccessfulJsonBody,
  preserveResponseSemantics,
  resolveAuthRefreshReason,
  resolveRequestUrl,
  responseWithDeadline,
} from "./http-transport-helpers.js";
import {
  type HonuaMetadataRequestOptions,
  type PipelineFetchOptions,
  type RedirectPolicy,
  buildMetadataRequestContext,
  decodePbfOrFallbackJson,
  evaluateRedirectStep,
  finalizeTextResponse,
  isReplayableReadOnlyQuery,
  lookupFreshMetadata,
  metadataKeyFingerprint,
  normalizeHonuaMetadataRequestOptions,
  readAttemptErrorBody,
  readTextErrorBody,
  refreshReplaySafeAuth,
  resolvePipelineErrorBody,
  revalidateMetadataNotModified,
  runAfterInterceptors,
  runBeforeInterceptors,
  runErrorInterceptors,
  runErrorInterceptorsConcurrently,
  staleMetadataFallback,
  storeMetadataResponse,
  validateMaxResponseBytes,
} from "./http-transport-metadata.js";
import { isPbfResponse, loadPbfDecoder } from "./pbf-content-type.js";
import type { HonuaJsonRequestPolicy, HonuaProtocolTransport } from "./protocol-transport.js";
import {
  type NormalizedRetryOptions,
  createTimeoutSignal,
  normalizeNetworkError,
  normalizeRetryOptions,
  normalizeTimeoutMs,
  resolveRetryDelayMs,
  shouldRetryRequest,
  sleep,
  toGeoServicesError,
  toHttpError,
} from "./request-pipeline.js";
import { readBoundedResponseBytes } from "./response-body.js";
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
import { authHeadersFromCredentials, awaitAbortable, mergeHeaders, normalizeAuthCredentials } from "./wire-shared.js";

export type { PipelineFetchOptions, RedirectPolicy } from "./http-transport-metadata.js";

interface ExecuteRequestOptions<T> {
  callerSignal?: AbortSignal;
  okStatuses?: readonly number[];
  redirect?: RedirectPolicy;
  readOnlyQuery?: true;
  beforeAttempt?: (request: Readonly<HonuaRequestContext>, attempt: number) => void | Promise<void>;
  beforeReplay?: (
    request: Readonly<HonuaRequestContext>,
    statusCode: number | undefined,
    reason: "authentication" | "retry",
  ) => void | Promise<void>;
  deadlineThroughFinalize?: boolean;
  streamResponse?: boolean;
  errorBody?: (response: Response, deadlineSignal: AbortSignal | undefined) => Promise<unknown>;
  shortCircuit?: (context: {
    readonly response: Response;
    readonly durationMs: number;
    readonly request: HonuaRequestContext;
    readonly runAfter: (preparedResponse?: Response) => Promise<void>;
  }) => Promise<{ value: T } | undefined>;
  onTerminalError?: (error: unknown) => T | undefined;
  finalize: (context: {
    readonly response: Response;
    readonly durationMs: number;
    readonly request: HonuaRequestContext;
    readonly runAfter: (preparedResponse?: Response) => Promise<void>;
    readonly deadlineSignal: AbortSignal | undefined;
  }) => Promise<T>;
}

type AttemptOutcome<T> =
  | { readonly replay: true; readonly nextRequest?: HonuaRequestContext; readonly refreshedAuth?: true }
  | { readonly replay: false; readonly value: T };

interface AttemptState<T> {
  readonly request: HonuaRequestContext;
  readonly response: Response;
  readonly attempt: number;
  readonly startTime: number;
  readonly durationMs: number;
  readonly refreshedAuth: boolean;
  readonly readOnlyQuery: boolean;
  readonly retrySignal: AbortSignal | undefined;
  readonly timeout: ReturnType<typeof createTimeoutSignal>;
  readonly options: ExecuteRequestOptions<T>;
}

interface FetchAttemptInput<T> {
  readonly request: HonuaRequestContext;
  readonly attempt: number;
  readonly readOnlyQuery: boolean;
  readonly retrySignal: AbortSignal | undefined;
  readonly timeout: ReturnType<typeof createTimeoutSignal>;
  readonly startTime: number;
  readonly options: ExecuteRequestOptions<T>;
}

interface DeadlineTracker {
  readonly beginTerminalNotification: (
    error: unknown,
    errorDurationMs: number,
  ) => {
    readonly claimed: boolean;
    readonly completion: Promise<void>;
  };
  readonly awaitDeadlineOwned: <R>(operation: Promise<R>) => Promise<R>;
}

/** Standalone HTTP/auth/retry/cache transport implementing {@link HonuaProtocolTransport}. */
export class HonuaHttpTransport implements HonuaProtocolTransport {
  public readonly baseUrl: string;
  protected readonly retryOptions: NormalizedRetryOptions | undefined;
  protected readonly timeoutMs: number | undefined;
  protected readonly preferBinary: boolean;
  private readonly fetchFn: typeof fetch;
  private readonly defaultHeaders: HeadersInit;
  private readonly authProvider: NormalizedAuthProvider | undefined;
  private readonly authRefreshSkewMs: number;
  private readonly interceptors: readonly HonuaRequestInterceptor[];
  private authCredentialsCache: CachedAuthCredentials | undefined;
  private authRefreshPromise: Promise<CachedAuthCredentials | undefined> | undefined;
  private readonly metadataCache = new Map<string, MetadataCacheEntry>();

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
    const headers: Record<string, string> = {};
    if (options.apiKey) headers["X-API-Key"] = options.apiKey;
    if (options.bearerToken) headers.Authorization = `Bearer ${options.bearerToken}`;
    this.defaultHeaders = headers;
    this.authProvider = normalizeAuthProvider(options.auth);
    this.authRefreshSkewMs = normalizeAuthRefreshSkewMs(options.authRefreshSkewMs);
    this.interceptors = options.interceptors ?? [];
    this.timeoutMs = normalizeTimeoutMs(options.timeoutMs);
    this.retryOptions = normalizeRetryOptions(options.retry);
    this.preferBinary = options.preferBinary === true;
    if (this.preferBinary) void loadPbfDecoder().catch(() => undefined);
  }

  public get serverBaseUrl(): string {
    return this.baseUrl;
  }

  public async refreshAuthCredentials(
    reason: HonuaAuthRefreshReason = "manual",
  ): Promise<HonuaAuthCredentials | undefined> {
    const cached = await this.resolveAuthCredentials({ forceRefresh: true, reason });
    return cached?.credentials;
  }

  public async getAuthHeaders(): Promise<Record<string, string>> {
    return this.composeHeaders();
  }

  public async getAuthToken(): Promise<string | undefined> {
    const headers = await this.composeHeaders();
    const authorization = headers.Authorization ?? headers.authorization;
    if (authorization) {
      return authorization.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : authorization;
    }
    return headers["X-API-Key"] ?? headers["x-api-key"];
  }

  public clearAuthCredentials(): void {
    this.authCredentialsCache = undefined;
  }

  public async revokeAuthCredentials(context: HonuaAuthRevocationContext = { reason: "manual" }): Promise<void> {
    const cached = this.authCredentialsCache;
    this.authCredentialsCache = undefined;
    if (cached && this.authProvider?.revokeCredentials) {
      await this.authProvider.revokeCredentials(cached.credentials, context);
    }
  }

  public clearMetadataCache(options: { keyPrefix?: string } = {}): void {
    if (!options.keyPrefix) {
      this.metadataCache.clear();
      return;
    }
    const prefix = `metadata:${options.keyPrefix}`;
    for (const key of this.metadataCache.keys()) {
      if (key.startsWith(prefix)) this.metadataCache.delete(key);
    }
  }

  public async composeHeaders(...headersList: Array<HeadersInit | undefined>): Promise<Record<string, string>> {
    const cached = await this.resolveAuthCredentials({ forceRefresh: false });
    const authHeaders = cached ? authHeadersFromCredentials(cached.credentials) : undefined;
    return mergeHeaders(this.defaultHeaders, authHeaders, ...headersList);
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
        headers: await this.composeHeaders({ Accept: "application/json" }, init?.headers),
        body: init?.body,
      },
    };
    return this.executeRequest<T>(request, {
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
        headers: await this.composeHeaders({ Accept: "application/x-protobuf, application/json;q=0.9" }),
      },
    };
    return this.executeRequest<T>(request, {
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
        headers: await this.composeHeaders(headers),
        ...(options?.body !== undefined ? { body: options.body } : {}),
      },
    };
    return this.executeRequest(request, {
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
    ...rest: [accept: string | undefined, init?: RequestInit, callerSignal?: AbortSignal]
  ): Promise<{ bytes: Uint8Array; contentType: string; empty: boolean }> {
    const [accept, init, callerSignal] = rest;
    const acceptHeader = accept ?? "application/octet-stream";
    const request: HonuaRequestContext = {
      url: resolveRequestUrl(this.baseUrl, path),
      path,
      method,
      init: {
        method,
        headers: await this.composeHeaders({ Accept: acceptHeader }, init?.headers),
        body: init?.body,
      },
    };
    return this.executeRequest(request, {
      callerSignal,
      deadlineThroughFinalize: true,
      finalize: async ({ response, runAfter, deadlineSignal }) => {
        await runAfter();
        const bytes = await readBoundedResponseBytes(response, Number.MAX_SAFE_INTEGER, deadlineSignal);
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
        headers: await this.composeHeaders(init?.headers),
        body: init?.body ?? null,
        ...(init?.signal ? { signal: init.signal } : {}),
      },
    };
    return this.executeRequest<Response>(request, {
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
    const { cached, freshValue } = lookupFreshMetadata<T>(this.metadataCache, keyFingerprint, metadataOptions);
    if (freshValue !== undefined) return freshValue;
    const request = await buildMetadataRequestContext({
      baseUrl: this.baseUrl,
      path,
      metadataOptions,
      cached,
      composeHeaders: (...headersList) => this.composeHeaders(...headersList),
    });
    const shared = { cache: this.metadataCache, cached, keyFingerprint, metadataOptions };
    return this.executeRequest<T>(request, {
      callerSignal: metadataOptions.signal,
      deadlineThroughFinalize: true,
      onTerminalError: (error) => staleMetadataFallback(cached, metadataOptions, error),
      shortCircuit: ({ response, runAfter }) => revalidateMetadataNotModified({ ...shared, response, runAfter }),
      finalize: ({ response, runAfter, deadlineSignal }) =>
        storeMetadataResponse({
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

  private async executeRequest<T>(initialRequest: HonuaRequestContext, options: ExecuteRequestOptions<T>): Promise<T> {
    let request = await runBeforeInterceptors(this.baseUrl, this.interceptors, initialRequest);
    const readOnlyQuery = isReplayableReadOnlyQuery(initialRequest, request, options.readOnlyQuery);
    const retrySignal = options.callerSignal ?? request.init.signal ?? undefined;
    let refreshedAuth = false;

    for (let attempt = 0; ; attempt += 1) {
      await options.beforeAttempt?.(cloneRequestContext(request), attempt);
      const timeout = createTimeoutSignal(options.callerSignal ?? request.init.signal, this.timeoutMs);
      const startTime = performance.now();
      const fetched = await this.performFetchAttempt({
        request,
        attempt,
        readOnlyQuery,
        retrySignal,
        timeout,
        startTime,
        options,
      });
      if (fetched.replay) continue;
      if ("value" in fetched) return fetched.value;
      const outcome = await this.processResponseAttempt({
        request,
        response: fetched.response,
        attempt,
        startTime,
        durationMs: performance.now() - startTime,
        refreshedAuth,
        readOnlyQuery,
        retrySignal,
        timeout,
        options,
      });
      if (!outcome.replay) return outcome.value;
      if (outcome.nextRequest) request = outcome.nextRequest;
      if (outcome.refreshedAuth) refreshedAuth = true;
    }
  }

  private async performFetchAttempt<T>(
    input: FetchAttemptInput<T>,
  ): Promise<AttemptOutcome<T> | { readonly replay: false; readonly response: Response }> {
    const { request, attempt, readOnlyQuery, retrySignal, timeout, startTime, options } = input;
    let fetchCompleted = false;
    try {
      const init = { ...request.init, method: request.method, signal: timeout.signal };
      const response = await this.fetchWithSafeRedirects(request.url, init, options.redirect);
      fetchCompleted = true;
      return { replay: false, response };
    } catch (error) {
      const normalizedError = timeout.didTimeout
        ? new HonuaTimeoutError(this.timeoutMs ?? 0)
        : normalizeNetworkError(error);
      if (shouldRetryRequest(this.retryOptions, request.method, attempt, undefined, normalizedError, readOnlyQuery)) {
        await options.beforeReplay?.(cloneRequestContext(request), undefined, "retry");
        await this.sleepBeforeRetry(attempt, undefined, retrySignal);
        return { replay: true };
      }
      const fallback = options.onTerminalError?.(normalizedError);
      if (fallback !== undefined) return { replay: false, value: fallback };
      const durationMs = performance.now() - startTime;
      await runErrorInterceptors(this.interceptors, {
        request: cloneRequestContext(request),
        error: normalizedError,
        durationMs,
      });
      throw normalizedError;
    } finally {
      if (!fetchCompleted || !options.deadlineThroughFinalize) timeout.dispose();
    }
  }

  private createDeadlineTracker<T>(state: AttemptState<T>): DeadlineTracker {
    let terminalNotification: { readonly completion: Promise<void> } | undefined;
    const beginTerminalNotification = (error: unknown, errorDurationMs: number) => {
      if (terminalNotification) return { claimed: false, completion: terminalNotification.completion };
      const completion = runErrorInterceptorsConcurrently(this.interceptors, {
        request: cloneRequestContext(state.request),
        error,
        durationMs: errorDurationMs,
      });
      terminalNotification = { completion };
      return { claimed: true, completion };
    };
    const awaitDeadlineOwned = async <R>(operation: Promise<R>): Promise<R> => {
      const owned = operation.catch(async (error: unknown) => {
        if (state.timeout.signal?.aborted || error instanceof GeoServicesEnvelopeFailure) throw error;
        const note = beginTerminalNotification(error, performance.now() - state.startTime);
        if (note.claimed) await note.completion;
        throw error;
      });
      return awaitAbortable(owned, state.timeout.signal);
    };
    return { beginTerminalNotification, awaitDeadlineOwned };
  }

  private async processResponseAttempt<T>(state: AttemptState<T>): Promise<AttemptOutcome<T>> {
    const { request, response, durationMs, timeout, options } = state;
    const tracker = this.createDeadlineTracker(state);
    let bodyOwnsDeadline = false;
    let cancelDeadlineResponse: (() => void) | undefined;
    const runAfter = (preparedResponse: Response = response) => this.invokeAfterInterceptors(state, preparedResponse);
    try {
      const shortPending = options.shortCircuit?.({ response, durationMs, request, runAfter });
      const shorted = shortPending
        ? await (options.deadlineThroughFinalize ? tracker.awaitDeadlineOwned(shortPending) : shortPending)
        : undefined;
      if (shorted) return { replay: false, value: shorted.value };
      if (!response.ok && !options.okStatuses?.includes(response.status)) {
        return await this.settleNotOkResponse(state, tracker);
      }
      const finalized = await this.finalizeOkResponse({
        state,
        runAfter,
        awaitDeadlineOwned: tracker.awaitDeadlineOwned,
        registerCancel: (cancel) => {
          cancelDeadlineResponse = cancel;
        },
      });
      bodyOwnsDeadline = options.streamResponse === true && response.body !== null;
      return { replay: false, value: finalized };
    } catch (error) {
      if (error instanceof GeoServicesEnvelopeFailure && !timeout.signal?.aborted) {
        return await this.settleHttpFailure(state, error.error, tracker.awaitDeadlineOwned);
      }
      return await this.handleFinalizeDeadlineError(state, error, tracker.beginTerminalNotification);
    } finally {
      if (options.deadlineThroughFinalize && !bodyOwnsDeadline) {
        timeout.dispose();
        cancelDeadlineResponse?.();
      }
    }
  }

  private async settleNotOkResponse<T>(state: AttemptState<T>, tracker: DeadlineTracker): Promise<AttemptOutcome<T>> {
    const { response, timeout, options } = state;
    const errorBody = await readAttemptErrorBody({
      response,
      deadlineSignal: timeout.signal,
      deadlineThroughFinalize: options.deadlineThroughFinalize === true,
      errorBody: options.errorBody,
    });
    return this.settleHttpFailure(
      state,
      toHttpError(response.status, errorBody, response.headers),
      tracker.awaitDeadlineOwned,
    );
  }

  private async invokeAfterInterceptors<T>(state: AttemptState<T>, preparedResponse: Response): Promise<void> {
    try {
      await runAfterInterceptors(this.interceptors, {
        request: cloneRequestContext(state.request),
        response: preparedResponse,
        durationMs: state.durationMs,
        deadlineSignal: state.options.deadlineThroughFinalize ? state.timeout.signal : undefined,
      });
    } catch (error) {
      if (state.options.deadlineThroughFinalize) throw error;
      await runErrorInterceptors(this.interceptors, {
        request: cloneRequestContext(state.request),
        error,
        durationMs: state.durationMs,
      });
      throw error;
    }
  }

  private async finalizeOkResponse<T>(input: {
    readonly state: AttemptState<T>;
    readonly runAfter: (preparedResponse?: Response) => Promise<void>;
    readonly awaitDeadlineOwned: <R>(op: Promise<R>) => Promise<R>;
    readonly registerCancel: (cancel: (() => void) | undefined) => void;
  }): Promise<T> {
    const { state, runAfter, awaitDeadlineOwned, registerCancel } = input;
    const { response, durationMs, request, timeout, options } = state;
    const owned = options.streamResponse
      ? responseWithDeadline({
          response,
          signal: timeout.signal,
          dispose: () => timeout.dispose(),
          abortError: () => (timeout.didTimeout ? new HonuaTimeoutError(this.timeoutMs ?? 0) : new HonuaAbortError()),
        })
      : undefined;
    registerCancel(owned?.cancel);
    const finalized = options.finalize({
      response: owned?.response ?? response,
      durationMs,
      request,
      runAfter,
      deadlineSignal: timeout.signal,
    });
    return options.deadlineThroughFinalize ? awaitDeadlineOwned(finalized) : finalized;
  }

  private async settleHttpFailure<T>(
    state: AttemptState<T>,
    httpError: HonuaHttpError | HonuaAuthError,
    awaitDeadlineOwned: <R>(op: Promise<R>) => Promise<R>,
  ): Promise<AttemptOutcome<T>> {
    const recovery = await recoverHttpFailure({
      request: state.request,
      response: state.response,
      httpError,
      attempt: state.attempt,
      refreshedAuth: state.refreshedAuth,
      readOnlyQuery: state.readOnlyQuery,
      retryOptions: this.retryOptions,
      hasAuthProvider: Boolean(this.authProvider),
      retrySignal: state.retrySignal,
      cloneRequest: cloneRequestContext,
      refreshAuth: (request, statusCode, readOnlyQuery) =>
        this.tryRefreshUnauthorizedAuth({ request, statusCode, readOnlyQuery }),
      sleepBeforeRetry: (att, res, sig) => this.sleepBeforeRetry(att, res, sig),
      beforeReplay: state.options.beforeReplay,
    });
    if (recovery.action === "auth-refresh") return { replay: true, nextRequest: recovery.request, refreshedAuth: true };
    if (recovery.action === "retry") return { replay: true };
    const fallback = state.options.onTerminalError?.(httpError);
    if (fallback !== undefined) return { replay: false, value: fallback };
    if (state.options.deadlineThroughFinalize) {
      return { replay: false, value: await awaitDeadlineOwned<T>(Promise.reject(httpError)) };
    }
    const ctx = { request: cloneRequestContext(state.request), error: httpError, durationMs: state.durationMs };
    await runErrorInterceptors(this.interceptors, ctx);
    throw httpError;
  }

  private tryRefreshUnauthorizedAuth(input: {
    readonly request: HonuaRequestContext;
    readonly statusCode: number;
    readonly readOnlyQuery: boolean;
  }): Promise<HonuaRequestContext | undefined> {
    return refreshReplaySafeAuth({
      ...input,
      hasAuthProvider: Boolean(this.authProvider),
      resolveFresh: async () =>
        (await this.resolveAuthCredentials({ forceRefresh: true, reason: "unauthorized" }))?.credentials,
    });
  }

  private async handleFinalizeDeadlineError<T>(
    state: AttemptState<T>,
    error: unknown,
    beginTerminalNotification: (err: unknown, dur: number) => void,
  ): Promise<AttemptOutcome<T>> {
    const { request, attempt, readOnlyQuery, retrySignal, timeout, startTime, options } = state;
    if (!options.deadlineThroughFinalize || !timeout.signal?.aborted) throw error;
    const terminalError = timeout.didTimeout ? new HonuaTimeoutError(this.timeoutMs ?? 0) : new HonuaAbortError();
    if (
      timeout.didTimeout &&
      shouldRetryRequest(this.retryOptions, request.method, attempt, undefined, terminalError, readOnlyQuery)
    ) {
      await options.beforeReplay?.(cloneRequestContext(request), undefined, "retry");
      await this.sleepBeforeRetry(attempt, undefined, retrySignal);
      return { replay: true };
    }
    const fallback = timeout.didTimeout ? options.onTerminalError?.(terminalError) : undefined;
    if (fallback !== undefined) return { replay: false, value: fallback };
    beginTerminalNotification(terminalError, performance.now() - startTime);
    throw terminalError;
  }

  private async resolveAuthCredentials(options: {
    forceRefresh: boolean;
    reason?: HonuaAuthRefreshReason;
  }): Promise<CachedAuthCredentials | undefined> {
    if (!this.authProvider) return undefined;
    const cached = this.authCredentialsCache;
    if (!options.forceRefresh && cached && !isAuthCredentialsExpiring(cached, this.authRefreshSkewMs)) {
      return cached;
    }
    if (this.authRefreshPromise) return this.authRefreshPromise;
    const reason = options.reason ?? resolveAuthRefreshReason(cached);
    this.authRefreshPromise = this.loadAuthCredentials({
      reason,
      forceRefresh: options.forceRefresh,
      previousCredentials: cached?.credentials,
    });
    try {
      return await this.authRefreshPromise;
    } finally {
      this.authRefreshPromise = undefined;
    }
  }

  private async loadAuthCredentials(input: {
    readonly reason: HonuaAuthRefreshReason;
    readonly forceRefresh: boolean;
    readonly previousCredentials: HonuaAuthCredentials | undefined;
  }): Promise<CachedAuthCredentials | undefined> {
    const credentials = normalizeAuthCredentials(
      await this.authProvider?.getCredentials({
        reason: input.reason,
        forceRefresh: input.forceRefresh,
        ...(input.previousCredentials ? { previousCredentials: input.previousCredentials } : {}),
      }),
    );
    if (!credentials) {
      this.authCredentialsCache = undefined;
      return undefined;
    }
    const cached: CachedAuthCredentials = {
      credentials,
      expiresAtMs: normalizeAuthExpiresAtMs(credentials.expiresAt),
    };
    this.authCredentialsCache = cached;
    return cached;
  }

  private hasAfterInterceptors(): boolean {
    return this.interceptors.some((interceptor) => interceptor.after !== undefined);
  }

  private async sleepBeforeRetry(attempt: number, response: Response | undefined, signal: AbortSignal | undefined) {
    await sleep(resolveRetryDelayMs(this.retryOptions, attempt, response), signal);
  }
}

/** Create a lightweight standalone {@link HonuaProtocolTransport} without pulling in {@link HonuaClient}. */
export function createProtocolTransport(options: HonuaClientOptions): HonuaHttpTransport {
  return new HonuaHttpTransport(options);
}
