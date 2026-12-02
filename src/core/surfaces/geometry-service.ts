import type { HonuaProtocolTransportTarget } from "../protocol-transport.js";
import type { QueryMethod } from "../types.js";
import { sendSurfaceRawRequest, toFormBody } from "./helpers.js";
import type {
  HonuaGeometryBinaryOperationRequest,
  HonuaGeometryBufferRequest,
  HonuaGeometryClipRequest,
  HonuaGeometryDifferenceRequest,
  HonuaGeometryIntersectRequest,
  HonuaGeometryOperationResponse,
  HonuaGeometryProjectRequest,
  HonuaGeometryServiceOptions,
  HonuaGeometrySimplifyRequest,
  HonuaGeometryUnionRequest,
} from "./types.js";

const GEOMETRY_SERVICE_ROOT = "/rest/services/Utilities/Geometry/GeometryServer";

export class HonuaGeometryService {
  public readonly client: HonuaProtocolTransportTarget;

  public constructor(options: HonuaGeometryServiceOptions) {
    this.client = options.client;
  }

  public async project(request: HonuaGeometryProjectRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("project", request, geometryProjectParams(request));
  }

  public async buffer(request: HonuaGeometryBufferRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("buffer", request, geometryBufferParams(request));
  }

  public async simplify(request: HonuaGeometrySimplifyRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("simplify", request, geometrySimplifyParams(request));
  }

  public async intersect(request: HonuaGeometryIntersectRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("intersect", request, geometryBinaryParams(request));
  }

  public async union(request: HonuaGeometryUnionRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("union", request, geometryUnionParams(request));
  }

  public async clip(request: HonuaGeometryClipRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("clip", request, geometryBinaryParams(request));
  }

  public async difference(request: HonuaGeometryDifferenceRequest): Promise<HonuaGeometryOperationResponse> {
    return this.dispatch("difference", request, geometryBinaryParams(request));
  }

  private async dispatch<R>(
    op: "project" | "buffer" | "simplify" | "intersect" | "union" | "clip" | "difference",
    request: { method?: QueryMethod; responseFormat?: "json" | "pjson"; signal?: AbortSignal },
    params: Record<string, string | number | boolean>,
  ): Promise<R> {
    const method: QueryMethod = request.method ?? "POST";
    const path = `${GEOMETRY_SERVICE_ROOT}/${op}`;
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
}

function serializeSr(sr: unknown): string {
  return typeof sr === "object" ? JSON.stringify(sr) : String(sr);
}

function geometryProjectParams(request: HonuaGeometryProjectRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {
    geometries: typeof request.geometries === "string" ? request.geometries : JSON.stringify(request.geometries),
    inSR: serializeSr(request.inSr),
    outSR: serializeSr(request.outSr),
  };
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function geometryBufferParams(request: HonuaGeometryBufferRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {
    geometries: typeof request.geometries === "string" ? request.geometries : JSON.stringify(request.geometries),
    distances: Array.isArray(request.distances) ? request.distances.join(",") : String(request.distances),
  };
  if (request.unit !== undefined) params.unit = request.unit;
  if (request.inSr !== undefined) params.inSR = serializeSr(request.inSr);
  if (request.outSr !== undefined) params.outSR = serializeSr(request.outSr);
  if (request.bufferSr !== undefined) params.bufferSR = serializeSr(request.bufferSr);
  if (request.unionResults !== undefined) params.unionResults = request.unionResults;
  if (request.geodesic !== undefined) params.geodesic = request.geodesic;
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function geometrySimplifyParams(request: HonuaGeometrySimplifyRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {
    geometries: typeof request.geometries === "string" ? request.geometries : JSON.stringify(request.geometries),
  };
  if (request.sr !== undefined) params.sr = serializeSr(request.sr);
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function geometryBinaryParams(request: HonuaGeometryBinaryOperationRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {
    geometries: typeof request.geometries === "string" ? request.geometries : JSON.stringify(request.geometries),
    geometry: typeof request.geometry === "string" ? request.geometry : JSON.stringify(request.geometry),
    sr: serializeSr(request.sr),
  };
  Object.assign(params, request.extraParams ?? {});
  return params;
}

function geometryUnionParams(request: HonuaGeometryUnionRequest): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = {
    geometries: typeof request.geometries === "string" ? request.geometries : JSON.stringify(request.geometries),
    sr: serializeSr(request.sr),
  };
  Object.assign(params, request.extraParams ?? {});
  return params;
}
