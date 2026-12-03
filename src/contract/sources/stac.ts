import type { HonuaClient } from "../../core/client.js";
import { HonuaCapabilityNotSupportedError } from "../../core/errors.js";
import { geoServicesGeometryToGeoJSON } from "../../core/geoservices-geojson.js";
import { HonuaStacStaticCatalog, type StacStaticSearchParams } from "../../core/stac-static.js";
import { HonuaStacSearch } from "../../core/stac.js";
import type { HonuaStacItemResponse, StacSearchRequest } from "../../core/types.js";
import { normalizeCapabilityDescriptor } from "../source-capability-support.js";
import {
  type AdapterKind,
  type Capability,
  type CapabilityAwareSource,
  type CapabilityPolicy,
  type FeatureId,
  PROTOCOL_DEFAULT_CAPABILITIES,
  type Query,
  type Result,
  type SourceDescriptor,
} from "../types.js";
import {
  applyQueryAllLimit,
  buildCql2FilterParams,
  extractEnvelopeTuple,
  formatCql2SortBy,
  hasMoreCollectionPage,
  resolveSourceMaxPages,
  withPagingBounds,
} from "./query-helpers.js";
import {
  type SourceImplementation,
  ensureCapability,
  extractFeatureIds,
  makeSource,
  toTypedFeatureFromGeoJson,
} from "./shared.js";

function toStacIntersectsGeometry(geometry: Record<string, unknown>): Record<string, unknown> | null {
  if (typeof geometry.type === "string" && (geometry.coordinates !== undefined || geometry.geometries !== undefined)) {
    return geometry;
  }
  const converted = geoServicesGeometryToGeoJSON(geometry);
  return converted === null ? null : (converted as unknown as Record<string, unknown>);
}

function buildStacSpatialParams<T>(
  spatialFilter: NonNullable<Query<T>["spatialFilter"]>,
): Pick<StacSearchRequest, "bbox" | "intersects"> {
  if (spatialFilter.geometryType === "esriGeometryEnvelope") {
    const bbox = extractEnvelopeTuple(spatialFilter.geometry);
    return bbox ? { bbox } : {};
  }
  const rel = spatialFilter.spatialRel;
  if (rel !== undefined && rel !== "esriSpatialRelIntersects" && rel !== "esriSpatialRelEnvelopeIntersects") {
    throw new Error(
      `stac: spatialFilter.spatialRel "${rel}" is not supported; STAC search only expresses an intersects predicate.`,
    );
  }
  const geometry = toStacIntersectsGeometry(spatialFilter.geometry);
  if (geometry === null) {
    throw new Error(
      `stac: spatialFilter.geometryType "${spatialFilter.geometryType}" could not be converted to a GeoJSON geometry for STAC intersects.`,
    );
  }
  return { intersects: geometry };
}

function toStacRequest<T>(
  request: Query<T> | undefined,
  collectionScope: string | number | undefined,
  descriptor: SourceDescriptor,
): StacSearchRequest {
  const filterParams = request ? buildCql2FilterParams(request, descriptor) : {};
  const sortby = formatCql2SortBy(request?.orderBy);
  const spatialParams = request?.spatialFilter ? buildStacSpatialParams(request.spatialFilter) : {};
  return {
    ...filterParams,
    ...(request?.ids !== undefined ? { ids: request.ids.map(String) } : {}),
    ...(request?.fields && request.fields.length > 0 ? { fields: { include: [...request.fields] } } : {}),
    ...(request?.pagination?.limit !== undefined ? { limit: request.pagination.limit } : {}),
    ...(request?.pagination?.offset !== undefined ? { offset: request.pagination.offset } : {}),
    ...(sortby !== undefined ? { sortby } : {}),
    ...spatialParams,
    ...(collectionScope !== undefined && collectionScope !== "" ? { collections: [String(collectionScope)] } : {}),
    ...(request?.signal ? { signal: request.signal } : {}),
  };
}

function toStacStaticParams(request: StacSearchRequest, descriptor: SourceDescriptor): StacStaticSearchParams {
  if (request.ids !== undefined) {
    throw new HonuaCapabilityNotSupportedError("query.ids", descriptor.protocol, descriptor.id);
  }
  if (request.intersects !== undefined) {
    throw new Error(
      "stac-static: an `intersects` geometry filter is not supported by static catalog traversal; use an envelope spatial filter.",
    );
  }
  if (request.filter !== undefined) {
    throw new Error(
      "stac-static: a CQL2 attribute filter (Query.filter or Query.where) is not supported by static catalog traversal; use a STAC API endpoint or filter client-side after the result lands.",
    );
  }
  return {
    ...(request.collections && request.collections.length > 0 ? { collections: request.collections } : {}),
    ...(request.bbox ? { bbox: request.bbox } : {}),
    ...(request.datetime !== undefined ? { datetime: request.datetime } : {}),
    ...(request.limit !== undefined ? { limit: request.limit } : {}),
    ...(request.signal ? { signal: request.signal } : {}),
  };
}

