import type { HonuaClient } from "../../core/client.js";
import { HonuaCapabilityNotSupportedError } from "../../core/errors.js";
import { memoizedGrpcEditSchema } from "../../core/grpc-edit-schema.js";
import { HonuaFeatureLayer } from "../../core/surfaces.js";
import type { HonuaExtent } from "../../core/types.js";
import { canonicalEditResult } from "../edit-result.js";
import { toApplyEditsRequest } from "../feature-layer-edits.js";
import { nativeAttachmentApi } from "../native-attachments.js";
import { normalizeCapabilityDescriptor } from "../source-capability-support.js";
import {
  type AdapterKind,
  type AggregationSpec,
  type AttachmentApi,
  type Capability,
  type CapabilityAwareSource,
  type CapabilityPolicy,
  type EditEnvelope,
  type EditResult,
  type FeatureId,
  PROTOCOL_DEFAULT_CAPABILITIES,
  type Query,
  type RelatedQuery,
  type RelatedResult,
  type Result,
  type SourceDescriptor,
} from "../types.js";
import { aggregateResultFromFeatureLayer, buildAggregationFields } from "./aggregation.js";
import { featureLayerAttachmentApi } from "./geoservices-attachments.js";
import {
  canonicalRelatedResult,
  featureLayerResultFromTyped,
  requireFeatureServiceLocator,
  toExtentOnlyRequest,
  toFeatureLayerRequest,
  toGrpcExtentOnlyRequest,
  toRelatedRecordsRequest,
} from "./geoservices-helpers.js";
import { applyQueryAllLimit, extractExtentEnvelope, withRowBudget, withStreamPageSize } from "./query-helpers.js";
import { type SourceImplementation, ensureCapability, makeSource } from "./shared.js";

const loadGrpcAggregate = () => import("./grpc-aggregate.js");

/** Native layer metadata, including domains, templates and relationships. */
export interface GrpcLayerHandle {
  readonly serviceId: string;
  readonly layerId: number;
  describe(options?: { signal?: AbortSignal }): ReturnType<HonuaClient["describeLayer"]>;
}

interface FeatureSourceDeps<T> {
  readonly descriptor: SourceDescriptor;
  readonly client: HonuaClient;
  readonly policy: CapabilityPolicy;
  readonly caps: ReadonlySet<Capability>;
  readonly layer: HonuaFeatureLayer<T>;
  readonly editSchema: ReturnType<typeof memoizedGrpcEditSchema>;
  readonly attachments: AttachmentApi;
}

class FeatureSourceImpl<T> implements SourceImplementation<T> {
  public readonly attachments: AttachmentApi;

  public constructor(private readonly deps: FeatureSourceDeps<T>) {
    this.attachments = deps.attachments;
  }

  private cap(c: Capability): void {
    ensureCapability(this.deps.descriptor, this.deps.caps, c);
  }

  public async query(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const { descriptor, layer } = this.deps;
    if (request?.aggregation) {
      return this.queryAggregate(request as Query<T> & { aggregation: AggregationSpec });
    }
    const params = toFeatureLayerRequest(request, descriptor);
    return featureLayerResultFromTyped<T>(await layer.queryFeatures(params));
  }

  public async queryAll(request?: Query<T>): Promise<Result<T>> {
    this.cap("query");
    const { descriptor, layer } = this.deps;
    const params = withRowBudget(
      toFeatureLayerRequest(request, descriptor),
      request?.pagination?.limit,
      request?.pagination?.maxPages,
    );
    const features = await layer.queryFeaturesAll(params);
    const { features: limited, exceededTransferLimit } = applyQueryAllLimit(features, request?.pagination?.limit);
    return { features: limited, exceededTransferLimit, totalCount: limited.length };
  }

  public async queryAggregate(request: Query<T> & { aggregation: AggregationSpec }): Promise<Result<T>> {
    const { descriptor, client, policy, layer } = this.deps;
    if (client.isGrpcWeb) {
      if (policy === "strict") {
        throw new HonuaCapabilityNotSupportedError("queryAggregate", "grpc", descriptor.id);
      }
      this.cap("query");
      return (await loadGrpcAggregate()).grpcMaterializedAggregate(layer, request, descriptor);
    }
    this.cap("queryAggregate");
    const params = toFeatureLayerRequest(request, descriptor);
    const { aggregateAlias, ...aggFields } = buildAggregationFields(request.aggregation);
    return aggregateResultFromFeatureLayer(await layer.queryFeatures({ ...params, ...aggFields }), aggregateAlias);
  }

