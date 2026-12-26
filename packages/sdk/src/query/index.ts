/**
 * Read every page of a query and load the rows for a view.
 * @packageDocumentation
 */

export type {
  FilterExpr,
  GeoParquetMetadata,
  HonuaQuery,
  HonuaSource,
  LoadMode,
  LoadedRows,
  QueryFeature,
  SourceCapabilities,
  SourceField,
  SourceMetadata,
  SourceProtocol,
} from "../types.js";
export {
  type AttachmentDownload,
  type AttachmentInfo,
  type AttachmentOperationResult,
  type AttachmentRequestOptions,
  type AttachmentUpload,
  addAttachment,
  deleteAttachments,
  downloadAttachment,
  listAttachments,
} from "./attachments.js";
export {
  type DiscoverLayersOptions,
  type DiscoverServicesOptions,
  type DiscoveredLayer,
  type DiscoveredService,
  discoverLayers,
  discoverServices,
} from "./discovery.js";
export { type CollectedFeatures, eachFeature, queryAll } from "./collect.js";
export { requireDrawable } from "./drawable.js";
export {
  circleWithinDistance,
  dateAfter,
  dateBefore,
  dateDuring,
  intersectsBBoxQuery,
  withinDistanceQuery,
} from "./filter-helpers.js";
export { type RowFieldSchema, type RowTypeOptions, generateRowTypes } from "./row-types.js";
export { type SampleOptions, sampleFields } from "./sample-fields.js";
export {
  type LoadOptions,
  type LoadedFeatures,
  type RowScope,
  RowLoader,
  VISIBLE_AREA_ROW_LIMIT,
  WHOLE_LAYER_ROW_LIMIT,
  loadFeatures,
  lonLatExtent,
} from "./row-loader.js";
