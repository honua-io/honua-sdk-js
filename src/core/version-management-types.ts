import type { HonuaClient } from "./client.js";

/** Narrow transport required by {@link VersionManagementClient}. */
export type VersionManagementTransport = Pick<HonuaClient, "pipelineFetch">;

/** Access control level for a branch version. */
export type VersionAccessPermission = "public" | "protected" | "private";

/** Lifecycle status of a branch version. */
export type VersionLifecycleStatus = "active" | "reconciling" | "posting" | "deleted" | (string & {});

/** Conflict resolution policy supported by `reconcile`. */
export type VersionReconcilePolicy = "none" | "lastWriteWins" | "versionWins" | "defaultWins";

/** Conflict detection granularity supported by `reconcile`. */
export type VersionConflictDetectionMode = "byAttribute" | "byObject";

/** Manual conflict resolution choice for `resolveConflicts`. */
export type VersionConflictResolutionChoice = "version" | "default" | "base";

/** Async version job kind. */
export type VersionJobKind = "reconcile" | "post" | (string & {});

/** Async version job status. */
export type VersionJobStatus = "pending" | "running" | "succeeded" | "failed" | "lockContended" | (string & {});

export interface VersionManagementCapabilities {
  readonly supportsConflictDetectionByAttribute: boolean;
  readonly supportsPartialPost: boolean;
  readonly supportsDifferencesFromMoment: boolean;
  readonly supportsDifferencesWithLayers: boolean;
  readonly supportsAsyncReconcile: boolean;
  readonly supportsAsyncPost: boolean;
  readonly supportsAsyncDifferences: boolean;
  readonly supportsOutSR: boolean;
  readonly supportsPartialPostOperation: boolean;
  readonly supportsVersionInfosNameFilter: boolean;
  readonly supportsMultipleReadersSingleWriterLocking: boolean;
  readonly supportsLockInfos: boolean;
  readonly supportsCreateWithMoment: boolean;
}

export interface VersionManagementServiceInfo {
  readonly defaultVersionName: string;
  readonly defaultVersionGuid: string;
  readonly capabilities: VersionManagementCapabilities;
}

export interface VersionInfo {
  readonly versionGuid: string;
  readonly versionName: string;
  readonly owner: string;
  readonly access: VersionAccessPermission | (string & {});
  readonly status: VersionLifecycleStatus;
  readonly description?: string | null;
  readonly parentVersionGuid?: string | null;
  readonly creationMoment: number;
  readonly modifiedMoment: number;
}

export interface VersionListResponse {
  readonly versions: readonly VersionInfo[];
}

export interface VersionInfosEntry {
  readonly versionName: string;
  readonly versionGuid: string;
  readonly description?: string | null;
  readonly creationDate: number;
  readonly modifiedDate: number;
  readonly access: VersionAccessPermission | (string & {});
}

export interface VersionInfosResponse {
  readonly versions: readonly VersionInfosEntry[];
  readonly success: boolean;
}

export interface CreateVersionRequest {
  readonly versionName: string;
  readonly accessPermission?: VersionAccessPermission;
  readonly description?: string;
  readonly signal?: AbortSignal;
}

export interface CreateVersionResponse {
  readonly success: boolean;
  readonly versionInfo: VersionInfo;
}

export interface AlterVersionRequest {
  readonly versionName?: string;
  readonly accessPermission?: VersionAccessPermission;
  readonly description?: string;
  readonly signal?: AbortSignal;
}

export interface VersionInfosRequest {
  readonly ownerFilter?: string;
  readonly signal?: AbortSignal;
}

export interface VersionMomentResponse {
  readonly success: boolean;
  readonly moment: number;
}

export interface VersionConflictFieldDiff {
  readonly name: string;
  readonly base?: string | null;
  readonly default?: string | null;
  readonly version?: string | null;
}

export interface VersionConflictInfo {
  readonly layerId: number;
  readonly objectId: number;
  readonly conflictType: string;
  readonly baseAttributes?: string | null;
  readonly defaultAttributes?: string | null;
  readonly versionAttributes?: string | null;
  readonly baseGeometry?: string | null;
  readonly defaultGeometry?: string | null;
  readonly versionGeometry?: string | null;
  readonly fieldDiffs: readonly VersionConflictFieldDiff[];
}

