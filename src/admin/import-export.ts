import type { AdminOperationRequest } from "../control-plane/admin-client.js";
import { assertHonuaImportLoadMode, toHonuaImportTargetExistsError } from "../control-plane/import-errors.js";
import { parseContentDispositionFilename } from "../core/content-disposition.js";
import { HonuaAbortError, HonuaTimeoutError } from "../core/errors.js";
import { sleep } from "../core/request-pipeline.js";
import type {
  AdminImportExportCaller,
  AdminJobPollOptions,
  CancelImportJobResult,
  ExportLayerAcceptedPayload,
  ExportLayerRequest,
  ExportLayerResult,
  ExportOperationProgress,
  ImportDatasetAcceptedPayload,
  ImportDatasetRequest,
  ImportDatasetResult,
  ImportDatasetSyncPayload,
  ImportFileSource,
  ImportFormatsResponse,
  ImportJobProgress,
} from "./import-export-types.js";

const DEFAULT_POLL_INTERVAL_MS = 1_000;
const DEFAULT_MAX_WAIT_MS = 300_000;
const TERMINAL_STATUS_NAMES = new Set(["completed", "failed", "cancelled", "canceled"]);
const TERMINAL_STATUS_NUMBERS = new Set([2, 3, 4]);

const IMPORT_OPTION_FIELDS: readonly (readonly [keyof ImportDatasetRequest, string])[] = [
  ["targetSchema", "TargetSchema"],
  ["sourceSrid", "SourceSrid"],
  ["sourceLayer", "SourceLayer"],
  ["targetSrid", "TargetSrid"],
  ["datumTransformationWkid", "DatumTransformationWkid"],
  ["datumTransformationName", "DatumTransformationName"],
  ["coordinateEpoch", "CoordinateEpoch"],
  ["loadMode", "LoadMode"],
  ["forceBackground", "ForceBackground"],
  ["trackProgress", "TrackProgress"],
  ["uploadId", "UploadId"],
];

/** List supported geospatial file extensions and descriptions (`GET /api/v1/admin/import/formats`). */
export async function getImportFormats(
  client: AdminImportExportCaller,
  signal?: AbortSignal,
): Promise<ImportFormatsResponse> {
  const { data } = await client.call("getImportFormats", { signal });
  return data as unknown as ImportFormatsResponse;
}

/** Import a geospatial file or remote URL into Honua Server with optional 202 job polling. */
export async function importDataset(
  client: AdminImportExportCaller,
  request: ImportDatasetRequest,
): Promise<ImportDatasetResult> {
  assertNonEmpty(request.tableName, "tableName");
  if (request.loadMode !== undefined) assertHonuaImportLoadMode(request.loadMode);
  let outcome: Awaited<ReturnType<typeof submitFileImport>> | Awaited<ReturnType<typeof submitUrlImport>>;
  try {
    outcome =
      request.source.kind === "file"
        ? await submitFileImport(client, request, request.source)
        : await submitUrlImport(client, request);
  } catch (error) {
    const conflict = toHonuaImportTargetExistsError(error, {
      tableName: request.tableName,
      targetSchema: request.targetSchema,
    });
    if (conflict) throw conflict;
    throw error;
  }
  if (outcome.response.status === 202) {
    const accepted = outcome.data as unknown as ImportDatasetAcceptedPayload;
    if (!request.poll) return { kind: "accepted", status: 202, accepted, response: outcome.response };
    const progress = await pollImportJob(client, accepted.jobId, { ...request.poll, signal: request.signal });
    return { kind: "job-completed", status: 202, accepted, progress, response: outcome.response };
  }
  return {
    kind: "completed",
    status: 200,
    result: outcome.data as unknown as ImportDatasetSyncPayload,
    response: outcome.response,
  };
}

/** Fetch current progress for a background import job (`GET /api/v1/admin/import/jobs/{jobId}`). */
export async function getImportJobStatus(
  client: AdminImportExportCaller,
  jobId: string,
  signal?: AbortSignal,
): Promise<ImportJobProgress> {
  assertNonEmpty(jobId, "jobId");
  const { data } = await client.call("getImportJobStatus", { path: { jobId }, signal });
  return data as unknown as ImportJobProgress;
}

