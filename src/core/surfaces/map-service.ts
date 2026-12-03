import type { HonuaMetadataRequestOptions } from "../cache-state.js";
import type { HonuaClient } from "../client.js";
import { enforcePageLimit, requestedPageLimitBehavior } from "../page-limit.js";
import { encodeServiceIdPath } from "../path-utils.js";
import type { HonuaProtocolTransportTarget } from "../protocol-transport.js";
import type {
  HonuaExportMapResponse,
  HonuaFeature,
  HonuaFindResponse,
  HonuaIdentifyResponse,
  HonuaLegendResponse,
  HonuaQueryResponse,
  HonuaRelatedRecordsResponse,
  HonuaServiceMetadata,
} from "../types.js";
import { responseExceededTransferLimit } from "../wire-shared.js";
import { HonuaFeatureLayer } from "./feature-layer.js";
import { asGeoServicesClient, positiveIntOrDefault } from "./geoservices-client.js";
import {
  extractExtentFromResponse,
  extractFeatureCountFromResponse,
  extractFeaturesFromResponse,
  extractLayerIds,
  extractObjectIdsFromResponse,
  normalizeServicePath,
  sendSurfaceRawRequest,
} from "./helpers.js";
import { HonuaMapLayer } from "./map-layer.js";
import type {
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
  HonuaServiceOptions,
  HonuaServiceRequest,
} from "./types.js";

export { HonuaMapLayer } from "./map-layer.js";

export class HonuaService<TClient extends HonuaProtocolTransportTarget = HonuaClient> {
  public readonly client: TClient;
  public readonly serviceId: string;

  public constructor(options: HonuaServiceOptions<TClient>) {
    this.client = options.client;
    this.serviceId = options.serviceId;
  }

  public featureLayer<T = Record<string, unknown>>(layerId: number): HonuaFeatureLayer<T, TClient> {
    return new HonuaFeatureLayer<T, TClient>({ client: this.client, serviceId: this.serviceId, layerId });
  }

  public layer<T = Record<string, unknown>>(layerId: number): HonuaFeatureLayer<T, TClient> {
    return this.featureLayer<T>(layerId);
  }

  public async featureServiceMetadata(options: HonuaMetadataRequestOptions = {}): Promise<HonuaServiceMetadata> {
    return asGeoServicesClient(this.client).getFeatureServiceMetadata(this.serviceId, options);
  }

  public async mapServiceMetadata(options: HonuaMetadataRequestOptions = {}): Promise<HonuaServiceMetadata> {
    return asGeoServicesClient(this.client).getMapServiceMetadata(this.serviceId, options);
  }

  public async featureLayerIds(): Promise<number[]> {
    return extractLayerIds(await this.featureServiceMetadata());
  }

  public async featureLayers(): Promise<HonuaFeatureLayer<Record<string, unknown>, TClient>[]> {
    const ids = await this.featureLayerIds();
    return ids.map((layerId) => new HonuaFeatureLayer({ client: this.client, serviceId: this.serviceId, layerId }));
  }

  public async mapLayerIds(): Promise<number[]> {
    return extractLayerIds(await this.mapServiceMetadata());
  }

  public async mapLayers(): Promise<HonuaMapLayer<TClient>[]> {
    const ids = await this.mapLayerIds();
    return ids.map((layerId) => new HonuaMapLayer({ client: this.client, serviceId: this.serviceId, layerId }));
  }

  public async request<T = unknown>(request: HonuaServiceRequest): Promise<T> {
    return sendSurfaceRawRequest<T>(this.client, {
      ...request,
      path: `/rest/services/${encodeServiceIdPath(this.serviceId)}/${normalizeServicePath(request.path)}`,
    });
  }

  public mapService(): HonuaMapService<TClient> {
    return new HonuaMapService({ client: this.client, serviceId: this.serviceId });
  }

  public mapLayer(layerId: number): HonuaMapLayer<TClient> {
    return new HonuaMapLayer({ client: this.client, serviceId: this.serviceId, layerId });
  }
}

export class HonuaMapService<TClient extends HonuaProtocolTransportTarget = HonuaClient> {
  public readonly client: TClient;
  public readonly serviceId: string;

  public constructor(options: HonuaMapServiceOptions<TClient>) {
    this.client = options.client;
    this.serviceId = options.serviceId;
  }

  public async metadata(options: HonuaMetadataRequestOptions = {}): Promise<HonuaServiceMetadata> {
    return asGeoServicesClient(this.client).getMapServiceMetadata(this.serviceId, options);
  }

  public layer(layerId: number): HonuaMapLayer<TClient> {
    return new HonuaMapLayer({ client: this.client, serviceId: this.serviceId, layerId });
  }

  public async layerIds(): Promise<number[]> {
    return extractLayerIds(await this.metadata());
  }

  public async layers(): Promise<HonuaMapLayer<TClient>[]> {
    const ids = await this.layerIds();
    return ids.map((layerId) => new HonuaMapLayer({ client: this.client, serviceId: this.serviceId, layerId }));
  }

  public async exportMap(request: HonuaMapServiceExportMapRequest): Promise<HonuaExportMapResponse> {
    return asGeoServicesClient(this.client).exportMap({ serviceId: this.serviceId, ...request });
  }

  public async legend(request: HonuaMapServiceLegendRequest = {}): Promise<HonuaLegendResponse> {
    return asGeoServicesClient(this.client).getMapLegend({ serviceId: this.serviceId, ...request });
  }

