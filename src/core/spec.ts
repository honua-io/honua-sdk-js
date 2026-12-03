import { positiveFiniteLimit, requireNonEmptyString } from "./client-validation.js";
import { type HonuaErrorOptions, HonuaSdkError, mergeHonuaErrorContext } from "./error-envelope.js";
import { HonuaHttpError } from "./errors.js";
import { createProtocolTransport } from "./http-transport.js";
import { encodePathSegment, trimTrailingSlashes } from "./path-utils.js";
import { isHonuaProtocolTransport, resolveProtocolTransport } from "./protocol-transport.js";
import { readBoundedResponseBytes } from "./response-body.js";
import type { HonuaClientOptions } from "./types.js";

const DEFAULT_SPEC_BASE_PATH = "/v1/spec";
const DEFAULT_SPEC_ARTIFACT_MAX_BYTES = 64 * 1024 * 1024;
const APPLY_TOKEN_HEADER = "x-spec-apply-token";
const CONTENT_HASH_HEADER = "x-spec-content-hash";

export type SpecResourceKind = "Compute" | "Report" | "Dataset" | "Service" | "App";
export type SpecCacheMode = "ReadWrite" | "ReadOnly" | "Bypass";
export type SpecDiagnosticSeverity = "Info" | "Warning" | "Error";
export type SpecApplyEventKind =
  | "Queued"
  | "Running"
  | "Cached"
  | "Succeeded"
  | "Failed"
  | "Skipped"
  | "Warning"
  | "ApplyStarted"
  | "ApplyCompleted"
  | "ApplyCancelled";

export type SpecApplyRunState = "pending" | "running" | "completed" | "failed" | "cancelled";

export interface SpecNodeRequest {
  readonly id: string;
  readonly kind: SpecResourceKind;
  readonly op?: string | null;
  readonly inputs?: Readonly<Record<string, string>>;
  readonly parameters?: Readonly<Record<string, string>>;
  readonly canonicalFragment?: string | null;
  readonly sourcePins?: Readonly<Record<string, string>>;
  readonly nondeterministic?: boolean;
}

export interface SpecDocumentRequest {
  readonly grammarVersion: string;
  readonly processFamilyVersion: string;
  readonly specId?: string | null;
  readonly nodes: readonly SpecNodeRequest[];
  readonly cacheMode?: SpecCacheMode;
  readonly maxConcurrency?: number;
}

export interface SpecValidateRequest {
  readonly text?: string;
  readonly spec?: Readonly<Record<string, unknown>>;
  readonly includeCanonicalJson?: boolean;
}

export interface SpecSourceSpan {
  readonly line: number;
  readonly column: number;
  readonly offset: number;
  readonly length: number;
}

export interface SpecValidateDiagnostic {
  readonly code: string;
  readonly severity: string;
  readonly message: string;
  readonly path?: string | null;
  readonly span?: SpecSourceSpan | null;
}

export interface SpecValidateResponse {
  readonly isValid: boolean;
  readonly diagnostics: readonly SpecValidateDiagnostic[];
  readonly canonicalJson?: string | null;
  readonly grammar?: string | null;
  readonly operatorCapabilityVersion: string;
}

export interface SpecCostEstimate {
  readonly estimatedRows?: number | null;
  readonly estimatedBytes?: number | null;
  readonly estimatedDurationMs?: number | null;
}

export interface SpecWarning {
  readonly code: string;
  readonly message: string;
  readonly severity?: SpecDiagnosticSeverity;
  readonly nodeId?: string | null;
  readonly remedy?: string | null;
}

export interface SpecPlanNode {
  readonly nodeId: string;
  readonly kind: SpecResourceKind;
  readonly op?: string | null;
  readonly dependsOn: readonly string[];
  readonly contentHash: string;
  readonly cost: SpecCostEstimate;
  readonly warnings: readonly SpecWarning[];
}

export interface SpecPlanResponse {
  readonly planId: string;
  readonly grammarVersion: string;
  readonly processFamilyVersion: string;
  readonly nodes: readonly SpecPlanNode[];
  readonly warnings: readonly SpecWarning[];
}

export interface SpecCostActual {
  readonly rows?: number | null;
  readonly bytes?: number | null;
  readonly durationMs: number;
}

