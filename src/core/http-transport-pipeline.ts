import { HonuaAbortError, type HonuaAuthError, type HonuaHttpError, HonuaTimeoutError } from "./errors.js";
import { GeoServicesEnvelopeFailure, recoverHttpFailure } from "./http-failure-recovery.js";
import { cloneRequestContext, responseWithDeadline } from "./http-transport-helpers.js";
import {
  type RedirectPolicy,
  isReplayableReadOnlyQuery,
  readAttemptErrorBody,
  refreshReplaySafeAuth,
  runAfterInterceptors,
  runBeforeInterceptors,
  runErrorInterceptors,
  runErrorInterceptorsConcurrently,
} from "./http-transport-interceptors.js";
import {
  type NormalizedRetryOptions,
  createTimeoutSignal,
  normalizeNetworkError,
  resolveRetryDelayMs,
  shouldRetryRequest,
  sleep,
  toHttpError,
} from "./request-pipeline.js";
import { type HonuaTelemetryRecorder, applyTraceHeaders } from "./telemetry.js";
import type { HonuaAuthCredentials, HonuaRequestContext, HonuaRequestInterceptor } from "./types.js";
import { awaitAbortable } from "./wire-shared.js";

export interface ExecuteRequestOptions<T> {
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
  readonly onRetry?: (error: unknown, statusCode?: number) => void;
}

interface FetchAttemptInput<T> {
  readonly request: HonuaRequestContext;
  readonly attempt: number;
  readonly readOnlyQuery: boolean;
  readonly retrySignal: AbortSignal | undefined;
  readonly timeout: ReturnType<typeof createTimeoutSignal>;
  readonly startTime: number;
  readonly options: ExecuteRequestOptions<T>;
  readonly onRetry?: (error: unknown, statusCode?: number) => void;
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

export interface HttpPipelineRuntime {
  readonly baseUrl: string;
  readonly timeoutMs: number | undefined;
  readonly retryOptions: NormalizedRetryOptions | undefined;
  readonly interceptors: readonly HonuaRequestInterceptor[];
  readonly hasAuthProvider: boolean;
  readonly fetchWithSafeRedirects: (url: string, init: RequestInit, policy?: RedirectPolicy) => Promise<Response>;
  readonly refreshUnauthorizedAuth: () => Promise<HonuaAuthCredentials | undefined>;
  readonly telemetry?: HonuaTelemetryRecorder;
}

/** Retry, deadline, interceptor, and auth-refresh pipeline for {@link HonuaHttpTransport}. */
interface SingleAttemptInput<T> {
  readonly request: HonuaRequestContext;
  readonly attempt: number;
  readonly readOnlyQuery: boolean;
  readonly retrySignal: AbortSignal | undefined;
  readonly refreshedAuth: boolean;
  readonly options: ExecuteRequestOptions<T>;
  readonly onAttemptStatus?: (status: number | undefined) => void;
  readonly onRetry?: (error: unknown, statusCode?: number) => void;
}

type SingleAttemptStep<T> =
  | { readonly kind: "done"; readonly value: T; readonly status?: number }
  | {
      readonly kind: "replay";
      readonly nextRequest?: HonuaRequestContext;
      readonly refreshedAuth?: boolean;
    };

export class HttpRequestExecutor {
  private readonly runtime: HttpPipelineRuntime;

  public constructor(runtime: HttpPipelineRuntime) {
    this.runtime = runtime;
  }

  public async execute<T>(initialRequest: HonuaRequestContext, options: ExecuteRequestOptions<T>): Promise<T> {
    let request = await runBeforeInterceptors(this.runtime.baseUrl, this.runtime.interceptors, initialRequest);
    const telemetrySpan = this.runtime.telemetry?.startRequest(request);
    const opStartTime = telemetrySpan ? performance.now() : 0;
    if (telemetrySpan) {
      const nextHeaders = applyTraceHeaders(request.init.headers, telemetrySpan.traceHeaders);
      if (nextHeaders) {
        request = { ...request, init: { ...request.init, headers: nextHeaders } };
      }
    }
    let terminalStatusCode: number | undefined;
    try {
      return await this.runRetryLoop({
        initialRequest,
        startRequest: request,
        options,
        telemetrySpan,
        opStartTime,
        onAttemptStatus: (status) => {
          terminalStatusCode = status;
        },
      });
    } catch (error) {
      telemetrySpan?.recordError(error, performance.now() - opStartTime, terminalStatusCode);
      throw error;
    } finally {
      telemetrySpan?.end();
    }
  }

