import type { SpatialAggregationResult } from "../../contract/spatial-aggregation.js";
import type { HonuaMetadataRequestOptions } from "../cache-state.js";
import type { HonuaClient } from "../client.js";
import { HonuaCapabilityNotSupportedError } from "../errors.js";
import { enforcePageLimit, requestedPageLimitBehavior } from "../page-limit.js";
import { numericPathSegment, restLayerPath } from "../path-utils.js";
import type { HonuaProtocolTransportTarget } from "../protocol-transport.js";
import type {
  HonuaAddAttachmentResponse,
  HonuaApplyEditsResponse,
  HonuaAttachmentListResponse,
  HonuaDeleteAttachmentsResponse,
  HonuaLayerMetadata,
  HonuaQueryAttachmentsResponse,
  HonuaRelatedRecordsResponse,
  HonuaTypedFeature,
  HonuaTypedQueryResponse,
  HonuaUpdateAttachmentResponse,
  QueryMethod,
} from "../types.js";
import { responseExceededTransferLimit } from "../wire-shared.js";
import { HonuaLayerSurface, asGeoServicesClient, positiveIntOrDefault } from "./geoservices-client.js";
import { executeFeatureServerSpatialAggregation } from "./h3-aggregation.js";
import {
  buildAttachmentFormData,
  extractExtentFromResponse,
  extractFeatureCountFromResponse,
  grpcPageOffsetSignature,
  isObject,
  isTargetGrpcWeb,
  normalizeLayerPath,
  normalizeMaxRecords,
  normalizeObjectIds,
  normalizeOffset,
  sendSurfaceRawRequest,
  toFormBody,
  withoutPagingExtraParams,
} from "./helpers.js";
import type {
  HonuaFeatureLayerAddAttachmentRequest,
  HonuaFeatureLayerApplyEditsRequest,
  HonuaFeatureLayerDeleteAttachmentsRequest,
  HonuaFeatureLayerListAttachmentsRequest,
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
} from "./types.js";

export class HonuaFeatureLayer<
  T = Record<string, unknown>,
  TClient extends HonuaProtocolTransportTarget = HonuaClient,
> extends HonuaLayerSurface<TClient> {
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
    let page = 0;
    for (; page < maxPages; page += 1) {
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
    const budgetMet = maxRecords !== undefined && features.length >= maxRecords;
    enforcePageLimit({ pagesRead: page, maxPages, onPageLimit: requestedPageLimitBehavior(request), budgetMet });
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
    let page = 0;
    for (; page < maxPages; page += 1) {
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
    enforcePageLimit({ pagesRead: page, maxPages, onPageLimit: requestedPageLimitBehavior(request) });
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