export interface SpecApplySummary {
  readonly totalNodes: number;
  readonly cachedNodes: number;
  readonly ranNodes: number;
  readonly failedNodes: number;
  readonly skippedNodes: number;
  readonly totalDurationMs: number;
  readonly cancelled: boolean;
}

export interface SpecApplyEvent {
  readonly sequence: number;
  readonly kind: SpecApplyEventKind;
  readonly applyToken: string;
  readonly nodeId?: string | null;
  readonly contentHash?: string | null;
  readonly timestamp: string;
  readonly diagnostic?: SpecWarning | null;
  readonly actualCost?: SpecCostActual | null;
  readonly summary?: SpecApplySummary | null;
}

export interface SpecCancelResponse {
  readonly applyToken: string;
  readonly cancelled: boolean;
}

export interface SpecProblem {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly detail: string;
  readonly code: string;
  readonly nodeId?: string | null;
  readonly remedy?: string | null;
}

export interface HonuaSpecArtifact {
  readonly contentHash: string;
  readonly contentType: string;
  readonly content: Uint8Array;
}

export interface SpecApplyNodeStatus {
  readonly nodeId: string;
  readonly state: "queued" | "running" | "cached" | "succeeded" | "failed" | "skipped";
  readonly contentHash?: string;
  readonly diagnostic?: SpecWarning;
  readonly actualCost?: SpecCostActual;
  readonly updatedAt: string;
}

export interface SpecApplyStatus {
  readonly applyToken: string;
  readonly state: SpecApplyRunState;
  readonly lastSequence: number;
  readonly nodes: Readonly<Record<string, SpecApplyNodeStatus>>;
  readonly diagnostics: readonly SpecWarning[];
  readonly summary?: SpecApplySummary;
  readonly updatedAt: string;
}

export interface SpecApplyRequestOptions {
  readonly signal?: AbortSignal;
}

export interface SpecArtifactRequestOptions {
  readonly signal?: AbortSignal;
  readonly maxResponseBytes?: number;
}

/** Structural transport subset used by {@link HonuaSpecClient}. */
export interface SpecFetchTarget {
  pipelineFetch(
    method: "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE",
    path: string,
    init?: RequestInit,
    signal?: AbortSignal,
  ): Promise<Response>;
}

export type HonuaSpecClientTarget =
  | SpecFetchTarget
  | { readonly protocolTransport: SpecFetchTarget }
  | HonuaClientOptions;

export interface HonuaSpecClientOptions {
  /** Base path for spec endpoints. Defaults to `"/v1/spec"`. */
  readonly basePath?: string;
  /** Default hard ceiling in bytes for downloaded spec artifacts. Defaults to 64 MiB. */
  readonly maxArtifactBytes?: number;
}

/** Error thrown by {@link HonuaSpecClient} when a spec endpoint rejects or fails a request. */
export class HonuaSpecError extends HonuaSdkError {
  public readonly statusCode: number;
  public readonly problem: SpecProblem | undefined;
  public readonly responseBody: string | undefined;

  public constructor(
    statusCode: number,
    message: string,
    options: HonuaErrorOptions & {
      readonly problem?: SpecProblem;
      readonly responseBody?: string;
    } = {},
  ) {
    const code =
      statusCode === 0
        ? "core.spec.invalid-request"
        : statusCode === 429 || statusCode >= 500
          ? "core.spec.transient"
          : "core.spec.rejected";
    super(code, message, {
      ...options,
      context: mergeHonuaErrorContext(options.context, {
        statusCode,
        ...(options.problem?.code ? { problemCode: options.problem.code } : {}),
        ...(options.problem?.nodeId ? { nodeId: options.problem.nodeId } : {}),
      }),
    });
    this.name = "HonuaSpecError";
    this.statusCode = statusCode;
    this.problem = options.problem;
    this.responseBody = options.responseBody;
  }
}

/** Live handle for an in-flight `POST /v1/spec/apply` SSE event stream. */
export interface SpecApplyStream extends Disposable, AsyncDisposable {
  readonly applyToken: string | undefined;
  readonly events: AsyncGenerator<SpecApplyEvent, void, undefined>;
  status(): SpecApplyStatus;
  cancel(signal?: AbortSignal): Promise<SpecCancelResponse>;
  close(): void;
}

