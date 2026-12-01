import type { HonuaClient } from "../../core/client.js";
import { HonuaCapabilityNotSupportedError } from "../../core/errors.js";
import { executeWmsFeatureInfo, resolveWmsQueryCrs } from "../../core/wms-feature-info.js";
import type { WmsFeatureInfoRequest } from "../../core/wms-types.js";
import { HonuaWms, HonuaWmsLayer, parseWmsLayerNames } from "../../core/wms.js";
import { HonuaWmts, HonuaWmtsLayer, HonuaWmtsTileset } from "../../core/wmts.js";
import { normalizeCapabilityDescriptor } from "../source-capability-support.js";
import {
  type AdapterKind,
  type Capabilities,
  type CapabilityAwareSource,
  type CapabilityPolicy,
  type FeatureInfoRequestBinding,
  PROTOCOL_DEFAULT_CAPABILITIES,
  type Query,
  type Result,
  type SourceDescriptor,
} from "../types.js";
import { ensureCapability, makeSource } from "./shared.js";

/**
 * Radius of the envelope drawn around the queried point for WMS GetFeatureInfo.
 */
const WMS_FEATURE_INFO_POINT_RADIUS = 0.0001;

function requireWmsLocator(descriptor: SourceDescriptor): { serviceId: string } {
  const { serviceId } = descriptor.locator;
  if (typeof serviceId !== "string" || serviceId.length === 0) {
    throw new Error(`createDataset: source "${descriptor.id}" (wms) requires locator.serviceId`);
  }
  return { serviceId };
}

function wmsRequireLayers(descriptor: SourceDescriptor, locatorTypeName: string | undefined): readonly string[] {
  const parsed = parseWmsLayerNames(locatorTypeName);
  if (parsed.length === 0) {
    throw new Error(
      `createDataset: source "${descriptor.id}" (wms) requires locator.typeName (the WMS LAYER name) for canonical query()`,
    );
  }
  return parsed;
}

function requireWmsFilterCompatibility<T>(descriptor: SourceDescriptor, request: Query<T>): void {
  if (request.aggregation) {
    throw new HonuaCapabilityNotSupportedError("queryAggregate", descriptor.protocol, descriptor.id);
  }
  if (typeof request.where === "string" && request.where.length > 0) {
    throw new Error(
      `wms: Query.where is not supported on GetFeatureInfo for source "${descriptor.id}"; WMS has no SQL/CQL filter on the wire. Pre-filter via Query.spatialFilter (point) or use a tabular protocol.`,
    );
  }
  if (request.filter !== undefined) {
    throw new HonuaCapabilityNotSupportedError("filter", descriptor.protocol, descriptor.id);
  }
  if (request.temporalFilter !== undefined) {
    throw new HonuaCapabilityNotSupportedError("temporalFilter", descriptor.protocol, descriptor.id);
  }
}

function requireWmsShapingCompatibility<T>(descriptor: SourceDescriptor, request: Query<T>): void {
  if (request.outFields && request.outFields.length > 0) {
    throw new Error(
      `wms: Query.outFields is not supported on GetFeatureInfo for source "${descriptor.id}"; the server returns the layer's full attribute schema. Project client-side after the result lands.`,
    );
  }
  if (request.orderBy && request.orderBy.length > 0) {
    throw new Error(
      `wms: Query.orderBy is not supported on GetFeatureInfo for source "${descriptor.id}"; the server has no sort surface. Sort client-side after the result lands.`,
    );
  }
  if (typeof request.pagination?.offset === "number" && request.pagination.offset > 0) {
    throw new Error(
      `wms: Query.pagination.offset is not supported on GetFeatureInfo for source "${descriptor.id}"; the request returns at most FEATURE_COUNT records and does not paginate. Drop pagination.offset.`,
    );
  }
  if (request.returnGeometry === false) {
    throw new Error(
      `wms: Query.returnGeometry=false is not supported on GetFeatureInfo for source "${descriptor.id}"; the server controls geometry inclusion via INFO_FORMAT and the layer template. Drop returnGeometry or strip geometry client-side.`,
    );
  }
  if (request.outSr !== undefined) {
    throw new Error(
      `wms: Query.outSr is not supported on GetFeatureInfo for source "${descriptor.id}"; honua-server projects the response in the request CRS and has no separate output-SR knob. Stamp the spatial filter geometry's spatialReference with the desired CRS instead, or reproject the result client-side.`,
    );
  }
}

function requireWmsCompatibleQuery<T>(descriptor: SourceDescriptor, request: Query<T> | undefined): void {
  if (!request) return;
  requireWmsFilterCompatibility(descriptor, request);
  requireWmsShapingCompatibility(descriptor, request);
}

