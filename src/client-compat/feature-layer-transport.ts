import { applyEdits, getLayerMetadata, queryFeaturesRest, queryRelatedRecords } from "../core/geoservices.js";
import { HonuaHttpTransport } from "../core/http-transport.js";
import { sendSurfaceRawRequest } from "../core/surfaces/helpers.js";
import type {
  ApplyEditsRequest,
  HonuaApplyEditsResponse,
  HonuaLayerMetadata,
  HonuaQueryResponse,
  HonuaRawRequest,
  HonuaRelatedRecordsResponse,
  QueryFeaturesRequest,
  QueryRelatedRecordsRequest,
} from "../core/types.js";

/** Narrow GeoServices transport slice needed by {@link FeatureLayerCompat}. */
export interface FeatureLayerTransportClient {
  getLayerMetadata(serviceId: string, layerId: number): Promise<HonuaLayerMetadata>;
  queryFeatures(request: QueryFeaturesRequest): Promise<HonuaQueryResponse>;
  applyEdits(request: ApplyEditsRequest): Promise<HonuaApplyEditsResponse>;
  queryRelatedRecords(request: QueryRelatedRecordsRequest): Promise<HonuaRelatedRecordsResponse>;
  request<T = unknown>(request: HonuaRawRequest): Promise<T>;
}

/** Create a lightweight GeoServices transport without pulling in full {@link HonuaClient}. */
export function createFeatureLayerTransportClient(baseUrl: string): FeatureLayerTransportClient {
  const transport = new HonuaHttpTransport({ baseUrl });
  return {
    getLayerMetadata: (serviceId, layerId) => getLayerMetadata(transport, serviceId, layerId),
    queryFeatures: (request) => queryFeaturesRest(transport, request, false),
    applyEdits: (request) => applyEdits(transport, request),
    queryRelatedRecords: (request) => queryRelatedRecords(transport, request),
    request: <T = unknown>(request: HonuaRawRequest) => sendSurfaceRawRequest<T>(transport, request),
  };
}
