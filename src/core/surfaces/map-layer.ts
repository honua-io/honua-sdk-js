import type { HonuaMetadataRequestOptions } from "../cache-state.js";
import type { HonuaClient } from "../client.js";
import { enforcePageLimit, requestedPageLimitBehavior } from "../page-limit.js";
import { restLayerPath } from "../path-utils.js";
import type { HonuaProtocolTransportTarget } from "../protocol-transport.js";
import type { HonuaFeature, HonuaLayerMetadata, HonuaQueryResponse, HonuaRelatedRecordsResponse } from "../types.js";
import { responseExceededTransferLimit } from "../wire-shared.js";
import { HonuaLayerSurface, asGeoServicesClient, positiveIntOrDefault } from "./geoservices-client.js";
import {
  extractExtentFromResponse,
  extractFeatureCountFromResponse,
  extractFeaturesFromResponse,
  extractObjectIdsFromResponse,
  normalizeLayerPath,
  normalizeMaxRecords,
  normalizeOffset,
  sendSurfaceRawRequest,
} from "./helpers.js";
import type {
  HonuaMapLayerQueryAllBudgetRequest,
  HonuaMapLayerQueryAllRequest,
  HonuaMapLayerQueryCountRequest,
  HonuaMapLayerQueryExtentRequest,
  HonuaMapLayerQueryExtentResponse,
  HonuaMapLayerQueryObjectIdsRequest,
  HonuaMapLayerQueryRelatedRecordsRequest,
  HonuaMapLayerQueryRequest,
  HonuaMapLayerRequest,
} from "./types.js";

export class HonuaMapLayer<
  TClient extends HonuaProtocolTransportTarget = HonuaClient,
> extends HonuaLayerSurface<TClient> {
  public async metadata(options: HonuaMetadataRequestOptions = {}): Promise<HonuaLayerMetadata> {
    return asGeoServicesClient(this.client).getMapLayerMetadata(this.serviceId, this.layerId, options);
  }

  public createQuery(): HonuaMapLayerQueryRequest {
    return { where: "1=1", outFields: ["*"], returnGeometry: true };
  }

  public async queryFeatures(request: HonuaMapLayerQueryRequest = {}): Promise<HonuaQueryResponse> {
    return asGeoServicesClient(this.client).queryMapLayer({
      serviceId: this.serviceId,
      layerId: this.layerId,
      ...request,
    });
  }

  public async queryRelatedRecords(
    request: HonuaMapLayerQueryRelatedRecordsRequest,
  ): Promise<HonuaRelatedRecordsResponse> {
    return asGeoServicesClient(this.client).queryMapRelatedRecords({
      serviceId: this.serviceId,
      layerId: this.layerId,
      ...request,
    });
  }

  public async queryRelatedFeatures(
    request: HonuaMapLayerQueryRelatedRecordsRequest,
  ): Promise<HonuaRelatedRecordsResponse> {
    return this.queryRelatedRecords(request);
  }

  public async queryFeaturesAll(request: HonuaMapLayerQueryAllBudgetRequest = {}): Promise<HonuaFeature[]> {
    const pageSize = positiveIntOrDefault(request.pageSize, 2000);
    const maxPages = positiveIntOrDefault(request.maxPages, 100);
    const maxRecords = normalizeMaxRecords(request.maxRecords);
    const features: HonuaFeature[] = [];
    let offset = normalizeOffset(request.resultOffset);
    let page = 0;
    for (; page < maxPages; page += 1) {
      if (maxRecords !== undefined && features.length >= maxRecords) break;
      const requested = maxRecords === undefined ? pageSize : Math.min(pageSize, maxRecords - features.length);
      const response = await this.queryFeatures({
        ...request,
        extraParams: { ...(request.extraParams ?? {}), resultOffset: offset, resultRecordCount: requested },
      });
      const pageFeatures = extractFeaturesFromResponse(response);
      if (pageFeatures.length === 0) break;
      features.push(...pageFeatures);
      offset += pageFeatures.length;
      if (!responseExceededTransferLimit(response) && pageFeatures.length < requested) break;
    }
    const budgetMet = maxRecords !== undefined && features.length >= maxRecords;
    enforcePageLimit({ pagesRead: page, maxPages, onPageLimit: requestedPageLimitBehavior(request), budgetMet });
    return maxRecords !== undefined && features.length > maxRecords ? features.slice(0, maxRecords) : features;
  }

  public async *queryFeaturesStream(
    request: HonuaMapLayerQueryAllRequest = {},
  ): AsyncGenerator<HonuaFeature[], void, undefined> {
    const pageSize = positiveIntOrDefault(request.pageSize, 2000);
    const maxPages = positiveIntOrDefault(request.maxPages, 100);
    let offset = normalizeOffset(request.resultOffset);
    let page = 0;
    for (; page < maxPages; page += 1) {
      const response = await this.queryFeatures({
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

  public async queryFeatureCount(request: HonuaMapLayerQueryCountRequest = {}): Promise<number> {
    const response = await this.queryFeatures({
      where: request.where ?? "1=1",
      returnGeometry: false,
      outFields: "OBJECTID",
      method: request.method,
      extraParams: { returnCountOnly: true, ...request.extraParams },
    });
    return extractFeatureCountFromResponse(response);
  }

  public async queryObjectIds(request: HonuaMapLayerQueryObjectIdsRequest = {}): Promise<number[]> {
    const response = await this.queryFeatures({
      ...request,
      where: request.where ?? "1=1",
      returnGeometry: false,
      outFields: request.outFields ?? "OBJECTID",
      extraParams: { returnIdsOnly: true, ...request.extraParams },
    });
    return extractObjectIdsFromResponse(response);
  }

  public async queryExtent(request: HonuaMapLayerQueryExtentRequest = {}): Promise<HonuaMapLayerQueryExtentResponse> {
    const response = await this.queryFeatures({
      where: request.where ?? "1=1",
      returnGeometry: false,
      method: request.method,
      extraParams: { returnExtentOnly: true, ...request.extraParams },
    });
    return extractExtentFromResponse(response);
  }

  public async request<T = unknown>(request: HonuaMapLayerRequest): Promise<T> {
    return sendSurfaceRawRequest<T>(this.client, {
      ...request,
      path: `${restLayerPath(this.serviceId, "MapServer", this.layerId)}/${normalizeLayerPath(request.path)}`,
    });
  }
}