/** Request cancellation of a running background import job (`POST /api/v1/admin/import/jobs/{jobId}/cancel`). */
export async function cancelImportJob(
  client: AdminImportExportCaller,
  jobId: string,
  signal?: AbortSignal,
): Promise<CancelImportJobResult> {
  assertNonEmpty(jobId, "jobId");
  const { data } = await client.call("cancelImportJob", { path: { jobId }, signal });
  return data as unknown as CancelImportJobResult;
}

/** Poll a background import job until it reaches `Completed`, `Failed`, or `Cancelled`. */
export function pollImportJob(
  client: AdminImportExportCaller,
  jobId: string,
  options: AdminJobPollOptions<ImportJobProgress> = {},
): Promise<ImportJobProgress> {
  assertNonEmpty(jobId, "jobId");
  return pollUntilTerminal((signal) => getImportJobStatus(client, jobId, signal), options);
}

/** Export a service layer as CSV, Shapefile, GeoPackage, GeoParquet, or plugin format (sync stream or 202 job). */
export async function exportLayer(
  client: AdminImportExportCaller,
  request: ExportLayerRequest,
): Promise<ExportLayerResult> {
  validateExportRequest(request);
  const { data, response } = await client.call("exportServiceLayer", {
    path: { serviceName: request.serviceName, serviceLayerIndex: request.layerIndex },
    query: buildExportQuery(request),
    signal: request.signal,
  });
  if (response.status === 202) {
    const accepted = data as unknown as ExportLayerAcceptedPayload;
    return resolveAsyncExport(client, request, { accepted, response });
  }
  return buildSyncExportResult(request.format, data, response);
}

/** Fetch progress for an asynchronous export operation (`GET /api/v1/admin/operations/{operationId}`). */
export async function getExportOperationStatus(
  client: AdminImportExportCaller,
  operationId: string,
  signal?: AbortSignal,
): Promise<ExportOperationProgress> {
  assertNonEmpty(operationId, "operationId");
  const { data } = await client.call("getOperationStatus", { path: { operationId }, signal });
  return data as unknown as ExportOperationProgress;
}

/** Poll an asynchronous export operation until it reaches `Completed`, `Failed`, or `Cancelled`. */
export function pollExportOperation(
  client: AdminImportExportCaller,
  operationId: string,
  options: AdminJobPollOptions<ExportOperationProgress> = {},
): Promise<ExportOperationProgress> {
  assertNonEmpty(operationId, "operationId");
  return pollUntilTerminal((signal) => getExportOperationStatus(client, operationId, signal), options);
}

/** Request cancellation of an asynchronous export operation (`POST /api/v1/admin/operations/{operationId}/cancel`). */
export async function cancelExportOperation(
  client: AdminImportExportCaller,
  operationId: string,
  signal?: AbortSignal,
): Promise<unknown> {
  assertNonEmpty(operationId, "operationId");
  const { data } = await client.call("cancelOperation", { path: { operationId }, signal });
  return data;
}

function submitFileImport(client: AdminImportExportCaller, request: ImportDatasetRequest, source: ImportFileSource) {
  const form = new FormData();
  form.append("file", toUploadBlob(source), resolveUploadFileName(source));
  form.append("TableName", request.tableName);
  for (const [key, fieldName] of IMPORT_OPTION_FIELDS) {
    const value = request[key];
    if (value !== undefined) form.append(fieldName, String(value));
  }
  return client.call("uploadImportFile", {
    body: form as unknown as AdminOperationRequest<"uploadImportFile">["body"],
    contentType: "multipart/form-data",
    signal: request.signal,
  });
}

function submitUrlImport(client: AdminImportExportCaller, request: ImportDatasetRequest) {
  if (request.source.kind !== "url") throw new TypeError("URL import requires a url source.");
  assertNonEmpty(request.source.sourceUrl, "source.sourceUrl");
  const body: Record<string, unknown> = { sourceUrl: request.source.sourceUrl, tableName: request.tableName };
  if (request.source.fileName !== undefined) body.fileName = request.source.fileName;
  for (const [key] of IMPORT_OPTION_FIELDS) {
    if (key === "sourceLayer" || key === "uploadId") continue;
    const value = request[key];
    if (value !== undefined) body[key] = value;
  }
  return client.call("uploadImportFileFromUrl", {
    body: body as unknown as AdminOperationRequest<"uploadImportFileFromUrl">["body"],
    signal: request.signal,
  });
}

