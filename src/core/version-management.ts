import { positiveFiniteLimit, requireNonEmptyString } from "./client-validation.js";
import { HonuaAbortError, HonuaTimeoutError } from "./errors.js";
import { encodePathSegment } from "./path-utils.js";
import { createTimeoutSignal, sleep, toGeoServicesError } from "./request-pipeline.js";
import { readBoundedResponseBytes } from "./response-body.js";
import { createRetryableTeardown } from "./version-management-session.js";
import type {
  AlterVersionRequest,
  CreateVersionRequest,
  CreateVersionResponse,
  InspectConflictsResponse,
  PostVersionOptions,
  PostVersionResponse,
  PostVersionResult,
  ReconcileVersionOptions,
  ReconcileVersionResponse,
  ReconcileVersionResult,
  ResolveConflictsResponse,
  VersionConflictResolution,
  VersionEditSession,
  VersionInfo,
  VersionInfosRequest,
  VersionInfosResponse,
  VersionJobPollOptions,
  VersionJobResponse,
  VersionListResponse,
  VersionManagementClientOptions,
  VersionManagementServiceInfo,
  VersionManagementTransport,
  VersionMomentResponse,
  VersionReadSession,
  VersionSessionOptions,
} from "./version-management-types.js";

export type * from "./version-management-types.js";

const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const DEFAULT_POLL_INTERVAL_MS = 1_000;
const DEFAULT_MAX_WAIT_MS = 300_000;
const TERMINAL_JOB_STATUSES = new Set(["succeeded", "failed", "lockContended"]);

/** Client for Honua Server GeoServices `VersionManagementServer` branch-versioning endpoints. */
export class VersionManagementClient {
  private readonly basePath: string;
  private readonly maxResponseBytes: number;

  public constructor(
    private readonly transport: VersionManagementTransport,
    options: VersionManagementClientOptions,
  ) {
    const serviceId = requireNonEmptyString(options.serviceId, "serviceId");
    this.basePath = `/rest/services/${encodePathSegment(serviceId)}/VersionManagementServer`;
    this.maxResponseBytes = positiveFiniteLimit(
      options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES,
      "maxResponseBytes",
    );
  }

  /** Read VersionManagementServer service metadata (`GET /VersionManagementServer?f=json`). */
  public getServiceInfo(signal?: AbortSignal): Promise<VersionManagementServiceInfo> {
    return this.getJson<VersionManagementServiceInfo>(`${this.basePath}?f=json`, signal);
  }

  /** List visible branch versions (`GET /VersionManagementServer/versions?f=json`). */
  public listVersions(signal?: AbortSignal): Promise<VersionListResponse> {
    return this.getJson<VersionListResponse>(`${this.basePath}/versions?f=json`, signal);
  }

  /** List DEFAULT and visible branch versions (`GET /VersionManagementServer/versionInfos?f=json`). */
  public getVersionInfos(request: VersionInfosRequest = {}): Promise<VersionInfosResponse> {
    const params = new URLSearchParams({ f: "json" });
    if (request.ownerFilter?.trim()) params.set("ownerFilter", request.ownerFilter.trim());
    return this.getJson<VersionInfosResponse>(`${this.basePath}/versionInfos?${params.toString()}`, request.signal);
  }

  /** Fetch a single branch version's metadata (`GET /versions/{versionGuid}?f=json`). */
  public getVersion(versionGuid: string, signal?: AbortSignal): Promise<VersionInfo> {
    return this.getJson<VersionInfo>(`${this.versionPath(versionGuid)}?f=json`, signal);
  }

  /** Create a new branch version (`POST /VersionManagementServer/create`). */
  public createVersion(request: CreateVersionRequest): Promise<CreateVersionResponse> {
    const body = createFormBody({
      versionName: requireNonEmptyString(request.versionName, "versionName"),
      accessPermission: request.accessPermission,
      description: request.description,
    });
    return this.postJson<CreateVersionResponse>(`${this.basePath}/create`, body, request.signal);
  }