  public async queryExtent(request?: Query<T>): Promise<{ extent: HonuaExtent | null; count?: number }> {
    this.cap("queryExtent");
    const { descriptor, client, layer } = this.deps;
    const base = toFeatureLayerRequest(request, descriptor);
    const params = client.isGrpcWeb ? toGrpcExtentOnlyRequest(base) : toExtentOnlyRequest(base);
    const envelope = extractExtentEnvelope(await layer.queryFeatures(params));
    if (client.isGrpcWeb && envelope.count === undefined) {
      return {
        ...envelope,
        count: await (await loadGrpcAggregate()).grpcExactCount(layer, {
          params,
          descriptor,
          capability: "queryExtent",
        }),
      };
    }
    return envelope;
  }

  public async *stream(request?: Query<T>): AsyncGenerator<Result<T>, void, undefined> {
    this.cap("stream");
    const { descriptor, layer } = this.deps;
    const stream = layer.queryFeaturesStream(
      withStreamPageSize(
        toFeatureLayerRequest(request, descriptor),
        request?.pagination?.limit,
        request?.pagination?.maxPages,
      ),
    );
    for await (const page of stream) {
      yield { features: page, exceededTransferLimit: false };
    }
  }

  public async queryObjectIds(request?: Query<T>): Promise<readonly FeatureId[]> {
    this.cap("queryObjectIds");
    return this.deps.layer.queryObjectIds(toFeatureLayerRequest(request, this.deps.descriptor));
  }

  public async applyEdits(envelope: EditEnvelope<T>): Promise<EditResult> {
    this.cap("applyEdits");
    const { descriptor, client, layer, editSchema } = this.deps;
    const edits = toApplyEditsRequest(envelope, descriptor.schema?.primaryKey);
    const native = client.isGrpcWeb ? await editSchema(envelope.signal) : undefined;
    const globalIdField = native?.globalIdField;
    const response = await layer.applyEdits({
      ...edits,
      objectIdField: descriptor.schema?.primaryKey,
      ...(globalIdField ? { globalIdField } : {}),
      ...(native && Object.keys(native.attributeTypes).length > 0 ? { attributeTypes: native.attributeTypes } : {}),
    });
    return canonicalEditResult(response);
  }

  public async queryRelated<R>(request: RelatedQuery): Promise<RelatedResult<R>> {
    this.cap("queryRelated");
    const { descriptor, layer } = this.deps;
    return canonicalRelatedResult<R>(
      await layer.queryRelatedRecords(toRelatedRecordsRequest(request)),
      request,
      descriptor,
    );
  }
}

/**
 * Adapter factory for a GeoServices FeatureServer layer.
 */
export function geoServicesFeatureSource<T>(
  descriptor: SourceDescriptor,
  client: HonuaClient,
  policy: CapabilityPolicy,
): CapabilityAwareSource<T> {
  const normalized = normalizeCapabilityDescriptor(descriptor);
  const { serviceId, layerId } = requireFeatureServiceLocator(normalized);
  const layer = new HonuaFeatureLayer<T>({ client, serviceId, layerId });
  const editSchema = memoizedGrpcEditSchema(client, serviceId, layerId);
  const declaredCaps = normalized.capabilities ?? PROTOCOL_DEFAULT_CAPABILITIES[normalized.protocol];
  const caps = client.isGrpcWeb
    ? new Set([...declaredCaps].filter((capability) => PROTOCOL_DEFAULT_CAPABILITIES.grpc.has(capability)))
    : declaredCaps;

  const adapters: Partial<Record<AdapterKind, unknown>> =
    normalized.protocol === "grpc"
      ? {
          grpc: Object.freeze({
            serviceId,
            layerId,
            describe: (options: { signal?: AbortSignal } = {}) =>
              client.describeLayer({ serviceId, layerId, ...options }),
          }),
        }
      : { "geoservices-feature-service": layer };

  const attachments = client.isGrpcWeb
    ? nativeAttachmentApi({ client, descriptor: normalized, caps, serviceId, layerId })
    : featureLayerAttachmentApi(normalized, caps, layer);

  return makeSource<T>({
    descriptor: normalized,
    caps,
    policy,
    adapters,
    impl: new FeatureSourceImpl<T>({ descriptor: normalized, client, policy, caps, layer, editSchema, attachments }),
  });
}
