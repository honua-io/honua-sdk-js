import { createProtocolTransport } from "./http-transport.js";
import { encodePathSegment, trimTrailingSlashes } from "./path-utils.js";
import { isHonuaProtocolTransport, resolveProtocolTransport } from "./protocol-transport.js";
import type {
  TemporalAsOfOptions,
  TemporalAsOfResponse,
  TemporalCapability,
  TemporalCheckpointInput,
  TemporalCheckpointSpec,
  TemporalClientOptions,
  TemporalClientTarget,
  TemporalDiffOptions,
  TemporalDiffResponse,
  TemporalFetchTarget,
  TemporalHistoryRollbackExecuteRequest,
  TemporalHistoryRollbackPlan,
  TemporalLayerTarget,
  TemporalRollbackJob,
  TemporalTimelineOptions,
  TemporalTimelineResponse,
} from "./temporal-types.js";
import type { HonuaClientOptions } from "./types.js";

export type {
  TemporalAsOfOptions,
  TemporalAsOfResponse,
  TemporalAttribution,
  TemporalCapability,
  TemporalCheckpointInput,
  TemporalCheckpointKind,
  TemporalCheckpointSpec,
  TemporalClientOptions,
  TemporalClientTarget,
  TemporalDeferredCapabilities,
  TemporalDiffOptions,
  TemporalDiffResponse,
  TemporalFeatureState,
  TemporalFetchTarget,
  TemporalFieldChange,
  TemporalHistoryCheckpoint,
  TemporalHistoryDiffSummary,
  TemporalHistoryFeatureDiff,
  TemporalHistoryRevision,
  TemporalHistoryRollbackExecuteRequest,
  TemporalHistoryRollbackPlan,
  TemporalLayerTarget,
  TemporalRollbackFinding,
  TemporalRollbackJob,
  TemporalTimelineOptions,
  TemporalTimelineResponse,
} from "./temporal-types.js";

const DEFAULT_TEMPORAL_BASE_PATH = "/api/v1/temporal";

/**
 * Client for Honua Server layer-scoped Temporal Data History endpoints
 * (`/api/v1/temporal/...`).
 *
 * For the protocol-neutral `/temporal/*` contract request builders, see
 * `createTemporalClient` (`createContractTemporalClient`) in
 * `@honua/sdk-js/contract`.
 */
export class HonuaTemporalClient {
  private readonly client: TemporalFetchTarget;
  private readonly basePath: string;

  public constructor(target: TemporalClientTarget, options: TemporalClientOptions = {}) {
    this.client = resolveTemporalFetchTarget(target);
    this.basePath = normalizeBasePath(options.basePath ?? DEFAULT_TEMPORAL_BASE_PATH);
  }

  /** Discover temporal history capabilities for a service layer (`GET .../capabilities`). */
  public capabilities(layer: TemporalLayerTarget, signal?: AbortSignal): Promise<TemporalCapability> {
    return this.client.pipelineRequestJson<TemporalCapability>(
      "GET",
      `${this.layerPath(layer)}/capabilities`,
      { headers: { Accept: "application/json" } },
      signal,
    );
  }

  /** Query collapsed feature state as-of a generation or ISO-8601 timestamp (`GET .../as-of`). */
  public queryAsOf(layer: TemporalLayerTarget, options: TemporalAsOfOptions = {}): Promise<TemporalAsOfResponse> {
    const params = buildAsOfQuery(options);
    const suffix = params ? `?${params}` : "";
    return this.client.pipelineRequestJson<TemporalAsOfResponse>(
      "GET",
      `${this.layerPath(layer)}/as-of${suffix}`,
      { headers: { Accept: "application/json" } },
      options.signal,
    );
  }

  /** Diff a layer between two checkpoints (`GET .../diff`). */
  public diff(layer: TemporalLayerTarget, options: TemporalDiffOptions): Promise<TemporalDiffResponse> {
    const params = buildDiffQuery(options);
    return this.client.pipelineRequestJson<TemporalDiffResponse>(
      "GET",
      `${this.layerPath(layer)}/diff?${params}`,
      { headers: { Accept: "application/json" } },
      options.signal,
    );
  }