  public async getLegend(request: HonuaMapServiceLegendRequest = {}): Promise<HonuaLegendResponse> {
    return this.legend(request);
  }

  public async identify(request: HonuaMapServiceIdentifyRequest): Promise<HonuaIdentifyResponse> {
    return asGeoServicesClient(this.client).identifyMap({ serviceId: this.serviceId, ...request });
  }

  public async find(request: HonuaMapServiceFindRequest): Promise<HonuaFindResponse> {
    return asGeoServicesClient(this.client).findMap({ serviceId: this.serviceId, ...request });
  }

  public async queryLayer(request: HonuaMapServiceQueryLayerRequest): Promise<HonuaQueryResponse> {
    return asGeoServicesClient(this.client).queryMapLayer({ serviceId: this.serviceId, ...request });
  }

  public async queryLayerRelatedRecords(
    request: HonuaMapServiceQueryLayerRelatedRecordsRequest,
  ): Promise<HonuaRelatedRecordsResponse> {
    return asGeoServicesClient(this.client).queryMapRelatedRecords({ serviceId: this.serviceId, ...request });
  }

  public async queryLayerRelatedFeatures(
    request: HonuaMapServiceQueryLayerRelatedRecordsRequest,
  ): Promise<HonuaRelatedRecordsResponse> {
    return this.queryLayerRelatedRecords(request);
  }

  public async queryLayerFeaturesAll(request: HonuaMapServiceQueryLayerAllRequest): Promise<HonuaFeature[]> {
    const pageSize = positiveIntOrDefault(request.pageSize, 2000);
    const maxPages = positiveIntOrDefault(request.maxPages, 100);
    const features: HonuaFeature[] = [];
    let offset = 0;
    let page = 0;
    for (; page < maxPages; page += 1) {
      const response = await this.queryLayer({
        ...request,
        extraParams: { ...(request.extraParams ?? {}), resultOffset: offset, resultRecordCount: pageSize },
      });
      const pageFeatures = extractFeaturesFromResponse(response);
      if (pageFeatures.length === 0) break;
      features.push(...pageFeatures);
      offset += pageFeatures.length;
      if (!responseExceededTransferLimit(response) && pageFeatures.length < pageSize) break;
    }
    enforcePageLimit({ pagesRead: page, maxPages, onPageLimit: requestedPageLimitBehavior(request) });
    return features;
  }

  public async *queryLayerFeaturesStream(
    request: HonuaMapServiceQueryLayerAllRequest,
  ): AsyncGenerator<HonuaFeature[], void, undefined> {
    const pageSize = positiveIntOrDefault(request.pageSize, 2000);
    const maxPages = positiveIntOrDefault(request.maxPages, 100);
    let offset = 0;
    let page = 0;
    for (; page < maxPages; page += 1) {
      const response = await this.queryLayer({
        ...request,
        extraParams: { ...(request.extraParams ?? {}), resultOffset: offset, resultRecordCount: pageSize },
      });
      const pageFeatures = extractFeaturesFromResponse(response);
      if (pageFeatures.length === 0) break;
      yield pageFeatures;
      offset += pageFeatures.length;
      if (!responseExceededTransferLimit(response) && pageFeatures.length < pageSize) break;
    }
    enforcePageLimit({ pagesRead: page, maxPages, onPageLimit: requestedPageLimitBehavior(request) });
  }

  public async queryLayerFeatureCount(request: HonuaMapServiceQueryLayerCountRequest): Promise<number> {
    const response = await this.queryLayer({
      layerId: request.layerId,
      where: request.where ?? "1=1",
      returnGeometry: false,
      outFields: "OBJECTID",
      method: request.method,
      extraParams: { returnCountOnly: true, ...request.extraParams },
    });
    return extractFeatureCountFromResponse(response);
  }

  public async queryLayerObjectIds(request: HonuaMapServiceQueryLayerObjectIdsRequest): Promise<number[]> {
    const response = await this.queryLayer({
      layerId: request.layerId,
      where: request.where ?? "1=1",
      returnGeometry: false,
      outFields: "OBJECTID",
      method: request.method,
      extraParams: { returnIdsOnly: true, ...request.extraParams },
    });
    return extractObjectIdsFromResponse(response);
  }

  public async queryLayerExtent(
    request: HonuaMapServiceQueryLayerExtentRequest,
  ): Promise<HonuaMapServiceQueryLayerExtentResponse> {
    const response = await this.queryLayer({
      layerId: request.layerId,
      where: request.where ?? "1=1",
      returnGeometry: false,
      method: request.method,
      extraParams: { returnExtentOnly: true, ...request.extraParams },
    });
    return extractExtentFromResponse(response);
  }

  public async exportImage(request: HonuaMapServiceExportMapRequest): Promise<HonuaExportMapResponse> {
    return this.exportMap(request);
  }

  public async request<T = unknown>(request: HonuaMapServiceRequest): Promise<T> {
    return sendSurfaceRawRequest<T>(this.client, {
      ...request,
      path: `/rest/services/${encodeServiceIdPath(this.serviceId)}/MapServer/${normalizeServicePath(request.path)}`,
    });
  }
}

export function createHonuaService<TClient extends HonuaProtocolTransportTarget = HonuaClient>(
  client: TClient,
  serviceId: string,
): HonuaService<TClient> {
  return new HonuaService({ client, serviceId });
}
