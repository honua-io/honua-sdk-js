import type { HonuaClient } from "../../core/client.js";
import { ogcAggregateQuery } from "../../core/ogc-aggregate.js";
import { HonuaOgcFeatureCollection } from "../../core/surfaces.js";
import type { HonuaExtent } from "../../core/types.js";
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
  buildCql2FilterParams,
  computeExtentFromFeatures,
  extractEnvelopeTuple,
  formatCql2SortBy,
  hasExtentFilter,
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

function toOgcBboxParam<T>(spatialFilter: NonNullable<Query<T>["spatialFilter"]>): string | undefined {
  if (spatialFilter.geometryType !== "esriGeometryEnvelope") {
    throw new Error(
      `ogc-features: spatialFilter.geometryType "${spatialFilter.geometryType}" is not supported; only "esriGeometryEnvelope" translates to OGC bbox. Convert the geometry to an envelope or use a GeoServices source.`,
    );
  }
  const rel = spatialFilter.spatialRel;
  if (rel !== undefined && rel !== "esriSpatialRelIntersects" && rel !== "esriSpatialRelEnvelopeIntersects") {
    throw new Error(
      `ogc-features: spatialFilter.spatialRel "${rel}" is not supported; the OGC bbox parameter only expresses envelope-intersects. Use a GeoServices source or convert to an intersects predicate.`,
    );
  }
  const tuple = extractEnvelopeTuple(spatialFilter.geometry);
  return tuple ? tuple.join(",") : undefined;
}

function toOgcRequest<T>(request: Query<T> | undefined, descriptor: SourceDescriptor): Record<string, unknown> {
  if (!request) return {};
  const sortby = formatCql2SortBy(request.orderBy);
  const bbox = request.spatialFilter ? toOgcBboxParam(request.spatialFilter) : undefined;
  return {
    ...buildCql2FilterParams(request, descriptor),
    ...(request.ids && request.ids.length > 0 ? { ids: [...request.ids] } : {}),
    ...(request.fields && request.fields.length > 0 ? { properties: [...request.fields] } : {}),
    ...(request.crs !== undefined ? { crs: String(request.crs) } : {}),
    ...(request.pagination?.limit !== undefined ? { limit: request.pagination.limit } : {}),
    ...(request.pagination?.offset !== undefined ? { offset: request.pagination.offset } : {}),
    ...(sortby !== undefined ? { sortby } : {}),
    ...(bbox !== undefined ? { bbox } : {}),
    ...(request.signal ? { signal: request.signal } : {}),
  };
}

function toOgcMaterializedRequest<T>(
  request: Query<T> | undefined,
  descriptor: SourceDescriptor,
): Record<string, unknown> {
  const { limit: _limit, offset: _offset, ...out } = toOgcRequest(request, descriptor);
  void _limit;
  void _offset;
  return out;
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

  public async query(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const { descriptor, collection } = this.deps;
    if (request?.aggregation) this.capOrFallback("queryAggregate");
    const response = await collection.items(toOgcRequest(request, descriptor));
    const features = response.features.map(toTypedFeatureFromGeoJson<T>);
    const totalCount = response.numberMatched;
    const exceededTransferLimit = totalCount !== undefined && features.length < totalCount;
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
    const ogcRequest = toOgcRequest(request, descriptor);
    if (typeof limit === "number" && Number.isFinite(limit) && limit >= 0) ogcRequest.limit = limit + 1;
    const all = await collection.itemsAll(withUnboundedMaxPages(ogcRequest));
    const { features, exceededTransferLimit } = applyQueryAllLimit(all.map(toTypedFeatureFromGeoJson<T>), limit);
    return { features, exceededTransferLimit, totalCount: features.length };
  }

  public async queryAggregate(request: Query<T> & { aggregation: AggregationSpec }): Promise<Result<T>> {
    this.capOrFallback("queryAggregate");
    const { descriptor, collection } = this.deps;
    const all = await collection.itemsAll(withUnboundedMaxPages(toOgcMaterializedRequest(request, descriptor)));
    const features = all.map(toTypedFeatureFromGeoJson<T>);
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
      await collection.itemsAll(withUnboundedMaxPages(toOgcMaterializedRequest(request, descriptor))),
    );
  }

  public async *stream(request?: Query<T>): AsyncGenerator<Result<T>, void, undefined> {
    this.cap("stream");
    const { descriptor, collection } = this.deps;
    for await (const page of collection.itemsStream(withUnboundedMaxPages(toOgcRequest(request, descriptor)))) {
      yield { features: page.map(toTypedFeatureFromGeoJson<T>), exceededTransferLimit: false };
    }
  }

  public async queryObjectIds(request?: Query<T>): Promise<readonly FeatureId[]> {
    this.cap("queryObjectIds");
    const { descriptor, collection } = this.deps;
    return extractFeatureIds(await collection.itemsAll(withUnboundedMaxPages(toOgcRequest(request, descriptor))));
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
  return makeSource<T>({
    descriptor: normalized,
    caps,
    policy,
    adapters,
    impl: new OgcFeaturesImpl<T>({ descriptor: normalized, caps, policy, collection }),
  });
}
