import { type HonuaErrorOptions, HonuaSdkError, mergeHonuaErrorContext } from "./error-envelope.js";
import type { HonuaClientOptions } from "./types.js";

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
