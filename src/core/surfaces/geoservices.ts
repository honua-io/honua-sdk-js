import type { SpatialAggregationResult } from "../../contract/spatial-aggregation.js";
import type { HonuaMetadataRequestOptions } from "../cache-state.js";
import type { HonuaClient } from "../client.js";
import { HonuaCapabilityNotSupportedError } from "../errors.js";
import { encodeServiceIdPath, numericPathSegment, restLayerPath } from "../path-utils.js";
import type { HonuaProtocolTransportCarrier, HonuaProtocolTransportTarget } from "../protocol-transport.js";
import type {
  ApplyEditsRequest,
  ExportMapRequest,
  HonuaAddAttachmentResponse,
  HonuaApplyEditsResponse,
  HonuaAttachmentListResponse,
  HonuaDeleteAttachmentsResponse,
  HonuaExportMapResponse,
  HonuaFeature,
  HonuaFindResponse,
  HonuaIdentifyResponse,
  HonuaLayerMetadata,
  HonuaLegendResponse,
  HonuaQueryAttachmentsResponse,
  HonuaQueryResponse,
  HonuaRawRequest,
  HonuaRelatedRecordsResponse,
  HonuaServiceMetadata,
  HonuaTypedFeature,
  HonuaTypedQueryResponse,
  HonuaUpdateAttachmentResponse,
  MapFindRequest,
  MapIdentifyRequest,
  MapLayerQueryRequest,
  MapLegendRequest,
  MapRelatedRecordsRequest,
  QueryFeaturesRequest,
  QueryMethod,
  QueryRelatedRecordsRequest,
} from "../types.js";
import { responseExceededTransferLimit } from "../wire-shared.js";
import {
  buildAttachmentFormData,
  extractExtentFromResponse,
  extractFeatureCountFromResponse,
  extractFeaturesFromResponse,
  extractLayerIds,
  extractObjectIdsFromResponse,
  grpcPageOffsetSignature,
  isObject,
  isTargetGrpcWeb,
  normalizeLayerPath,
  normalizeMaxRecords,
  normalizeObjectIds,
  normalizeOffset,
  normalizeServicePath,
  sendSurfaceRawRequest,
  toFormBody,
  withoutPagingExtraParams,
} from "./helpers.js";
import type {
  HonuaFeatureLayerAddAttachmentRequest,
  HonuaFeatureLayerApplyEditsRequest,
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
  HonuaServiceOptions,
  HonuaServiceRequest,
} from "./types.js";

/** Narrow structural GeoServices wire surface implemented by `HonuaClient` and `geoServices(transport)`. */
export interface HonuaGeoServicesClient extends HonuaProtocolTransportCarrier {
  readonly isGrpcWeb?: boolean;
  getFeatureServiceMetadata(serviceId: string, options?: HonuaMetadataRequestOptions): Promise<HonuaServiceMetadata>;
  getMapServiceMetadata(serviceId: string, options?: HonuaMetadataRequestOptions): Promise<HonuaServiceMetadata>;
  getLayerMetadata(
    serviceId: string,
    layerId: number,
    options?: HonuaMetadataRequestOptions,
  ): Promise<HonuaLayerMetadata>;
  getMapLayerMetadata(
    serviceId: string,
    layerId: number,
    options?: HonuaMetadataRequestOptions,
  ): Promise<HonuaLayerMetadata>;
  queryFeatures(request: QueryFeaturesRequest): Promise<HonuaQueryResponse>;
  queryRelatedRecords(request: QueryRelatedRecordsRequest): Promise<HonuaRelatedRecordsResponse>;
  applyEdits(request: ApplyEditsRequest): Promise<HonuaApplyEditsResponse>;
  exportMap(request: ExportMapRequest): Promise<HonuaExportMapResponse>;
  getMapLegend(request: MapLegendRequest): Promise<HonuaLegendResponse>;
  identifyMap(request: MapIdentifyRequest): Promise<HonuaIdentifyResponse>;
  findMap(request: MapFindRequest): Promise<HonuaFindResponse>;
  queryMapLayer(request: MapLayerQueryRequest): Promise<HonuaQueryResponse>;
  queryMapRelatedRecords(request: MapRelatedRecordsRequest): Promise<HonuaRelatedRecordsResponse>;
  request<T = unknown>(request: HonuaRawRequest): Promise<T>;
}

function positiveIntOrDefault(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(1, Math.trunc(value)) : fallback;
}

