/**
 * Tree-shakeable functional protocol modules for `@honua/sdk-js`.
 *
 * Each helper constructs only its target protocol surface over a narrow
 * {@link HonuaProtocolTransport} (or carrier such as `HonuaClient`) without
 * pulling unrelated protocol families or the monolithic client facade into the
 * bundle.
 *
 * @module
 */

import {
  applyEdits,
  exportMap,
  findMap,
  getFeatureServiceMetadata,
  getLayerMetadata,
  getMapLayerMetadata,
  getMapLegend,
  getMapServiceMetadata,
  identifyMap,
  queryFeaturesRest,
  queryMapLayer,
  queryMapRelatedRecords,
  queryRelatedRecords,
} from "./geoservices.js";
import { HonuaOdataEntitySet } from "./odata.js";
import { aggregateOgcItems } from "./ogc-aggregate.js";
import { resolveOgcEndpointLayout } from "./ogc-endpoint-layout.js";
import {
  createOgcItem,
  deleteOgcItem,
  getOgcCollection,
  getOgcFeaturesConformance,
  getOgcFeaturesLanding,
  getOgcItem,
  getOgcQueryables,
  listOgcCollections,
  listOgcItems,
  patchOgcItem,
  queryOgcH3,
  replaceOgcItem,
} from "./ogc-features.js";
import { HonuaOgcMaps } from "./ogc-maps.js";
import { HonuaOgcProcesses, type HonuaOgcProcessesOptions } from "./ogc-processes.js";
import { type HonuaProtocolTransportTarget, resolveProtocolTransport } from "./protocol-transport.js";
import { HonuaStacSearch } from "./stac.js";
import { HonuaFeatureLayer } from "./surfaces/feature-layer.js";
import { HonuaGeometryService } from "./surfaces/geometry-service.js";
import { HonuaGeoprocessingService } from "./surfaces/geoprocessing-service.js";
import type { HonuaGeoServicesClient } from "./surfaces/geoservices-client.js";
import { sendSurfaceRawRequest } from "./surfaces/helpers.js";
import { HonuaImageService } from "./surfaces/image-service.js";
import { HonuaMapService, HonuaService } from "./surfaces/map-service.js";
import { HonuaOgcFeatures, type HonuaOgcFeaturesClient } from "./surfaces/ogc-features.js";
import type { HonuaOgcFeaturesOptions } from "./surfaces/types.js";
import { HonuaWfs } from "./wfs.js";
import {
  HonuaWms,
  type HonuaWmsClient,
  getWmsCapabilities,
  getWmsFeatureInfo,
  getWmsLegend,
  getWmsMap,
} from "./wms.js";
import { HonuaWmts, type HonuaWmtsClient, fetchWmtsTile, getWmtsCapabilities, getWmtsFeatureInfo } from "./wmts.js";

function adaptWmsTarget(target: HonuaProtocolTransportTarget): HonuaProtocolTransportTarget {
  if (
    "getWmsCapabilities" in target &&
    typeof (target as { getWmsCapabilities?: unknown }).getWmsCapabilities === "function"
  ) {
    return target;
  }
  const transport = resolveProtocolTransport(target);
  const adapted: HonuaWmsClient = {
    protocolTransport: transport,
    getWmsCapabilities: (req) => getWmsCapabilities(transport, req),
    getWmsMap: (req) => getWmsMap(transport, req),
    getWmsFeatureInfo: (req) => getWmsFeatureInfo(transport, req),
    getWmsLegend: (req) => getWmsLegend(transport, req),
  };
  return adapted;
}

function adaptWmtsTarget(target: HonuaProtocolTransportTarget): HonuaProtocolTransportTarget {
  if (
    "getWmtsCapabilities" in target &&
    typeof (target as { getWmtsCapabilities?: unknown }).getWmtsCapabilities === "function"
  ) {
    return target;
  }
  const transport = resolveProtocolTransport(target);
  const adapted: HonuaWmtsClient = {
    protocolTransport: transport,
    getWmtsCapabilities: (req) => getWmtsCapabilities(transport, req),
    fetchWmtsTile: (req) => fetchWmtsTile(transport, req),
    getWmtsFeatureInfo: (req) => getWmtsFeatureInfo(transport, req),
  };
  return adapted;
}

function adaptGeoServicesTarget<TClient extends HonuaProtocolTransportTarget>(target: TClient): TClient {
  if ("queryFeatures" in target && typeof (target as { queryFeatures?: unknown }).queryFeatures === "function") {
    return target;
  }
  const transport = resolveProtocolTransport(target);
  const adapted: HonuaGeoServicesClient = {
    protocolTransport: transport,
    getFeatureServiceMetadata: (serviceId, opts) => getFeatureServiceMetadata(transport, serviceId, opts),
    getMapServiceMetadata: (serviceId, opts) => getMapServiceMetadata(transport, serviceId, opts),
    getLayerMetadata: (serviceId, layerId, opts) => getLayerMetadata(transport, serviceId, layerId, opts),
    getMapLayerMetadata: (serviceId, layerId, opts) => getMapLayerMetadata(transport, serviceId, layerId, opts),
    queryFeatures: (req) => queryFeaturesRest(transport, req, false),
    queryRelatedRecords: (req) => queryRelatedRecords(transport, req),
    applyEdits: (req) => applyEdits(transport, req),
    exportMap: (req) => exportMap(transport, req),
    getMapLegend: (req) => getMapLegend(transport, req),
    identifyMap: (req) => identifyMap(transport, req),
    findMap: (req) => findMap(transport, req),
    queryMapLayer: (req) => queryMapLayer(transport, req),
    queryMapRelatedRecords: (req) => queryMapRelatedRecords(transport, req),
    request: (req) => sendSurfaceRawRequest(transport, req),
  };
  return adapted as unknown as TClient;
}