  /** Report a request that failed before it could be sent, such as when credentials cannot be resolved. */
  public async reportUnsentRequestFailure(request: HonuaRequestContext, error: unknown): Promise<void> {
    const telemetrySpan = this.runtime.telemetry?.startRequest(request);
    telemetrySpan?.recordError(error, 0, undefined);
    telemetrySpan?.end();
    await runErrorInterceptors(this.runtime.interceptors, {
      request: cloneRequestContext(request),
      error,
      durationMs: 0,
    });
  }

  private async runRetryLoop<T>(input: {
    readonly initialRequest: HonuaRequestContext;
    readonly startRequest: HonuaRequestContext;
    readonly options: ExecuteRequestOptions<T>;
    readonly telemetrySpan?: ReturnType<HonuaTelemetryRecorder["startRequest"]>;
    readonly opStartTime?: number;
    readonly onAttemptStatus?: (status: number | undefined) => void;
  }): Promise<T> {
    const { initialRequest, options, telemetrySpan, opStartTime, onAttemptStatus } = input;
    let request = input.startRequest;
    const readOnlyQuery = isReplayableReadOnlyQuery(initialRequest, request, options.readOnlyQuery);
    const retrySignal = options.callerSignal ?? request.init.signal ?? undefined;
    let refreshedAuth = false;
    const started = opStartTime ?? 0;
    const onRetry = telemetrySpan?.recordRetry
      ? (error: unknown, statusCode?: number) => telemetrySpan.recordRetry?.(error, statusCode)
      : undefined;

    for (let attempt = 0; ; attempt += 1) {
      const step = await this.executeSingleAttempt({
        request,
        attempt,
        readOnlyQuery,
        retrySignal,
        refreshedAuth,
        options,
        onAttemptStatus,
        onRetry,
      });
      if (step.kind === "done") {
        telemetrySpan?.recordSuccess(step.status ?? 200, performance.now() - started);
        return step.value;
      }
      if (step.nextRequest) request = step.nextRequest;
      if (step.refreshedAuth) refreshedAuth = true;
    }
  }

  private async executeSingleAttempt<T>(input: SingleAttemptInput<T>): Promise<SingleAttemptStep<T>> {
    const { request, attempt, readOnlyQuery, retrySignal, refreshedAuth, options } = input;
    await options.beforeAttempt?.(cloneRequestContext(request), attempt);
    input.onAttemptStatus?.(undefined);
    const timeout = createTimeoutSignal(options.callerSignal ?? request.init.signal, this.runtime.timeoutMs);
    const startTime = performance.now();
    const fetched = await this.performFetchAttempt({
      request,
      attempt,
      readOnlyQuery,
      retrySignal,
      timeout,
      startTime,
      options,
      onRetry: input.onRetry,
    });
    if (fetched.replay) return { kind: "replay" };
    if ("value" in fetched) return { kind: "done", value: fetched.value };
    const status = fetched.response.status;
    input.onAttemptStatus?.(status);
    const durationMs = performance.now() - startTime;
    const outcome = await this.processResponseAttempt({
      request,
      response: fetched.response,
      attempt,
      startTime,
      durationMs,
      refreshedAuth,
      readOnlyQuery,
      retrySignal,
      timeout,
      options,
      onRetry: input.onRetry,
    });
    if (!outcome.replay) return { kind: "done", value: outcome.value, status };
    return { kind: "replay", nextRequest: outcome.nextRequest, refreshedAuth: outcome.refreshedAuth };
  }

  private async performFetchAttempt<T>(
    input: FetchAttemptInput<T>,
  ): Promise<AttemptOutcome<T> | { readonly replay: false; readonly response: Response }> {
    const { request, timeout, options } = input;
    let fetchCompleted = false;
    try {
      const init = { ...request.init, method: request.method, signal: timeout.signal };
      const response = await this.runtime.fetchWithSafeRedirects(request.url, init, options.redirect);
      fetchCompleted = true;
      return { replay: false, response };
    } catch (error) {
      return this.handleFetchAttemptError(input, error);
    } finally {
      if (!fetchCompleted || !options.deadlineThroughFinalize) timeout.dispose();
    }
  }

  private async handleFetchAttemptError<T>(input: FetchAttemptInput<T>, error: unknown): Promise<AttemptOutcome<T>> {
    const { request, attempt, readOnlyQuery, retrySignal, timeout, startTime, options } = input;
    const normalizedError = timeout.didTimeout
      ? new HonuaTimeoutError(this.runtime.timeoutMs ?? 0)
      : normalizeNetworkError(error);
    if (
      shouldRetryRequest(this.runtime.retryOptions, request.method, attempt, undefined, normalizedError, readOnlyQuery)
    ) {
      await options.beforeReplay?.(cloneRequestContext(request), undefined, "retry");
      await this.sleepBeforeRetry(attempt, undefined, retrySignal);
      input.onRetry?.(normalizedError, undefined);
      return { replay: true };
    }
    const fallback = options.onTerminalError?.(normalizedError);
    if (fallback !== undefined) return { replay: false, value: fallback };
    await runErrorInterceptors(this.runtime.interceptors, {
      request: cloneRequestContext(request),
      error: normalizedError,
      durationMs: performance.now() - startTime,
    });
    throw normalizedError;
  }

