import type { HonuaClient } from "../../core/client.js";
import { ogcAggregateQuery } from "../../core/ogc-aggregate.js";
import { HonuaOgcFeatureCollection } from "../../core/surfaces.js";
import type { HonuaExtent, HonuaOgcFeatureResponse, HonuaTypedFeature, OgcItemsRequest } from "../../core/types.js";
import { queryIrSourceIdentity } from "../../query-planner/ir.js";
import {
  compileOgcApiFeaturesQuery,
  ogcItemsRequestFromCompiled,
  registerOgcCompiledPlanExecutor,
} from "../../query-planner/ogc-features.js";
import type { CanonicalQuery, OgcApiFeaturesCompiledQueryV1 } from "../../query-planner/types.js";
import { normalizeCapabilityDescriptor } from "../source-capability-support.js";
import {
  type AdapterKind,
  type AggregationSpec,
  type Capability,
  type CapabilityAwareSource,
  type CapabilityPolicy,
  type DegradedReason,
  type EditEnvelope,
  type EditOutcome,
  type EditResult,
  type FeatureId,
  PROTOCOL_DEFAULT_CAPABILITIES,
  type Query,
  type Result,
  type SourceDescriptor,
  type SourceLocator,
} from "../types.js";
import type { OgcFeaturesAggregateAdapter } from "../widget-source-figures.js";
import { clientSideAggregate } from "./aggregation.js";
import {
  applyQueryAllLimit,
  computeExtentFromFeatures,
  hasExtentFilter,
  hasMoreCollectionPage,
  ogcGeometryProperty,
  queryFilterContext,
  withUnboundedMaxPages,
} from "./query-helpers.js";
import {
  type SourceImplementation,
  editErrorFromCatch,
  ensureCapability,
  ensureCapabilityOrFallback,
  extractFeatureIds,
  featureToGeoJsonFeature,
  makeSource,
  toTypedFeatureFromGeoJson,
} from "./shared.js";

function requireOgcLocator(descriptor: SourceDescriptor): { collectionId: string | number } {
  const { collectionId } = descriptor.locator;
  if (collectionId === undefined || collectionId === null || collectionId === "") {
    throw new Error(`createDataset: source "${descriptor.id}" (ogc-features) requires locator.collectionId`);
  }
  return { collectionId };
}

function ogcFeaturesLayoutMode(layout: SourceLocator["layout"]): "ogc-api" | "auto" | undefined {
  if (layout === "ogc-api" || layout === "auto") return layout;
  return undefined;
}

function normalizeNonNegativeInt(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : undefined;
}

function toCanonicalOgcPagination<T>(
  pagination: Query<T>["pagination"],
  stripPagination?: boolean,
): CanonicalQuery["pagination"] {
  if (stripPagination || !pagination) return undefined;
  const offset = normalizeNonNegativeInt(pagination.offset);
  const limit = normalizeNonNegativeInt(pagination.limit);
  if (offset === undefined && limit === undefined) return undefined;
  return { ...(offset !== undefined ? { offset } : {}), ...(limit !== undefined ? { limit } : {}) };
}

function toCanonicalOgcSpatialFilter<T>(spatialFilter: Query<T>["spatialFilter"]): CanonicalQuery["spatialFilter"] {
  if (!spatialFilter) return undefined;
  return {
    geometry: spatialFilter.geometry as NonNullable<CanonicalQuery["spatialFilter"]>["geometry"],
    geometryType: spatialFilter.geometryType,
    ...(spatialFilter.spatialRel ? { spatialRel: spatialFilter.spatialRel } : {}),
  };
}

