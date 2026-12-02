import {
  type IJobRun,
  type JobError,
  type JobProgress,
  type JobResult,
  type JobResultsOptions,
  type JobSnapshot,
  type JobSnapshotListener,
  type JobStatus,
  isJobTerminal,
} from "../../contract/jobs.js";
import { JobRunLifecycle } from "../job-run-lifecycle.js";
import { encodeServiceIdPath } from "../path-utils.js";
import type { HonuaProtocolTransportTarget } from "../protocol-transport.js";
import { sendSurfaceRawRequest } from "./helpers.js";
import type {
  HonuaGeoprocessingJob,
  HonuaGeoprocessingJobRunOptions,
  HonuaGeoprocessingJobRunRequestOptions,
  HonuaGeoprocessingServiceOptions,
  HonuaGeoprocessingSubmitRequest,
} from "./types.js";

const DEFAULT_GP_POLL_INTERVAL_MS = 1_000;

export class HonuaGeoprocessingService {
  public readonly client: HonuaProtocolTransportTarget;
  public readonly serviceId: string;
  public readonly taskName: string | undefined;

  public constructor(options: HonuaGeoprocessingServiceOptions) {
    this.client = options.client;
    this.serviceId = options.serviceId;
    this.taskName = options.taskName;
  }

  public async submitJob(request: HonuaGeoprocessingSubmitRequest): Promise<HonuaGeoprocessingJob> {
    return sendSurfaceRawRequest<HonuaGeoprocessingJob>(this.client, {
      method: request.method ?? "POST",
      path: this.taskPath("submitJob"),
      responseFormat: request.responseFormat ?? "json",
      query: gpSubmitParams(request),
      signal: request.signal,
    });
  }

  public async submit<T = unknown>(
    request: HonuaGeoprocessingSubmitRequest,
    options: HonuaGeoprocessingJobRunRequestOptions = {},
  ): Promise<IJobRun<T>> {
    const accepted = await this.submitJob(request);
    return new HonuaGeoprocessingJobRun<T>({
      client: this.client,
      serviceId: this.serviceId,
      taskName: this.taskName,
      jobId: accepted.jobId,
      initialJob: accepted,
      resultNames: options.resultNames,
      pollIntervalMs: options.pollIntervalMs,
    });
  }

  public job<T = unknown>(jobId: string, options: HonuaGeoprocessingJobRunRequestOptions = {}): IJobRun<T> {
    return new HonuaGeoprocessingJobRun<T>({
      client: this.client,
      serviceId: this.serviceId,
      taskName: this.taskName,
      jobId,
      resultNames: options.resultNames,
      pollIntervalMs: options.pollIntervalMs,
    });
  }

  public async jobStatus(jobId: string, options: { signal?: AbortSignal } = {}): Promise<HonuaGeoprocessingJob> {
    return sendSurfaceRawRequest<HonuaGeoprocessingJob>(this.client, {
      method: "GET",
      path: `${this.taskPath("jobs")}/${encodeURIComponent(jobId)}`,
      responseFormat: "json",
      signal: options.signal,
    });
  }

  public async cancelJob(jobId: string, options: { signal?: AbortSignal } = {}): Promise<HonuaGeoprocessingJob> {
    return sendSurfaceRawRequest<HonuaGeoprocessingJob>(this.client, {
      method: "POST",
      path: `${this.taskPath("jobs")}/${encodeURIComponent(jobId)}/cancel`,
      responseFormat: "json",
      signal: options.signal,
    });
  }

  public async jobResult(
    jobId: string,
    resultName: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<Record<string, unknown>> {
    return sendSurfaceRawRequest<Record<string, unknown>>(this.client, {
      method: "GET",
      path: `${this.taskPath("jobs")}/${encodeURIComponent(jobId)}/results/${encodeURIComponent(resultName)}`,
      responseFormat: "json",
      signal: options.signal,
    });
  }

  private taskPath(suffix: string): string {
    const taskSegment = this.taskName ? `/${encodeURIComponent(this.taskName)}` : "";
    return `/rest/services/${encodeServiceIdPath(this.serviceId)}/GPServer${taskSegment}/${suffix}`;
  }
}

export class HonuaGeoprocessingJobRun<T = unknown> implements IJobRun<T> {
  public readonly id: string;
  public readonly type: string;
  private readonly client: HonuaProtocolTransportTarget;
  private readonly serviceId: string;
  private readonly taskName: string | undefined;
  private readonly resultNames: readonly string[];
  private readonly pollIntervalMs: number;
  private readonly pollFn: (jobId: string, signal?: AbortSignal) => Promise<HonuaGeoprocessingJob>;
  private readonly resultFn: (
    jobId: string,
    resultName: string,
    signal?: AbortSignal,
  ) => Promise<Record<string, unknown>>;
  private readonly cancelFn: (jobId: string, signal?: AbortSignal) => Promise<HonuaGeoprocessingJob>;
  private readonly lifecycle: JobRunLifecycle<T>;

