import type { SpatialAggregationRequest } from "../../contract/spatial-aggregation.js";
import type { HonuaClient } from "../client.js";
import type { OgcApiLayoutMode } from "../ogc-endpoint-layout.js";
import type { HonuaProtocolTransportTarget } from "../protocol-transport.js";
import type {
  ApplyEditsRequest,
  ExportMapRequest,
  HonuaExtent,
  HonuaRawRequest,
  MapFindRequest,
  MapIdentifyRequest,
  MapLayerQueryRequest,
  MapLegendRequest,
  MapRelatedRecordsRequest,
  OgcCollectionRequest,
  OgcCreateItemRequest,
  OgcDeleteItemRequest,
  OgcH3Request,
  OgcItemRequest,
  OgcItemsRequest,
  OgcMetadataRequest,
  OgcPatchItemRequest,
  OgcReplaceItemRequest,
  QueryFeaturesRequest,
  QueryMethod,
  QueryRelatedRecordsRequest,
} from "../types.js";

export interface HonuaServiceOptions<TClient extends HonuaProtocolTransportTarget = HonuaClient> {
  client: TClient;
  serviceId: string;
}

export type HonuaServiceRequest = Omit<HonuaRawRequest, "path"> & {
  path: string;
};

export type HonuaFeatureLayerQueryRequest = Omit<QueryFeaturesRequest, "serviceId" | "layerId">;
export type HonuaFeatureLayerQueryAllRequest = HonuaFeatureLayerQueryRequest & {
  pageSize?: number;
  maxPages?: number;
};

/** @internal Bounded `queryFeaturesAll` request used by contract `queryAll` to cap fetches to `pagination.limit`. */
export type HonuaFeatureLayerQueryAllBudgetRequest = HonuaFeatureLayerQueryAllRequest & {
  maxRecords?: number;
};

export type HonuaFeatureLayerQueryCountRequest = Pick<QueryFeaturesRequest, "where" | "method"> & {
  extraParams?: Record<string, string | number | boolean>;
};
export type HonuaFeatureLayerQueryObjectIdsRequest = HonuaFeatureLayerQueryRequest;
export type HonuaFeatureLayerQueryExtentRequest = HonuaFeatureLayerQueryCountRequest;
export type HonuaFeatureLayerSpatialAggregationRequest = Omit<SpatialAggregationRequest, "sourceId"> & {
  sourceId?: string;
  kRingDistance?: number;
  method?: QueryMethod;
  responseFormat?: "json" | "pjson";
};
export type HonuaFeatureLayerQueryRelatedRecordsRequest = Omit<QueryRelatedRecordsRequest, "serviceId" | "layerId">;
export type HonuaFeatureLayerApplyEditsRequest = Omit<ApplyEditsRequest, "serviceId" | "layerId">;
export interface HonuaFeatureLayerQueryExtentResponse {
  extent: HonuaExtent | null;
  count?: number;
}
export interface HonuaFeatureLayerQueryAttachmentsRequest {
  objectIds?: readonly (number | string)[] | string;
  where?: string;
  method?: QueryMethod;
  responseFormat?: "json" | "pjson";
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}
export interface HonuaFeatureLayerListAttachmentsRequest {
  objectId: number | string;
  responseFormat?: "json" | "pjson";
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}
export interface HonuaFeatureLayerDeleteAttachmentsRequest {
  objectId: number | string;
  attachmentIds: readonly (number | string)[] | string;
  responseFormat?: "json" | "pjson";
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}
export type HonuaFeatureLayerAttachmentData = Blob | File | string;
export interface HonuaFeatureLayerAddAttachmentRequest {
  objectId: number | string;
  attachment: HonuaFeatureLayerAttachmentData;
  name?: string;
  contentType?: string;
  responseFormat?: "json" | "pjson";
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}
export interface HonuaFeatureLayerUpdateAttachmentRequest extends HonuaFeatureLayerAddAttachmentRequest {
  attachmentId: number | string;
}
export type HonuaFeatureLayerRequest = Omit<HonuaRawRequest, "path"> & {
  path: string;
};

