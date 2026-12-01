import { HonuaClient } from "./client.js";
import { HonuaAbortError, HonuaTimeoutError } from "./errors.js";
import { encodePathSegment, trimTrailingSlashes } from "./path-utils.js";
import type {
  PrintJobMessage,
  PrintJobStatus,
  PrintJobSubmission,
  PrintLayoutOptionsInfo,
  PrintLayoutTemplateInfo,
  PrintMapDefinition,
  PrintMapRequest,
  PrintMapResult,
  PrintOutputFileResult,
  PrintOutputFormat,
  PrintPollOptions,
  PrintServiceInfo,
  PrintingClientOptions,
  PrintingClientTarget,
  PrintingFetchTarget,
} from "./printing-types.js";
import { sleep, toGeoServicesError } from "./request-pipeline.js";
import { readBoundedResponseBytes } from "./response-body.js";

export type {
  PrintJobMessage,
  PrintJobStatus,
  PrintJobSubmission,
  PrintLayoutElementInfo,
  PrintLayoutOptionsInfo,
  PrintLayoutTemplateInfo,
  PrintMapBbox,
  PrintMapDefinition,
  PrintMapExportOptions,
  PrintMapExtent,
  PrintMapLayoutOptions,
  PrintMapOperationalLayer,
  PrintMapRequest,
  PrintMapResult,
  PrintMapSpatialReference,
  PrintOutputFileResult,
  PrintOutputFormat,
  PrintPollOptions,
  PrintServiceInfo,
  PrintServiceParameterInfo,
  PrintingClientOptions,
  PrintingClientTarget,
  PrintingFetchTarget,
} from "./printing-types.js";

const DEFAULT_PRINT_TASK_PATH = "/rest/services/Utilities/PrintingTools/GPServer/Export%20Web%20Map%20Task";
const DEFAULT_TEMPLATES_TASK_PATH =
  "/rest/services/Utilities/PrintingTools/GPServer/Get%20Layout%20Templates%20Info%20Task";
const DEFAULT_PRINT_MAX_BYTES = 64 * 1024 * 1024;
const DEFAULT_PRINT_POLL_INTERVAL_MS = 1_000;
const DEFAULT_PRINT_MAX_WAIT_MS = 300_000;
const SUPPORTED_PRINT_FORMATS = new Set(["PDF", "PNG32", "JPG"]);
const TERMINAL_PRINT_JOB_STATUSES = new Set(["esriJobSucceeded", "esriJobFailed", "esriJobCancelled"]);

/** Client for Honua Server `Utilities/PrintingTools/GPServer` endpoints. */
export class PrintingClient {
  private readonly client: PrintingFetchTarget;
  private readonly taskPath: string;
  private readonly templatesTaskPath: string;
  private readonly maxResponseBytes: number;

  public constructor(target: PrintingClientTarget, options: PrintingClientOptions = {}) {
    this.client = isPrintingFetchTarget(target) ? target : new HonuaClient(target);
    this.taskPath = normalizeServicePath(options.taskPath ?? DEFAULT_PRINT_TASK_PATH);
    this.templatesTaskPath = normalizeServicePath(options.templatesTaskPath ?? DEFAULT_TEMPLATES_TASK_PATH);
    this.maxResponseBytes = positiveByteLimit(options.maxResponseBytes ?? DEFAULT_PRINT_MAX_BYTES);
  }

  /** Read Export Web Map Task metadata (`GET .../Export Web Map Task?f=json`). */
  public getServiceInfo(signal?: AbortSignal): Promise<PrintServiceInfo> {
    return this.client.pipelineRequestJson<PrintServiceInfo>(
      "GET",
      `${this.taskPath}?f=json`,
      { headers: { Accept: "application/json" } },
      signal,
    );
  }

  /** List available layout templates (`GET .../Get Layout Templates Info Task/execute?f=json`). */
  public async listTemplates(signal?: AbortSignal): Promise<readonly PrintLayoutTemplateInfo[]> {
    const raw = await this.client.pipelineRequestJson<RawLayoutTemplatesResponse>(
      "GET",
      `${this.templatesTaskPath}/execute?f=json`,
      { headers: { Accept: "application/json" } },
      signal,
    );
    const entries = raw.results?.[0]?.value ?? [];
    return Object.freeze(entries.map(normalizeLayoutTemplate));
  }

  /** Execute a synchronous or asynchronous print export against `Export Web Map Task`. */
  public async exportWebMap(request: PrintMapRequest): Promise<PrintMapResult> {
    validatePrintRequest(request);
    const format = normalizePrintFormat(request.format);
    const layoutTemplate = request.layoutTemplate?.trim() || "MAP_ONLY";
    if (request.mode === "async") {
      return this.executeAsyncPrint(request, format, layoutTemplate);
    }
    if (request.responseMode === "bytes") {
      return this.executeSyncBytes(request, format, layoutTemplate);
    }
    return this.executeSyncUrl(request, format, layoutTemplate);
  }

