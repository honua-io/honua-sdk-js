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
import { type HonuaProtocolTransportTarget, resolveTransportBaseUrl } from "../protocol-transport.js";
import type {
  HonuaExportMapResponse,
  HonuaIdentifyResponse,
  HonuaLegendResponse,
  HonuaQueryResponse,
  HonuaServiceMetadata,
  QueryMethod,
} from "../types.js";
import { sendSurfaceRawRequest, toFormBody } from "./helpers.js";
import type {
  HonuaGeometryBinaryOperationRequest,
  HonuaGeometryBufferRequest,
  HonuaGeometryClipRequest,
  HonuaGeometryDifferenceRequest,
  HonuaGeometryIntersectRequest,
  HonuaGeometryOperationResponse,
  HonuaGeometryProjectRequest,
  HonuaGeometryServiceOptions,
  HonuaGeometrySimplifyRequest,
  HonuaGeometryUnionRequest,
  HonuaGeoprocessingJob,
  HonuaGeoprocessingJobRunOptions,
  HonuaGeoprocessingJobRunRequestOptions,
  HonuaGeoprocessingServiceOptions,
  HonuaGeoprocessingSubmitRequest,
  HonuaImageServiceExportRequest,
  HonuaImageServiceIdentifyRequest,
  HonuaImageServiceOptions,
  HonuaImageServiceQueryRequest,
} from "./types.js";

const GEOMETRY_SERVICE_ROOT = "/rest/services/Utilities/Geometry/GeometryServer";
const DEFAULT_GP_POLL_INTERVAL_MS = 1_000;

export class HonuaImageService {
  public readonly client: HonuaProtocolTransportTarget;
  public readonly serviceId: string;

  public constructor(options: HonuaImageServiceOptions) {
    this.client = options.client;
    this.serviceId = options.serviceId;
  }

  public async metadata(): Promise<HonuaServiceMetadata> {
    return sendSurfaceRawRequest<HonuaServiceMetadata>(this.client, {
      method: "GET",
      path: `/rest/services/${encodeServiceIdPath(this.serviceId)}/ImageServer`,
      responseFormat: "json",
    });
  }

  public async queryRasterCatalog(request: HonuaImageServiceQueryRequest = {}): Promise<HonuaQueryResponse> {
    return this.dispatch<HonuaQueryResponse>("query", request, imageQueryParams(request));
  }

  public async queryRasterCatalogObjectIds(request: HonuaImageServiceQueryRequest = {}): Promise<number[]> {
    const response = await this.dispatch<{ objectIds?: Array<number | string> }>("query", request, {
      ...imageQueryParams(request),
      where: request.where ?? "1=1",
      returnIdsOnly: true,
    });
    if (!Array.isArray(response.objectIds)) return [];
    return response.objectIds.map((v) => Number(v)).filter((v) => Number.isFinite(v));
  }

  public async exportImage(request: HonuaImageServiceExportRequest): Promise<HonuaExportMapResponse> {
    return this.dispatch<HonuaExportMapResponse>("exportImage", request, imageExportParams(request));
  }

  public async identify(request: HonuaImageServiceIdentifyRequest): Promise<HonuaIdentifyResponse> {
    return this.dispatch<HonuaIdentifyResponse>("identify", request, imageIdentifyParams(request));
  }

  private async dispatch<R>(
    op: "query" | "exportImage" | "identify",
    request: { method?: QueryMethod; responseFormat?: "json" | "pjson"; signal?: AbortSignal },
    params: Record<string, string | number | boolean>,
  ): Promise<R> {
    const method: QueryMethod = request.method ?? "GET";
    const path = `/rest/services/${encodeServiceIdPath(this.serviceId)}/ImageServer/${op}`;
    const responseFormat = request.responseFormat ?? "json";
    if (method === "GET") {
      return sendSurfaceRawRequest<R>(this.client, {
        method: "GET",
        path,
        responseFormat,
        query: params,
        signal: request.signal,
      });
    }
    return sendSurfaceRawRequest<R>(this.client, {
      method: "POST",
      path,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: toFormBody({ f: responseFormat, ...params }),
      signal: request.signal,
    });
  }

