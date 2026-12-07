import type { HonuaClient } from "../../core/client.js";
import { ogcAggregateQuery } from "../../core/ogc-aggregate.js";
import { HonuaOgcFeatureCollection } from "../../core/surfaces.js";
import { type OgcItemsAllRead, readAllOgcCollectionItems } from "../../core/surfaces/ogc-features.js";
import type { HonuaExtent, HonuaOgcFeatureResponse, HonuaTypedFeature, OgcItemsRequest } from "../../core/types.js";
import { canonicalizeQuery, queryIrSourceIdentity } from "../../query-planner/ir.js";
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
import { inLongitudeFirstOrder } from "./ogc-axis-order.js";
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

/**
 * Normalize through the planner's canonicalizer so direct execution and
 * `explainQuery` validate and shape queries identically. Aggregation is
 * evaluated locally after the fetch, and an empty `where` is the explicit
 * empty-filter case `toOgcRequest` preserves on the wire.
 */
function toCanonicalOgcRuntimeQuery<T>(
  request: Query<T> | undefined,
  options: { readonly stripPagination?: boolean } = {},
): CanonicalQuery {
  if (!request) return {};
  const { where, ...withoutWhere } = request;
  const {
    aggregation: _localAggregation,
    pagination,
    ...canonical
  } = canonicalizeQuery(where === "" ? withoutWhere : request);
  return pagination && !options.stripPagination ? { ...canonical, pagination } : canonical;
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

/** `queryAll` asks for one row past the caller's limit to learn whether more exist; see `compileOgcSourceRequest`. */
function withQueryAllLookahead<R extends object>(request: R, limit: number | undefined): R {
  return limit === undefined ? request : { ...request, lookaheadRows: 1 };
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

/**
 * A `queryAll` answer reports more data both when the read went past the
 * caller's limit and when the server's `numberMatched` counts items the read
 * never reached, as when the server shortens the page holding the lookahead row.
 */
function queryAllResult<T>(
  read: OgcItemsAllRead,
  options: {
    readonly crs: Parameters<typeof inLongitudeFirstOrder>[1];
    readonly includeGeometry: boolean | undefined;
    readonly limit: number | undefined;
  },
): Result<T> {
  const { features, exceededTransferLimit } = applyQueryAllLimit(
    mapOgcFeatures<T>(inLongitudeFirstOrder(read.features, options.crs), options.includeGeometry),
    options.limit,
  );
  const { numberMatched, itemsRead } = read.end;
  const serverReportsMore = numberMatched !== undefined && numberMatched > itemsRead;
  return { features, exceededTransferLimit: exceededTransferLimit || serverReportsMore, totalCount: features.length };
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
    await collection.patchItem({
      featureId: update.id,
      patch: featureMergePatch(update),
      ...(signal ? { signal } : {}),
    });
    return { id: update.id, success: true };
  } catch (err) {
    return { id: update.id, success: false, error: editErrorFromCatch(err) };
  }
}

/** A JSON merge patch that changes only the sent attributes, and the geometry only when the update carries one. */
function featureMergePatch<T>(update: NonNullable<EditEnvelope<T>["updates"]>[number]): Record<string, unknown> {
  return {
    properties: { ...(update.attributes as Record<string, unknown>) },
    ...(update.geometry ? { geometry: update.geometry } : {}),
  };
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
      const features = mapOgcFeatures<U>(
        inLongitudeFirstOrder(response.features, wire.crs),
        input.query.includeGeometry,
      );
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
    const limit = input.query.pagination?.limit;
    const read = await readAllOgcCollectionItems(collection, withQueryAllLookahead(withUnboundedMaxPages(wire), limit));
    return queryAllResult(read, { crs: wire.crs, includeGeometry: input.query.includeGeometry, limit });
  }

  public async query(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const { descriptor, collection } = this.deps;
    if (request?.aggregation) this.capOrFallback("queryAggregate");
    const response = await collection.items(toOgcRequest(request, descriptor));
    const features = mapOgcFeatures<T>(
      inLongitudeFirstOrder(response.features, request?.crs),
      request?.includeGeometry,
    );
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
    const read = await readAllOgcCollectionItems(
      collection,
      withQueryAllLookahead(withUnboundedMaxPages(ogcRequest, request?.pagination?.maxPages), limit),
    );
    return queryAllResult(read, { crs: request?.crs, includeGeometry: request?.includeGeometry, limit });
  }

  public async queryAggregate(request: Query<T> & { aggregation: AggregationSpec }): Promise<Result<T>> {
    this.capOrFallback("queryAggregate");
    const { descriptor, collection } = this.deps;
    const all = await collection.itemsAll(
      withUnboundedMaxPages(toOgcMaterializedRequest(request, descriptor), request.pagination?.maxPages),
    );
    const features = mapOgcFeatures<T>(inLongitudeFirstOrder(all, request.crs), request.includeGeometry);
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
    const all = await collection.itemsAll(
      withUnboundedMaxPages(toOgcMaterializedRequest(request, descriptor), request?.pagination?.maxPages),
    );
    return computeExtentFromFeatures(inLongitudeFirstOrder(all, request?.crs));
  }

  public async *stream(request?: Query<T>): AsyncGenerator<Result<T>, void, undefined> {
    this.cap("stream");
    const { descriptor, collection } = this.deps;
    const stream = collection.itemsStream(
      withUnboundedMaxPages(toOgcRequest(request, descriptor), request?.pagination?.maxPages),
    );
    for await (const page of stream) {
      yield {
        features: mapOgcFeatures<T>(inLongitudeFirstOrder(page, request?.crs), request?.includeGeometry),
        exceededTransferLimit: false,
      };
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