interface MutableApplyRunState {
  applyToken: string;
  state: SpecApplyRunState;
  lastSequence: number;
  nodes: Record<string, SpecApplyNodeStatus>;
  diagnostics: SpecWarning[];
  summary?: SpecApplySummary;
  updatedAt: string;
}

/**
 * Client for the Honua Terraform-style Spec workspace REST API (`/v1/spec/*`):
 * `validate`, `plan`, `apply` (SSE stream), `status`, `cancel`, and `getArtifact`.
 *
 * Mirrors `honua-server` `SpecEndpoints` and `.NET` `Honua.Sdk.Spec.HonuaSpecClient`.
 */
export class HonuaSpecClient {
  private readonly transport: SpecFetchTarget;
  private readonly basePath: string;
  private readonly maxArtifactBytes: number;
  private readonly trackedRuns = new Map<string, MutableApplyRunState>();

  public constructor(target: HonuaSpecClientTarget, options: HonuaSpecClientOptions = {}) {
    this.transport = resolveSpecFetchTarget(target);
    this.basePath = normalizeBasePath(options.basePath ?? DEFAULT_SPEC_BASE_PATH);
    this.maxArtifactBytes = positiveFiniteLimit(
      options.maxArtifactBytes ?? DEFAULT_SPEC_ARTIFACT_MAX_BYTES,
      "maxArtifactBytes",
    );
  }

  /** Parse and validate spec DSL text or a canonical JSON spec document (`POST /v1/spec/validate`). */
  public async validate(request: SpecValidateRequest, signal?: AbortSignal): Promise<SpecValidateResponse> {
    if (!request || typeof request !== "object") {
      throw new HonuaSpecError(0, "Spec validation request is required.");
    }
    return this.postJson<SpecValidateRequest, SpecValidateResponse>(`${this.basePath}/validate`, request, signal);
  }

  /** Compile a canonical spec document into an execution plan DAG (`POST /v1/spec/plan`). */
  public async plan(request: SpecDocumentRequest, signal?: AbortSignal): Promise<SpecPlanResponse> {
    validateDocumentRequest(request);
    return this.postJson<SpecDocumentRequest, SpecPlanResponse>(`${this.basePath}/plan`, request, signal);
  }

  /**
   * Apply a canonical spec document and stream per-node progress events over SSE (`POST /v1/spec/apply`).
   *
   * Automatically tracks run status (accessible via `stream.status()` and `client.status(applyToken)`).
   */
  public async apply(request: SpecDocumentRequest, options: SpecApplyRequestOptions = {}): Promise<SpecApplyStream> {
    validateDocumentRequest(request);
    const response = await this.sendSpecFetch({
      method: "POST",
      path: `${this.basePath}/apply`,
      init: {
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        body: JSON.stringify(request),
      },
      signal: options.signal,
    });

    const headerToken = response.headers.get(APPLY_TOKEN_HEADER)?.trim() || undefined;
    const runState: MutableApplyRunState = {
      applyToken: headerToken ?? "",
      state: "running",
      lastSequence: 0,
      nodes: Object.create(null) as Record<string, SpecApplyNodeStatus>,
      diagnostics: [],
      updatedAt: new Date().toISOString(),
    };
    if (headerToken) {
      this.trackedRuns.set(headerToken, runState);
    }

    let closed = false;
    const closeStream = () => {
      if (closed) return;
      closed = true;
      void response.body?.cancel?.().catch(() => undefined);
    };

    const events = this.readApplyEvents(response, runState, () => {
      closed = true;
    });

    const stream: SpecApplyStream = {
      get applyToken() {
        return runState.applyToken || undefined;
      },
      events,
      status: () => freezeApplyStatus(runState),
      cancel: async (cancelSignal?: AbortSignal) => {
        const token = runState.applyToken;
        if (!token) {
          throw new HonuaSpecError(0, "Apply stream did not receive an apply token from the server.");
        }
        return this.cancel(token, cancelSignal);
      },
      close: closeStream,
      [Symbol.dispose]: closeStream,
      [Symbol.asyncDispose]: async () => {
        closeStream();
      },
    };
    return stream;
  }

