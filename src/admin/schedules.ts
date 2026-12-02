import type {
  AdminSchedulesOperationCaller,
  AdminShareExportDefinition,
  AdminShareExportPage,
  AdminShareExportRequest,
  AdminShareExportRun,
  AdminShareExportRunPage,
  ListAdminShareExportRunsOptions,
  ListAdminShareExportsOptions,
} from "./schedules-types.js";

export type * from "./schedules-types.js";

/** Control-plane client for `/api/v1/admin/share/exports` scheduled export definitions and runs. */
export class HonuaAdminSchedulesClient {
  public constructor(private readonly client: AdminSchedulesOperationCaller) {}

  /** List scheduled share export definitions (`GET /api/v1/admin/share/exports`). */
  public async listExports(options: ListAdminShareExportsOptions = {}): Promise<AdminShareExportPage> {
    const query = compactQuery({
      cursor: options.cursor,
      limit: options.limit,
      destinationType: options.destinationType,
      scheduleState: options.scheduleState,
      resourceId: options.resourceId,
      serviceName: options.serviceName,
      serviceLayerIndex: options.serviceLayerIndex,
    });
    const { data } = await this.client.call("listShareExports", { query, signal: options.signal });
    return data;
  }

  /** Fetch a scheduled share export definition (`GET /api/v1/admin/share/exports/{exportId}`). */
  public async getExport(exportId: string, signal?: AbortSignal): Promise<AdminShareExportDefinition> {
    const id = requireNonEmpty(exportId, "exportId");
    const { data } = await this.client.call("getShareExport", { path: { exportId: id }, signal });
    return data;
  }

  /** Create a scheduled share export definition (`POST /api/v1/admin/share/exports`). */
  public async createExport(
    request: AdminShareExportRequest,
    signal?: AbortSignal,
  ): Promise<AdminShareExportDefinition> {
    const { data } = await this.client.call("createShareExport", { body: request, signal });
    return data;
  }

  /** Replace a scheduled share export definition (`PUT /api/v1/admin/share/exports/{exportId}`). */
  public async updateExport(
    exportId: string,
    request: AdminShareExportRequest,
    signal?: AbortSignal,
  ): Promise<AdminShareExportDefinition> {
    const id = requireNonEmpty(exportId, "exportId");
    const { data } = await this.client.call("updateShareExport", { path: { exportId: id }, body: request, signal });
    return data;
  }

  /** Delete a scheduled share export definition (`DELETE /api/v1/admin/share/exports/{exportId}`). */
  public async deleteExport(exportId: string, signal?: AbortSignal): Promise<void> {
    const id = requireNonEmpty(exportId, "exportId");
    await this.client.call("deleteShareExport", { path: { exportId: id }, signal });
  }

  /** Trigger an immediate export run (`POST /api/v1/admin/share/exports/{exportId}/trigger`). */
  public async triggerExport(exportId: string, signal?: AbortSignal): Promise<AdminShareExportRun> {
    const id = requireNonEmpty(exportId, "exportId");
    const { data } = await this.client.call("triggerShareExport", { path: { exportId: id }, signal });
    return data;
  }

  /** Pause a scheduled share export (`POST /api/v1/admin/share/exports/{exportId}/pause`). */
  public async pauseExport(exportId: string, signal?: AbortSignal): Promise<AdminShareExportDefinition> {
    const id = requireNonEmpty(exportId, "exportId");
    const { data } = await this.client.call("pauseShareExport", { path: { exportId: id }, signal });
    return data;
  }

  /** Resume a paused scheduled share export (`POST /api/v1/admin/share/exports/{exportId}/resume`). */
  public async resumeExport(exportId: string, signal?: AbortSignal): Promise<AdminShareExportDefinition> {
    const id = requireNonEmpty(exportId, "exportId");
    const { data } = await this.client.call("resumeShareExport", { path: { exportId: id }, signal });
    return data;
  }

  /** List runs for a scheduled share export (`GET /api/v1/admin/share/exports/{exportId}/runs`). */
  public async listExportRuns(
    exportId: string,
    options: ListAdminShareExportRunsOptions = {},
  ): Promise<AdminShareExportRunPage> {
    const id = requireNonEmpty(exportId, "exportId");
    const query = compactQuery({ cursor: options.cursor, limit: options.limit });
    const { data } = await this.client.call("listShareExportRuns", {
      path: { exportId: id },
      query,
      signal: options.signal,
    });
    return data;
  }

  /** Fetch a single share export run (`GET /api/v1/admin/share/exports/{exportId}/runs/{runId}`). */
  public async getExportRun(exportId: string, runId: string, signal?: AbortSignal): Promise<AdminShareExportRun> {
    const safeExportId = requireNonEmpty(exportId, "exportId");
    const safeRunId = requireNonEmpty(runId, "runId");
    const { data } = await this.client.call("getShareExportRun", {
      path: { exportId: safeExportId, runId: safeRunId },
      signal,
    });
    return data;
  }
}

/** Create a {@link HonuaAdminSchedulesClient} over a `HonuaAdminClient`. */
export function createAdminSchedulesClient(client: AdminSchedulesOperationCaller): HonuaAdminSchedulesClient {
  return new HonuaAdminSchedulesClient(client);
}

function requireNonEmpty(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new RangeError(`${fieldName} must be a non-empty string.`);
  return trimmed;
}

function compactQuery<T extends Record<string, unknown>>(raw: T): Partial<T> | undefined {
  const entries = Object.entries(raw).filter(([, value]) => value !== undefined);
  return entries.length > 0 ? (Object.fromEntries(entries) as Partial<T>) : undefined;
}