function toCanonicalOgcRuntimeQuery<T>(
  request: Query<T> | undefined,
  options: { readonly stripPagination?: boolean } = {},
): CanonicalQuery {
  if (!request) return {};
  const pagination = toCanonicalOgcPagination(request.pagination, options.stripPagination);
  const spatialFilter = toCanonicalOgcSpatialFilter(request.spatialFilter);
  const orderBy =
    request.orderBy && request.orderBy.length > 0
      ? request.orderBy.map((sort) => ({ field: sort.field, direction: sort.direction ?? "asc" }))
      : undefined;
  return {
    ...(request.where !== undefined && request.where !== ""
      ? { where: { kind: "source-native" as const, expression: request.where } }
      : {}),
    ...(request.filter !== undefined ? { filter: request.filter } : {}),
    ...(request.temporalFilter !== undefined ? { temporalFilter: request.temporalFilter } : {}),
    ...(spatialFilter ? { spatialFilter } : {}),
    ...(request.fields && request.fields.length > 0 ? { fields: [...request.fields] } : {}),
    ...(request.ids && request.ids.length > 0 ? { ids: [...request.ids] } : {}),
    ...(orderBy ? { orderBy } : {}),
    ...(pagination ? { pagination } : {}),
    ...(request.includeGeometry !== undefined ? { includeGeometry: request.includeGeometry } : {}),
    ...(request.crs !== undefined ? { crs: request.crs } : {}),
  };
}

function compileOgcSourceRequest<T>(
  request: Query<T> | undefined,
  descriptor: SourceDescriptor,
  options: { readonly operation?: "query" | "queryAll"; readonly stripPagination?: boolean } = {},
): OgcApiFeaturesCompiledQueryV1 {
  const sourceIdentity = queryIrSourceIdentity(descriptor);
  const canonical = toCanonicalOgcRuntimeQuery(request, { stripPagination: options.stripPagination });
  const filterCtx = queryFilterContext(descriptor, ogcGeometryProperty(descriptor));
  const compiled = compileOgcApiFeaturesQuery(sourceIdentity, canonical, filterCtx);
  if (options.operation === "queryAll" && compiled.limit !== undefined) {
    return { ...compiled, limit: compiled.limit + 1 };
  }
  return compiled;
}

function toOgcRequest<T>(
  request: Query<T> | undefined,
  descriptor: SourceDescriptor,
  options: { readonly operation?: "query" | "queryAll"; readonly stripPagination?: boolean } = {},
): Omit<OgcItemsRequest, "collectionId"> {
  if (!request) return {};
  const compiled = compileOgcSourceRequest(request, descriptor, options);
  const wire = ogcItemsRequestFromCompiled(compiled, request.signal);
  // Preserve explicit empty `where: ""` filter parameter only when caller supplied no other filter.
  if (request.where === "" && wire.filter === undefined) {
    return { ...wire, filter: "", filterLang: "cql2-text" };
  }
  return wire;
}

function toOgcMaterializedRequest<T>(
  request: Query<T> | undefined,
  descriptor: SourceDescriptor,
): Omit<OgcItemsRequest, "collectionId"> {
  return toOgcRequest(request, descriptor, { stripPagination: true });
}

function mapOgcFeatures<T>(
  rawFeatures: readonly HonuaOgcFeatureResponse[],
  includeGeometry: boolean | undefined,
): HonuaTypedFeature<T>[] {
  if (includeGeometry === false) {
    return rawFeatures.map((feature) => ({
      attributes: (feature.properties ?? {}) as T,
      geometry: null,
    }));
  }
  return rawFeatures.map(toTypedFeatureFromGeoJson<T>);
}

async function applyOgcAdd<T>(
  collection: HonuaOgcFeatureCollection,
  add: NonNullable<EditEnvelope<T>["adds"]>[number],
  signal?: AbortSignal,
): Promise<EditOutcome> {
  try {
    const created = await collection.createItem({
      feature: featureToGeoJsonFeature(add),
      ...(signal ? { signal } : {}),
    });
    return { id: created.id as FeatureId | undefined, success: true };
  } catch (err) {
    return { success: false, error: editErrorFromCatch(err) };
  }
}

async function applyOgcUpdate<T>(
  collection: HonuaOgcFeatureCollection,
  update: NonNullable<EditEnvelope<T>["updates"]>[number],
  signal?: AbortSignal,
): Promise<EditOutcome> {
  if (update.id === undefined || update.id === null) {
    return { success: false, error: { code: 400, description: "update.id is required" } };
  }
  try {
    await collection.replaceItem({
      featureId: update.id,
      feature: featureToGeoJsonFeature(update),
      ...(signal ? { signal } : {}),
    });
    return { id: update.id, success: true };
  } catch (err) {
    return { id: update.id, success: false, error: editErrorFromCatch(err) };
  }
}