  /** Delete a branch version by GUID (`POST /versions/{versionGuid}/delete`). */
  public deleteVersion(versionGuid: string, signal?: AbortSignal): Promise<VersionMomentResponse> {
    return this.postJson<VersionMomentResponse>(`${this.versionPath(versionGuid)}/delete`, createFormBody({}), signal);
  }

  /** Delete a branch version by name (`POST /VersionManagementServer/delete`). */
  public deleteVersionByName(versionName: string, signal?: AbortSignal): Promise<VersionMomentResponse> {
    const body = createFormBody({ versionName: requireNonEmptyString(versionName, "versionName") });
    return this.postJson<VersionMomentResponse>(`${this.basePath}/delete`, body, signal);
  }

  /** Alter a branch version's name, access level, or description (`POST /versions/{versionGuid}/alter`). */
  public alterVersion(versionGuid: string, request: AlterVersionRequest): Promise<VersionMomentResponse> {
    const body = createFormBody({
      versionName: request.versionName,
      accessPermission: request.accessPermission,
      description: request.description,
    });
    return this.postJson<VersionMomentResponse>(`${this.versionPath(versionGuid)}/alter`, body, request.signal);
  }

  /** Begin a read session on a branch version (`POST /versions/{versionGuid}/startReading`). */
  public startReading(versionGuid: string, signal?: AbortSignal): Promise<VersionMomentResponse> {
    return this.postJson<VersionMomentResponse>(
      `${this.versionPath(versionGuid)}/startReading`,
      createFormBody({}),
      signal,
    );
  }

  /** End a read session on a branch version (`POST /versions/{versionGuid}/stopReading`). */
  public stopReading(versionGuid: string, signal?: AbortSignal): Promise<VersionMomentResponse> {
    return this.postJson<VersionMomentResponse>(
      `${this.versionPath(versionGuid)}/stopReading`,
      createFormBody({}),
      signal,
    );
  }

  /** Begin an edit session on a branch version (`POST /versions/{versionGuid}/startEditing`). */
  public startEditing(versionGuid: string, signal?: AbortSignal): Promise<VersionMomentResponse> {
    return this.postJson<VersionMomentResponse>(
      `${this.versionPath(versionGuid)}/startEditing`,
      createFormBody({}),
      signal,
    );
  }

  /** End an edit session on a branch version (`POST /versions/{versionGuid}/stopEditing`). */
  public stopEditing(versionGuid: string, signal?: AbortSignal): Promise<VersionMomentResponse> {
    return this.postJson<VersionMomentResponse>(
      `${this.versionPath(versionGuid)}/stopEditing`,
      createFormBody({}),
      signal,
    );
  }

  /** Reconcile a branch version against DEFAULT (`POST /versions/{versionGuid}/reconcile`). */
  public async reconcile(versionGuid: string, options: ReconcileVersionOptions = {}): Promise<ReconcileVersionResult> {
    const body = createFormBody({
      conflictResolution: options.conflictResolution,
      conflictDetection: options.conflictDetection,
      withPost: options.withPost ? "true" : undefined,
      abortIfConflicts: options.abortIfConflicts ? "true" : undefined,
      async: options.async ? "true" : undefined,
    });
    const { status, payload } = await this.postJsonWithStatus<ReconcileVersionResponse | VersionJobResponse>(
      `${this.versionPath(versionGuid)}/reconcile`,
      body,
      options.signal,
    );
    if (status === 202) return { mode: "async", job: payload as VersionJobResponse };
    return { mode: "sync", result: payload as ReconcileVersionResponse };
  }

  /** Retrieve pending conflicts for a branch version (`GET /versions/{versionGuid}/inspectConflicts`). */
  public inspectConflicts(versionGuid: string, signal?: AbortSignal): Promise<InspectConflictsResponse> {
    return this.getJson<InspectConflictsResponse>(`${this.versionPath(versionGuid)}/inspectConflicts?f=json`, signal);
  }

