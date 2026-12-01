import type { AdminOperationRequest, AdminOperationResult } from "../control-plane/admin-client.js";
import type { components } from "../control-plane/generated/admin-api.js";

export type AdminSchedulesOperationId =
  | "listShareExports"
  | "getShareExport"
  | "createShareExport"
  | "updateShareExport"
  | "deleteShareExport"
  | "triggerShareExport"
  | "pauseShareExport"
  | "resumeShareExport"
  | "listShareExportRuns"
  | "getShareExportRun";

/** Structural subset of `HonuaAdminClient` used by {@link HonuaAdminSchedulesClient}. */
export interface AdminSchedulesOperationCaller {
  call<Id extends AdminSchedulesOperationId>(
    operationId: Id,
    request: AdminOperationRequest<Id>,
  ): Promise<AdminOperationResult<Id>>;
}

export type AdminShareExportDestinationType = "S3" | "Sftp" | "Webhook" | "AuditSnapshot";
export type AdminShareExportScheduleState = "Active" | "Paused";

export type AdminShareExportRequest = components["schemas"]["ShareExportDefinitionRequest"];
export type AdminShareExportDefinition = components["schemas"]["ShareExportDefinitionResponse"];
export type AdminShareExportPage = components["schemas"]["ShareExportDefinitionPageResponse"];
export type AdminShareExportRun = components["schemas"]["ShareExportRunResponse"];
export type AdminShareExportRunPage = components["schemas"]["ShareExportRunPageResponse"];

export interface ListAdminShareExportsOptions {
  readonly cursor?: string;
  readonly limit?: number;
  readonly destinationType?: AdminShareExportDestinationType;
  readonly scheduleState?: AdminShareExportScheduleState;
  readonly resourceId?: string;
  readonly serviceName?: string;
  readonly serviceLayerIndex?: number;
  readonly signal?: AbortSignal;
}

export interface ListAdminShareExportRunsOptions {
  readonly cursor?: string;
  readonly limit?: number;
  readonly signal?: AbortSignal;
}