export type HonuaMapServiceExportMapRequest = Omit<ExportMapRequest, "serviceId">;
export type HonuaMapServiceLegendRequest = Omit<MapLegendRequest, "serviceId">;
export type HonuaMapServiceIdentifyRequest = Omit<MapIdentifyRequest, "serviceId">;
export type HonuaMapServiceFindRequest = Omit<MapFindRequest, "serviceId">;
export type HonuaMapServiceRequest = Omit<HonuaRawRequest, "path"> & {
  path: string;
};
export type HonuaMapServiceQueryLayerRequest = Omit<MapLayerQueryRequest, "serviceId">;
export type HonuaMapServiceQueryLayerAllRequest = HonuaMapServiceQueryLayerRequest & {
  pageSize?: number;
  maxPages?: number;
};
export type HonuaMapServiceQueryLayerRelatedRecordsRequest = Omit<MapRelatedRecordsRequest, "serviceId">;
export type HonuaMapServiceQueryLayerCountRequest = Pick<MapLayerQueryRequest, "layerId" | "where" | "method"> & {
  extraParams?: Record<string, string | number | boolean>;
};
export type HonuaMapServiceQueryLayerObjectIdsRequest = Pick<MapLayerQueryRequest, "layerId" | "where" | "method"> & {
  extraParams?: Record<string, string | number | boolean>;
};
export type HonuaMapServiceQueryLayerExtentRequest = HonuaMapServiceQueryLayerCountRequest;
export interface HonuaMapServiceQueryLayerExtentResponse {
  extent: HonuaExtent | null;
  count?: number;
}

export type HonuaMapLayerQueryRequest = Omit<MapLayerQueryRequest, "serviceId" | "layerId">;
export type HonuaMapLayerQueryAllRequest = HonuaMapLayerQueryRequest & {
  pageSize?: number;
  maxPages?: number;
};

/** @internal Bounded `queryFeaturesAll` request used by contract `queryAll` to cap fetches to `pagination.limit`. */
export type HonuaMapLayerQueryAllBudgetRequest = HonuaMapLayerQueryAllRequest & {
  maxRecords?: number;
};

export type HonuaMapLayerQueryRelatedRecordsRequest = Omit<MapRelatedRecordsRequest, "serviceId" | "layerId">;
export type HonuaMapLayerQueryCountRequest = Pick<MapLayerQueryRequest, "where" | "method"> & {
  extraParams?: Record<string, string | number | boolean>;
};
export type HonuaMapLayerQueryObjectIdsRequest = HonuaMapLayerQueryRequest;
export type HonuaMapLayerQueryExtentRequest = HonuaMapLayerQueryCountRequest;
export interface HonuaMapLayerQueryExtentResponse {
  extent: HonuaExtent | null;
  count?: number;
}
export type HonuaMapLayerRequest = Omit<HonuaRawRequest, "path"> & {
  path: string;
};

export type HonuaOgcMetadataRequest = OgcMetadataRequest;
export type HonuaOgcCollectionRequest = OgcCollectionRequest;
export type HonuaOgcH3Request = OgcH3Request;
export type HonuaOgcCollectionH3Request = Omit<OgcH3Request, "collectionId">;
export type HonuaOgcItemsRequest = OgcItemsRequest;
export type HonuaOgcItemRequest = OgcItemRequest;
export type HonuaOgcCreateItemRequest = OgcCreateItemRequest;
export type HonuaOgcReplaceItemRequest = OgcReplaceItemRequest;
export type HonuaOgcPatchItemRequest = OgcPatchItemRequest;
export type HonuaOgcDeleteItemRequest = OgcDeleteItemRequest;
export type HonuaOgcCollectionItemsRequest = Omit<OgcItemsRequest, "collectionId">;
export type HonuaOgcItemsAllRequest = HonuaOgcItemsRequest & {
  pageSize?: number;
  maxPages?: number;
};
export type HonuaOgcCollectionItemsAllRequest = HonuaOgcCollectionItemsRequest & {
  pageSize?: number;
  maxPages?: number;
};
export type HonuaOgcCollectionItemRequest = Omit<OgcItemRequest, "collectionId">;
export type HonuaOgcCollectionCreateItemRequest = Omit<OgcCreateItemRequest, "collectionId">;
export type HonuaOgcCollectionReplaceItemRequest = Omit<OgcReplaceItemRequest, "collectionId">;
export type HonuaOgcCollectionPatchItemRequest = Omit<OgcPatchItemRequest, "collectionId">;
export type HonuaOgcCollectionDeleteItemRequest = Omit<OgcDeleteItemRequest, "collectionId">;

export interface HonuaFeatureLayerOptions<TClient extends HonuaProtocolTransportTarget = HonuaClient> {
  client: TClient;
  serviceId: string;
  layerId: number;
}

export interface HonuaMapServiceOptions<TClient extends HonuaProtocolTransportTarget = HonuaClient> {
  client: TClient;
  serviceId: string;
}

export interface HonuaMapLayerOptions<TClient extends HonuaProtocolTransportTarget = HonuaClient> {
  client: TClient;
  serviceId: string;
  layerId: number;
}

export interface HonuaOgcFeaturesOptions {
  client: HonuaProtocolTransportTarget;
  /**
   * Endpoint-layout discovery mode. `honua-facade` (default) uses the fixed
   * `/ogc/features/...` fast path; `ogc-api` / `auto` discover the layout
   * from the server landing page so the surface works against raw pygeoapi
   * / ldproxy / GeoServer OGC API endpoints.
   */
  layout?: OgcApiLayoutMode;
}