  /** Submit manual conflict resolutions (`POST /versions/{versionGuid}/resolveConflicts`). */
  public resolveConflicts(
    versionGuid: string,
    resolutions: readonly VersionConflictResolution[],
    signal?: AbortSignal,
  ): Promise<ResolveConflictsResponse> {
    if (resolutions.length === 0) throw new RangeError("resolutions must contain at least one conflict resolution.");
    const body = createFormBody({ conflicts: JSON.stringify(resolutions) });
    return this.postJson<ResolveConflictsResponse>(`${this.versionPath(versionGuid)}/resolveConflicts`, body, signal);
  }

  /** Post reconciled changes onto DEFAULT (`POST /versions/{versionGuid}/post`). */
  public async post(versionGuid: string, options: PostVersionOptions = {}): Promise<PostVersionResult> {
    const body = createFormBody({ async: options.async ? "true" : undefined });
    const { status, payload } = await this.postJsonWithStatus<PostVersionResponse | VersionJobResponse>(
      `${this.versionPath(versionGuid)}/post`,
      body,
      options.signal,
    );
    if (status === 202) return { mode: "async", job: payload as VersionJobResponse };
    return { mode: "sync", result: payload as PostVersionResponse };
  }

  /** Poll status of an async reconcile or post job (`GET /versions/{versionGuid}/jobs/{jobId}`). */
  public getJobStatus(versionGuid: string, jobId: string, signal?: AbortSignal): Promise<VersionJobResponse> {
    const safeJobId = encodePathSegment(requireNonEmptyString(jobId, "jobId"));
    return this.getJson<VersionJobResponse>(`${this.versionPath(versionGuid)}/jobs/${safeJobId}?f=json`, signal);
  }

  /** Poll an async reconcile or post job until it reaches a terminal state. */
  public async pollJob(
    versionGuid: string,
    jobId: string,
    options: VersionJobPollOptions = {},
  ): Promise<VersionJobResponse> {
    const intervalMs = positiveFiniteLimit(options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS, "pollIntervalMs");
    const maxWaitMs = positiveFiniteLimit(options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS, "maxWaitMs");
    const deadline = Date.now() + maxWaitMs;
    const timeout = createTimeoutSignal(options.signal, maxWaitMs);
    try {
      return await this.runPollLoop({ versionGuid, jobId, intervalMs, maxWaitMs, deadline, timeout, options });
    } finally {
      timeout.dispose();
    }
  }

  /** Open an async-disposable read session with retryable `stopReading` teardown. */
  public async openReadSession(versionGuid: string, options: VersionSessionOptions = {}): Promise<VersionReadSession> {
    const guid = requireNonEmptyString(versionGuid, "versionGuid");
    const teardown = createRetryableTeardown(() => this.stopReading(guid), options);
    const started = await this.startReading(guid, options.signal);
    return {
      versionGuid: guid,
      moment: started.moment,
      get isClosed() {
        return teardown.isClosed();
      },
      close: (signal?: AbortSignal) => teardown.close(() => this.stopReading(guid, signal), signal),
      async [Symbol.asyncDispose]() {
        await teardown.close();
      },
    };
  }

  /** Open an async-disposable edit session with retryable `stopEditing` teardown. */
  public async openEditSession(versionGuid: string, options: VersionSessionOptions = {}): Promise<VersionEditSession> {
    const guid = requireNonEmptyString(versionGuid, "versionGuid");
    const teardown = createRetryableTeardown(() => this.stopEditing(guid), options);
    const started = await this.startEditing(guid, options.signal);
    return {
      versionGuid: guid,
      moment: started.moment,
      get isClosed() {
        return teardown.isClosed();
      },
      reconcile: (reconcileOptions) => this.reconcile(guid, reconcileOptions),
      inspectConflicts: (signal) => this.inspectConflicts(guid, signal),
      resolveConflicts: (resolutions, signal) => this.resolveConflicts(guid, resolutions, signal),
      post: (postOptions) => this.post(guid, postOptions),
      close: (signal?: AbortSignal) => teardown.close(() => this.stopEditing(guid, signal), signal),
      async [Symbol.asyncDispose]() {
        await teardown.close();
      },
    };
  }

