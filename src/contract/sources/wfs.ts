import type { HonuaClient } from "../../core/client.js";
import { HonuaCapabilityNotSupportedError } from "../../core/errors.js";
import type { HonuaExtent } from "../../core/types.js";
import type { WfsTransactionSummary } from "../../core/wfs-capabilities.js";
import {
  HonuaWfsProtocolError,
  assertWfsPageProgress,
  checkedWfsPageEnd,
} from "../../query-planner/wfs-protocol-module.js";
import { normalizeCapabilityDescriptor } from "../source-capability-support.js";
import type {
  AdapterKind,
  Capability,
  CapabilityAwareSource,
  CapabilityPolicy,
  EditEnvelope,
  EditResult,
  FeatureId,
  Query,
  Result,
  SourceDescriptor,
} from "../types.js";
import { computeExtentFromFeatureCollection, hasExtentFilter, resolveSourceMaxPages } from "./query-helpers.js";
import { type SourceImplementation, ensureCapability, makeSource } from "./shared.js";
import { WfsSourceRuntime, runGetFeatureJson, stripWfsDrainFields } from "./wfs-helpers.js";

const WFS_DRAIN_PAGE_SIZE = 2000;

function mergeExtent(current: HonuaExtent | null, next: HonuaExtent | null): HonuaExtent | null {
  if (!next) return current;
  if (!current) return { ...next };
  return {
    xmin: Math.min(current.xmin, next.xmin),
    ymin: Math.min(current.ymin, next.ymin),
    xmax: Math.max(current.xmax, next.xmax),
    ymax: Math.max(current.ymax, next.ymax),
  };
}

function validateWfsStreamTotal(current: number | undefined, next: number | undefined): number | undefined {
  if (next === undefined) return current;
  if (current !== undefined && current !== next) {
    throw new HonuaWfsProtocolError(
      "invalid-feature-response",
      "WFS GetFeature numberMatched changed while streaming one query",
    );
  }
  return next;
}

function assertWfsStreamPageBounds(offset: number, pageLength: number, totalCount: number | undefined): number {
  const pageEnd = checkedWfsPageEnd(offset, pageLength);
  if (totalCount !== undefined && pageEnd > totalCount) {
    throw new HonuaWfsProtocolError(
      "invalid-feature-response",
      "WFS GetFeature returned more rows than numberMatched permits",
    );
  }
  if (pageLength === 0 && totalCount !== undefined && offset < totalCount) {
    throw new HonuaWfsProtocolError(
      "paging-stalled",
      `WFS GetFeature returned no rows at startIndex ${offset} while numberMatched=${totalCount}`,
    );
  }
  return pageEnd;
}

function extractPageFeatureIds(json: unknown, maxTake: number | undefined): { ids: FeatureId[]; count: number } {
  const features = (json as { features?: ReadonlyArray<{ id?: unknown }> }).features ?? [];
  const ids: FeatureId[] = [];
  for (const feature of features) {
    if (feature.id === undefined || feature.id === null) continue;
    ids.push(feature.id as FeatureId);
    if (maxTake !== undefined && ids.length >= maxTake) break;
  }
  return { ids, count: features.length };
}

function partitionWfsUpdates<T>(updates: NonNullable<EditEnvelope<T>["updates"]>): {
  validUpdates: Array<NonNullable<EditEnvelope<T>["updates"]>[number]>;
  malformedIndices: Set<number>;
} {
  const malformedIndices = new Set<number>();
  const validUpdates: Array<NonNullable<EditEnvelope<T>["updates"]>[number]> = [];
  for (const [idx, update] of updates.entries()) {
    if (update.id === undefined || update.id === null) malformedIndices.add(idx);
    else validUpdates.push(update);
  }
  return { validUpdates, malformedIndices };
}

class WfsSourceImpl<T> implements Partial<SourceImplementation<T>> {
  public constructor(private readonly runtime: WfsSourceRuntime) {}

  private cap(c: Capability): void {
    ensureCapability(this.runtime.descriptor, this.runtime.caps, c);
  }

  public async query(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const { descriptor, discovered, module } = this.runtime;
    if (request?.aggregation) {
      throw new HonuaCapabilityNotSupportedError("queryAggregate", descriptor.protocol, descriptor.id);
    }
    return module.execute<T>(discovered, {
      compiled: await this.runtime.compileQuery(request, "query"),
      operation: "query",
      query: {},
      ...(request?.signal ? { signal: request.signal } : {}),
    });
  }

  public async queryAll(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const { discovered, module } = this.runtime;
    const requestedLimit = request?.pagination?.limit;
    const limit = typeof requestedLimit === "number" && requestedLimit >= 0 ? requestedLimit : undefined;
    return module.execute<T>(discovered, {
      compiled: await this.runtime.compileQuery(request, "queryAll"),
      operation: "queryAll",
      query: { ...(limit !== undefined ? { logicalLimit: limit } : {}) },
      ...(request?.signal ? { signal: request.signal } : {}),
    });
  }

