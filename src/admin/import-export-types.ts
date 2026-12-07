import type { AdminOperationRequest, AdminOperationResult } from "../control-plane/admin-client.js";
import type { HonuaImportLoadMode } from "../control-plane/import-errors.js";

export type ImportLoadMode = HonuaImportLoadMode;

export type AdminImportExportOperationId =
  | "getImportFormats"
  | "uploadImportFile"
  | "uploadImportFileFromUrl"
  | "getImportJobStatus"
  | "cancelImportJob"
  | "exportServiceLayer"
  | "getOperationStatus"
  | "cancelOperation";

/** Structural subset of `HonuaAdminClient` used by admin import/export helpers. */
export interface AdminImportExportCaller {
  call<Id extends AdminImportExportOperationId>(
    operationId: Id,
    request: AdminOperationRequest<Id>,
  ): Promise<AdminOperationResult<Id>>;
}

/** Supported file format discovery response from `GET /api/v1/admin/import/formats`. */
export interface ImportFormatsResponse {
  readonly supportedExtensions: readonly string[];
  readonly formatDescriptions: Readonly<Record<string, string>>;
}

export interface ImportFileSource {
  readonly kind: "file";
  readonly file: Blob | Uint8Array | ArrayBuffer;
  readonly fileName?: string;
  readonly contentType?: string;
}

export interface ImportUrlSource {
  readonly kind: "url";
  readonly sourceUrl: string;
  readonly fileName?: string;
}

export type ImportDatasetSource = ImportFileSource | ImportUrlSource;

export interface AdminJobPollOptions<TProgress> {
  /** Delay between status polls in milliseconds. Defaults to 1000. */
  readonly pollIntervalMs?: number;
  /** Maximum total polling duration in milliseconds. Defaults to 300000 (5 min). */
  readonly maxWaitMs?: number;
  /** Optional observer invoked after each polled status snapshot. */
  readonly onProgress?: (progress: TProgress) => void;
  /** Cancellation signal for polling waits and requests. */
  readonly signal?: AbortSignal;
}

export interface ImportDatasetRequest {
  readonly source: ImportDatasetSource;
  readonly tableName: string;
  readonly targetSchema?: string;
  readonly sourceSrid?: number;
  readonly sourceLayer?: string;
  readonly targetSrid?: number;
  readonly datumTransformationWkid?: number;
  readonly datumTransformationName?: string;
  readonly coordinateEpoch?: number;
  readonly loadMode?: ImportLoadMode;
  readonly forceBackground?: boolean;
  readonly trackProgress?: boolean;
  readonly uploadId?: string;
  /** When set, automatically polls `GET /import/jobs/{jobId}` on HTTP 202 until terminal state. */
  readonly poll?: Omit<AdminJobPollOptions<ImportJobProgress>, "signal">;
  readonly signal?: AbortSignal;
}

export interface ImportTypedColumn {
  readonly name: string;
  readonly postgresType: string;
}

export interface ImportValidationIssue {
  readonly code?: string;
  readonly message?: string;
  readonly rowNumber?: number;
  readonly field?: string;
}

export interface ImportDatasetSyncPayload {
  readonly success: boolean;
  readonly featureCount: number;
  readonly tableName: string;
  readonly physicalTableName?: string;
  readonly schema?: string;
  readonly sourceKind?: string;
  readonly sourceUrl?: string;
  readonly uploadId?: string;
  readonly cloudFileId?: string;
  readonly format?: string | number;
  readonly detectedSrid?: number | null;
  readonly sourceSrid?: number;
  readonly storedSrid?: number;
  readonly reprojected?: boolean;
  readonly storageCrsCoordinateEpoch?: number;
  readonly errorMessage?: string;
  readonly errorCode?: string;
  readonly validationErrors?: readonly ImportValidationIssue[];
  readonly repairedGeometryCount?: number;
  readonly duration?: string;
  readonly warnings?: readonly string[];
  readonly typedColumns?: readonly ImportTypedColumn[];
}

export interface ImportDatasetAcceptedPayload {
  readonly jobId: string;
  readonly message: string;
  readonly statusUrl: string;
  readonly cancelUrl: string;
  readonly uploadId?: string;
  readonly operationInstanceId?: string;
  readonly correlationId?: string;
  readonly auditId?: string;
  readonly proposalId?: string;
}

export type ImportJobStatusName = "Queued" | "Processing" | "Completed" | "Failed" | "Cancelled";

