/**
 * Static STAC catalogs, Exports, layer bundles, FlatGeobuf and COPC headers.
 * @packageDocumentation
 */

export { classifyCloudNativeAsset, openLayerBundle, resolveLayerBundle } from "./bundle.js";
export { openHonuaExport, openStaticCatalog } from "./catalog.js";
export { inspectCopcHeader } from "./copc.js";
export { openFlatGeobufSource } from "./flatgeobuf.js";
export type {
  ClassifiedCloudNativeAsset,
  CloudNativeAssetKind,
  CloudNativeLayerBundle,
  CopcHeaderInfo,
  CopcVlrInfo,
  FlatGeobufDriverLike,
  FlatGeobufOptions,
  LayerBundleMode,
  OpenHonuaExportOptions,
  OpenLayerBundleOptions,
  RawStacAsset,
  ResolvedLayerBundle,
  StacNodeSummary,
  StaticCatalogHandle,
  StaticCatalogOptions,
} from "./types.js";