  /** Read a feature's revision timeline (`GET .../features/{featureId}/timeline`). */
  public featureTimeline(
    layer: TemporalLayerTarget,
    featureId: number,
    options: TemporalTimelineOptions = {},
  ): Promise<TemporalTimelineResponse> {
    assertNonNegativeInteger(featureId, "featureId");
    const params = new URLSearchParams();
    if (options.limit !== undefined) params.set("limit", String(positiveInt(options.limit, "limit")));
    if (options.cursor !== undefined && options.cursor.trim() !== "") params.set("cursor", options.cursor);
    const query = params.toString();
    const path = `${this.layerPath(layer)}/features/${featureId}/timeline${query ? `?${query}` : ""}`;
    return this.client.pipelineRequestJson<TemporalTimelineResponse>(
      "GET",
      path,
      { headers: { Accept: "application/json" } },
      options.signal,
    );
  }

  /** Plan a governed rollback to a target checkpoint (`POST .../rollback/plan`). */
  public async planRollback(
    layer: TemporalLayerTarget,
    checkpoint: TemporalCheckpointInput,
    signal?: AbortSignal,
  ): Promise<TemporalHistoryRollbackPlan> {
    const body = JSON.stringify({ checkpoint: toCheckpointBody(checkpoint) });
    return this.postJson<TemporalHistoryRollbackPlan>(`${this.layerPath(layer)}/rollback/plan`, body, signal);
  }

  /** Execute an approved rollback as a forward corrective job (`POST .../rollback`, 202 Accepted). */
  public async executeRollback(
    layer: TemporalLayerTarget,
    request: TemporalHistoryRollbackExecuteRequest,
  ): Promise<TemporalRollbackJob> {
    if (request.plan && request.plan.state.toLowerCase() !== "supported") {
      throw new RangeError(`Cannot execute rollback plan in non-supported state "${request.plan.state}".`);
    }
    if (request.plan?.requiresApproval && !request.approved) {
      throw new RangeError("Rollback plan requires explicit approval (approved: true).");
    }
    const payload = {
      checkpoint: toCheckpointBody(request.checkpoint),
      approved: request.approved,
      ...(request.reason !== undefined ? { reason: request.reason } : {}),
    };
    return this.postJson<TemporalRollbackJob>(
      `${this.layerPath(layer)}/rollback`,
      JSON.stringify(payload),
      request.signal,
    );
  }

  private layerPath(layer: TemporalLayerTarget): string {
    if (typeof layer.serviceId !== "string" || layer.serviceId.trim() === "") {
      throw new TypeError("serviceId must be a non-empty string.");
    }
    assertNonNegativeInteger(layer.layerId, "layerId");
    return `${this.basePath}/services/${encodePathSegment(layer.serviceId.trim())}/layers/${layer.layerId}`;
  }

  private async postJson<T>(path: string, body: string, signal?: AbortSignal): Promise<T> {
    const response = await this.client.pipelineFetch(
      "POST",
      path,
      { headers: { "Content-Type": "application/json", Accept: "application/json" }, body },
      signal,
      { okStatuses: [200, 202], redirect: "safe-follow" },
    );
    return (await response.json()) as T;
  }
}

/** Create a {@link HonuaTemporalClient} targeting Honua Server's `/api/v1/temporal` API. */
export function createHonuaTemporalClient(
  target: TemporalClientTarget,
  options: TemporalClientOptions = {},
): HonuaTemporalClient {
  return new HonuaTemporalClient(target, options);
}

/** Explicit alias for {@link createHonuaTemporalClient} to disambiguate from contract `createTemporalClient`. */
export const createTemporalHistoryClient = createHonuaTemporalClient;