  /**
   * Inspect the current status of a spec apply run.
   *
   * Returns the live locally tracked status snapshot when the apply run was initiated
   * through this client; otherwise queries `GET /v1/spec/status/{applyToken}`.
   */
  public async status(applyToken: string, signal?: AbortSignal): Promise<SpecApplyStatus> {
    const token = requireNonEmptySpecArg(applyToken, "applyToken");
    const tracked = this.trackedRuns.get(token);
    if (tracked) {
      return freezeApplyStatus(tracked);
    }
    const response = await this.sendSpecFetch({
      method: "GET",
      path: `${this.basePath}/status/${encodePathSegment(token)}`,
      init: { headers: { Accept: "application/json" } },
      signal,
    });
    const bodyText = await response.text();
    return parseJsonPayload<SpecApplyStatus>(bodyText, "status");
  }

  /** Cooperatively cancel an in-flight apply run by apply token (`POST /v1/spec/cancel`). */
  public async cancel(applyToken: string, signal?: AbortSignal): Promise<SpecCancelResponse> {
    const token = requireNonEmptySpecArg(applyToken, "applyToken");
    const result = await this.postJson<{ readonly applyToken: string }, SpecCancelResponse>(
      `${this.basePath}/cancel`,
      { applyToken: token },
      signal,
    );
    const tracked = this.trackedRuns.get(token);
    if (tracked && result.cancelled) {
      tracked.state = "cancelled";
      tracked.updatedAt = new Date().toISOString();
    }
    return result;
  }

  /** Retrieve a cached spec artifact by content hash (`GET /v1/spec/artifact/{hash}`). */
  public async getArtifact(hash: string, options: SpecArtifactRequestOptions = {}): Promise<HonuaSpecArtifact> {
    const contentHash = requireNonEmptySpecArg(hash, "hash");
    const maxBytes = positiveFiniteLimit(options.maxResponseBytes ?? this.maxArtifactBytes, "maxResponseBytes");
    const response = await this.sendSpecFetch({
      method: "GET",
      path: `${this.basePath}/artifact/${encodePathSegment(contentHash)}`,
      init: { headers: { Accept: "*/*" } },
      signal: options.signal,
    });
    const bytes = await readBoundedResponseBytes(response, maxBytes, options.signal);
    const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() || "application/octet-stream";
    const echoedHash = response.headers.get(CONTENT_HASH_HEADER)?.trim() || contentHash;
    return {
      contentHash: echoedHash,
      contentType,
      content: bytes,
    };
  }

  private async postJson<TRequest, TResponse>(
    path: string,
    payload: TRequest,
    signal?: AbortSignal,
  ): Promise<TResponse> {
    const response = await this.sendSpecFetch({
      method: "POST",
      path,
      init: {
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
      },
      signal,
    });
    const bodyText = await response.text();
    return parseJsonPayload<TResponse>(bodyText, path);
  }

  private async sendSpecFetch(request: {
    readonly method: "GET" | "POST";
    readonly path: string;
    readonly init: RequestInit;
    readonly signal?: AbortSignal;
  }): Promise<Response> {
    try {
      const response = await this.transport.pipelineFetch(request.method, request.path, request.init, request.signal);
      if (!response.ok) {
        const bodyText = await response.text().catch(() => "");
        throw buildSpecProblemError(response.status, response.statusText, bodyText);
      }
      return response;
    } catch (error) {
      if (error instanceof HonuaSpecError) throw error;
      if (error instanceof HonuaHttpError) {
        throw specErrorFromHttpError(error);
      }
      throw error;
    }
  }

  private async *readApplyEvents(
    response: Response,
    runState: MutableApplyRunState,
    onDone: () => void,
  ): AsyncGenerator<SpecApplyEvent, void, undefined> {
    if (!response.body) {
      const text = await response.text();
      for (const evt of parseSseBuffer(text).events) {
        this.applyEventToState(runState, evt);
        yield evt;
      }
      onDone();
      return;
    }

    const reader = response.body.getReader();
    try {
      yield* this.streamApplyReader(reader, runState);
    } finally {
      onDone();
      releaseReaderQuietly(reader);
    }
  }