  private createDeadlineTracker<T>(state: AttemptState<T>): DeadlineTracker {
    let terminalNotification: { readonly completion: Promise<void> } | undefined;
    const beginTerminalNotification = (error: unknown, errorDurationMs: number) => {
      if (terminalNotification) return { claimed: false, completion: terminalNotification.completion };
      const completion = runErrorInterceptorsConcurrently(this.runtime.interceptors, {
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
    const httpError = toHttpError(response.status, errorBody, response.headers);
    return this.settleHttpFailure(state, httpError, tracker.awaitDeadlineOwned);
  }

  private async invokeAfterInterceptors<T>(state: AttemptState<T>, preparedResponse: Response): Promise<void> {
    try {
      await runAfterInterceptors(this.runtime.interceptors, {
        request: cloneRequestContext(state.request),
        response: preparedResponse,
        durationMs: state.durationMs,
        deadlineSignal: state.options.deadlineThroughFinalize ? state.timeout.signal : undefined,
      });
    } catch (error) {
      if (state.options.deadlineThroughFinalize) throw error;
      await runErrorInterceptors(this.runtime.interceptors, {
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
          abortError: () =>
            timeout.didTimeout ? new HonuaTimeoutError(this.runtime.timeoutMs ?? 0) : new HonuaAbortError(),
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
      retryOptions: this.runtime.retryOptions,
      hasAuthProvider: this.runtime.hasAuthProvider,
      retrySignal: state.retrySignal,
      cloneRequest: cloneRequestContext,
      refreshAuth: (request, statusCode, readOnlyQuery) =>
        refreshReplaySafeAuth({
          request,
          statusCode,
          readOnlyQuery,
          hasAuthProvider: this.runtime.hasAuthProvider,
          resolveFresh: () => this.runtime.refreshUnauthorizedAuth(),
        }),
      sleepBeforeRetry: (att, res, sig) => this.sleepBeforeRetry(att, res, sig),
      beforeReplay: state.options.beforeReplay,
    });
    if (recovery.action === "auth-refresh") return { replay: true, nextRequest: recovery.request, refreshedAuth: true };
    if (recovery.action === "retry") return recordRetryReplay(state, httpError);
    const fallback = state.options.onTerminalError?.(httpError);
    if (fallback !== undefined) return { replay: false, value: fallback };
    if (state.options.deadlineThroughFinalize) {
      return { replay: false, value: await awaitDeadlineOwned<T>(Promise.reject(httpError)) };
    }
    const ctx = { request: cloneRequestContext(state.request), error: httpError, durationMs: state.durationMs };
    await runErrorInterceptors(this.runtime.interceptors, ctx);
    throw httpError;
  }

  private async handleFinalizeDeadlineError<T>(
    state: AttemptState<T>,
    error: unknown,
    beginTerminalNotification: (err: unknown, dur: number) => void,
  ): Promise<AttemptOutcome<T>> {
    const { request, attempt, readOnlyQuery, retrySignal, timeout, startTime, options } = state;
    if (!options.deadlineThroughFinalize || !timeout.signal?.aborted) throw error;
    const terminalError = timeout.didTimeout
      ? new HonuaTimeoutError(this.runtime.timeoutMs ?? 0)
      : new HonuaAbortError();
    if (
      timeout.didTimeout &&
      shouldRetryRequest(this.runtime.retryOptions, request.method, attempt, undefined, terminalError, readOnlyQuery)
    ) {
      await options.beforeReplay?.(cloneRequestContext(request), undefined, "retry");
      await this.sleepBeforeRetry(attempt, undefined, retrySignal);
      state.onRetry?.(terminalError, undefined);
      return { replay: true };
    }
    const fallback = timeout.didTimeout ? options.onTerminalError?.(terminalError) : undefined;
    if (fallback !== undefined) return { replay: false, value: fallback };
    beginTerminalNotification(terminalError, performance.now() - startTime);
    throw terminalError;
  }

  private async sleepBeforeRetry(attempt: number, response: Response | undefined, signal: AbortSignal | undefined) {
    await sleep(resolveRetryDelayMs(this.runtime.retryOptions, attempt, response), signal);
  }
}

function recordRetryReplay<T>(state: AttemptState<T>, error: HonuaHttpError | HonuaAuthError): AttemptOutcome<T> {
  state.onRetry?.(error, state.response.status);
  return { replay: true };
}