function asGeoServicesClient(target: HonuaProtocolTransportTarget): HonuaGeoServicesClient {
  return target as unknown as HonuaGeoServicesClient;
}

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

export class HonuaFeatureLayer<
  T = Record<string, unknown>,
  TClient extends HonuaProtocolTransportTarget = HonuaClient,
> {
  public readonly client: TClient;
  public readonly serviceId: string;
  public readonly layerId: number;

  public constructor(options: HonuaFeatureLayerOptions<TClient>) {
    this.client = options.client;
    this.serviceId = options.serviceId;
    this.layerId = options.layerId;
  }

  public async metadata(options: HonuaMetadataRequestOptions = {}): Promise<HonuaLayerMetadata> {
    return asGeoServicesClient(this.client).getLayerMetadata(this.serviceId, this.layerId, options);
  }

  public createQuery(): HonuaFeatureLayerQueryRequest {
    return { where: "1=1", outFields: ["*"], returnGeometry: true };
  }

  public async queryFeatures(request: HonuaFeatureLayerQueryRequest = {}): Promise<HonuaTypedQueryResponse<T>> {
    return asGeoServicesClient(this.client).queryFeatures({
      serviceId: this.serviceId,
      layerId: this.layerId,
      ...request,
    }) as Promise<HonuaTypedQueryResponse<T>>;
  }

  public async queryFeaturesAll(request: HonuaFeatureLayerQueryAllBudgetRequest = {}): Promise<HonuaTypedFeature<T>[]> {
    const pageSize = positiveIntOrDefault(request.pageSize, 2000);
    const maxPages = positiveIntOrDefault(request.maxPages, 100);
    const maxRecords = normalizeMaxRecords(request.maxRecords);
    const grpc = isTargetGrpcWeb(this.client);
    const features: HonuaTypedFeature<T>[] = [];
    let offset = normalizeOffset(request.resultOffset);
    let previousPageSignature: string | undefined;

    for (let page = 0; page < maxPages; page += 1) {
      if (maxRecords !== undefined && features.length >= maxRecords) break;
      const requested = maxRecords === undefined || grpc ? pageSize : Math.min(pageSize, maxRecords - features.length);
      const response = await this.queryFeatures({
        ...request,
        extraParams: withoutPagingExtraParams(request.extraParams),
        resultOffset: offset,
        resultRecordCount: requested,
      });
      const pageFeatures = response.features ?? [];
      if (pageFeatures.length === 0) break;
      if (grpc) {
        previousPageSignature = this.guardGrpcPageAdvance({
          capability: "queryAll",
          response,
          pageFeatures,
          offset,
          previousSignature: previousPageSignature,
        });
      }
      features.push(...pageFeatures);
      offset += pageFeatures.length;
      if (!responseExceededTransferLimit(response) && pageFeatures.length < requested) break;
    }
    return maxRecords !== undefined && features.length > maxRecords ? features.slice(0, maxRecords) : features;
  }

  public async *queryFeaturesStream(
    request: HonuaFeatureLayerQueryAllRequest = {},
  ): AsyncGenerator<HonuaTypedFeature<T>[], void, undefined> {
    const pageSize = positiveIntOrDefault(request.pageSize, 2000);
    const maxPages = positiveIntOrDefault(request.maxPages, 100);
    const grpc = isTargetGrpcWeb(this.client);
    let offset = normalizeOffset(request.resultOffset);
    let previousPageSignature: string | undefined;

    for (let page = 0; page < maxPages; page += 1) {
      const response = await this.queryFeatures({
        ...request,
        extraParams: withoutPagingExtraParams(request.extraParams),
        resultOffset: offset,
        resultRecordCount: pageSize,
      });
      const pageFeatures = response.features ?? [];
      if (pageFeatures.length === 0) break;
      if (grpc) {
        previousPageSignature = this.guardGrpcPageAdvance({
          capability: "stream",
          response,
          pageFeatures,
          offset,
          previousSignature: previousPageSignature,
        });
      }
      yield pageFeatures;
      offset += pageFeatures.length;
      if (!responseExceededTransferLimit(response) && pageFeatures.length < pageSize) break;
    }
  }

  private guardGrpcPageAdvance(input: {
    readonly capability: "queryAll" | "stream";
    readonly response: HonuaTypedQueryResponse<T>;
    readonly pageFeatures: readonly HonuaTypedFeature<T>[];
    readonly offset: number;
    readonly previousSignature: string | undefined;
  }): string {
    const { capability, response, pageFeatures, offset, previousSignature } = input;
    const signature = grpcPageOffsetSignature(response, pageFeatures);
    if (previousSignature !== undefined && signature === previousSignature) {
      const reason =
        capability === "queryAll"
          ? "gRPC transport returned an identical page after resultOffset advanced; gRPC-aware pagination cannot be honored for this request."
          : "gRPC transport repeated a page after resultOffset advanced.";
      throw new HonuaCapabilityNotSupportedError(capability, "grpc", `${this.serviceId}/${this.layerId}`, {
        context: { reason, resultOffset: offset },
      });
    }
    return signature;
  }

  public async queryFeatureCount(request: HonuaFeatureLayerQueryCountRequest = {}): Promise<number> {
    const response = await asGeoServicesClient(this.client).queryFeatures({
      serviceId: this.serviceId,
      layerId: this.layerId,
      where: request.where ?? "1=1",
      returnGeometry: false,
      method: request.method,
      extraParams: { returnCountOnly: true, ...request.extraParams },
    });
    return extractFeatureCountFromResponse(response);
  }

  public async queryObjectIds(request: HonuaFeatureLayerQueryObjectIdsRequest = {}): Promise<number[]> {
    const response = await asGeoServicesClient(this.client).queryFeatures({
      ...request,
      serviceId: this.serviceId,
      layerId: this.layerId,
      where: request.where ?? "1=1",
      returnGeometry: false,
      extraParams: { returnIdsOnly: true, ...request.extraParams },
    });
    if (isObject(response) && Array.isArray(response.objectIds)) {
      return response.objectIds
        .map((value) => Number(value))
        .filter((value): value is number => Number.isFinite(value));
    }
    return [];
  }

  public async queryExtent(
    request: HonuaFeatureLayerQueryExtentRequest = {},
  ): Promise<HonuaFeatureLayerQueryExtentResponse> {
    const response = await asGeoServicesClient(this.client).queryFeatures({
      serviceId: this.serviceId,
      layerId: this.layerId,
      where: request.where ?? "1=1",
      returnGeometry: false,
      method: request.method,
      extraParams: { returnExtentOnly: true, ...request.extraParams },
    });
    return extractExtentFromResponse(response);
  }

  public async querySpatialAggregation(
    request: HonuaFeatureLayerSpatialAggregationRequest,
  ): Promise<SpatialAggregationResult> {
    const { executeFeatureServerSpatialAggregation } = await import("./h3-aggregation.js");
    return executeFeatureServerSpatialAggregation(
      this.client,
      { serviceId: this.serviceId, layerId: this.layerId },
      request,
    );
  }

  public async queryRelatedRecords(
    request: HonuaFeatureLayerQueryRelatedRecordsRequest,
  ): Promise<HonuaRelatedRecordsResponse> {
    return asGeoServicesClient(this.client).queryRelatedRecords({
      serviceId: this.serviceId,
      layerId: this.layerId,
      ...request,
    });
  }

  public async queryRelatedFeatures(
    request: HonuaFeatureLayerQueryRelatedRecordsRequest,
  ): Promise<HonuaRelatedRecordsResponse> {
    return this.queryRelatedRecords(request);
  }

  public async applyEdits(request: HonuaFeatureLayerApplyEditsRequest): Promise<HonuaApplyEditsResponse> {
    return asGeoServicesClient(this.client).applyEdits({
      serviceId: this.serviceId,
      layerId: this.layerId,
      ...request,
    });
  }

  public async queryAttachments(
    request: HonuaFeatureLayerQueryAttachmentsRequest = {},
  ): Promise<HonuaQueryAttachmentsResponse> {
    const method: QueryMethod = request.method ?? "GET";
    const path = `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/queryAttachments`;
    const query = {
      ...(request.objectIds === undefined ? {} : { objectIds: normalizeObjectIds(request.objectIds) }),
      ...(request.where === undefined ? {} : { where: request.where }),
      ...(request.extraParams ?? {}),
    };
    if (method === "GET") {
      return sendSurfaceRawRequest<HonuaQueryAttachmentsResponse>(this.client, {
        method: "GET",
        path,
        responseFormat: request.responseFormat ?? "json",
        query,
        signal: request.signal,
      });
    }
    return sendSurfaceRawRequest<HonuaQueryAttachmentsResponse>(this.client, {
      method: "POST",
      path,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: toFormBody({ f: request.responseFormat ?? "json", ...query }),
      signal: request.signal,
    });
  }

  public async listAttachments(request: HonuaFeatureLayerListAttachmentsRequest): Promise<HonuaAttachmentListResponse> {
    return sendSurfaceRawRequest<HonuaAttachmentListResponse>(this.client, {
      method: "GET",
      path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/${numericPathSegment(request.objectId, "objectId")}/attachments`,
      responseFormat: request.responseFormat ?? "json",
      query: request.extraParams,
      signal: request.signal,
    });
  }

  public async deleteAttachments(
    request: HonuaFeatureLayerDeleteAttachmentsRequest,
  ): Promise<HonuaDeleteAttachmentsResponse> {
    const body = toFormBody({
      f: request.responseFormat ?? "json",
      attachmentIds: normalizeObjectIds(request.attachmentIds),
      ...(request.extraParams ?? {}),
    });
    return sendSurfaceRawRequest<HonuaDeleteAttachmentsResponse>(this.client, {
      method: "POST",
      path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/${numericPathSegment(request.objectId, "objectId")}/deleteAttachments`,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: request.signal,
    });
  }

  public async addAttachment(request: HonuaFeatureLayerAddAttachmentRequest): Promise<HonuaAddAttachmentResponse> {
    return sendSurfaceRawRequest<HonuaAddAttachmentResponse>(this.client, {
      method: "POST",
      path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/${numericPathSegment(request.objectId, "objectId")}/addAttachment`,
      responseFormat: request.responseFormat ?? "json",
      query: request.extraParams,
      body: buildAttachmentFormData(request),
      signal: request.signal,
    });
  }

  public async updateAttachment(
    request: HonuaFeatureLayerUpdateAttachmentRequest,
  ): Promise<HonuaUpdateAttachmentResponse> {
    const form = buildAttachmentFormData(request);
    form.set("attachmentId", String(request.attachmentId));
    return sendSurfaceRawRequest<HonuaUpdateAttachmentResponse>(this.client, {
      method: "POST",
      path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/${numericPathSegment(request.objectId, "objectId")}/updateAttachment`,
      responseFormat: request.responseFormat ?? "json",
      query: request.extraParams,
      body: form,
      signal: request.signal,
    });
  }

  public async request<T = unknown>(request: HonuaFeatureLayerRequest): Promise<T> {
    return sendSurfaceRawRequest<T>(this.client, {
      ...request,
      path: `${restLayerPath(this.serviceId, "FeatureServer", this.layerId)}/${normalizeLayerPath(request.path)}`,
    });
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
    for (let page = 0; page < maxPages; page += 1) {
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
    return features;
  }

  public async *queryLayerFeaturesStream(
    request: HonuaMapServiceQueryLayerAllRequest,
  ): AsyncGenerator<HonuaFeature[], void, undefined> {
    const pageSize = positiveIntOrDefault(request.pageSize, 2000);
    const maxPages = positiveIntOrDefault(request.maxPages, 100);
    let offset = 0;
    for (let page = 0; page < maxPages; page += 1) {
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

export class HonuaMapLayer<TClient extends HonuaProtocolTransportTarget = HonuaClient> {
  public readonly client: TClient;
  public readonly serviceId: string;
  public readonly layerId: number;

  public constructor(options: HonuaMapLayerOptions<TClient>) {
    this.client = options.client;
    this.serviceId = options.serviceId;
    this.layerId = options.layerId;
  }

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
    for (let page = 0; page < maxPages; page += 1) {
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
    return maxRecords !== undefined && features.length > maxRecords ? features.slice(0, maxRecords) : features;
  }

  public async *queryFeaturesStream(
    request: HonuaMapLayerQueryAllRequest = {},
  ): AsyncGenerator<HonuaFeature[], void, undefined> {
    const pageSize = positiveIntOrDefault(request.pageSize, 2000);
    const maxPages = positiveIntOrDefault(request.maxPages, 100);
    let offset = normalizeOffset(request.resultOffset);
    for (let page = 0; page < maxPages; page += 1) {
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

export function createHonuaService<TClient extends HonuaProtocolTransportTarget = HonuaClient>(
  client: TClient,
  serviceId: string,
): HonuaService<TClient> {
  return new HonuaService({ client, serviceId });
}