  private async *streamApplyReader(
    reader: ReadableStreamDefaultReader<Uint8Array>,
    runState: MutableApplyRunState,
  ): AsyncGenerator<SpecApplyEvent, void, undefined> {
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseSseBuffer(buffer);
      buffer = parsed.remainder;
      for (const evt of parsed.events) {
        this.applyEventToState(runState, evt);
        yield evt;
      }
    }
    buffer += decoder.decode();
    if (buffer.trim().length === 0) return;
    for (const evt of parseSseBuffer(`${buffer}\n\n`).events) {
      this.applyEventToState(runState, evt);
      yield evt;
    }
  }

  private applyEventToState(runState: MutableApplyRunState, event: SpecApplyEvent): void {
    if (event.applyToken && !runState.applyToken) {
      runState.applyToken = event.applyToken;
      this.trackedRuns.set(event.applyToken, runState);
    }
    if (typeof event.sequence === "number" && event.sequence > runState.lastSequence) {
      runState.lastSequence = event.sequence;
    }
    runState.updatedAt = event.timestamp || new Date().toISOString();
    if (event.diagnostic) {
      runState.diagnostics.push(event.diagnostic);
    }
    if (event.summary) {
      runState.summary = event.summary;
    }
    if (event.nodeId) {
      const nodeState = mapNodeEventState(event.kind);
      if (nodeState) {
        runState.nodes[event.nodeId] = {
          nodeId: event.nodeId,
          state: nodeState,
          ...(event.contentHash ? { contentHash: event.contentHash } : {}),
          ...(event.diagnostic ? { diagnostic: event.diagnostic } : {}),
          ...(event.actualCost ? { actualCost: event.actualCost } : {}),
          updatedAt: runState.updatedAt,
        };
      }
    }
    if (event.kind === "ApplyStarted") {
      runState.state = "running";
    } else if (event.kind === "ApplyCancelled") {
      runState.state = "cancelled";
    } else if (event.kind === "ApplyCompleted") {
      if (event.summary?.cancelled) {
        runState.state = "cancelled";
      } else if ((event.summary?.failedNodes ?? 0) > 0) {
        runState.state = "failed";
      } else {
        runState.state = "completed";
      }
    } else if (event.kind === "Failed" && runState.state === "running") {
      // Keep running until terminal ApplyCompleted unless no summary follows.
    }
  }
}

/** Create a {@link HonuaSpecClient} from an existing `HonuaClient`, protocol transport, or options. */
export function createSpecClient(target: HonuaSpecClientTarget, options: HonuaSpecClientOptions = {}): HonuaSpecClient {
  return new HonuaSpecClient(target, options);
}

function resolveSpecFetchTarget(target: HonuaSpecClientTarget): SpecFetchTarget {
  if (isHonuaProtocolTransport(target)) {
    return target;
  }
  if (isSpecFetchTarget(target)) {
    return target;
  }
  if (
    typeof target === "object" &&
    target !== null &&
    "protocolTransport" in target &&
    isSpecFetchTarget(target.protocolTransport)
  ) {
    return target.protocolTransport;
  }
  if (typeof target === "object" && target !== null && "baseUrl" in target) {
    return createProtocolTransport(target);
  }
  return resolveProtocolTransport(target as never);
}

function isSpecFetchTarget(value: unknown): value is SpecFetchTarget {
  return typeof value === "object" && value !== null && typeof (value as SpecFetchTarget).pipelineFetch === "function";
}

function normalizeBasePath(basePath: string): string {
  const trimmed = trimTrailingSlashes(requireNonEmptyString(basePath, "basePath"));
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function requireNonEmptySpecArg(value: string, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new HonuaSpecError(0, `${name} is required.`);
  }
  return value.trim();
}

function validateDocumentRequest(request: SpecDocumentRequest): void {
  if (!request || typeof request !== "object") {
    throw new HonuaSpecError(0, "Spec document request is required.");
  }
  if (typeof request.grammarVersion !== "string" || request.grammarVersion.trim().length === 0) {
    throw new HonuaSpecError(0, "Spec document request requires a non-empty grammarVersion.");
  }
  if (typeof request.processFamilyVersion !== "string" || request.processFamilyVersion.trim().length === 0) {
    throw new HonuaSpecError(0, "Spec document request requires a non-empty processFamilyVersion.");
  }
  if (!Array.isArray(request.nodes)) {
    throw new HonuaSpecError(0, "Spec document request requires a nodes array.");
  }
}

function parseJsonPayload<T>(bodyText: string, label: string): T {
  try {
    const parsed = JSON.parse(bodyText) as T | null;
    if (parsed === null || parsed === undefined) {
      throw new HonuaSpecError(200, `Server returned null response for spec ${label}.`, {
        responseBody: bodyText,
      });
    }
    return parsed;
  } catch (error) {
    if (error instanceof HonuaSpecError) throw error;
    throw new HonuaSpecError(200, `Failed to parse spec ${label} JSON response.`, {
      cause: error,
      responseBody: bodyText,
    });
  }
}