  /** Submit an asynchronous print job (`POST .../submitJob`). */
  public submitPrintJob(request: PrintMapRequest): Promise<PrintJobSubmission> {
    validatePrintRequest(request);
    const format = normalizePrintFormat(request.format);
    const layoutTemplate = request.layoutTemplate?.trim() || "MAP_ONLY";
    const body = buildPrintFormBody({ map: request.map, format, layoutTemplate, includeJsonFormat: true });
    return this.postJson<PrintJobSubmission>(`${this.taskPath}/submitJob`, body, request.signal);
  }

  /** Query asynchronous print job status (`GET .../jobs/{jobId}?f=json`). */
  public getPrintJobStatus(jobId: string, signal?: AbortSignal): Promise<PrintJobStatus> {
    assertNonEmpty(jobId, "jobId");
    return this.client.pipelineRequestJson<PrintJobStatus>(
      "GET",
      `${this.taskPath}/jobs/${encodePathSegment(jobId)}?f=json`,
      { headers: { Accept: "application/json" } },
      signal,
    );
  }

  /** Retrieve the output file reference for a succeeded print job (`GET .../jobs/{jobId}/results/Output_File`). */
  public async getPrintJobResult(jobId: string, signal?: AbortSignal): Promise<PrintOutputFileResult> {
    assertNonEmpty(jobId, "jobId");
    const raw = await this.client.pipelineRequestJson<RawPrintOutputParam>(
      "GET",
      `${this.taskPath}/jobs/${encodePathSegment(jobId)}/results/Output_File?f=json`,
      { headers: { Accept: "application/json" } },
      signal,
    );
    const url = raw.value?.url;
    if (!url) throw new Error("PrintingTools job result is missing Output_File value.url.");
    return { paramName: raw.paramName, dataType: raw.dataType, url };
  }

  /** Download a print output file under the configured byte limit. */
  public async downloadOutput(
    outputUrl: string,
    options: { readonly signal?: AbortSignal; readonly maxResponseBytes?: number } = {},
  ): Promise<{ readonly bytes: Uint8Array; readonly contentType: string }> {
    assertNonEmpty(outputUrl, "outputUrl");
    const maxBytes = positiveByteLimit(options.maxResponseBytes ?? this.maxResponseBytes);
    const response = await this.client.pipelineFetch("GET", outputUrl, undefined, options.signal, {
      redirect: "safe-follow",
    });
    const bytes = await readBoundedResponseBytes(response, maxBytes, options.signal);
    return { bytes, contentType: response.headers.get("content-type") ?? "application/octet-stream" };
  }

  private async executeSyncUrl(
    request: PrintMapRequest,
    format: PrintOutputFormat,
    layoutTemplate: string,
  ): Promise<PrintMapResult> {
    const body = buildPrintFormBody({ map: request.map, format, layoutTemplate, includeJsonFormat: true });
    const raw = await this.postJson<RawPrintExecuteResponse>(`${this.taskPath}/execute`, body, request.signal);
    const url = raw.results?.[0]?.value?.url;
    if (!url) throw new Error("PrintingTools execute response is missing Output_File value.url.");
    return { mode: "sync-url", format, layoutTemplate, url, messages: raw.messages ?? [] };
  }

  private async executeSyncBytes(
    request: PrintMapRequest,
    format: PrintOutputFormat,
    layoutTemplate: string,
  ): Promise<PrintMapResult> {
    const body = buildPrintFormBody({ map: request.map, format, layoutTemplate, includeJsonFormat: false });
    const maxBytes = positiveByteLimit(request.maxResponseBytes ?? this.maxResponseBytes);
    const response = await this.client.pipelineFetch(
      "POST",
      `${this.taskPath}/execute`,
      { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body },
      request.signal,
      { redirect: "safe-follow" },
    );
    const bytes = await readBoundedResponseBytes(response, maxBytes, request.signal);
    const contentType = response.headers.get("content-type") ?? "application/octet-stream";
    throwIfGeoServicesJsonError(bytes, contentType, response);
    const filename = parseFilename(response.headers.get("content-disposition"));
    return { mode: "sync-bytes", format, layoutTemplate, bytes, contentType, filename, messages: [] };
  }

  private async executeAsyncPrint(
    request: PrintMapRequest,
    format: PrintOutputFormat,
    layoutTemplate: string,
  ): Promise<PrintMapResult> {
    const submitted = await this.submitPrintJob(request);
    const terminal = await this.pollJob(submitted.jobId, request.poll, request.signal);
    const output =
      terminal.jobStatus === "esriJobSucceeded" ? await this.getPrintJobResult(submitted.jobId, request.signal) : null;
    return {
      mode: "async",
      format,
      layoutTemplate,
      jobId: submitted.jobId,
      jobStatus: terminal.jobStatus,
      url: output?.url,
      messages: terminal.messages ?? [],
    };
  }