interface StacDeps {
  readonly descriptor: SourceDescriptor;
  readonly caps: ReadonlySet<Capability>;
  readonly stac: HonuaStacSearch;
  readonly staticCatalog: HonuaStacStaticCatalog | undefined;
  readonly collectionScope: string | number | undefined;
}

class StacSourceImpl<T> implements Partial<SourceImplementation<T>> {
  public constructor(private readonly deps: StacDeps) {}

  private cap(c: Capability): void {
    ensureCapability(this.deps.descriptor, this.deps.caps, c);
  }

  private async negotiate(request?: Query<T>): Promise<StacSearchRequest> {
    const { collectionScope, descriptor, staticCatalog, stac } = this.deps;
    const stacRequest = toStacRequest(request, collectionScope, descriptor);
    return !staticCatalog && (await stac.supportsPostSearch()) ? { ...stacRequest, usePost: true } : stacRequest;
  }

  private async fetchItems(
    request: Query<T> | undefined,
    limit: number | undefined,
  ): Promise<readonly HonuaStacItemResponse[]> {
    const { collectionScope, descriptor, staticCatalog, stac } = this.deps;
    if (staticCatalog) {
      const response = await staticCatalog.search(
        toStacStaticParams(toStacRequest(request, collectionScope, descriptor), descriptor),
      );
      return response.features ?? [];
    }
    if (request?.ids !== undefined && request.ids.length === 0) return [];
    return stac.searchAll({
      ...(await this.negotiate(request)),
      ...withPagingBounds({}, limit, request?.pagination?.maxPages),
    });
  }

  public async query(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const { descriptor, staticCatalog, stac } = this.deps;
    if (request?.aggregation) {
      throw new HonuaCapabilityNotSupportedError("queryAggregate", descriptor.protocol, descriptor.id);
    }
    if (!staticCatalog && request?.ids !== undefined && request.ids.length === 0) {
      return { features: [], exceededTransferLimit: false, totalCount: 0 };
    }
    const stacRequest = await this.negotiate(request);
    const response = staticCatalog
      ? await staticCatalog.search(toStacStaticParams(stacRequest, descriptor))
      : await stac.search(stacRequest);
    const features = (response.features ?? []).map(toTypedFeatureFromGeoJson<T>);
    const totalCount = response.numberMatched ?? response.context?.matched;
    const exceededTransferLimit = hasMoreCollectionPage({
      returned: features.length,
      totalCount,
      offset: request?.pagination?.offset,
      limit: request?.pagination?.limit ?? response.context?.limit,
      links: response.links,
    });
    return { features, exceededTransferLimit, totalCount };
  }

  public async queryAll(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const limit = request?.pagination?.limit;
    const items = await this.fetchItems(request, limit);
    const { features, exceededTransferLimit } = applyQueryAllLimit(items.map(toTypedFeatureFromGeoJson<T>), limit);
    return { features, exceededTransferLimit, totalCount: features.length };
  }

  public async *stream(request?: Query<T>): AsyncGenerator<Result<T>, void, undefined> {
    this.cap("stream");
    const { collectionScope, descriptor, staticCatalog, stac } = this.deps;
    const limit = request?.pagination?.limit;
    if (staticCatalog) {
      const response = await staticCatalog.search(
        toStacStaticParams(toStacRequest(request, collectionScope, descriptor), descriptor),
      );
      yield { features: (response.features ?? []).map(toTypedFeatureFromGeoJson<T>), exceededTransferLimit: false };
      return;
    }
    if (request?.ids !== undefined && request.ids.length === 0) return;
    const stream = stac.searchStream({
      ...(await this.negotiate(request)),
      pageSize: limit !== undefined ? Math.max(1, limit) : undefined,
      maxPages: resolveSourceMaxPages(request?.pagination?.maxPages),
    });
    for await (const page of stream) {
      yield { features: page.map(toTypedFeatureFromGeoJson<T>), exceededTransferLimit: false };
    }
  }

  public async queryObjectIds(request?: Query<T>): Promise<readonly FeatureId[]> {
    this.cap("queryObjectIds");
    const limit = request?.pagination?.limit;
    return extractFeatureIds(await this.fetchItems(request, limit), limit);
  }
}

/**
 * Adapter factory for a STAC API search endpoint.
 */
export function stacSearchSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const layout = normalized.locator.layout;
  const stacBasePath = layout === "stac-api" ? "" : undefined;
  const stac = new HonuaStacSearch({ client, ...(stacBasePath !== undefined ? { basePath: stacBasePath } : {}) });
  const staticCatalog =
    layout === "stac-static"
      ? new HonuaStacStaticCatalog(client, normalized.locator.url, normalized.locator.stacStatic)
      : undefined;
  const caps = normalized.capabilities ?? PROTOCOL_DEFAULT_CAPABILITIES.stac;
  const adapters: Partial<Record<AdapterKind, unknown>> = { stac };
  return makeSource<T>({
    descriptor: normalized,
    caps,
    policy,
    adapters,
    impl: new StacSourceImpl<T>({
      descriptor: normalized,
      caps,
      stac,
      staticCatalog,
      collectionScope: normalized.locator.collectionId,
    }),
  });
}