function buildAsOfQuery(options: TemporalAsOfOptions): string {
  const params = new URLSearchParams();
  if (options.generation !== undefined) {
    assertNonNegativeInteger(options.generation, "generation");
    params.set("generation", String(options.generation));
  }
  if (options.timestamp !== undefined) {
    const iso = options.timestamp instanceof Date ? options.timestamp.toISOString() : options.timestamp.trim();
    if (!iso) throw new TypeError("timestamp must be a non-empty ISO-8601 string or Date.");
    params.set("timestamp", iso);
  }
  if (options.limit !== undefined) params.set("limit", String(positiveInt(options.limit, "limit")));
  return params.toString();
}

function buildDiffQuery(options: TemporalDiffOptions): string {
  const params = new URLSearchParams();
  params.set("from", toCheckpointQueryToken(options.from));
  if (options.to !== undefined) params.set("to", toCheckpointQueryToken(options.to));
  if (options.limit !== undefined) params.set("limit", String(positiveInt(options.limit, "limit")));
  if (options.cursor !== undefined && options.cursor.trim() !== "") params.set("cursor", options.cursor);
  return params.toString();
}

function toCheckpointQueryToken(input: TemporalCheckpointInput): string {
  if (typeof input === "number") {
    assertNonNegativeInteger(input, "checkpoint");
    return String(input);
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) throw new TypeError("checkpoint must be a non-empty string.");
    return trimmed;
  }
  if (input.kind.toLowerCase() === "generation" && input.generation !== undefined) {
    assertNonNegativeInteger(input.generation, "checkpoint.generation");
    return `generation:${input.generation}`;
  }
  if (!input.value?.trim()) throw new TypeError("checkpoint.value is required for non-generation checkpoints.");
  return `${input.kind.toLowerCase()}:${input.value.trim()}`;
}

function toCheckpointBody(input: TemporalCheckpointInput): TemporalCheckpointSpec {
  if (typeof input === "number") {
    assertNonNegativeInteger(input, "checkpoint");
    return { kind: "Generation", generation: input };
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) throw new TypeError("checkpoint must be a non-empty string.");
    const sep = trimmed.indexOf(":");
    if (sep > 0) return { kind: trimmed.slice(0, sep), value: trimmed.slice(sep + 1) };
    const parsed = Number(trimmed);
    if (Number.isInteger(parsed) && parsed >= 0) return { kind: "Generation", generation: parsed };
    throw new TypeError("String checkpoint must be a generation integer or '<kind>:<value>'.");
  }
  if (!input.kind.trim()) throw new TypeError("checkpoint.kind is required.");
  return input;
}

function resolveTemporalFetchTarget(target: TemporalClientTarget): TemporalFetchTarget {
  if ("pipelineFetch" in target && typeof target.pipelineFetch === "function") {
    if ("pipelineRequestJson" in target && typeof target.pipelineRequestJson === "function") {
      return target as TemporalFetchTarget;
    }
    if (isHonuaProtocolTransport(target)) {
      return {
        pipelineFetch: (method, path, ...rest) => {
          const [init, signal, options] = rest;
          return target.pipelineFetch(
            method,
            path,
            init,
            signal,
            options
              ? {
                  ...(options.okStatuses ? { okStatuses: options.okStatuses } : {}),
                  ...(options.redirect === "safe-follow" || options.redirect === "error"
                    ? { redirect: options.redirect }
                    : {}),
                }
              : undefined,
          );
        },
        pipelineRequestJson: <T = unknown>(
          method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
          path: string,
          ...rest: [init?: RequestInit, signal?: AbortSignal]
        ) => target.requestJson<T>(method, path, rest[0], rest[1]),
      };
    }
  }
  if ("protocolTransport" in target && target.protocolTransport !== undefined) {
    return resolveTemporalFetchTarget(resolveProtocolTransport(target));
  }
  return createProtocolTransport(target as HonuaClientOptions);
}

function normalizeBasePath(path: string): string {
  const rooted = path.startsWith("/") ? path : `/${path}`;
  return trimTrailingSlashes(rooted);
}

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative integer.`);
}

function positiveInt(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${name} must be a positive integer.`);
  return value;
}
