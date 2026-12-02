/**
 * Backward-compatible barrel for Honua core protocol surface classes.
 *
 * Implementations live in focused submodules under `./surfaces/`:
 * - `./surfaces/feature-layer.js` (`HonuaFeatureLayer`)
 * - `./surfaces/map-service.js` (`HonuaService`, `HonuaMapService`, `HonuaMapLayer`)
 * - `./surfaces/ogc-features.js` (`HonuaOgcFeatures`, `HonuaOgcFeatureCollection`)
 * - `./surfaces/image-service.js` (`HonuaImageService`)
 * - `./surfaces/geometry-service.js` (`HonuaGeometryService`)
 * - `./surfaces/geoprocessing-service.js` (`HonuaGeoprocessingService`, `HonuaGeoprocessingJobRun`)
 * - `./surfaces/types.js` (request/response/options types)
 *
 * @module
 */

export { HonuaFeatureLayer } from "./surfaces/feature-layer.js";
export { HonuaMapLayer, HonuaMapService, HonuaService, createHonuaService } from "./surfaces/map-service.js";
export { HonuaOgcFeatureCollection, HonuaOgcFeatures, createHonuaOgcFeatures } from "./surfaces/ogc-features.js";
export { HonuaImageService } from "./surfaces/image-service.js";
export { HonuaGeometryService } from "./surfaces/geometry-service.js";
export { HonuaGeoprocessingJobRun, HonuaGeoprocessingService } from "./surfaces/geoprocessing-service.js";
export type {
  HonuaFeatureLayerAddAttachmentRequest,
  HonuaFeatureLayerApplyEditsRequest,
  HonuaFeatureLayerAttachmentData,
  HonuaFeatureLayerDeleteAttachmentsRequest,
  HonuaFeatureLayerListAttachmentsRequest,
  HonuaFeatureLayerOptions,
  HonuaFeatureLayerQueryAllBudgetRequest,
  HonuaFeatureLayerQueryAllRequest,
  HonuaFeatureLayerQueryAttachmentsRequest,
  HonuaFeatureLayerQueryCountRequest,
  HonuaFeatureLayerQueryExtentRequest,
  HonuaFeatureLayerQueryExtentResponse,
  HonuaFeatureLayerQueryObjectIdsRequest,
  HonuaFeatureLayerQueryRelatedRecordsRequest,
  HonuaFeatureLayerQueryRequest,
  HonuaFeatureLayerRequest,
  HonuaFeatureLayerSpatialAggregationRequest,
  HonuaFeatureLayerUpdateAttachmentRequest,
  HonuaGeometryBinaryOperationRequest,
  HonuaGeometryBufferRequest,
  HonuaGeometryClipRequest,
  HonuaGeometryDifferenceRequest,
  HonuaGeometryIntersectRequest,
  HonuaGeometryOperationResponse,
  HonuaGeometryProjectRequest,
  HonuaGeometryServiceOptions,
  HonuaGeometrySimplifyRequest,
  HonuaGeometryUnionRequest,
  HonuaGeoprocessingJob,
  HonuaGeoprocessingJobRunOptions,
  HonuaGeoprocessingJobRunRequestOptions,
  HonuaGeoprocessingServiceOptions,
  HonuaGeoprocessingSubmitRequest,
  HonuaImageServiceExportRequest,
  HonuaImageServiceIdentifyRequest,
  HonuaImageServiceOptions,
  HonuaImageServiceQueryRequest,
  HonuaMapLayerOptions,
  HonuaMapLayerQueryAllBudgetRequest,
  HonuaMapLayerQueryAllRequest,
  HonuaMapLayerQueryCountRequest,
  HonuaMapLayerQueryExtentRequest,
  HonuaMapLayerQueryExtentResponse,
  HonuaMapLayerQueryObjectIdsRequest,
  HonuaMapLayerQueryRelatedRecordsRequest,
  HonuaMapLayerQueryRequest,
  HonuaMapLayerRequest,
  HonuaMapServiceExportMapRequest,
  HonuaMapServiceFindRequest,
  HonuaMapServiceIdentifyRequest,
  HonuaMapServiceLegendRequest,
  HonuaMapServiceOptions,
  HonuaMapServiceQueryLayerAllRequest,
  HonuaMapServiceQueryLayerCountRequest,
  HonuaMapServiceQueryLayerExtentRequest,
  HonuaMapServiceQueryLayerExtentResponse,
  HonuaMapServiceQueryLayerObjectIdsRequest,
  HonuaMapServiceQueryLayerRelatedRecordsRequest,
  HonuaMapServiceQueryLayerRequest,
  HonuaMapServiceRequest,
  HonuaOgcCollectionCreateItemRequest,
  HonuaOgcCollectionDeleteItemRequest,
  HonuaOgcCollectionH3Request,
  HonuaOgcCollectionItemRequest,
  HonuaOgcCollectionItemsAllRequest,
  HonuaOgcCollectionItemsRequest,
  HonuaOgcCollectionPatchItemRequest,
  HonuaOgcCollectionReplaceItemRequest,
  HonuaOgcCollectionRequest,
  HonuaOgcCreateItemRequest,
  HonuaOgcDeleteItemRequest,
  HonuaOgcFeatureCollectionOptions,
  HonuaOgcFeaturesOptions,
  HonuaOgcH3Request,
  HonuaOgcItemRequest,
  HonuaOgcItemsAllRequest,
  HonuaOgcItemsRequest,
  HonuaOgcMetadataRequest,
  HonuaOgcPatchItemRequest,
  HonuaOgcReplaceItemRequest,
  HonuaServiceOptions,
  HonuaServiceRequest,
} from "./surfaces/types.js";