async function applyOgcDelete(
  collection: HonuaOgcFeatureCollection,
  id: FeatureId,
  signal?: AbortSignal,
): Promise<EditOutcome> {
  try {
    await collection.deleteItem({ featureId: id, ...(signal ? { signal } : {}) });
    return { id, success: true };
  } catch (err) {
    return { id, success: false, error: editErrorFromCatch(err) };
  }
}

interface OgcDeps {
  readonly descriptor: SourceDescriptor;
  readonly caps: ReadonlySet<Capability>;
  readonly policy: CapabilityPolicy;
  readonly collection: HonuaOgcFeatureCollection;
}

class OgcFeaturesImpl<T> implements Partial<SourceImplementation<T>> {
  public constructor(private readonly deps: OgcDeps) {}

  private cap(c: Capability): void {
    ensureCapability(this.deps.descriptor, this.deps.caps, c);
  }

  private capOrFallback(capability: Capability): void {
    const { descriptor, caps, policy } = this.deps;
    ensureCapabilityOrFallback({ descriptor, caps, capability, policy });
  }

  public async executeCompiledPlan<U = T>(input: {
    readonly compiled: OgcApiFeaturesCompiledQueryV1;
    readonly operation: "query" | "queryAll";
    readonly query: CanonicalQuery;
    readonly signal?: AbortSignal;
  }): Promise<Result<U>> {
    this.cap("query");
    const { collection } = this.deps;
    const wire = ogcItemsRequestFromCompiled(input.compiled, input.signal);
    if (input.operation === "query") {
      const response = await collection.items(wire);
      const features = mapOgcFeatures<U>(response.features, input.query.includeGeometry);
      const totalCount = response.numberMatched;
      const exceededTransferLimit = hasMoreCollectionPage({
        returned: features.length,
        totalCount,
        offset: input.compiled.offset,
        limit: input.compiled.limit,
        links: response.links,
      });
      return { features, exceededTransferLimit, totalCount };
    }
    const all = await collection.itemsAll(withUnboundedMaxPages(wire));
    const { features, exceededTransferLimit } = applyQueryAllLimit(
      mapOgcFeatures<U>(all, input.query.includeGeometry),
      input.query.pagination?.limit,
    );
    return { features, exceededTransferLimit, totalCount: features.length };
  }

  public async query(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const { descriptor, collection } = this.deps;
    if (request?.aggregation) this.capOrFallback("queryAggregate");
    const response = await collection.items(toOgcRequest(request, descriptor));
    const features = mapOgcFeatures<T>(response.features, request?.includeGeometry);
    const totalCount = response.numberMatched;
    const exceededTransferLimit = hasMoreCollectionPage({
      returned: features.length,
      totalCount,
      offset: request?.pagination?.offset,
      limit: request?.pagination?.limit,
      links: response.links,
    });
    if (!request?.aggregation) return { features, exceededTransferLimit, totalCount };
    const degraded: DegradedReason[] = [
      {
        capability: "queryAggregate",
        reason:
          "OGC API Features does not expose server-side aggregation; aggregating client-side over the returned page.",
        protocol: "ogc-features",
        sourceId: descriptor.id,
      },
    ];
    return {
      features,
      exceededTransferLimit,
      totalCount,
      aggregateRows: clientSideAggregate(features, request.aggregation),
      degraded,
    };
  }

  public async queryAll(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const { descriptor, collection } = this.deps;
    const limit = request?.pagination?.limit;
    const ogcRequest = toOgcRequest(request, descriptor, { operation: "queryAll" });
    const all = await collection.itemsAll(withUnboundedMaxPages(ogcRequest, request?.pagination?.maxPages));
    const { features, exceededTransferLimit } = applyQueryAllLimit(
      mapOgcFeatures<T>(all, request?.includeGeometry),
      limit,
    );
    return { features, exceededTransferLimit, totalCount: features.length };
  }