  public constructor(options: HonuaGeoprocessingJobRunOptions) {
    this.client = options.client;
    this.serviceId = options.serviceId;
    this.taskName = options.taskName;
    this.id = options.jobId;
    this.type = options.taskName ? `${options.serviceId}/${options.taskName}` : options.serviceId;
    this.resultNames = options.resultNames ?? [];
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_GP_POLL_INTERVAL_MS;
    const service = () =>
      new HonuaGeoprocessingService({ client: this.client, serviceId: this.serviceId, taskName: this.taskName });
    this.pollFn = options.pollFn ?? ((jobId, signal) => service().jobStatus(jobId, { signal }));
    this.resultFn = options.resultFn ?? ((jobId, name, signal) => service().jobResult(jobId, name, { signal }));
    this.cancelFn = options.cancelFn ?? ((jobId, signal) => service().cancelJob(jobId, { signal }));
    this.lifecycle = new JobRunLifecycle<T>({
      id: this.id,
      initialStatus: geoprocessingStatusToJobStatus(options.initialJob?.jobStatus),
      initialProgress: progressFromGeoprocessingJob(options.initialJob),
      pollIntervalMs: this.pollIntervalMs,
      poll: async (signal) => this.translateGeoprocessingJob(await this.pollFn(this.id, signal), signal),
    });
  }

  public get status(): JobStatus {
    return this.lifecycle.status;
  }

  public get progress(): JobProgress | undefined {
    return this.lifecycle.progress;
  }

  public async poll(): Promise<JobSnapshot<T>> {
    return this.lifecycle.poll();
  }

  public watch(listener: JobSnapshotListener<T>): () => void {
    return this.lifecycle.watch(listener);
  }

  public async results(options: JobResultsOptions = {}): Promise<JobResult<T>> {
    return this.lifecycle.results(options);
  }

  public async cancel(): Promise<JobStatus> {
    return this.lifecycle.cancel(async () => this.translateGeoprocessingJob(await this.cancelFn(this.id)));
  }

  private async translateGeoprocessingJob(
    job: HonuaGeoprocessingJob | undefined,
    signal?: AbortSignal,
  ): Promise<JobSnapshot<T>> {
    const status = geoprocessingStatusToJobStatus(job?.jobStatus);
    const progress = progressFromGeoprocessingJob(job);
    if (status === "successful") {
      return { status, progress, result: { outputs: await this.resolveOutputs(job, signal) } };
    }
    if (status === "failed" || status === "dismissed") {
      const error = geoprocessingJobError(status, job);
      return { status, progress, ...(error ? { error } : {}) };
    }
    return { status, progress };
  }

  private async resolveOutputs(
    job: HonuaGeoprocessingJob | undefined,
    signal?: AbortSignal,
  ): Promise<Record<string, T>> {
    if (this.resultNames.length === 0) return (job?.results ?? {}) as Record<string, T>;
    const outputs: Record<string, T> = {};
    for (const resultName of this.resultNames) {
      outputs[resultName] = (await this.resultFn(this.id, resultName, signal)) as T;
    }
    return outputs;
  }
}

function gpSubmitParams(request: HonuaGeoprocessingSubmitRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(request.parameters)) {
    params[key] =
      typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        ? value
        : JSON.stringify(value);
  }
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function geoprocessingStatusToJobStatus(value: string | undefined): JobStatus {
  const normalized = (value ?? "esriJobSubmitted").toLowerCase();
  if (normalized.includes("succeeded") || normalized === "successful") return "successful";
  if (normalized.includes("cancelled") || normalized.includes("canceled") || normalized.includes("dismissed")) {
    return "dismissed";
  }
  if (normalized.includes("failed") || normalized.includes("timedout") || normalized.includes("timed out")) {
    return "failed";
  }
  if (normalized.includes("submitted") || normalized.includes("waiting") || normalized.includes("accepted")) {
    return "accepted";
  }
  if (isJobTerminal(normalized as JobStatus)) return normalized as JobStatus;
  return "running";
}

function progressFromGeoprocessingJob(job: HonuaGeoprocessingJob | undefined): JobProgress | undefined {
  const message = job?.messages?.at(-1)?.description;
  return message === undefined ? undefined : { message };
}

function geoprocessingJobError(status: JobStatus, job: HonuaGeoprocessingJob | undefined): JobError | undefined {
  const message =
    job?.messages?.find((entry) => /error|failed|cancel/i.test(entry.type))?.description ??
    job?.messages?.at(-1)?.description;
  const code = status === "dismissed" ? "GeoServicesJobDismissed" : "GeoServicesJobFailed";
  if (!message) {
    return {
      code,
      message: status === "dismissed" ? "GeoServices GP job was dismissed." : "GeoServices GP job failed.",
    };
  }
  return { code, message };
}