async function resolveAsyncExport(
  client: AdminImportExportCaller,
  request: ExportLayerRequest,
  outcome: { readonly accepted: ExportLayerAcceptedPayload; readonly response: Response },
): Promise<ExportLayerResult> {
  const { accepted, response } = outcome;
  if (!request.poll) return { kind: "accepted", status: 202, accepted, response };
  const progress = await pollExportOperation(client, accepted.operationId, { ...request.poll, signal: request.signal });
  return { kind: "completed", status: 202, accepted, progress, downloadUrl: progress.downloadUrl, response };
}

function buildSyncExportResult(format: string, data: unknown, response: Response): ExportLayerResult {
  const bytes = toUint8Array(data);
  const contentType = response.headers.get("content-type") ?? "application/octet-stream";
  const filename = parseContentDispositionFilename(response.headers.get("content-disposition"));
  return {
    kind: "stream",
    status: 200,
    format,
    contentType,
    filename,
    bytes,
    response,
    toStream: () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
    toText: () => new TextDecoder().decode(bytes),
  };
}

function validateExportRequest(request: ExportLayerRequest): void {
  assertNonEmpty(request.serviceName, "serviceName");
  assertNonEmpty(request.format, "format");
  if (!Number.isInteger(request.layerIndex) || request.layerIndex < 0) {
    throw new RangeError("layerIndex must be a non-negative integer.");
  }
  if (request.outSr !== undefined && (!Number.isInteger(request.outSr) || request.outSr <= 0)) {
    throw new RangeError("outSr must be a positive integer.");
  }
}

function buildExportQuery(request: ExportLayerRequest): AdminOperationRequest<"exportServiceLayer">["query"] {
  const bbox = normalizeBbox(request.bbox);
  const outFields = typeof request.outFields === "string" ? request.outFields : request.outFields?.join(",");
  return {
    format: request.format,
    ...(request.where !== undefined ? { where: request.where } : {}),
    ...(bbox !== undefined ? { bbox } : {}),
    ...(outFields !== undefined ? { outFields } : {}),
    ...(request.outSr !== undefined ? { outSR: request.outSr } : {}),
  };
}

function normalizeBbox(bbox: ExportLayerRequest["bbox"]): string | undefined {
  if (bbox === undefined || typeof bbox === "string") return bbox;
  const [xmin, ymin, xmax, ymax] = bbox;
  if (!bbox.every(Number.isFinite) || xmin >= xmax || ymin >= ymax) {
    throw new RangeError("Invalid bbox: expected finite [xmin, ymin, xmax, ymax].");
  }
  return bbox.join(",");
}

async function pollUntilTerminal<T extends { readonly status: string | number }>(
  fetchStatus: (signal?: AbortSignal) => Promise<T>,
  options: AdminJobPollOptions<T>,
): Promise<T> {
  const intervalMs = positiveNumber(options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS, "pollIntervalMs");
  const maxWaitMs = positiveNumber(options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS, "maxWaitMs");
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    if (options.signal?.aborted) throw new HonuaAbortError();
    const snapshot = await fetchStatus(options.signal);
    options.onProgress?.(snapshot);
    if (isTerminalStatus(snapshot.status)) return snapshot;
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new HonuaTimeoutError(maxWaitMs);
    await sleep(Math.min(intervalMs, remaining), options.signal);
  }
}

function isTerminalStatus(status: string | number): boolean {
  return typeof status === "number"
    ? TERMINAL_STATUS_NUMBERS.has(status)
    : TERMINAL_STATUS_NAMES.has(status.trim().toLowerCase());
}

function toUploadBlob(source: ImportFileSource): Blob {
  if (source.file instanceof Blob) return source.file;
  return new Blob([new Uint8Array(source.file)], { type: source.contentType ?? "application/octet-stream" });
}

function resolveUploadFileName(source: ImportFileSource): string {
  const explicit = source.fileName?.trim();
  if (explicit) return explicit;
  const inferred = (source.file as { readonly name?: unknown }).name;
  if (typeof inferred === "string" && inferred.trim()) return inferred.trim();
  throw new TypeError("fileName is required for binary uploads.");
}

function toUint8Array(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (typeof data === "string") return new TextEncoder().encode(data);
  return data === null || data === undefined ? new Uint8Array() : new TextEncoder().encode(JSON.stringify(data));
}

function assertNonEmpty(value: string, name: string): void {
  if (typeof value !== "string" || value.trim() === "") throw new TypeError(`${name} must be non-empty.`);
}

function positiveNumber(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be positive.`);
  return value;
}