function adaptOgcFeaturesTarget(target: HonuaProtocolTransportTarget): HonuaProtocolTransportTarget {
  if ("listOgcItems" in target && typeof (target as { listOgcItems?: unknown }).listOgcItems === "function") {
    return target;
  }
  const transport = resolveProtocolTransport(target);
  const adapted: HonuaOgcFeaturesClient = {
    protocolTransport: transport,
    resolveOgcFeaturesLayout: (mode) => resolveOgcEndpointLayout(transport, mode),
    getOgcFeaturesLanding: (req) => getOgcFeaturesLanding(transport, req),
    getOgcFeaturesConformance: (req) => getOgcFeaturesConformance(transport, req),
    listOgcCollections: (req) => listOgcCollections(transport, req),
    getOgcCollection: (req) => getOgcCollection(transport, req),
    getOgcQueryables: (req) => getOgcQueryables(transport, req),
    queryOgcH3: (req) => queryOgcH3(transport, req),
    listOgcItems: (req) => listOgcItems(transport, req),
    aggregateOgcItems: (req) => aggregateOgcItems(transport, req),
    getOgcItem: (req) => getOgcItem(transport, req),
    createOgcItem: (req) => createOgcItem(transport, req),
    replaceOgcItem: (req) => replaceOgcItem(transport, req),
    patchOgcItem: (req) => patchOgcItem(transport, req),
    deleteOgcItem: (req) => deleteOgcItem(transport, req),
  };
  return adapted;
}

/** GeoServices functional protocol facade bound to a {@link HonuaProtocolTransportTarget}. */
export interface GeoServicesProtocolModule<
  TClient extends HonuaProtocolTransportTarget = HonuaProtocolTransportTarget,
> {
  service(serviceId: string): HonuaService<TClient>;
  featureLayer<T = Record<string, unknown>>(serviceId: string, layerId: number): HonuaFeatureLayer<T, TClient>;
  mapService(serviceId: string): HonuaMapService<TClient>;
  imageService(serviceId: string): HonuaImageService;
  geometryService(): HonuaGeometryService;
  gpService(serviceId: string): HonuaGeoprocessingService;
}

/** Create a tree-shakeable GeoServices functional protocol handle. */
export function geoServices<TClient extends HonuaProtocolTransportTarget = HonuaProtocolTransportTarget>(
  client: TClient,
): GeoServicesProtocolModule<TClient> {
  const bound = adaptGeoServicesTarget(client);
  return {
    service: (serviceId) => new HonuaService<TClient>({ client: bound, serviceId }),
    featureLayer: <T = Record<string, unknown>>(serviceId: string, layerId: number) =>
      new HonuaFeatureLayer<T, TClient>({ client: bound, serviceId, layerId }),
    mapService: (serviceId) => new HonuaMapService<TClient>({ client: bound, serviceId }),
    imageService: (serviceId) => new HonuaImageService({ client, serviceId }),
    geometryService: () => new HonuaGeometryService({ client }),
    gpService: (serviceId) => new HonuaGeoprocessingService({ client, serviceId }),
  };
}

/** Create a tree-shakeable OGC API Features handle over a {@link HonuaProtocolTransportTarget}. */
export function ogcFeatures(
  client: HonuaProtocolTransportTarget,
  options?: Omit<HonuaOgcFeaturesOptions, "client">,
): HonuaOgcFeatures {
  return new HonuaOgcFeatures({
    client: adaptOgcFeaturesTarget(client),
    ...(options ? { layout: options.layout } : {}),
  });
}

/** Create a tree-shakeable OGC API Processes handle over a {@link HonuaProtocolTransportTarget}. */
export function ogcProcesses(
  client: HonuaProtocolTransportTarget,
  options?: Omit<HonuaOgcProcessesOptions, "client">,
): HonuaOgcProcesses {
  return new HonuaOgcProcesses({ client, ...(options ?? {}) });
}

/** Create a tree-shakeable OGC API Maps handle over a {@link HonuaProtocolTransportTarget}. */
export function ogcMaps(client: HonuaProtocolTransportTarget): HonuaOgcMaps {
  return new HonuaOgcMaps({ client });
}

/** Create a tree-shakeable STAC API Search handle over a {@link HonuaProtocolTransportTarget}. */
export function stac(client: HonuaProtocolTransportTarget): HonuaStacSearch {
  return new HonuaStacSearch({ client });
}

/** Create a tree-shakeable WMS handle over a {@link HonuaProtocolTransportTarget}. */
export function wms(client: HonuaProtocolTransportTarget, serviceId: string): HonuaWms {
  return new HonuaWms({ client: adaptWmsTarget(client), serviceId });
}

/** Create a tree-shakeable WMTS handle over a {@link HonuaProtocolTransportTarget}. */
export function wmts(client: HonuaProtocolTransportTarget, serviceId: string): HonuaWmts {
  return new HonuaWmts({ client: adaptWmtsTarget(client), serviceId });
}

/** Create a tree-shakeable WFS handle over a {@link HonuaProtocolTransportTarget}. */
export function wfs(
  client: HonuaProtocolTransportTarget,
  endpointUrl = "/wfs",
  options: { readonly version?: string } = {},
): HonuaWfs {
  return new HonuaWfs({ client, endpointUrl, ...(options.version ? { version: options.version } : {}) });
}

/** Create a tree-shakeable OData v4 entity-set handle over a {@link HonuaProtocolTransportTarget}. */
export function odata(
  client: HonuaProtocolTransportTarget,
  entitySet: string,
  options: { readonly basePath?: string } = {},
): HonuaOdataEntitySet {
  return new HonuaOdataEntitySet({ client, entitySet, ...(options.basePath ? { basePath: options.basePath } : {}) });
}