  private async pollJob(
    jobId: string,
    poll: PrintPollOptions | undefined,
    signal: AbortSignal | undefined,
  ): Promise<PrintJobStatus> {
    const intervalMs = positiveNumber(poll?.pollIntervalMs ?? DEFAULT_PRINT_POLL_INTERVAL_MS, "pollIntervalMs");
    const maxWaitMs = positiveNumber(poll?.maxWaitMs ?? DEFAULT_PRINT_MAX_WAIT_MS, "maxWaitMs");
    const deadline = Date.now() + maxWaitMs;
    for (;;) {
      if (signal?.aborted) throw new HonuaAbortError();
      const status = await this.getPrintJobStatus(jobId, signal);
      poll?.onProgress?.(status);
      if (TERMINAL_PRINT_JOB_STATUSES.has(status.jobStatus)) return status;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new HonuaTimeoutError(maxWaitMs);
      await sleep(Math.min(intervalMs, remaining), signal);
    }
  }

  private async postJson<T>(path: string, body: string, signal?: AbortSignal): Promise<T> {
    const response = await this.client.pipelineFetch(
      "POST",
      path,
      { headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body },
      signal,
      { okStatuses: [200, 202], redirect: "safe-follow" },
    );
    const payload: unknown = await response.json();
    const geoError = toGeoServicesError(response.status, payload, response.headers);
    if (geoError) throw geoError;
    return payload as T;
  }
}

function throwIfGeoServicesJsonError(bytes: Uint8Array, contentType: string, response: Response): void {
  if (!contentType.toLowerCase().includes("json")) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return;
  }
  const geoError = toGeoServicesError(response.status, parsed, response.headers);
  if (geoError) throw geoError;
}

/** Create a {@link PrintingClient} for Honua Server `Utilities/PrintingTools/GPServer`. */
export function createPrintingClient(
  target: PrintingClientTarget,
  options: PrintingClientOptions = {},
): PrintingClient {
  return new PrintingClient(target, options);
}

interface RawLayoutTemplateInfo {
  readonly layoutTemplate?: string;
  readonly pageSize?: readonly [number, number];
  readonly pageUnits?: string;
  readonly webMapFrameSize?: readonly [number, number];
  readonly layoutOptions?: PrintLayoutOptionsInfo;
}

interface RawLayoutTemplatesResponse {
  readonly results?: readonly { readonly value?: readonly RawLayoutTemplateInfo[] }[];
}

interface RawPrintOutputParam {
  readonly paramName?: string;
  readonly dataType?: string;
  readonly value?: { readonly url?: string };
}

interface RawPrintExecuteResponse {
  readonly results?: readonly RawPrintOutputParam[];
  readonly messages?: readonly PrintJobMessage[];
}

function normalizeLayoutTemplate(raw: RawLayoutTemplateInfo): PrintLayoutTemplateInfo {
  return {
    layoutTemplate: raw.layoutTemplate ?? "",
    pageSize: raw.pageSize,
    pageUnits: raw.pageUnits,
    frameSize: raw.webMapFrameSize,
    layoutOptions: raw.layoutOptions,
  };
}

function buildPrintFormBody(input: {
  readonly map: PrintMapDefinition;
  readonly format: PrintOutputFormat;
  readonly layoutTemplate: string;
  readonly includeJsonFormat: boolean;
}): string {
  const params = new URLSearchParams();
  params.set("Web_Map_as_JSON", JSON.stringify(input.map));
  params.set("Format", input.format);
  params.set("Layout_Template", input.layoutTemplate);
  if (input.includeJsonFormat) params.set("f", "json");
  return params.toString();
}

function validatePrintRequest(request: PrintMapRequest): void {
  if (!request.map?.mapOptions?.extent) {
    throw new TypeError("Print request map.mapOptions.extent is required.");
  }
}

function normalizePrintFormat(format: PrintOutputFormat | undefined): PrintOutputFormat {
  const normalized = (format ?? "PNG32").toUpperCase();
  if (!SUPPORTED_PRINT_FORMATS.has(normalized)) {
    throw new RangeError(`Unsupported print format "${format}". Supported formats: PDF, PNG32, JPG.`);
  }
  return normalized as PrintOutputFormat;
}

function isPrintingFetchTarget(target: PrintingClientTarget): target is PrintingFetchTarget {
  return "pipelineFetch" in target && typeof target.pipelineFetch === "function";
}

function normalizeServicePath(path: string): string {
  const rooted = path.startsWith("/") ? path : `/${path}`;
  return trimTrailingSlashes(rooted);
}

function parseFilename(header: string | null): string | undefined {
  if (!header) return undefined;
  const match = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return match?.[1]?.trim() || undefined;
}

function assertNonEmpty(value: string, name: string): void {
  if (typeof value !== "string" || value.trim() === "") throw new TypeError(`${name} must be a non-empty string.`);
}

function positiveByteLimit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError("maxResponseBytes must be a positive finite number.");
  return Math.floor(value);
}

function positiveNumber(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive finite number.`);
  return value;
}
