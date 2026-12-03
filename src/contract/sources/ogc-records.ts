import type { HonuaClient } from "../../core/client.js";
import { HonuaCapabilityNotSupportedError } from "../../core/errors.js";
import { HonuaOgcCollectionMap, HonuaOgcMaps } from "../../core/ogc-maps.js";
import { HonuaOgcRecordCollection } from "../../core/ogc-records.js";
import { HonuaOgcTiles, HonuaOgcTileset } from "../../core/ogc-tiles.js";
import type { OgcRecordsSearchRequest } from "../../core/types.js";
import { type DescribePmtilesArchiveDeps, pmtilesProtocolModule } from "../pmtiles.js";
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

function requireOgcRecordsLocator(descriptor: SourceDescriptor): { collectionId: string | number } {
  const { collectionId } = descriptor.locator;
  if (collectionId === undefined || collectionId === null || collectionId === "") {
    throw new Error(`createDataset: source "${descriptor.id}" (ogc-records) requires locator.collectionId`);
  }
  return { collectionId };
}

function toOgcRecordsBbox<T>(
  spatialFilter: NonNullable<Query<T>["spatialFilter"]>,
): [number, number, number, number] | undefined {
  if (spatialFilter.geometryType !== "esriGeometryEnvelope") {
    throw new Error(
      `ogc-records: spatialFilter.geometryType "${spatialFilter.geometryType}" is not supported; only "esriGeometryEnvelope" translates to Records bbox.`,
    );
  }
  const rel = spatialFilter.spatialRel;
  if (rel !== undefined && rel !== "esriSpatialRelIntersects" && rel !== "esriSpatialRelEnvelopeIntersects") {
    throw new Error(
      `ogc-records: spatialFilter.spatialRel "${rel}" is not supported; the Records bbox parameter only expresses envelope-intersects.`,
    );
  }
  return extractEnvelopeTuple(spatialFilter.geometry);
}

function toOgcRecordsRequest<T>(
  request: Query<T> | undefined,
  descriptor: SourceDescriptor,
): Omit<OgcRecordsSearchRequest, "collectionId"> {
  if (!request) return {};
  if (request.ids !== undefined) {
    throw new HonuaCapabilityNotSupportedError("query.ids", descriptor.protocol, descriptor.id);
  }
  const sortby = formatCql2SortBy(request.orderBy);
  const bbox = request.spatialFilter ? toOgcRecordsBbox(request.spatialFilter) : undefined;
  return {
    ...buildCql2FilterParams(request, descriptor),
    ...(request.fields && request.fields.length > 0 ? { properties: [...request.fields] } : {}),
    ...(request.pagination?.limit !== undefined ? { limit: request.pagination.limit } : {}),
    ...(request.pagination?.offset !== undefined ? { offset: request.pagination.offset } : {}),
    ...(sortby !== undefined ? { sortby } : {}),
    ...(bbox !== undefined ? { bbox } : {}),
    ...(request.signal ? { signal: request.signal } : {}),
  };
}

class OgcRecordsImpl<T> implements Partial<SourceImplementation<T>> {
  public constructor(
    private readonly descriptor: SourceDescriptor,
    private readonly caps: ReadonlySet<Capability>,
    private readonly collection: HonuaOgcRecordCollection,
  ) {}

  private cap(c: Capability): void {
    ensureCapability(this.descriptor, this.caps, c);
  }

  public async query(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    if (request?.aggregation) {
      throw new HonuaCapabilityNotSupportedError("queryAggregate", this.descriptor.protocol, this.descriptor.id);
    }
    const response = await this.collection.search(toOgcRecordsRequest(request, this.descriptor));
    const features = (response.features ?? []).map(toTypedFeatureFromGeoJson<T>);
    const totalCount = response.numberMatched;
    const exceededTransferLimit = hasMoreCollectionPage({
      returned: features.length,
      totalCount,
      offset: request?.pagination?.offset,
      limit: request?.pagination?.limit,
      links: response.links,
    });
    return {
      features,
      exceededTransferLimit,
      ...(totalCount !== undefined ? { totalCount } : {}),
    };
  }

