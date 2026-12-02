import type { HonuaMetadataRequestOptions } from "../cache-state.js";
import type { HonuaClient } from "../client.js";
import type { HonuaProtocolTransportCarrier, HonuaProtocolTransportTarget } from "../protocol-transport.js";
import type {
  ApplyEditsRequest,
  ExportMapRequest,
  HonuaApplyEditsResponse,
  HonuaExportMapResponse,
  HonuaFindResponse,
  HonuaIdentifyResponse,
  HonuaLayerMetadata,
  HonuaLegendResponse,
  HonuaQueryResponse,
  HonuaRawRequest,
  HonuaRelatedRecordsResponse,
  HonuaServiceMetadata,
  MapFindRequest,
  MapIdentifyRequest,
  MapLayerQueryRequest,
  MapLegendRequest,
  MapRelatedRecordsRequest,
  QueryFeaturesRequest,
  QueryRelatedRecordsRequest,
} from "../types.js";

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

/** Shared base holding client, serviceId, and layerId for GeoServices layer surfaces. */
export abstract class HonuaLayerSurface<TClient extends HonuaProtocolTransportTarget = HonuaClient> {
  public readonly client: TClient;
  public readonly serviceId: string;
  public readonly layerId: number;

  public constructor(options: { readonly client: TClient; readonly serviceId: string; readonly layerId: number }) {
    this.client = options.client;
    this.serviceId = options.serviceId;
    this.layerId = options.layerId;
  }
}

export function positiveIntOrDefault(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(1, Math.trunc(value)) : fallback;
}

export function asGeoServicesClient(target: HonuaProtocolTransportTarget): HonuaGeoServicesClient {
  return target as unknown as HonuaGeoServicesClient;
}
