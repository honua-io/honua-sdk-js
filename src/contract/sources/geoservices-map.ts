import type { HonuaClient } from "../../core/client.js";
import {
  HonuaGeometryService,
  HonuaGeoprocessingService,
  HonuaImageService,
  HonuaMapLayer,
  HonuaMapService,
} from "../../core/surfaces.js";
import type { HonuaExtent, HonuaFeature, HonuaFieldInfo } from "../../core/types.js";
import { queryFilterHasSpatial } from "../query-filter.js";
import { normalizeCapabilityDescriptor } from "../source-capability-support.js";
import {
  type AdapterKind,
  type AggregationSpec,
  type Capability,
  type CapabilityAwareSource,
  type CapabilityPolicy,
  type FeatureId,
  PROTOCOL_DEFAULT_CAPABILITIES,
  type Query,
  type RelatedQuery,
  type RelatedResult,
  type Result,
  type SourceDescriptor,
} from "../types.js";
import { aggregateResultFromUntyped, buildAggregationFields } from "./aggregation.js";
import {
  canonicalRelatedResult,
  featureLayerResultFromUntyped,
  requireGPServiceLocator,
  requireImageServiceLocator,
  requireMapServiceLocator,
  toExtentOnlyRequest,
  toFeatureLayerRequest,
  toRelatedRecordsRequest,
} from "./geoservices-helpers.js";
import {
  applyQueryAllLimit,
  extractExtentEnvelope,
  resolveSourceMaxPages,
  withRowBudget,
  withStreamPageSize,
} from "./query-helpers.js";
import { type SourceImplementation, ensureCapability, makeSource, toTypedFeature } from "./shared.js";

class MapSourceImpl<T> implements Partial<SourceImplementation<T>> {
  public constructor(
    private readonly descriptor: SourceDescriptor,
    private readonly caps: ReadonlySet<Capability>,
    private readonly layer: HonuaMapLayer,
  ) {}

  private cap(c: Capability): void {
    ensureCapability(this.descriptor, this.caps, c);
  }

  public async query(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const params = toFeatureLayerRequest(request, this.descriptor);
    if (request?.aggregation) {
      this.cap("queryAggregate");
      const { aggregateAlias, ...aggFields } = buildAggregationFields(request.aggregation);
      return aggregateResultFromUntyped<T>(await this.layer.queryFeatures({ ...params, ...aggFields }), aggregateAlias);
    }
    return featureLayerResultFromUntyped<T>(await this.layer.queryFeatures(params));
  }

  public async queryAll(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const params = withRowBudget(
      toFeatureLayerRequest(request, this.descriptor),
      request?.pagination?.limit,
      request?.pagination?.maxPages,
    );
    const typed = (await this.layer.queryFeaturesAll(params)).map(toTypedFeature<T>);
    const { features, exceededTransferLimit } = applyQueryAllLimit(typed, request?.pagination?.limit);
    return { features, exceededTransferLimit, totalCount: features.length };
  }

  public async queryAggregate(request: Query<T> & { aggregation: AggregationSpec }): Promise<Result<T>> {
    this.cap("queryAggregate");
    const params = toFeatureLayerRequest(request, this.descriptor);
    const { aggregateAlias, ...aggFields } = buildAggregationFields(request.aggregation);
    return aggregateResultFromUntyped<T>(await this.layer.queryFeatures({ ...params, ...aggFields }), aggregateAlias);
  }

  public async queryExtent(request?: Query<T>): Promise<{ extent: HonuaExtent | null; count?: number }> {
    this.cap("queryExtent");
    return extractExtentEnvelope(
      await this.layer.queryFeatures(toExtentOnlyRequest(toFeatureLayerRequest(request, this.descriptor))),
    );
  }

  public async *stream(request?: Query<T>): AsyncGenerator<Result<T>, void, undefined> {
    this.cap("stream");
    const stream = this.layer.queryFeaturesStream(
      withStreamPageSize(
        toFeatureLayerRequest(request, this.descriptor),
        request?.pagination?.limit,
        request?.pagination?.maxPages,
      ),
    );
    for await (const page of stream) {
      yield { features: page.map(toTypedFeature<T>), exceededTransferLimit: false };
    }
  }

  public async queryObjectIds(request?: Query<T>): Promise<readonly FeatureId[]> {
    this.cap("queryObjectIds");
    return this.layer.queryObjectIds(toFeatureLayerRequest(request, this.descriptor));
  }

  public async queryRelated<R>(request: RelatedQuery): Promise<RelatedResult<R>> {
    this.cap("queryRelated");
    return canonicalRelatedResult<R>(
      await this.layer.queryRelatedRecords(toRelatedRecordsRequest(request)),
      request,
      this.descriptor,
    );
  }
}

/** Adapter factory for a GeoServices MapServer layer. */
export function geoServicesMapServiceSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const { serviceId, layerId } = requireMapServiceLocator(normalized);
  const service = new HonuaMapService({ client, serviceId });
  const layer = new HonuaMapLayer({ client, serviceId, layerId });
  const caps = normalized.capabilities ?? PROTOCOL_DEFAULT_CAPABILITIES["geoservices-map-service"];
  const adapters: Partial<Record<AdapterKind, unknown>> = {
    "geoservices-map-service": service,
    "geoservices-map-layer": layer,
  };
  return makeSource<T>({
    descriptor: normalized,
    caps,
    policy,
    adapters,
    impl: new MapSourceImpl<T>(normalized, caps, layer),
  });
}

