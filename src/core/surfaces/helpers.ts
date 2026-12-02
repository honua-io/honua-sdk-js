import { mergePathWithQueryParams, normalizePath } from "../http-transport-helpers.js";
import {
  type HonuaProtocolTransport,
  type HonuaProtocolTransportTarget,
  dispatchProtocolCall,
} from "../protocol-transport.js";
import type { HonuaExtent, HonuaFeature, HonuaRawRequest, QueryMethod } from "../types.js";
import type { HonuaFeatureLayerAttachmentData } from "./types.js";

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isTargetGrpcWeb(target: HonuaProtocolTransportTarget): boolean {
  return (target as { isGrpcWeb?: unknown }).isGrpcWeb === true;
}

function rawRequestOverTransport<T>(transport: HonuaProtocolTransport, request: HonuaRawRequest): Promise<T> {
  const method: QueryMethod = request.method ?? "GET";
  const params = new URLSearchParams();
  params.set("f", request.responseFormat ?? "json");
  if (request.query) {
    for (const [key, value] of Object.entries(request.query)) {
      params.set(key, String(value));
    }
  }
  const pathWithQuery = mergePathWithQueryParams(normalizePath(request.path), params);
  return transport.requestJson<T>(
    method,
    pathWithQuery,
    {
      ...(request.headers ? { headers: request.headers } : {}),
      ...(request.body !== undefined ? { body: request.body } : {}),
    },
    request.signal,
  );
}

export function sendSurfaceRawRequest<T>(target: HonuaProtocolTransportTarget, request: HonuaRawRequest): Promise<T> {
  return dispatchProtocolCall(target, "request", rawRequestOverTransport<T>, request);
}

export function extractFeatureCountFromResponse(response: unknown): number {
  if (isObject(response) && typeof response.count === "number" && Number.isFinite(response.count)) {
    return response.count;
  }
  if (isObject(response) && Array.isArray(response.features)) {
    return response.features.length;
  }
  return 0;
}

export function extractFeaturesFromResponse(response: unknown): HonuaFeature[] {
  if (!isObject(response) || !Array.isArray(response.features)) {
    return [];
  }
  return response.features as HonuaFeature[];
}

export function extractObjectIdsFromResponse(response: unknown): number[] {
  if (!isObject(response) || !Array.isArray(response.objectIds)) {
    return [];
  }
  return response.objectIds.map((value) => Number(value)).filter((value): value is number => Number.isFinite(value));
}

export function extractExtentFromResponse(response: unknown): { extent: HonuaExtent | null; count?: number } {
  if (!isObject(response)) {
    return { extent: null };
  }
  const count = isFiniteNumber(response.count) ? response.count : undefined;
  const extent = isObject(response.extent) ? (response.extent as unknown as HonuaExtent) : null;
  return { extent, count };
}

export function normalizeObjectIds(ids: readonly (number | string)[] | string): string {
  return Array.isArray(ids) ? ids.join(",") : String(ids);
}

export function toFormBody(values: Record<string, string | number | boolean>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    params.set(key, String(value));
  }
  return params.toString();
}

export function normalizeLayerPath(path: string): string {
  return path.startsWith("/") ? path.slice(1) : path;
}

export function normalizeServicePath(path: string): string {
  return path.startsWith("/") ? path.slice(1) : path;
}

export function normalizePageSize(pageSize: number | undefined, limit: number | undefined): number {
  if (isFinitePositiveInteger(pageSize)) return pageSize;
  if (isFinitePositiveInteger(limit)) return limit;
  return 100;
}

export function normalizeMaxPages(maxPages: number | undefined): number {
  return isFinitePositiveInteger(maxPages) ? maxPages : 100;
}

export function normalizeMaxRecords(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : undefined;
}

export function normalizeOffset(offset: number | undefined): number {
  if (typeof offset !== "number" || !Number.isFinite(offset)) return 0;
  return Math.max(0, Math.trunc(offset));
}

export function withoutPagingExtraParams(
  extraParams: Record<string, string | number | boolean> | undefined,
): Record<string, string | number | boolean> | undefined {
  if (!extraParams) return undefined;
  const { resultOffset: _resultOffset, resultRecordCount: _resultRecordCount, ...rest } = extraParams;
  return rest;
}

export function grpcPageOffsetSignature(
  response: { objectIdFieldName?: string },
  features: readonly { attributes: unknown }[],
): string {
  const idField = response.objectIdFieldName;
  if (idField) {
    const objectIds = features.map((feature) => (feature.attributes as Record<string, unknown> | undefined)?.[idField]);
    if (objectIds.every((objectId) => objectId !== undefined && objectId !== null)) {
      return JSON.stringify(objectIds);
    }
  }
  return JSON.stringify(features);
}

export function normalizeTotalLimit(limit: number | undefined): number | undefined {
  return isFinitePositiveInteger(limit) ? limit : undefined;
}

export function isFinitePositiveInteger(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.trunc(value) > 0;
}

export function buildAttachmentFormData(request: {
  attachment: HonuaFeatureLayerAttachmentData;
  name?: string;
  contentType?: string;
}): FormData {
  const form = new FormData();
  if (request.attachment instanceof Blob) {
    const blob = ensureBlobType(request.attachment, request.contentType);
    const fileName = request.name ?? resolveBlobName(request.attachment);
    form.set("attachment", blob, fileName);
    return form;
  }
  const blob = new Blob([request.attachment], { type: request.contentType ?? "application/octet-stream" });
  form.set("attachment", blob, request.name ?? "attachment.txt");
  return form;
}

function resolveBlobName(blob: Blob): string {
  if ("name" in blob && typeof (blob as File).name === "string" && (blob as File).name.length > 0) {
    return (blob as File).name;
  }
  return "attachment.bin";
}

function ensureBlobType(blob: Blob, contentType: string | undefined): Blob {
  if (!contentType || blob.type === contentType) return blob;
  return new Blob([blob], { type: contentType });
}

export function extractLayerIds(metadata: unknown): number[] {
  if (!isObject(metadata) || !Array.isArray(metadata.layers)) return [];
  const ids: number[] = [];
  for (const layer of metadata.layers) {
    if (!isObject(layer)) continue;
    const parsed = Number(layer.id);
    if (Number.isFinite(parsed)) ids.push(Math.trunc(parsed));
  }
  return ids;
}