export interface ReconcileVersionOptions {
  readonly conflictResolution?: VersionReconcilePolicy;
  readonly conflictDetection?: VersionConflictDetectionMode;
  readonly withPost?: boolean;
  readonly abortIfConflicts?: boolean;
  readonly async?: boolean;
  readonly signal?: AbortSignal;
}

export interface ReconcileVersionResponse {
  readonly success: boolean;
  readonly hasConflicts: boolean;
  readonly canPost: boolean;
  readonly autoResolvedCount: number;
  readonly posted: boolean;
  readonly appliedChanges: number;
  readonly serverGeneration: number;
  readonly conflicts: readonly VersionConflictInfo[];
}

export interface InspectConflictsResponse {
  readonly success: boolean;
  readonly hasConflicts: boolean;
  readonly conflicts: readonly VersionConflictInfo[];
}

export interface VersionConflictResolution {
  readonly layerId: number;
  readonly objectId: number;
  readonly choice: VersionConflictResolutionChoice;
}

export interface ResolveConflictsResponse {
  readonly success: boolean;
  readonly resolved: number;
  readonly remaining: number;
  readonly canPost: boolean;
}

export interface PostVersionOptions {
  readonly async?: boolean;
  readonly signal?: AbortSignal;
}

export interface PostVersionResponse {
  readonly success: boolean;
  readonly appliedChanges: number;
  readonly serverGeneration: number;
  readonly blockedByConflicts: boolean;
}

export interface VersionJobResponse {
  readonly success: boolean;
  readonly jobId: string;
  readonly kind: VersionJobKind;
  readonly status: VersionJobStatus;
  readonly statusUrl: string;
  readonly conflictCount: number;
  readonly autoResolvedCount: number;
  readonly canPost: boolean;
  readonly appliedChanges: number;
  readonly serverGeneration: number;
  readonly blockedByConflicts: boolean;
  readonly error?: string | null;
}

export type ReconcileVersionResult =
  | { readonly mode: "sync"; readonly result: ReconcileVersionResponse }
  | { readonly mode: "async"; readonly job: VersionJobResponse };

export type PostVersionResult =
  | { readonly mode: "sync"; readonly result: PostVersionResponse }
  | { readonly mode: "async"; readonly job: VersionJobResponse };

export interface VersionJobPollOptions {
  readonly pollIntervalMs?: number;
  readonly maxWaitMs?: number;
  readonly onProgress?: (job: VersionJobResponse) => void;
  readonly signal?: AbortSignal;
}

export interface VersionSessionOptions {
  readonly signal?: AbortSignal;
  /** Maximum attempts to run `stopReading`/`stopEditing` during teardown. Defaults to 2. */
  readonly maxTeardownAttempts?: number;
  /** Delay between teardown retry attempts in milliseconds. Defaults to 250. */
  readonly teardownRetryDelayMs?: number;
}

export interface VersionReadSession extends AsyncDisposable {
  readonly versionGuid: string;
  readonly moment: number;
  readonly isClosed: boolean;
  close(signal?: AbortSignal): Promise<VersionMomentResponse | undefined>;
  [Symbol.asyncDispose](): Promise<void>;
}

export interface VersionEditSession extends AsyncDisposable {
  readonly versionGuid: string;
  readonly moment: number;
  readonly isClosed: boolean;
  reconcile(options?: ReconcileVersionOptions): Promise<ReconcileVersionResult>;
  inspectConflicts(signal?: AbortSignal): Promise<InspectConflictsResponse>;
  resolveConflicts(
    resolutions: readonly VersionConflictResolution[],
    signal?: AbortSignal,
  ): Promise<ResolveConflictsResponse>;
  post(options?: PostVersionOptions): Promise<PostVersionResult>;
  close(signal?: AbortSignal): Promise<VersionMomentResponse | undefined>;
  [Symbol.asyncDispose](): Promise<void>;
}

export interface VersionManagementClientOptions {
  readonly serviceId: string;
  readonly maxResponseBytes?: number;
}