  public async queryAll(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const limit = request?.pagination?.limit;
    const records = await this.collection.searchAll({
      ...toOgcRecordsRequest(request, this.descriptor),
      ...withPagingBounds({}, limit, request?.pagination?.maxPages),
    });
    const { features, exceededTransferLimit } = applyQueryAllLimit(records.map(toTypedFeatureFromGeoJson<T>), limit);
    return { features, exceededTransferLimit, totalCount: features.length };
  }

  public async *stream(request?: Query<T>): AsyncGenerator<Result<T>, void, undefined> {
    this.cap("stream");
    const limit = request?.pagination?.limit;
    const stream = this.collection.searchStream({
      ...toOgcRecordsRequest(request, this.descriptor),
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
    const records = await this.collection.searchAll({
      ...toOgcRecordsRequest(request, this.descriptor),
      ...withPagingBounds({}, limit, request?.pagination?.maxPages),
    });
    return extractFeatureIds(records, limit);
  }
}

/** Metadata-catalog Source adapter for OGC API Records. */
export function ogcRecordsSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const { collectionId } = requireOgcRecordsLocator(normalized);
  const basePath = normalized.locator.basePath;
  const collection = new HonuaOgcRecordCollection({
    client,
    collectionId,
    ...(basePath !== undefined ? { basePath } : {}),
  });
  const caps = normalized.capabilities ?? PROTOCOL_DEFAULT_CAPABILITIES["ogc-records"];
  return makeSource<T>({
    descriptor: normalized,
    caps,
    policy,
    adapters: { "ogc-records": collection },
    impl: new OgcRecordsImpl<T>(normalized, caps, collection),
  });
}

/** Render-only Source adapter for OGC API Tiles. */
export function ogcTilesSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const { collectionId, tileMatrixSetId, basePath } = normalized.locator;
  if (collectionId === undefined || collectionId === null || collectionId === "") {
    throw new Error(`createDataset: source "${normalized.id}" (ogc-tiles) requires locator.collectionId`);
  }
  const caps = normalized.capabilities ?? PROTOCOL_DEFAULT_CAPABILITIES["ogc-tiles"];
  const adapter =
    tileMatrixSetId !== undefined && tileMatrixSetId !== ""
      ? new HonuaOgcTileset({ client, collectionId, tileMatrixSetId, ...(basePath !== undefined ? { basePath } : {}) })
      : new HonuaOgcTiles({ client, ...(basePath !== undefined ? { basePath } : {}) });
  return makeSource<T>({ descriptor: normalized, caps, policy, adapters: { "ogc-tiles": adapter } });
}

/** Tiles-only Source adapter for a PMTiles archive (`protocol: "pmtiles"`). */
export function pmtilesSource<T>(
  descriptor: SourceDescriptor,
  _client: HonuaClient,
  ...rest: [policy: CapabilityPolicy, deps?: DescribePmtilesArchiveDeps]
): CapabilityAwareSource<T> {
  const [policy, deps = {}] = rest;
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const discovered = pmtilesProtocolModule(deps).discover(normalized);
  if (discovered instanceof Promise) {
    throw new Error("pmtiles: built-in source construction requires synchronous protocol-module discovery");
  }
  const adapters: Partial<Record<AdapterKind, unknown>> = { pmtiles: discovered.adapter };
  return makeSource<T>({ descriptor: normalized, caps: discovered.capabilities, policy, adapters });
}

/** Render-only Source adapter for OGC API Maps. */
export function ogcMapsSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const basePath = normalized.locator.basePath;
  const root = new HonuaOgcMaps({ client, ...(basePath !== undefined ? { basePath } : {}) });
  const adapter =
    normalized.locator.collectionId !== undefined
      ? new HonuaOgcCollectionMap({
          client,
          collectionId: normalized.locator.collectionId,
          styleId: normalized.locator.styleId,
          ...(basePath !== undefined ? { basePath } : {}),
        })
      : root;
  const caps = normalized.capabilities ?? PROTOCOL_DEFAULT_CAPABILITIES["ogc-maps"];
  return makeSource<T>({ descriptor: normalized, caps, policy, adapters: { "ogc-maps": adapter } });
}