  public tileUrl(
    level: number,
    row: number,
    ...rest: [col: number, format?: "png" | "jpg" | "jpeg" | "tif" | "tiff"]
  ): string {
    const [col, format = "png"] = rest;
    const path = `/rest/services/${encodeServiceIdPath(this.serviceId)}/ImageServer/tile/${level}/${row}/${col}`;
    return `${resolveTransportBaseUrl(this.client)}${path}?f=${format}`;
  }

  public async legend(): Promise<HonuaLegendResponse> {
    return sendSurfaceRawRequest<HonuaLegendResponse>(this.client, {
      method: "GET",
      path: `/rest/services/${encodeServiceIdPath(this.serviceId)}/ImageServer/legend`,
      responseFormat: "json",
    });
  }
}

export class HonuaGeometryService {
  public readonly client: HonuaProtocolTransportTarget;

  public constructor(options: HonuaGeometryServiceOptions) {
    this.client = options.client;
  }

  public async project(request: HonuaGeometryProjectRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("project", request, geometryProjectParams(request));
  }

  public async buffer(request: HonuaGeometryBufferRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("buffer", request, geometryBufferParams(request));
  }

  public async simplify(request: HonuaGeometrySimplifyRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("simplify", request, geometrySimplifyParams(request));
  }

  public async intersect(request: HonuaGeometryIntersectRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("intersect", request, geometryBinaryParams(request));
  }

  public async union(request: HonuaGeometryUnionRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("union", request, geometryUnionParams(request));
  }

  public async clip(request: HonuaGeometryClipRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("clip", request, geometryBinaryParams(request));
  }

  public async difference(request: HonuaGeometryDifferenceRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("difference", request, geometryBinaryParams(request));
  }

  private async dispatch<R>(
    op: "project" | "buffer" | "simplify" | "intersect" | "union" | "clip" | "difference",
    request: { method?: QueryMethod; responseFormat?: "json" | "pjson"; signal?: AbortSignal },
    params: Record<string, string | number | boolean>,
  ): Promise<R> {
    const method: QueryMethod = request.method ?? "POST";
    const path = `${GEOMETRY_SERVICE_ROOT}/${op}`;
    const responseFormat = request.responseFormat ?? "json";
    if (method === "GET") {
      return sendSurfaceRawRequest<R>(this.client, {
        method: "GET",
        path,
        responseFormat,
        query: params,
        signal: request.signal,
      });
    }
    return sendSurfaceRawRequest<R>(this.client, {
      method: "POST",
      path,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: toFormBody({ f: responseFormat, ...params }),
      signal: request.signal,
    });
  }
}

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

