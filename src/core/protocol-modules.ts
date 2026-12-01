/**
 * Tree-shakeable functional protocol modules for `@honua/sdk-js`.
 *
 * Each helper constructs only its target protocol surface over a
 * {@link HonuaClient} without requiring callers to pull unrelated protocol
 * families through a single monolithic facade.
 *
 * @module
 */

import type { HonuaClient } from "./client.js";
import { HonuaOdataEntitySet } from "./odata.js";
import { HonuaOgcMaps } from "./ogc-maps.js";
import { HonuaOgcProcesses, type HonuaOgcProcessesOptions } from "./ogc-processes.js";
import { HonuaStacSearch } from "./stac.js";
import {
  HonuaFeatureLayer,
  HonuaGeometryService,
  HonuaGeoprocessingService,
  HonuaImageService,
  HonuaMapService,
  HonuaOgcFeatures,
  type HonuaOgcFeaturesOptions,
  HonuaService,
} from "./surfaces.js";
import { HonuaWfs } from "./wfs.js";
import { HonuaWms } from "./wms.js";
import { HonuaWmts } from "./wmts.js";

/** GeoServices functional protocol facade bound to a {@link HonuaClient}. */
export interface GeoServicesProtocolModule {
  service(serviceId: string): HonuaService;
  featureLayer<T = Record<string, unknown>>(serviceId: string, layerId: number): HonuaFeatureLayer<T>;
  mapService(serviceId: string): HonuaMapService;
  imageService(serviceId: string): HonuaImageService;
  geometryService(): HonuaGeometryService;
  gpService(serviceId: string): HonuaGeoprocessingService;
}

/** Create a tree-shakeable GeoServices functional protocol handle. */
export function geoServices(client: HonuaClient): GeoServicesProtocolModule {
  return {
    service: (serviceId) => new HonuaService({ client, serviceId }),
    featureLayer: <T = Record<string, unknown>>(serviceId: string, layerId: number) =>
      new HonuaFeatureLayer<T>({ client, serviceId, layerId }),
    mapService: (serviceId) => new HonuaMapService({ client, serviceId }),
    imageService: (serviceId) => new HonuaImageService({ client, serviceId }),
    geometryService: () => new HonuaGeometryService({ client }),
    gpService: (serviceId) => new HonuaGeoprocessingService({ client, serviceId }),
  };
}

/** Create a tree-shakeable OGC API Features handle over a {@link HonuaClient}. */
export function ogcFeatures(client: HonuaClient, options?: Omit<HonuaOgcFeaturesOptions, "client">): HonuaOgcFeatures {
  return new HonuaOgcFeatures({ client, ...(options ? { layout: options.layout } : {}) });
}

/** Create a tree-shakeable OGC API Processes handle over a {@link HonuaClient}. */
export function ogcProcesses(
  client: HonuaClient,
  options?: Omit<HonuaOgcProcessesOptions, "client">,
): HonuaOgcProcesses {
  return new HonuaOgcProcesses({ client, ...(options ?? {}) });
}

/** Create a tree-shakeable OGC API Maps handle over a {@link HonuaClient}. */
export function ogcMaps(client: HonuaClient): HonuaOgcMaps {
  return new HonuaOgcMaps({ client });
}

/** Create a tree-shakeable STAC API Search handle over a {@link HonuaClient}. */
export function stac(client: HonuaClient): HonuaStacSearch {
  return new HonuaStacSearch({ client });
}

/** Create a tree-shakeable WMS handle over a {@link HonuaClient}. */
export function wms(client: HonuaClient, serviceId: string): HonuaWms {
  return new HonuaWms({ client, serviceId });
}

/** Create a tree-shakeable WMTS handle over a {@link HonuaClient}. */
export function wmts(client: HonuaClient, serviceId: string): HonuaWmts {
  return new HonuaWmts({ client, serviceId });
}

/** Create a tree-shakeable WFS handle over a {@link HonuaClient}. */
export function wfs(client: HonuaClient, endpointUrl = "/wfs", options: { readonly version?: string } = {}): HonuaWfs {
  return new HonuaWfs({ client, endpointUrl, ...(options.version ? { version: options.version } : {}) });
}

/** Create a tree-shakeable OData v4 entity-set handle over a {@link HonuaClient}. */
export function odata(
  client: HonuaClient,
  entitySet: string,
  options: { readonly basePath?: string } = {},
): HonuaOdataEntitySet {
  return new HonuaOdataEntitySet({ client, entitySet, ...(options.basePath ? { basePath: options.basePath } : {}) });
}
