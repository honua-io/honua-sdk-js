import type { HonuaHttpTransport } from "./http-transport.js";
import type { HonuaProtocolTransportTarget } from "./protocol-transport.js";
import type { HonuaClientOptions } from "./types.js";

export interface TemporalLayerTarget {
  readonly serviceId: string;
  readonly layerId: number;
}

export type TemporalCheckpointKind = "Generation" | "Timestamp" | "Transaction" | "Tag" | (string & {});

export interface TemporalCheckpointSpec {
  readonly kind: TemporalCheckpointKind;
  readonly value?: string;
  readonly generation?: number;
}

export type TemporalCheckpointInput = number | string | TemporalCheckpointSpec;

export interface TemporalDeferredCapabilities {
  readonly supportsDiff: boolean;
  readonly supportsTimeline: boolean;
  readonly supportsAttribution: boolean;
  readonly supportsRollback: boolean;
}

export interface TemporalCapability {
  readonly serviceId: string;
  readonly layerId: number;
  readonly layerName?: string;
  readonly supportsHistory: boolean;
  readonly supportsAsOf: boolean;
  readonly temporalColumn?: string;
  readonly cursorKind: string;
  readonly currentGeneration?: number;
  readonly deferred: TemporalDeferredCapabilities;
}

export interface TemporalAsOfOptions {
  readonly generation?: number;
  readonly timestamp?: string | Date;
  readonly limit?: number;
  readonly signal?: AbortSignal;
}

export interface TemporalFeatureState {
  readonly objectId: number;
  readonly operation: string;
  readonly changedAt: string;
  readonly attributes?: Readonly<Record<string, unknown>>;
}

export interface TemporalAsOfResponse {
  readonly serviceId: string;
  readonly layerId: number;
  readonly requestedCursorKind: string;
  readonly resolvedGeneration: number;
  readonly currentGeneration: number;
  readonly features: readonly TemporalFeatureState[];
}

export interface TemporalHistoryCheckpoint {
  readonly kind: string;
  readonly value?: string;
  readonly generation: number;
}

export interface TemporalAttribution {
  readonly actor?: string;
  readonly source: string;
  readonly operation?: string;
  readonly sourceId?: string;
}

export interface TemporalFieldChange {
  readonly field: string;
  readonly oldValue?: unknown;
  readonly newValue?: unknown;
  readonly masked: boolean;
}

export interface TemporalHistoryFeatureDiff {
  readonly objectId: number;
  readonly primaryClass: string;
  readonly classes: readonly string[];
  readonly geometryChanged: boolean;
  readonly fieldChanges: readonly TemporalFieldChange[];
  readonly attribution?: TemporalAttribution;
}

export interface TemporalHistoryDiffSummary {
  readonly added: number;
  readonly removed: number;
  readonly attributeChanged: number;
  readonly geometryChanged: number;
  readonly total: number;
}

export interface TemporalDiffOptions {
  readonly from: TemporalCheckpointInput;
  readonly to?: TemporalCheckpointInput;
  readonly limit?: number;
  readonly cursor?: string;
  readonly signal?: AbortSignal;
}

export interface TemporalDiffResponse {
  readonly serviceId: string;
  readonly layerId: number;
  readonly from: TemporalHistoryCheckpoint;
  readonly to: TemporalHistoryCheckpoint;
  readonly summary: TemporalHistoryDiffSummary;
  readonly changes: readonly TemporalHistoryFeatureDiff[];
  readonly nextCursor?: string;
}

export interface TemporalTimelineOptions {
  readonly limit?: number;
  readonly cursor?: string;
  readonly signal?: AbortSignal;
}

export interface TemporalHistoryRevision {
  readonly generation: number;
  readonly operation: string;
  readonly changedAt: string;
  readonly attribution?: TemporalAttribution;
}

export interface TemporalTimelineResponse {
  readonly serviceId: string;
  readonly layerId: number;
  readonly objectId: number;
  readonly currentGeneration: number;
  readonly revisions: readonly TemporalHistoryRevision[];
  readonly nextCursor?: string;
}

export interface TemporalRollbackFinding {
  readonly code: string;
  readonly severity: string;
  readonly message: string;
}

export interface TemporalHistoryRollbackPlan {
  readonly serviceId: string;
  readonly layerId: number;
  readonly targetCheckpoint: TemporalHistoryCheckpoint;
  readonly currentGeneration: number;
  readonly state: string;
  readonly affectedFeatureCount: number;
  readonly validationFindings: readonly TemporalRollbackFinding[];
  readonly compatibilityFindings: readonly TemporalRollbackFinding[];
  readonly requiresApproval: boolean;
}

export interface TemporalHistoryRollbackExecuteRequest {
  readonly checkpoint: TemporalCheckpointInput;
  readonly approved: boolean;
  readonly reason?: string;
  /** Optional plan returned by `planRollback`; refuses non-Supported plans before sending. */
  readonly plan?: TemporalHistoryRollbackPlan;
  readonly signal?: AbortSignal;
}

export interface TemporalRollbackJob {
  readonly jobId: string;
  readonly serviceId: string;
  readonly layerId: number;
  readonly targetCheckpoint: TemporalHistoryCheckpoint;
  readonly status: string;
}

/** Structural transport subset used by {@link HonuaTemporalClient}. */
export type TemporalFetchTarget = Pick<HonuaHttpTransport, "pipelineFetch" | "pipelineRequestJson">;

export interface TemporalClientOptions {
  readonly basePath?: string;
}

export type TemporalClientTarget = TemporalFetchTarget | HonuaProtocolTransportTarget | HonuaClientOptions;