  public async queryAggregate(request: Query<T> & { aggregation: AggregationSpec }): Promise<Result<T>> {
    this.capOrFallback("queryAggregate");
    const { descriptor, collection } = this.deps;
    const all = await collection.itemsAll(
      withUnboundedMaxPages(toOgcMaterializedRequest(request, descriptor), request.pagination?.maxPages),
    );
    const features = mapOgcFeatures<T>(all, request.includeGeometry);
    return {
      features,
      exceededTransferLimit: false,
      totalCount: features.length,
      aggregateRows: clientSideAggregate(features, request.aggregation),
      degraded: [
        {
          capability: "queryAggregate",
          reason: "OGC API Features aggregation evaluated client-side over the materialized result set.",
          protocol: "ogc-features",
          sourceId: descriptor.id,
        },
      ],
    };
  }

  public async queryExtent(request?: Query<T>): Promise<{ extent: HonuaExtent | null; count?: number }> {
    this.capOrFallback("queryExtent");
    const { descriptor, collection } = this.deps;
    if (!hasExtentFilter(request) && request?.crs === undefined) {
      const bbox = (await collection.metadata()).extent?.spatial?.bbox?.[0];
      if (!bbox || bbox.length < 4) return { extent: null };
      return { extent: { xmin: bbox[0], ymin: bbox[1], xmax: bbox[2], ymax: bbox[3] } };
    }
    return computeExtentFromFeatures(
      await collection.itemsAll(
        withUnboundedMaxPages(toOgcMaterializedRequest(request, descriptor), request?.pagination?.maxPages),
      ),
    );
  }

  public async *stream(request?: Query<T>): AsyncGenerator<Result<T>, void, undefined> {
    this.cap("stream");
    const { descriptor, collection } = this.deps;
    const stream = collection.itemsStream(
      withUnboundedMaxPages(toOgcRequest(request, descriptor), request?.pagination?.maxPages),
    );
    for await (const page of stream) {
      yield { features: mapOgcFeatures<T>(page, request?.includeGeometry), exceededTransferLimit: false };
    }
  }

  public async queryObjectIds(request?: Query<T>): Promise<readonly FeatureId[]> {
    this.cap("queryObjectIds");
    const { descriptor, collection } = this.deps;
    return extractFeatureIds(
      await collection.itemsAll(
        withUnboundedMaxPages(toOgcRequest(request, descriptor), request?.pagination?.maxPages),
      ),
      request?.pagination?.limit,
    );
  }

  public async applyEdits(envelope: EditEnvelope<T>): Promise<EditResult> {
    this.cap("applyEdits");
    const { collection } = this.deps;
    const { signal } = envelope;
    const added: EditOutcome[] = [];
    const updated: EditOutcome[] = [];
    const deleted: EditOutcome[] = [];
    for (const add of envelope.adds ?? []) added.push(await applyOgcAdd(collection, add, signal));
    for (const update of envelope.updates ?? []) updated.push(await applyOgcUpdate(collection, update, signal));
    for (const id of envelope.deletes ?? []) deleted.push(await applyOgcDelete(collection, id, signal));
    return { added, updated, deleted };
  }
}

/**
 * Adapter factory for an OGC API Features collection.
 */
export function ogcFeaturesSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const { collectionId } = requireOgcLocator(normalized);
  const layoutMode = ogcFeaturesLayoutMode(normalized.locator.layout);
  const collection = new HonuaOgcFeatureCollection({
    client,
    collectionId,
    ...(layoutMode ? { layout: layoutMode } : {}),
  });
  const caps = normalized.capabilities ?? PROTOCOL_DEFAULT_CAPABILITIES["ogc-features"];
  const adapters: Partial<Record<AdapterKind, unknown>> = {
    "ogc-features": collection,
    "ogc-features-aggregate": {
      aggregate: (query, request) =>
        collection.aggregate({ ...ogcAggregateQuery(toOgcRequest(query, normalized)), ...request }),
    } satisfies OgcFeaturesAggregateAdapter,
  };
  const impl = new OgcFeaturesImpl<T>({ descriptor: normalized, caps, policy, collection });
  const source = makeSource<T>({
    descriptor: normalized,
    caps,
    policy,
    adapters,
    impl,
  });
  registerOgcCompiledPlanExecutor(source, (input) => impl.executeCompiledPlan(input));
  return source;
}
