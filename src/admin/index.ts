/**
 * `@honua/sdk-js/admin` — lean, zero-UI Honua Server Admin REST client.
 *
 * Exposes `HonuaAdminClient`, `createAdminClient`, the typed `raw` escape hatch
 * over all pinned OpenAPI operations, and control-plane Zarr store registration
 * (`/api/v1/admin/zarr-stores`) without pulling UI frameworks, web components,
 * MapLibre, or Cesium.
 *
 * @experimental This entrypoint is not yet covered by the SDK's semver contract
 *   — the surface may change in any minor release prior to `1.0.0`.
 * @module
 */

import { type AdminClientOptions, HonuaAdminClient } from "../control-plane/admin-client.js";

/** Create a lean {@link HonuaAdminClient} targeting Honua Server's `/api/v1/admin` API. */
export function createAdminClient(options: AdminClientOptions): HonuaAdminClient {
  return new HonuaAdminClient(options);
}

export {
  assertAdminBaseUrl,
  createHonuaAdminClient,
  HonuaAdminApiError,
  HonuaAdminClient,
} from "../control-plane/admin-client.js";
export type {
  AdminClientOptions,
  AdminOperationContentType,
  AdminOperationRequest,
  AdminOperationRequestBody,
  AdminOperationResponse,
  AdminOperationResult,
} from "../control-plane/admin-client.js";
export {
  ADMIN_API_BASE_PATH,
  ADMIN_API_OPERATION_COUNT,
  ADMIN_API_SERVER_SHA,
  ADMIN_API_SPEC_SHA256,
  ADMIN_OPERATIONS,
} from "../control-plane/generated/admin-operations.js";
export type {
  AdminOperationDescriptor,
  AdminOperationId,
} from "../control-plane/generated/admin-operations.js";
export type {
  components as AdminApiComponents,
  operations as AdminApiOperations,
} from "../control-plane/generated/admin-api.js";
export {
  HONUA_IMPORT_LOAD_MODES,
  HONUA_IMPORT_TARGET_EXISTS_CODE,
  HonuaImportTargetExistsError,
  isHonuaImportLoadMode,
  isHonuaImportTargetExistsError,
} from "../control-plane/import-errors.js";
export type {
  HonuaImportLoadMode,
  HonuaImportTargetExistsErrorOptions,
} from "../control-plane/import-errors.js";
export {
  cancelExportOperation,
  cancelImportJob,
  exportLayer,
  getExportOperationStatus,
  getImportFormats,
  getImportJobStatus,
  importDataset,
  pollExportOperation,
  pollImportJob,
} from "./import-export.js";
export type {
  AdminExportFormat,
  AdminImportExportCaller,
  AdminImportExportOperationId,
  AdminJobPollOptions,
  CancelImportJobResult,
  ExportLayerAcceptedPayload,
  ExportLayerRequest,
  ExportLayerResult,
  ExportOperationProgress,
  ExportOperationStatusName,
  ImportDatasetAcceptedPayload,
  ImportDatasetRequest,
  ImportDatasetResult,
  ImportDatasetSource,
  ImportDatasetSyncPayload,
  ImportFileSource,
  ImportFormatsResponse,
  ImportJobProgress,
  ImportJobStatusName,
  ImportLoadMode,
  ImportTypedColumn,
  ImportUrlSource,
  ImportValidationIssue,
} from "./import-export-types.js";
export { createAdminRawClient, HonuaAdminRawClient } from "./raw.js";
export { createAdminZarrStoresClient, HonuaAdminZarrStoresClient } from "./zarr-stores.js";
export type {
  AdminZarrOperationCaller,
  AdminZarrStoresClientOptions,
  AdminZarrStoresClientTarget,
} from "./zarr-stores.js";
export type {
  RegisterZarrStoreRequest,
  ZarrStorageProvider,
  ZarrStoreRegistration,
  ZarrVariableMetadata,
} from "../zarr/types.js";
export * from "./alerts.js";
export * from "./webhooks.js";
export * from "./schedules.js";
export * from "../export/index.js";