function releaseReaderQuietly(reader: ReadableStreamDefaultReader<Uint8Array>): void {
  try {
    reader.releaseLock();
  } catch {
    // Ignore already-released reader locks.
  }
}

function extractSseBlockData(block: string): string | undefined {
  const dataLines: string[] = [];
  for (const rawLine of block.split("\n")) {
    if (rawLine.startsWith("data:")) {
      dataLines.push(rawLine.slice("data:".length).trimStart());
    }
  }
  return dataLines.length > 0 ? dataLines.join("\n") : undefined;
}

function parseSseBuffer(input: string): { readonly events: SpecApplyEvent[]; readonly remainder: string } {
  const normalized = input.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const remainder = blocks.pop() ?? "";
  const events: SpecApplyEvent[] = [];

  for (const block of blocks) {
    const payload = extractSseBlockData(block);
    if (!payload) continue;
    const parsed = JSON.parse(payload) as SpecApplyEvent | null;
    if (parsed && typeof parsed === "object") {
      events.push(parsed);
    }
  }

  return { events, remainder };
}

function mapNodeEventState(kind: SpecApplyEventKind): SpecApplyNodeStatus["state"] | undefined {
  switch (kind) {
    case "Queued":
      return "queued";
    case "Running":
      return "running";
    case "Cached":
      return "cached";
    case "Succeeded":
      return "succeeded";
    case "Failed":
      return "failed";
    case "Skipped":
      return "skipped";
    default:
      return undefined;
  }
}

function freezeApplyStatus(runState: MutableApplyRunState): SpecApplyStatus {
  const nodesCopy: Record<string, SpecApplyNodeStatus> = {};
  for (const [key, value] of Object.entries(runState.nodes)) {
    nodesCopy[key] = Object.freeze({ ...value });
  }
  return Object.freeze({
    applyToken: runState.applyToken,
    state: runState.state,
    lastSequence: runState.lastSequence,
    nodes: Object.freeze(nodesCopy),
    diagnostics: Object.freeze([...runState.diagnostics]),
    ...(runState.summary ? { summary: Object.freeze({ ...runState.summary }) } : {}),
    updatedAt: runState.updatedAt,
  });
}

function parseSpecProblem(body: unknown): SpecProblem | undefined {
  if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
  const candidate = body as Record<string, unknown>;
  if (typeof candidate.detail !== "string" && typeof candidate.title !== "string") return undefined;
  return {
    type: typeof candidate.type === "string" ? candidate.type : "about:blank",
    title: typeof candidate.title === "string" ? candidate.title : "Spec request failed",
    status: typeof candidate.status === "number" ? candidate.status : 0,
    detail: typeof candidate.detail === "string" ? candidate.detail : String(candidate.title ?? "Spec request failed"),
    code: typeof candidate.code === "string" ? candidate.code : "spec-error",
    ...(typeof candidate.nodeId === "string" ? { nodeId: candidate.nodeId } : {}),
    ...(typeof candidate.remedy === "string" ? { remedy: candidate.remedy } : {}),
  };
}

function buildSpecProblemError(statusCode: number, statusText: string, bodyText: string): HonuaSpecError {
  let parsedBody: unknown;
  try {
    parsedBody = bodyText ? JSON.parse(bodyText) : undefined;
  } catch {
    parsedBody = undefined;
  }
  const problem = parseSpecProblem(parsedBody);
  const message = problem?.detail ?? problem?.title ?? (statusText || "Spec request failed.");
  return new HonuaSpecError(statusCode, message, {
    problem,
    responseBody: bodyText,
  });
}

function specErrorFromHttpError(error: HonuaHttpError): HonuaSpecError {
  const problem = parseSpecProblem(error.body);
  const responseBody =
    typeof error.body === "string" ? error.body : error.body ? JSON.stringify(error.body) : undefined;
  const message = problem?.detail ?? problem?.title ?? error.message;
  return new HonuaSpecError(error.statusCode, message, {
    cause: error,
    receipt: error.receipt,
    requestId: error.requestId,
    problem,
    responseBody,
  });
}
