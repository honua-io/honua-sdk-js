import { encodeServiceIdPath } from "../path-utils.js";
import { type HonuaProtocolTransportTarget, resolveTransportBaseUrl } from "../protocol-transport.js";
import type {
  HonuaExportMapResponse,
  HonuaIdentifyResponse,
  HonuaLegendResponse,
  HonuaQueryResponse,
  HonuaServiceMetadata,
  QueryMethod,
} from "../types.js";
import { sendSurfaceRawRequest, toFormBody } from "./helpers.js";
import type {
  HonuaImageServiceExportRequest,
  HonuaImageServiceIdentifyRequest,
  HonuaImageServiceOptions,
  HonuaImageServiceQueryRequest,
} from "./types.js";

export class HonuaImageService {
  public readonly client: HonuaProtocolTransportTarget;
  public readonly serviceId: string;

  public constructor(options: HonuaImageServiceOptions) {
    this.client = options.client;
    this.serviceId = options.serviceId;
  }

  public async metadata(): Promise<HonuaServiceMetadata> {
    return sendSurfaceRawRequest<HonuaServiceMetadata>(this.client, {
      method: "GET",
      path: `/rest/services/${encodeServiceIdPath(this.serviceId)}/ImageServer`,
      responseFormat: "json",
    });
  }

  public async queryRasterCatalog(request: HonuaImageServiceQueryRequest = {}): Promise<HonuaQueryResponse> {
    return this.dispatch<HonuaQueryResponse>("query", request, imageQueryParams(request));
  }

  public async queryRasterCatalogObjectIds(request: HonuaImageServiceQueryRequest = {}): Promise<number[]> {
    const response = await this.dispatch<{ objectIds?: Array<number | string> }>("query", request, {
      ...imageQueryParams(request),
      where: request.where ?? "1=1",
      returnIdsOnly: true,
    });
    if (!Array.isArray(response.objectIds)) return [];
    return response.objectIds.map((v) => Number(v)).filter((v) => Number.isFinite(v));
  }

  public async exportImage(request: HonuaImageServiceExportRequest): Promise<HonuaExportMapResponse> {
    return this.dispatch<HonuaExportMapResponse>("exportImage", request, imageExportParams(request));
  }

  public async identify(request: HonuaImageServiceIdentifyRequest): Promise<HonuaIdentifyResponse> {
    return this.dispatch<HonuaIdentifyResponse>("identify", request, imageIdentifyParams(request));
  }

  private async dispatch<R>(
    op: "query" | "exportImage" | "identify",
    request: { method?: QueryMethod; responseFormat?: "json" | "pjson"; signal?: AbortSignal },
    params: Record<string, string | number | boolean>,
  ): Promise<R> {
    const method: QueryMethod = request.method ?? "GET";
    const path = `/rest/services/${encodeServiceIdPath(this.serviceId)}/ImageServer/${op}`;
    const responseFormat = request.responseFormat ?? "json";
    if (method === "GET") {
      return sendSurfaceRawRequest<R>(this.client, {
        method: "GET",
        path,
        responseFormat,
        query: params,
        signal: request.signal,
      });
    }
    return sendSurfaceRawRequest<R>(this.client, {
      method: "POST",
      path,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: toFormBody({ f: responseFormat, ...params }),
      signal: request.signal,
    });
  }

  public tileUrl(
    level: number,
    row: number,
    ...rest: [col: number, format?: "png" | "jpg" | "jpeg" | "tif" | "tiff"]
  ): string {
    const [col, format = "png"] = rest;
    const path = `/rest/services/${encodeServiceIdPath(this.serviceId)}/ImageServer/tile/${level}/${row}/${col}`;
    return `${resolveTransportBaseUrl(this.client)}${path}?f=${format}`;
  }

  public async legend(): Promise<HonuaLegendResponse> {
    return sendSurfaceRawRequest<HonuaLegendResponse>(this.client, {
      method: "GET",
      path: `/rest/services/${encodeServiceIdPath(this.serviceId)}/ImageServer/legend`,
      responseFormat: "json",
    });
  }
}

function imageQueryParams(request: HonuaImageServiceQueryRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {};
  if (request.where !== undefined) params.where = request.where;
  if (request.outFields !== undefined) {
    params.outFields = Array.isArray(request.outFields) ? request.outFields.join(",") : String(request.outFields);
  }
  if (request.objectIds !== undefined) {
    params.objectIds = Array.isArray(request.objectIds) ? request.objectIds.join(",") : String(request.objectIds);
  }
  if (request.returnGeometry !== undefined) params.returnGeometry = request.returnGeometry;
  if (request.outSr !== undefined) params.outSR = String(request.outSr);
  if (request.resultOffset !== undefined) params.resultOffset = request.resultOffset;
  if (request.resultRecordCount !== undefined) params.resultRecordCount = request.resultRecordCount;
  if (request.geometry !== undefined) params.geometry = JSON.stringify(request.geometry);
  if (request.geometryType !== undefined) params.geometryType = String(request.geometryType);
  if (request.spatialRel !== undefined) params.spatialRel = String(request.spatialRel);
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function imageExportParams(request: HonuaImageServiceExportRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {};
  if (request.bbox !== undefined) params.bbox = Array.isArray(request.bbox) ? request.bbox.join(",") : request.bbox;
  if (request.size !== undefined) params.size = Array.isArray(request.size) ? request.size.join(",") : request.size;
  if (request.format !== undefined) params.format = request.format;
  if (request.pixelType !== undefined) params.pixelType = request.pixelType;
  if (request.noData !== undefined) params.noData = request.noData;
  if (request.interpolation !== undefined) params.interpolation = request.interpolation;
  if (request.compressionQuality !== undefined) params.compressionQuality = request.compressionQuality;
  if (request.bandIds !== undefined) {
    params.bandIds = Array.isArray(request.bandIds) ? request.bandIds.join(",") : String(request.bandIds);
  }
  if (request.mosaicRule !== undefined) {
    params.mosaicRule =
      typeof request.mosaicRule === "string" ? request.mosaicRule : JSON.stringify(request.mosaicRule);
  }
  if (request.renderingRule !== undefined) {
    params.renderingRule =
      typeof request.renderingRule === "string" ? request.renderingRule : JSON.stringify(request.renderingRule);
  }
  if (request.imageSr !== undefined) params.imageSR = String(request.imageSr);
  if (request.bboxSr !== undefined) params.bboxSR = String(request.bboxSr);
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function imageIdentifyParams(request: HonuaImageServiceIdentifyRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {
    geometry: typeof request.geometry === "string" ? request.geometry : JSON.stringify(request.geometry),
  };
  if (request.geometryType !== undefined) params.geometryType = request.geometryType;
  if (request.sr !== undefined) params.sr = String(request.sr);
  if (request.mosaicRule !== undefined) {
    params.mosaicRule =
      typeof request.mosaicRule === "string" ? request.mosaicRule : JSON.stringify(request.mosaicRule);
  }
  if (request.renderingRule !== undefined) {
    params.renderingRule =
      typeof request.renderingRule === "string" ? request.renderingRule : JSON.stringify(request.renderingRule);
  }
  if (request.pixelSize !== undefined) {
    params.pixelSize = Array.isArray(request.pixelSize) ? request.pixelSize.join(",") : request.pixelSize;
  }
  Object.assign(params, request.extraParams ?? {});
  return params;
}