export interface ImportJobProgress {
  readonly jobId: string;
  readonly status: ImportJobStatusName | (string & {}) | number;
  readonly featuresProcessed?: number;
  readonly estimatedTotalFeatures?: number;
  readonly batchesCommitted?: number;
  readonly failedFeatures?: number;
  readonly repairedFeatures?: number;
  readonly bytesRead?: number;
  readonly totalBytes?: number;
  readonly percentComplete?: number;
  readonly tableName?: string;
  readonly schema?: string;
  readonly physicalTableName?: string;
  readonly connectionId?: string;
  readonly fileName?: string;
  readonly sourceKind?: string;
  readonly sourceUrl?: string;
  readonly cloudFileId?: string;
  readonly uploadId?: string;
  readonly detectedSrid?: number;
  readonly sourceSrid?: number;
  readonly storedSrid?: number;
  readonly reprojected?: boolean;
  readonly serviceName?: string;
  readonly publishedLayerId?: number;
  readonly layerId?: number;
  readonly format?: string | number;
  readonly startedAt?: string;
  readonly completedAt?: string;
  readonly duration?: string;
  readonly errorMessage?: string;
  readonly errorCode?: string;
  readonly warnings?: readonly string[];
  readonly currentPhase?: string;
}

export interface CancelImportJobResult {
  readonly jobId: string;
  readonly message: string;
}

export type ImportDatasetResult =
  | {
      readonly kind: "completed";
      readonly status: 200;
      readonly result: ImportDatasetSyncPayload;
      readonly response: Response;
    }
  | {
      readonly kind: "accepted";
      readonly status: 202;
      readonly accepted: ImportDatasetAcceptedPayload;
      readonly response: Response;
    }
  | {
      readonly kind: "job-completed";
      readonly status: 202;
      readonly accepted: ImportDatasetAcceptedPayload;
      readonly progress: ImportJobProgress;
      readonly response: Response;
    };

export type AdminExportFormat = "csv" | "shapefile" | "gpkg" | "geoparquet" | "parquet" | (string & {});

export interface ExportLayerRequest {
  readonly serviceName: string;
  readonly layerIndex: number;
  readonly format: AdminExportFormat;
  readonly where?: string;
  /** Spatial filter as `[xmin, ymin, xmax, ymax]` or `"xmin,ymin,xmax,ymax"`. */
  readonly bbox?: readonly [number, number, number, number] | string;
  /** Comma-separated attribute field names, array of field names, or `"*"`. */
  readonly outFields?: readonly string[] | string;
  /** Output spatial reference WKID. */
  readonly outSr?: number;
  /** When set, automatically polls `GET /operations/{operationId}` on HTTP 202 until terminal state. */
  readonly poll?: Omit<AdminJobPollOptions<ExportOperationProgress>, "signal">;
  readonly signal?: AbortSignal;
}

export interface ExportLayerAcceptedPayload {
  readonly operationId: string;
  readonly message: string;
  readonly totalFeatures: number;
  readonly statusUrl: string;
}

export type ExportOperationStatusName = "Queued" | "Processing" | "Completed" | "Failed" | "Cancelled";

export interface ExportOperationProgress {
  readonly jobId?: string;
  readonly operationId?: string;
  readonly format?: string;
  readonly serviceName?: string;
  readonly serviceLayerIndex?: number;
  readonly status: ExportOperationStatusName | (string & {}) | number;
  readonly totalFeatures?: number;
  readonly processedFeatures?: number;
  readonly outputSizeBytes?: number;
  readonly downloadUrl?: string;
  readonly startedAt?: string;
  readonly completedAt?: string;
  readonly errorMessage?: string;
  readonly warnings?: readonly string[];
  readonly currentPhase?: string;
  readonly percentComplete?: number;
}

export type ExportLayerResult =
  | {
      readonly kind: "stream";
      readonly status: 200;
      readonly format: string;
      readonly contentType: string;
      readonly filename?: string;
      readonly bytes: Uint8Array;
      readonly response: Response;
      toStream(): ReadableStream<Uint8Array>;
      toText(): string;
    }
  | {
      readonly kind: "accepted";
      readonly status: 202;
      readonly accepted: ExportLayerAcceptedPayload;
      readonly response: Response;
    }
  | {
      readonly kind: "completed";
      readonly status: 202;
      readonly accepted: ExportLayerAcceptedPayload;
      readonly progress: ExportOperationProgress;
      readonly downloadUrl?: string;
      readonly response: Response;
    };