export interface HonuaOgcFeatureCollectionOptions {
  client: HonuaProtocolTransportTarget;
  collectionId: string | number;
  layout?: OgcApiLayoutMode;
}

export interface HonuaImageServiceOptions {
  client: HonuaProtocolTransportTarget;
  serviceId: string;
}

export type HonuaImageServiceQueryRequest = HonuaFeatureLayerQueryRequest;

/** Optional ImageServer raster export. Mirrors Esri `exportImage` parameters. */
export interface HonuaImageServiceExportRequest {
  bbox?: string | [number, number, number, number];
  size?: string | [number, number];
  format?: string;
  pixelType?: string;
  noData?: number | string;
  interpolation?: string;
  compressionQuality?: number;
  bandIds?: readonly number[] | string;
  mosaicRule?: Record<string, unknown> | string;
  renderingRule?: Record<string, unknown> | string;
  imageSr?: string | number;
  bboxSr?: string | number;
  responseFormat?: "json" | "pjson";
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}

export interface HonuaImageServiceIdentifyRequest {
  geometry: string | Record<string, unknown>;
  geometryType?: string;
  sr?: string | number;
  mosaicRule?: Record<string, unknown> | string;
  renderingRule?: Record<string, unknown> | string;
  pixelSize?: string | [number, number];
  responseFormat?: "json" | "pjson";
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}

export interface HonuaGeometryServiceOptions {
  client: HonuaProtocolTransportTarget;
}

export interface HonuaGeometryProjectRequest {
  geometries: { geometryType: string; geometries: ReadonlyArray<Record<string, unknown>> } | string;
  inSr: string | number | Record<string, unknown>;
  outSr: string | number | Record<string, unknown>;
  responseFormat?: "json" | "pjson";
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}

export interface HonuaGeometryBufferRequest {
  geometries: { geometryType: string; geometries: ReadonlyArray<Record<string, unknown>> } | string;
  distances: readonly number[] | string;
  unit?: string | number;
  inSr?: string | number | Record<string, unknown>;
  outSr?: string | number | Record<string, unknown>;
  bufferSr?: string | number | Record<string, unknown>;
  unionResults?: boolean;
  geodesic?: boolean;
  responseFormat?: "json" | "pjson";
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}

export interface HonuaGeometrySimplifyRequest {
  geometries: { geometryType: string; geometries: ReadonlyArray<Record<string, unknown>> } | string;
  sr?: string | number | Record<string, unknown>;
  responseFormat?: "json" | "pjson";
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}

export interface HonuaGeometryBinaryOperationRequest {
  geometries: { geometryType: string; geometries: ReadonlyArray<Record<string, unknown>> } | string;
  geometry: Record<string, unknown> | string;
  sr: string | number | Record<string, unknown>;
  responseFormat?: "json" | "pjson";
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}

export type HonuaGeometryIntersectRequest = HonuaGeometryBinaryOperationRequest;
export type HonuaGeometryClipRequest = HonuaGeometryBinaryOperationRequest;
export type HonuaGeometryDifferenceRequest = HonuaGeometryBinaryOperationRequest;

export interface HonuaGeometryUnionRequest {
  geometries: { geometryType: string; geometries: ReadonlyArray<Record<string, unknown>> } | string;
  sr: string | number | Record<string, unknown>;
  responseFormat?: "json" | "pjson";
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}

export interface HonuaGeometryOperationResponse {
  geometries?: ReadonlyArray<Record<string, unknown>>;
}

export interface HonuaGeoprocessingServiceOptions {
  client: HonuaProtocolTransportTarget;
  serviceId: string;
  taskName?: string;
}

export interface HonuaGeoprocessingSubmitRequest {
  parameters: Record<string, unknown>;
  responseFormat?: "json" | "pjson";
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}

export interface HonuaGeoprocessingJobRunRequestOptions {
  /** Result parameter ids to fetch when the job succeeds. */
  resultNames?: readonly string[];
  /** Default `pollIntervalMs` for `IJobRun.results()`. */
  pollIntervalMs?: number;
}

export interface HonuaGeoprocessingJob {
  jobId: string;
  jobStatus: string;
  results?: Record<string, unknown>;
  messages?: ReadonlyArray<{ type: string; description: string }>;
}

export interface HonuaGeoprocessingJobRunOptions extends HonuaGeoprocessingJobRunRequestOptions {
  client: HonuaProtocolTransportTarget;
  serviceId: string;
  taskName?: string;
  jobId: string;
  initialJob?: HonuaGeoprocessingJob;
  pollFn?: (jobId: string, signal?: AbortSignal) => Promise<HonuaGeoprocessingJob>;
  resultFn?: (jobId: string, resultName: string, signal?: AbortSignal) => Promise<Record<string, unknown>>;
  cancelFn?: (jobId: string, signal?: AbortSignal) => Promise<HonuaGeoprocessingJob>;
}