  private async runPollLoop(ctx: {
    readonly versionGuid: string;
    readonly jobId: string;
    readonly intervalMs: number;
    readonly maxWaitMs: number;
    readonly deadline: number;
    readonly timeout: ReturnType<typeof createTimeoutSignal>;
    readonly options: VersionJobPollOptions;
  }): Promise<VersionJobResponse> {
    while (true) {
      if (ctx.options.signal?.aborted) throw new HonuaAbortError();
      if (ctx.timeout.didTimeout || Date.now() >= ctx.deadline) throw new HonuaTimeoutError(ctx.maxWaitMs);
      const job = await this.fetchPolledJob(ctx);
      if (ctx.timeout.didTimeout || Date.now() > ctx.deadline) throw new HonuaTimeoutError(ctx.maxWaitMs);
      ctx.options.onProgress?.(job);
      if (TERMINAL_JOB_STATUSES.has(job.status)) return job;
      const remaining = ctx.deadline - Date.now();
      if (remaining <= 0) throw new HonuaTimeoutError(ctx.maxWaitMs);
      await sleepWithDeadline(Math.min(ctx.intervalMs, remaining), ctx.timeout, ctx.maxWaitMs);
    }
  }

  private async fetchPolledJob(ctx: {
    readonly versionGuid: string;
    readonly jobId: string;
    readonly timeout: ReturnType<typeof createTimeoutSignal>;
    readonly maxWaitMs: number;
  }): Promise<VersionJobResponse> {
    try {
      return await this.getJobStatus(ctx.versionGuid, ctx.jobId, ctx.timeout.signal);
    } catch (error) {
      if (ctx.timeout.didTimeout) throw new HonuaTimeoutError(ctx.maxWaitMs);
      throw error;
    }
  }

  private versionPath(versionGuid: string): string {
    return `${this.basePath}/versions/${encodePathSegment(requireNonEmptyString(versionGuid, "versionGuid"))}`;
  }

  private async getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
    const response = await this.transport.pipelineFetch(
      "GET",
      path,
      { headers: { Accept: "application/json" } },
      signal,
    );
    return parseGeoServicesJson<T>(response, this.maxResponseBytes, signal);
  }

  private async postJson<T>(path: string, body: URLSearchParams, signal?: AbortSignal): Promise<T> {
    const { payload } = await this.postJsonWithStatus<T>(path, body, signal);
    return payload;
  }

  private async postJsonWithStatus<T>(
    path: string,
    body: URLSearchParams,
    signal?: AbortSignal,
  ): Promise<{ readonly status: number; readonly payload: T }> {
    const response = await this.transport.pipelineFetch(
      "POST",
      path,
      {
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: body.toString(),
      },
      signal,
      { okStatuses: [200, 202] },
    );
    const payload = await parseGeoServicesJson<T>(response, this.maxResponseBytes, signal);
    return { status: response.status, payload };
  }
}

/** Create a {@link VersionManagementClient} over a narrow transport. */
export function createVersionManagementClient(
  transport: VersionManagementTransport,
  options: VersionManagementClientOptions,
): VersionManagementClient {
  return new VersionManagementClient(transport, options);
}

function createFormBody(fields: Readonly<Record<string, string | undefined>>): URLSearchParams {
  const params = new URLSearchParams({ f: "json" });
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) params.set(key, value);
  }
  return params;
}

async function parseGeoServicesJson<T>(
  response: Response,
  maxBytes: number,
  signal: AbortSignal | undefined,
): Promise<T> {
  const bytes = await readBoundedResponseBytes(response, maxBytes, signal);
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  const geoError = toGeoServicesError(response.status, parsed, response.headers);
  if (geoError) throw geoError;
  return parsed as T;
}

async function sleepWithDeadline(
  delayMs: number,
  timeout: ReturnType<typeof createTimeoutSignal>,
  maxWaitMs: number,
): Promise<void> {
  try {
    await sleep(delayMs, timeout.signal);
  } catch (error) {
    if (timeout.didTimeout) throw new HonuaTimeoutError(maxWaitMs);
    throw error;
  }
}