function requireImageServerCompatibleQuery<T>(request?: Query<T>): void {
  if (!request) return;
  if (request.filter !== undefined && queryFilterHasSpatial(request.filter)) {
    throw new Error(
      "geoservices-image-service: a spatial filter node is not supported on the raster catalog; the ImageServer catalog endpoint does not accept geometry / geometryType / spatialRel filters. Attribute and temporal predicates are supported; for geometry, call protocol().identify() / exportImage() on the typed escape hatch.",
    );
  }
  if (request.spatialFilter) {
    throw new Error(
      "geoservices-image-service: Query.spatialFilter is not supported on the raster catalog; the ImageServer catalog endpoint does not accept geometry / geometryType / spatialRel filters. During migration, the deprecated source-native Query.where member can constrain the catalog; otherwise call protocol().identify() / exportImage() on the typed escape hatch.",
    );
  }
  if (request.orderBy && request.orderBy.length > 0) {
    throw new Error(
      "geoservices-image-service: Query.orderBy is not supported on the raster catalog; the ImageServer catalog endpoint does not honor orderByFields. Drop orderBy or sort client-side.",
    );
  }
  if (request.fields && request.fields.length > 0) {
    throw new Error(
      "geoservices-image-service: Query.outFields is not supported on the raster catalog; the ImageServer catalog endpoint always returns the full catalog row schema. Drop outFields or project client-side.",
    );
  }
}

function resolveImagePageSize(limit: number | undefined, recordCount: number | undefined): number {
  if (typeof limit === "number" && limit > 0) return Math.max(1, Math.min(limit, 2000));
  if (typeof recordCount === "number" && recordCount > 0) return recordCount;
  return 2000;
}

class ImageSourceImpl<T> implements Partial<SourceImplementation<T>> {
  public constructor(
    private readonly descriptor: SourceDescriptor,
    private readonly caps: ReadonlySet<Capability>,
    private readonly service: HonuaImageService,
  ) {}

  private prepare<Q extends Query<T> | undefined>(cap: Capability, request: Q) {
    ensureCapability(this.descriptor, this.caps, cap);
    requireImageServerCompatibleQuery(request);
    return toFeatureLayerRequest(request, this.descriptor);
  }

  public async query(request?: Query<T>): Promise<Result<T>> {
    return featureLayerResultFromUntyped<T>(await this.service.queryRasterCatalog(this.prepare("query", request)));
  }

  public async queryAll(request?: Query<T>): Promise<Result<T>> {
    const baseParams = this.prepare("query", request);
    const limit = request?.pagination?.limit;
    const startingOffset = typeof baseParams.resultOffset === "number" ? baseParams.resultOffset : 0;
    const pageSize = resolveImagePageSize(limit, baseParams.resultRecordCount);
    const target = typeof limit === "number" && limit >= 0 ? limit + 1 : Number.POSITIVE_INFINITY;
    const collected: HonuaFeature[] = [];
    let lastFields: HonuaFieldInfo[] | undefined;
    const maxPages = resolveSourceMaxPages(request?.pagination?.maxPages);
    for (let page = 0; page < maxPages; page += 1) {
      const response = await this.service.queryRasterCatalog({
        ...baseParams,
        resultOffset: startingOffset + page * pageSize,
        resultRecordCount: pageSize,
      });
      if (response.fields) lastFields = response.fields;
      const pageFeatures = response.features ?? [];
      collected.push(...pageFeatures.slice(0, Math.min(pageFeatures.length, target - collected.length)));
      if (collected.length >= target || pageFeatures.length < pageSize) break;
    }
    const { features, exceededTransferLimit } = applyQueryAllLimit(collected.map(toTypedFeature<T>), limit);
    return {
      features,
      exceededTransferLimit,
      totalCount: features.length,
      ...(lastFields ? { fields: lastFields } : {}),
    };
  }

  public async queryExtent(request?: Query<T>): Promise<{ extent: HonuaExtent | null; count?: number }> {
    return extractExtentEnvelope(
      await this.service.queryRasterCatalog(toExtentOnlyRequest(this.prepare("queryExtent", request))),
    );
  }

  public async queryObjectIds(request?: Query<T>): Promise<readonly FeatureId[]> {
    return this.service.queryRasterCatalogObjectIds(this.prepare("queryObjectIds", request));
  }
}

/** Build a `Source` over an Esri-style ImageServer endpoint. */
export function geoServicesImageSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const { serviceId } = requireImageServiceLocator(normalized);
  const service = new HonuaImageService({ client, serviceId });
  const caps = normalized.capabilities ?? PROTOCOL_DEFAULT_CAPABILITIES["geoservices-image-service"];
  return makeSource<T>({
    descriptor: normalized,
    caps,
    policy,
    adapters: { "geoservices-image-service": service },
    impl: new ImageSourceImpl<T>(normalized, caps, service),
  });
}

/** Build a `Source` over an Esri-style Geometry Service endpoint. */
export function geoServicesGeometryServiceSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const caps = normalized.capabilities ?? PROTOCOL_DEFAULT_CAPABILITIES["geoservices-geometry-service"];
  return makeSource<T>({
    descriptor: normalized,
    caps,
    policy,
    adapters: { "geoservices-geometry-service": new HonuaGeometryService({ client }) },
  });
}

/** Build a `Source` over an Esri-style GP (geoprocessing) service. */
export function geoServicesGPServiceSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const caps = normalized.capabilities ?? PROTOCOL_DEFAULT_CAPABILITIES["geoservices-gp-service"];
  const { serviceId, taskName } = requireGPServiceLocator(normalized, caps);
  return makeSource<T>({
    descriptor: normalized,
    caps,
    policy,
    adapters: { "geoservices-gp-service": new HonuaGeoprocessingService({ client, serviceId, taskName }) },
  });
}