function wmsCrsFromGeometrySpatialReference(spatialReference: unknown): string {
  if (spatialReference && typeof spatialReference === "object") {
    const sr = spatialReference as { wkid?: unknown; latestWkid?: unknown; wkt?: unknown };
    if (typeof sr.latestWkid === "number" && Number.isFinite(sr.latestWkid)) {
      return `EPSG:${sr.latestWkid}`;
    }
    if (typeof sr.wkid === "number" && Number.isFinite(sr.wkid)) {
      return `EPSG:${sr.wkid}`;
    }
    if (typeof sr.wkt === "string" && sr.wkt.trim().length > 0) {
      return sr.wkt.trim();
    }
  }
  return "CRS:84";
}

function wmsExtractPointFromQuery<T>(
  request: Query<T> | undefined,
  descriptor: SourceDescriptor,
): { x: number; y: number; crs: string } {
  const filter = request?.spatialFilter;
  if (!filter || filter.geometryType !== "esriGeometryPoint") {
    throw new HonuaCapabilityNotSupportedError("query", descriptor.protocol, descriptor.id);
  }
  const geom = filter.geometry as
    | { x?: unknown; y?: unknown; coordinates?: unknown; spatialReference?: unknown }
    | undefined;
  const crs = wmsCrsFromGeometrySpatialReference(geom?.spatialReference);
  if (geom && typeof geom.x === "number" && typeof geom.y === "number") {
    return { x: geom.x, y: geom.y, crs };
  }
  if (geom && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    const [x, y] = geom.coordinates as readonly unknown[];
    if (typeof x === "number" && typeof y === "number") return { x, y, crs };
  }
  throw new HonuaCapabilityNotSupportedError("query", descriptor.protocol, descriptor.id);
}

function wmsPointFeatureInfoRequest<T>(options: {
  readonly layers: readonly string[];
  readonly styleId: string | undefined;
  readonly crs: string;
  readonly x: number;
  readonly y: number;
  readonly request: Query<T> | undefined;
}): WmsFeatureInfoRequest {
  const radius = WMS_FEATURE_INFO_POINT_RADIUS;
  const featureCount = options.request?.pagination?.limit;
  const signal = options.request?.signal;
  return {
    layers: [...options.layers],
    ...(options.styleId !== undefined ? { styles: [options.styleId] } : {}),
    queryLayers: [...options.layers],
    crs: options.crs,
    bbox: [options.x - radius, options.y - radius, options.x + radius, options.y + radius],
    width: 1,
    height: 1,
    i: 0,
    j: 0,
    ...(featureCount !== undefined ? { featureCount } : {}),
    ...(signal ? { signal } : {}),
  };
}

function buildWmsFeatureInfoImpl<T>(runQuery: (request: Query<T> | undefined) => Promise<Result<T>>) {
  return { query: runQuery, queryAll: runQuery };
}

interface StandaloneWmsInput {
  readonly descriptor: SourceDescriptor;
  readonly binding: FeatureInfoRequestBinding;
  readonly client: HonuaClient;
  readonly policy: CapabilityPolicy;
  readonly caps: Capabilities;
}

function standaloneWmsSource<T>(input: StandaloneWmsInput): CapabilityAwareSource<T> {
  const { descriptor, binding, client, policy, caps } = input;
  const layerName = descriptor.locator.typeName;
  const styleId = descriptor.locator.styleId;
  const runQuery = async (request: Query<T> | undefined): Promise<Result<T>> => {
    ensureCapability(descriptor, caps, "query");
    requireWmsCompatibleQuery(descriptor, request);
    const layers = wmsRequireLayers(descriptor, layerName);
    const point = wmsExtractPointFromQuery(request, descriptor);
    const crs = resolveWmsQueryCrs(binding.crs, point.crs);
    if (crs === undefined) {
      throw new HonuaCapabilityNotSupportedError(
        "query",
        descriptor.protocol,
        `${descriptor.id} (GetFeatureInfo CRS "${point.crs}" is not one of the layer's reviewed CRS identifiers: ${binding.crs.join(", ")})`,
      );
    }
    const features = await executeWmsFeatureInfo<T>(client, {
      binding: { url: binding.url, format: binding.format },
      request: wmsPointFeatureInfoRequest({ layers, styleId, crs, x: point.x, y: point.y, request }),
      sourceId: descriptor.id,
    });
    return { features, exceededTransferLimit: false };
  };
  return makeSource<T>({ descriptor, caps, policy, adapters: {}, impl: buildWmsFeatureInfoImpl<T>(runQuery) });
}