  public async queryExtent(request?: Query<T>): Promise<{ extent: HonuaExtent | null; count?: number }> {
    this.cap("queryExtent");
    const { featureType, locator } = this.runtime;
    if (!hasExtentFilter(request) && request?.crs === undefined) {
      const snapshot = await featureType.root.capabilities(request?.signal ? { signal: request.signal } : undefined);
      const ft = snapshot.featureTypes.find((entry) => entry.name === locator.typeName);
      if (ft?.wgs84BoundingBox) return { extent: { ...ft.wgs84BoundingBox } };
    }
    const choice = await this.runtime.negotiateJsonOrThrow(request?.signal);
    const extentRequest = stripWfsDrainFields(request);
    const maxPages = resolveSourceMaxPages(request?.pagination?.maxPages);
    let extent: HonuaExtent | null = null;
    let count = 0;
    let offset = 0;
    for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
      const json = await runGetFeatureJson({
        featureType,
        choice,
        featureNamespace: locator.featureNamespace,
        compiled: await this.runtime.compileQuery(
          { ...extentRequest, pagination: { offset, limit: WFS_DRAIN_PAGE_SIZE } },
          "query",
        ),
        signal: request?.signal,
      });
      const page = computeExtentFromFeatureCollection(json);
      count += page.count;
      extent = mergeExtent(extent, page.extent);
      if (page.count < WFS_DRAIN_PAGE_SIZE) break;
      offset += page.count;
    }
    return { extent, count };
  }

  public async *stream(request?: Query<T>): AsyncGenerator<Result<T>, void, undefined> {
    this.cap("stream");
    const { discovered, module } = this.runtime;
    const limit = request?.pagination?.limit;
    if (limit === 0) return;
    const maxPages = resolveSourceMaxPages(request?.pagination?.maxPages);
    const pageSize = typeof limit === "number" && limit > 0 ? Math.max(1, limit) : WFS_DRAIN_PAGE_SIZE;
    let offset = request?.pagination?.offset ?? 0;
    let totalCount: number | undefined;
    const seenPages = new Set<string>();
    for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
      const result = await module.execute<T>(discovered, {
        compiled: await this.runtime.compileQuery(
          { ...(request ?? {}), pagination: { offset, limit: pageSize } },
          "query",
        ),
        operation: "query",
        query: {},
        ...(request?.signal ? { signal: request.signal } : {}),
      });
      totalCount = validateWfsStreamTotal(totalCount, result.totalCount);
      const pageEnd = assertWfsStreamPageBounds(offset, result.features.length, totalCount);
      if (result.features.length === 0) break;
      assertWfsPageProgress(result, seenPages, offset);
      yield {
        features: result.features,
        exceededTransferLimit: totalCount !== undefined ? pageEnd < totalCount : result.exceededTransferLimit,
        ...(totalCount !== undefined ? { totalCount } : {}),
      };
      offset = pageEnd;
      if (totalCount !== undefined && offset >= totalCount) break;
    }
  }

  public async queryObjectIds(request?: Query<T>): Promise<readonly FeatureId[]> {
    this.cap("queryObjectIds");
    const { featureType, locator } = this.runtime;
    const requestedLimit = request?.pagination?.limit;
    if (requestedLimit === 0) return [];
    const choice = await this.runtime.negotiateJsonOrThrow(request?.signal);
    const limitCap = typeof requestedLimit === "number" && requestedLimit > 0 ? requestedLimit : undefined;
    const maxPages = resolveSourceMaxPages(request?.pagination?.maxPages);
    const ids: FeatureId[] = [];
    let offset = request?.pagination?.offset ?? 0;
    const idsRequest = stripWfsDrainFields(request);
    for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
      const remainingCap = limitCap !== undefined ? Math.max(0, limitCap - ids.length) : undefined;
      if (remainingCap === 0) break;
      const pageSize = remainingCap !== undefined ? Math.min(WFS_DRAIN_PAGE_SIZE, remainingCap) : WFS_DRAIN_PAGE_SIZE;
      const json = await runGetFeatureJson({
        featureType,
        choice,
        featureNamespace: locator.featureNamespace,
        compiled: await this.runtime.compileQuery({ ...idsRequest, pagination: { offset, limit: pageSize } }, "query"),
        signal: request?.signal,
      });
      const page = extractPageFeatureIds(json, remainingCap);
      ids.push(...page.ids);
      if ((limitCap !== undefined && ids.length >= limitCap) || page.count < pageSize) break;
      offset += page.count;
    }
    return ids;
  }

  public async applyEdits(envelope: EditEnvelope<T>): Promise<EditResult> {
    this.cap("applyEdits");
    const { featureType, locator } = this.runtime;
    const { validUpdates, malformedIndices } = partitionWfsUpdates(envelope.updates ?? []);
    const adds = envelope.adds ?? [];
    const deletes = envelope.deletes ?? [];
    const { buildTransactionBody, canonicalEditResultFromTransaction } = await import("./wfs-transaction.js");
    let summary: WfsTransactionSummary;
    if (adds.length === 0 && validUpdates.length === 0 && deletes.length === 0) {
      summary = { totalInserted: 0, totalUpdated: 0, totalDeleted: 0, insertResults: [] };
    } else {
      await featureType.root.capabilities(envelope.signal ? { signal: envelope.signal } : undefined);
      const writesGeometry =
        adds.some((add) => add.geometry !== undefined && add.geometry !== null) ||
        validUpdates.some((update) => update.geometry !== undefined && update.geometry !== null);
      const geometryProperty = writesGeometry ? await this.runtime.resolveGeometryProperty(envelope.signal) : undefined;
      const body = buildTransactionBody({
        typeName: locator.typeName,
        envelope: { ...envelope, updates: validUpdates },
        featureNamespace: locator.featureNamespace,
        srsName: locator.srsName,
        geometryProperty,
      });
      summary = await featureType.transaction({ body, ...(envelope.signal ? { signal: envelope.signal } : {}) });
    }
    return canonicalEditResultFromTransaction(envelope, summary, malformedIndices);
  }
}

/** Adapter factory for a WFS 2.0 endpoint. */
export function wfsSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const runtime = new WfsSourceRuntime(normalized, client);
  const adapters: Partial<Record<AdapterKind, unknown>> = { wfs: runtime.featureType };
  return makeSource<T>({
    descriptor: normalized,
    caps: runtime.caps,
    policy,
    adapters,
    impl: new WfsSourceImpl<T>(runtime),
  });
}
