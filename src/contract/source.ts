/**
 * Built-in `Source` adapters that wrap the runtime classes in
 * `src/core/surfaces.ts` (`HonuaFeatureLayer`, `HonuaMapLayer`,
 * `HonuaOgcFeatureCollection`) and the OGC / STAC / WFS / WMS / OData
 * adapters in `src/core/`. Consumers register adapters for any other
 * protocol (MapLibre-native sources, etc.) via
 * `CreateDatasetOptions.resolveSource`.
 *
 * Per-protocol implementations live under `./sources/`; this file is the
 * compatibility barrel that preserves every public export and the
 * `AdapterTypeMap` module augmentation for `./types.js`.
 *
 * @module
 */

import type { HonuaOdataEntitySet } from "../core/odata.js";
import type { HonuaOgcCollectionMap, HonuaOgcMaps } from "../core/ogc-maps.js";
import type { HonuaOgcProcesses } from "../core/ogc-processes.js";
import type { HonuaOgcRecordCollection } from "../core/ogc-records.js";
import type { HonuaOgcTiles, HonuaOgcTileset } from "../core/ogc-tiles.js";
import type { HonuaStacSearch } from "../core/stac.js";
import type {
  HonuaFeatureLayer,
  HonuaGeometryService,
  HonuaGeoprocessingService,
  HonuaImageService,
  HonuaMapLayer,
  HonuaMapService,
  HonuaOgcFeatureCollection,
} from "../core/surfaces.js";
import type { HonuaWfsFeatureType } from "../core/wfs.js";
import type { HonuaWms, HonuaWmsLayer } from "../core/wms.js";
import type { HonuaWmts, HonuaWmtsLayer, HonuaWmtsTileset } from "../core/wmts.js";
import type { HonuaPmtilesArchive } from "./pmtiles.js";
import type { GrpcLayerHandle } from "./sources/geoservices-feature.js";
import type { OgcFeaturesAggregateAdapter } from "./widget-source-figures.js";

export { createDataset, createDatasetWithAdapterSeeds } from "./sources/dataset.js";
export { type GrpcLayerHandle, geoServicesFeatureSource } from "./sources/geoservices-feature.js";
export {
  geoServicesGPServiceSource,
  geoServicesGeometryServiceSource,
  geoServicesImageSource,
  geoServicesMapServiceSource,
} from "./sources/geoservices-map.js";
export {
  type OdataSourceOptions,
  type OdataWriteEncoding,
  odataSource,
} from "./sources/odata.js";
export { ogcFeaturesSource } from "./sources/ogc-features.js";
export { ogcMapsSource, ogcRecordsSource, ogcTilesSource, pmtilesSource } from "./sources/ogc-records.js";
export { ALL_CAPABILITIES, FIRST_PARTY_PROTOCOLS } from "./sources/shared.js";
export { stacSearchSource } from "./sources/stac.js";
export { wfsSource } from "./sources/wfs.js";
export { wmsSource, wmtsSource } from "./sources/wms.js";

/**
 * Declare the shipped adapter → runtime-class bindings so
 * `Source.adapter("geoservices-feature-service")` et al. narrow to the
 * right class instead of collapsing to `unknown`. Downstream adapter
 * tickets that ship outside this module add their own augmentations in
 * their own modules.
 */
declare module "./types.js" {
  interface AdapterTypeMap {
    grpc: GrpcLayerHandle;
    "geoservices-feature-service": HonuaFeatureLayer;
    "geoservices-map-service": HonuaMapService;
    "geoservices-map-layer": HonuaMapLayer;
    "geoservices-image-service": HonuaImageService;
    "geoservices-geometry-service": HonuaGeometryService;
    "geoservices-gp-service": HonuaGeoprocessingService;
    "ogc-features": HonuaOgcFeatureCollection;
    "ogc-features-aggregate": OgcFeaturesAggregateAdapter;
    "ogc-tiles": HonuaOgcTileset | HonuaOgcTiles;
    "ogc-maps": HonuaOgcMaps | HonuaOgcCollectionMap;
    "ogc-records": HonuaOgcRecordCollection;
    "ogc-processes": HonuaOgcProcesses;
    stac: HonuaStacSearch;
    wfs: HonuaWfsFeatureType;
    wms: HonuaWms;
    "wms-layer": HonuaWmsLayer;
    wmts: HonuaWmts;
    "wmts-layer": HonuaWmtsLayer;
    "wmts-tileset": HonuaWmtsTileset;
    odata: HonuaOdataEntitySet;
    pmtiles: HonuaPmtilesArchive;
  }
}