function buildFirstPartyWmsAdapters(
  client: HonuaClient,
  serviceId: string,
  descriptor: SourceDescriptor,
): Partial<Record<AdapterKind, unknown>> {
  const root = new HonuaWms({ client, serviceId });
  const adapters: Partial<Record<AdapterKind, unknown>> = { wms: root };
  const parsedLayers = parseWmsLayerNames(descriptor.locator.typeName);
  if (parsedLayers.length === 1) {
    const styleId = descriptor.locator.styleId;
    adapters["wms-layer"] = new HonuaWmsLayer({
      client,
      serviceId,
      layerName: parsedLayers[0]!,
      ...(typeof styleId === "string" ? { defaultStyleId: styleId } : {}),
    });
  }
  return adapters;
}

function buildThirdPartyWmsSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const advertisedCaps = descriptor.capabilities ?? PROTOCOL_DEFAULT_CAPABILITIES.wms;
  const featureInfoBinding = descriptor.locator.featureInfo;
  if (descriptor.locator.raster?.kind !== "wms-kvp" && featureInfoBinding?.kind !== "wms-kvp") {
    requireWmsLocator(descriptor);
  }
  if (featureInfoBinding?.kind !== "wms-kvp" || !advertisedCaps.has("query")) {
    const caps = new Set([...advertisedCaps].filter((capability) => capability !== "query"));
    const adjusted = { ...descriptor, capabilities: caps };
    return makeSource<T>({ descriptor: adjusted, caps, policy, adapters: {} });
  }
  return standaloneWmsSource<T>({
    descriptor: { ...descriptor, capabilities: advertisedCaps },
    binding: featureInfoBinding,
    client,
    policy,
    caps: advertisedCaps,
  });
}

/**
 * Adapter factory for a WMS 1.3.0 endpoint.
 */
export function wmsSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const normalized = normalizeCapabilityDescriptor(descriptor);
  if (typeof normalized.locator.serviceId !== "string" || normalized.locator.serviceId.length === 0) {
    return buildThirdPartyWmsSource<T>(normalized, client, policy);
  }
  const { serviceId } = requireWmsLocator(normalized);
  const layerName = normalized.locator.typeName;
  const styleId = normalized.locator.styleId;
  const caps = normalized.capabilities ?? PROTOCOL_DEFAULT_CAPABILITIES.wms;
  const adapters = buildFirstPartyWmsAdapters(client, serviceId, normalized);
  const runQuery = async (request: Query<T> | undefined): Promise<Result<T>> => {
    ensureCapability(normalized, caps, "query");
    requireWmsCompatibleQuery(normalized, request);
    const layers = wmsRequireLayers(normalized, layerName);
    const point = wmsExtractPointFromQuery(request, normalized);
    const response = await client.getWmsFeatureInfo<T>({
      serviceId,
      ...wmsPointFeatureInfoRequest({ layers, styleId, crs: point.crs, x: point.x, y: point.y, request }),
      infoFormat: "application/json",
    });
    return { features: response.features ?? [], exceededTransferLimit: false };
  };
  return makeSource<T>({
    descriptor: normalized,
    caps,
    policy,
    adapters,
    impl: buildWmsFeatureInfoImpl<T>(runQuery),
  });
}

function buildWmtsAdapters(
  client: HonuaClient,
  serviceId: string,
  descriptor: SourceDescriptor,
): Partial<Record<AdapterKind, unknown>> {
  const layerName = descriptor.locator.typeName;
  const tileMatrixSetId = descriptor.locator.tileMatrixSetId ?? "WebMercatorQuad";
  const styleId = descriptor.locator.styleId ?? "default";
  const adapters: Partial<Record<AdapterKind, unknown>> = { wmts: new HonuaWmts({ client, serviceId }) };
  if (typeof layerName === "string" && layerName.length > 0) {
    adapters["wmts-layer"] = new HonuaWmtsLayer({
      client,
      serviceId,
      layerName,
      defaultStyleId: styleId,
      defaultTileMatrixSetId: tileMatrixSetId,
    });
    adapters["wmts-tileset"] = new HonuaWmtsTileset({ client, serviceId, layerName, styleId, tileMatrixSetId });
  }
  return adapters;
}

/** Adapter factory for a WMTS 1.0.0 endpoint. */
export function wmtsSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const caps = normalized.capabilities ?? PROTOCOL_DEFAULT_CAPABILITIES.wmts;
  const { serviceId, raster } = normalized.locator;
  if (typeof serviceId !== "string" || serviceId.length === 0) {
    if (raster?.kind !== "wmts-kvp" && raster?.kind !== "wmts-template") {
      throw new Error(`createDataset: source "${normalized.id}" (wmts) requires locator.serviceId`);
    }
    return makeSource<T>({ descriptor: normalized, caps, policy, adapters: {} });
  }
  return makeSource<T>({
    descriptor: normalized,
    caps,
    policy,
    adapters: buildWmtsAdapters(client, serviceId, normalized),
  });
}
