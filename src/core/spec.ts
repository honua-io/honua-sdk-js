import { positiveFiniteLimit, requireNonEmptyString } from "./client-validation.js";
import { HonuaHttpError } from "./errors.js";
import { createProtocolTransport } from "./http-transport.js";
import { encodePathSegment, trimTrailingSlashes } from "./path-utils.js";
import { isHonuaProtocolTransport, resolveProtocolTransport } from "./protocol-transport.js";
import { readBoundedResponseBytes } from "./response-body.js";
import {
  SpecApplyRunTracker,
  buildSpecProblemError,
  openSpecApplyFrames,
  parseSpecJsonPayload,
  readSpecApplyEvents,
  specErrorFromHttpError,
  validateSpecDocumentRequest,
} from "./spec-sse.js";
import {
  type HonuaSpecArtifact,
  type HonuaSpecClientOptions,
  type HonuaSpecClientTarget,
  HonuaSpecError,
  type SpecApplyRequestOptions,
  type SpecApplyStatus,
  type SpecApplyStream,
  type SpecArtifactRequestOptions,
  type SpecCancelResponse,
  type SpecDocumentRequest,
  type SpecFetchTarget,
  type SpecPlanResponse,
  type SpecValidateRequest,
  type SpecValidateResponse,
} from "./spec-types.js";

export * from "./spec-types.js";

const DEFAULT_SPEC_BASE_PATH = "/v1/spec";
const DEFAULT_SPEC_ARTIFACT_MAX_BYTES = 64 * 1024 * 1024;
const APPLY_TOKEN_HEADER = "x-spec-apply-token";
const CONTENT_HASH_HEADER = "x-spec-content-hash";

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
  private readonly trackedRuns = new Map<string, SpecApplyRunTracker>();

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
    validateSpecDocumentRequest(request);
    return this.postJson<SpecDocumentRequest, SpecPlanResponse>(`${this.basePath}/plan`, request, signal);
  }

  /** Apply a canonical spec document and stream per-node progress events over SSE (`POST /v1/spec/apply`). */
  public async apply(request: SpecDocumentRequest, options: SpecApplyRequestOptions = {}): Promise<SpecApplyStream> {
    validateSpecDocumentRequest(request);
    const response = await this.sendSpecFetch({
      method: "POST",
      path: `${this.basePath}/apply`,
      init: {
        headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify(request),
      },
      signal: options.signal,
    });
    const headerToken = response.headers.get(APPLY_TOKEN_HEADER)?.trim() || undefined;
    const tracker = new SpecApplyRunTracker(headerToken, (token, run) => {
      this.trackedRuns.set(token, run);
    });
    return createSpecApplyStreamHandle({
      response,
      tracker,
      cancelRun: (token, cancelSignal) => this.cancel(token, cancelSignal),
    });
  }

  /** Inspect the current status of a spec apply run (tracked locally or via `GET /v1/spec/status/{applyToken}`). */
  public async status(applyToken: string, signal?: AbortSignal): Promise<SpecApplyStatus> {
    const token = requireNonEmptySpecArg(applyToken, "applyToken");
    const tracked = this.trackedRuns.get(token);
    if (tracked) return tracked.snapshot();
    const response = await this.sendSpecFetch({
      method: "GET",
      path: `${this.basePath}/status/${encodePathSegment(token)}`,
      init: { headers: { Accept: "application/json" } },
      signal,
    });
    return parseSpecJsonPayload<SpecApplyStatus>(await response.text(), "status");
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
    if (tracked && result.cancelled) tracked.markCancelled();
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
    const content = await readBoundedResponseBytes(response, maxBytes, options.signal);
    const contentType = response.headers.get("content-type")?.split(";")[0]?.trim() || "application/octet-stream";
    const echoedHash = response.headers.get(CONTENT_HASH_HEADER)?.trim() || contentHash;
    return { contentHash: echoedHash, contentType, content };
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
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      },
      signal,
    });
    return parseSpecJsonPayload<TResponse>(await response.text(), path);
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
      if (error instanceof HonuaHttpError) throw specErrorFromHttpError(error);
      throw error;
    }
  }
}

/** Create a {@link HonuaSpecClient} from an existing `HonuaClient`, protocol transport, or options. */
export function createSpecClient(target: HonuaSpecClientTarget, options: HonuaSpecClientOptions = {}): HonuaSpecClient {
  return new HonuaSpecClient(target, options);
}

function createSpecApplyStreamHandle(input: {
  readonly response: Response;
  readonly tracker: SpecApplyRunTracker;
  readonly cancelRun: (token: string, signal?: AbortSignal) => Promise<SpecCancelResponse>;
}): SpecApplyStream {
  const source = openSpecApplyFrames(input.response);
  let closed = false;
  const closeStream = () => {
    if (closed) return;
    closed = true;
    source.cancel();
  };
  const events = readSpecApplyEvents(source.frames, input.tracker, () => {
    closed = true;
  });
  return {
    get applyToken() {
      return input.tracker.applyToken;
    },
    events,
    status: () => input.tracker.snapshot(),
    cancel: async (cancelSignal?: AbortSignal) => {
      const token = input.tracker.applyToken;
      if (!token) throw new HonuaSpecError(0, "Apply stream did not receive an apply token from the server.");
      return input.cancelRun(token, cancelSignal);
    },
    close: closeStream,
    [Symbol.dispose]: closeStream,
    [Symbol.asyncDispose]: async () => {
      closeStream();
    },
  };
}

function resolveSpecFetchTarget(target: HonuaSpecClientTarget): SpecFetchTarget {
  if (isHonuaProtocolTransport(target)) return target;
  if (isSpecFetchTarget(target)) return target;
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