function imageQueryParams(request: HonuaImageServiceQueryRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {};
  if (request.where !== undefined) params.where = request.where;
  if (request.outFields !== undefined) {
    params.outFields = Array.isArray(request.outFields) ? request.outFields.join(",") : String(request.outFields);
  }
  if (request.objectIds !== undefined) {
    params.objectIds = Array.isArray(request.objectIds) ? request.objectIds.join(",") : String(request.objectIds);
  }
  if (request.returnGeometry !== undefined) params.returnGeometry = request.returnGeometry;
  if (request.outSr !== undefined) params.outSR = String(request.outSr);
  if (request.resultOffset !== undefined) params.resultOffset = request.resultOffset;
  if (request.resultRecordCount !== undefined) params.resultRecordCount = request.resultRecordCount;
  if (request.geometry !== undefined) params.geometry = JSON.stringify(request.geometry);
  if (request.geometryType !== undefined) params.geometryType = String(request.geometryType);
  if (request.spatialRel !== undefined) params.spatialRel = String(request.spatialRel);
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function imageExportParams(request: HonuaImageServiceExportRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {};
  if (request.bbox !== undefined) params.bbox = Array.isArray(request.bbox) ? request.bbox.join(",") : request.bbox;
  if (request.size !== undefined) params.size = Array.isArray(request.size) ? request.size.join(",") : request.size;
  if (request.format !== undefined) params.format = request.format;
  if (request.pixelType !== undefined) params.pixelType = request.pixelType;
  if (request.noData !== undefined) params.noData = request.noData;
  if (request.interpolation !== undefined) params.interpolation = request.interpolation;
  if (request.compressionQuality !== undefined) params.compressionQuality = request.compressionQuality;
  if (request.bandIds !== undefined) {
    params.bandIds = Array.isArray(request.bandIds) ? request.bandIds.join(",") : String(request.bandIds);
  }
  if (request.mosaicRule !== undefined) {
    params.mosaicRule =
      typeof request.mosaicRule === "string" ? request.mosaicRule : JSON.stringify(request.mosaicRule);
  }
  if (request.renderingRule !== undefined) {
    params.renderingRule =
      typeof request.renderingRule === "string" ? request.renderingRule : JSON.stringify(request.renderingRule);
  }
  if (request.imageSr !== undefined) params.imageSR = String(request.imageSr);
  if (request.bboxSr !== undefined) params.bboxSR = String(request.bboxSr);
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function imageIdentifyParams(request: HonuaImageServiceIdentifyRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {
    geometry: typeof request.geometry === "string" ? request.geometry : JSON.stringify(request.geometry),
  };
  if (request.geometryType !== undefined) params.geometryType = request.geometryType;
  if (request.sr !== undefined) params.sr = String(request.sr);
  if (request.mosaicRule !== undefined) {
    params.mosaicRule =
      typeof request.mosaicRule === "string" ? request.mosaicRule : JSON.stringify(request.mosaicRule);
  }
  if (request.renderingRule !== undefined) {
    params.renderingRule =
      typeof request.renderingRule === "string" ? request.renderingRule : JSON.stringify(request.renderingRule);
  }
  if (request.pixelSize !== undefined) {
    params.pixelSize = Array.isArray(request.pixelSize) ? request.pixelSize.join(",") : request.pixelSize;
  }
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function geometryProjectParams(request: HonuaGeometryProjectRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {
    geometries: typeof request.geometries === "string" ? request.geometries : JSON.stringify(request.geometries),
    inSR: typeof request.inSr === "object" ? JSON.stringify(request.inSr) : String(request.inSr),
    outSR: typeof request.outSr === "object" ? JSON.stringify(request.outSr) : String(request.outSr),
  };
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function geometryBufferParams(request: HonuaGeometryBufferRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {
    geometries: typeof request.geometries === "string" ? request.geometries : JSON.stringify(request.geometries),
    distances: Array.isArray(request.distances) ? request.distances.join(",") : String(request.distances),
  };
  if (request.unit !== undefined) params.unit = request.unit;
  if (request.inSr !== undefined)
    params.inSR = typeof request.inSr === "object" ? JSON.stringify(request.inSr) : String(request.inSr);
  if (request.outSr !== undefined)
    params.outSR = typeof request.outSr === "object" ? JSON.stringify(request.outSr) : String(request.outSr);
  if (request.bufferSr !== undefined) {
    params.bufferSR =
      typeof request.bufferSr === "object" ? JSON.stringify(request.bufferSr) : String(request.bufferSr);
  }
  if (request.unionResults !== undefined) params.unionResults = request.unionResults;
  if (request.geodesic !== undefined) params.geodesic = request.geodesic;
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function geometrySimplifyParams(request: HonuaGeometrySimplifyRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {
    geometries: typeof request.geometries === "string" ? request.geometries : JSON.stringify(request.geometries),
  };
  if (request.sr !== undefined)
    params.sr = typeof request.sr === "object" ? JSON.stringify(request.sr) : String(request.sr);
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function geometryBinaryParams(request: HonuaGeometryBinaryOperationRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {
    geometries: typeof request.geometries === "string" ? request.geometries : JSON.stringify(request.geometries),
    geometry: typeof request.geometry === "string" ? request.geometry : JSON.stringify(request.geometry),
    sr: typeof request.sr === "object" ? JSON.stringify(request.sr) : String(request.sr),
  };
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function geometryUnionParams(request: HonuaGeometryUnionRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {
    geometries: typeof request.geometries === "string" ? request.geometries : JSON.stringify(request.geometries),
    sr: typeof request.sr === "object" ? JSON.stringify(request.sr) : String(request.sr),
  };
  Object.assign(params, request.extraParams ?? {});
  return params;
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
