import { HonuaCapabilityNotSupportedError, HonuaHttpError } from "../../core/errors.js";
import type { HonuaExtent, HonuaFeature, HonuaTypedFeature } from "../../core/types.js";
import { addCapabilitySupport } from "../source-capability-support.js";
import {
  type AdapterFor,
  type AdapterKind,
  type AggregationSpec,
  type AttachmentApi,
  CAPABILITIES,
  type Capability,
  type CapabilityAwareSource,
  type CapabilityPolicy,
  type EditEnvelope,
  type EditResult,
  type FeatureId,
  type Protocol,
  type Query,
  type RelatedQuery,
  type RelatedResult,
  type Result,
  type Source,
  type SourceDescriptor,
} from "../types.js";

export interface SourceImplementation<T> {
  query(request?: Query<T>): Promise<Result<T>>;
  queryAll(request?: Query<T>): Promise<Result<T>>;
  queryAggregate(request: Query<T> & { aggregation: AggregationSpec }): Promise<Result<T>>;
  queryExtent(request?: Query<T>): Promise<{ extent: HonuaExtent | null; count?: number }>;
  stream(request?: Query<T>): AsyncGenerator<Result<T>, void, undefined>;
  queryObjectIds(request?: Query<T>): Promise<readonly FeatureId[]>;
  applyEdits(envelope: EditEnvelope<T>): Promise<EditResult>;
  queryRelated<R>(request: RelatedQuery): Promise<RelatedResult<R>>;
  attachments: AttachmentApi;
}

export interface MakeSourceInput<T> {
  readonly descriptor: SourceDescriptor;
  readonly caps: ReadonlySet<Capability>;
  readonly policy: CapabilityPolicy;
  readonly adapters: Partial<Record<AdapterKind, unknown>>;
  readonly impl?: Partial<SourceImplementation<T>>;
}

// biome-ignore lint/correctness/useYield: unsupported surface refuses iteration
async function* unsupportedStream(descriptor: SourceDescriptor): AsyncGenerator<never, void, undefined> {
  throw new HonuaCapabilityNotSupportedError("stream", descriptor.protocol, descriptor.id);
}

export function makeSource<T>(input: MakeSourceInput<T>): CapabilityAwareSource<T> {
  const { descriptor, caps, adapters, impl = {} } = input;
  const fail = (c: Capability) => async (): Promise<never> => {
    throw new HonuaCapabilityNotSupportedError(c, descriptor.protocol, descriptor.id);
  };
  function lookupAdapter<K extends AdapterKind>(kind: K): AdapterFor<K> | undefined {
    return adapters[kind] as AdapterFor<K> | undefined;
  }
  const source: Source<T> = {
    descriptor: { ...descriptor, capabilities: caps },
    capabilities: caps,
    query: impl.query ? impl.query.bind(impl) : fail("query"),
    queryAll: impl.queryAll ? impl.queryAll.bind(impl) : fail("query"),
    queryAggregate: impl.queryAggregate ? impl.queryAggregate.bind(impl) : fail("queryAggregate"),
    queryExtent: impl.queryExtent ? impl.queryExtent.bind(impl) : fail("queryExtent"),
    stream: impl.stream ? impl.stream.bind(impl) : () => unsupportedStream(descriptor),
    queryObjectIds: impl.queryObjectIds ? impl.queryObjectIds.bind(impl) : fail("queryObjectIds"),
    applyEdits: impl.applyEdits ? impl.applyEdits.bind(impl) : fail("applyEdits"),
    queryRelated: impl.queryRelated ? impl.queryRelated.bind(impl) : fail("queryRelated"),
    attachments: impl.attachments ?? unsupportedAttachmentApi(descriptor),
    protocol: lookupAdapter,
    adapter: lookupAdapter,
  };
  return addCapabilitySupport(source, source.descriptor);
}

/**
 * Helper: build a no-attachment-support `AttachmentApi` whose every method
 * throws `HonuaCapabilityNotSupportedError` for the descriptor.
 */
export function unsupportedAttachmentApi(descriptor: SourceDescriptor): AttachmentApi {
  const fail = async (): Promise<never> => {
    throw new HonuaCapabilityNotSupportedError("attachments", descriptor.protocol, descriptor.id);
  };
  return { query: fail, list: fail, add: fail, update: fail, delete: fail };
}

export function ensureCapability(
  descriptor: SourceDescriptor,
  caps: ReadonlySet<Capability>,
  capability: Capability,
): void {
  if (caps.has(capability)) return;
  throw new HonuaCapabilityNotSupportedError(capability, descriptor.protocol, descriptor.id);
}

export interface CapabilityFallbackCheck {
  readonly descriptor: SourceDescriptor;
  readonly caps: ReadonlySet<Capability>;
  readonly capability: Capability;
  readonly policy: CapabilityPolicy;
}

/**
 * `degraded` may only bypass a missing capability when the call site immediately
 * takes a defined fallback path. Returns true when the descriptor advertises the
 * capability (use the native path), false when policy is `degraded` and a
 * fallback will execute, and throws under `strict` when missing.
 */
export function ensureCapabilityOrFallback(check: CapabilityFallbackCheck): boolean {
  if (check.caps.has(check.capability)) return true;
  if (check.policy === "strict") {
    throw new HonuaCapabilityNotSupportedError(check.capability, check.descriptor.protocol, check.descriptor.id);
  }
  return false;
}

export function toTypedFeature<T>(feature: HonuaFeature): HonuaTypedFeature<T> {
  return {
    attributes: feature.attributes as T,
    geometry: feature.geometry,
  };
}

export function toTypedFeatureFromGeoJson<T>(feature: {
  readonly properties?: unknown;
  readonly geometry?: unknown;
}): HonuaTypedFeature<T> {
  return {
    attributes: (feature.properties ?? {}) as T,
    geometry: feature.geometry as Record<string, unknown> | null,
  };
}

export function extractFeatureIds(items: ReadonlyArray<{ readonly id?: unknown }>, limit?: number): FeatureId[] {
  const ids: FeatureId[] = [];
  for (const item of items) {
    if (item.id !== undefined && item.id !== null) {
      ids.push(item.id as FeatureId);
    }
  }
  if (typeof limit === "number" && limit >= 0 && ids.length > limit) {
    return ids.slice(0, limit);
  }
  return ids;
}

export function featureToGeoJsonFeature<T>(feature: {
  id?: FeatureId;
  attributes: T;
  geometry?: Record<string, unknown> | null;
}): {
  type: "Feature";
  id?: FeatureId;
  geometry: Record<string, unknown> | null;
  properties: Record<string, unknown>;
} {
  const out: {
    type: "Feature";
    id?: FeatureId;
    geometry: Record<string, unknown> | null;
    properties: Record<string, unknown>;
  } = {
    type: "Feature",
    geometry: feature.geometry ?? null,
    properties: { ...(feature.attributes as Record<string, unknown>) },
  };
  if (feature.id !== undefined && feature.id !== null) {
    out.id = feature.id;
  }
  return out;
}

export function editErrorFromCatch(err: unknown): { code: number; description: string } {
  if (err instanceof HonuaHttpError) {
    return { code: err.statusCode, description: err.message };
  }
  if (err instanceof Error) {
    const candidate = err as { status?: unknown; statusCode?: unknown; code?: unknown };
    const code =
      typeof candidate.statusCode === "number"
        ? candidate.statusCode
        : typeof candidate.status === "number"
          ? candidate.status
          : typeof candidate.code === "number"
            ? candidate.code
            : 500;
    return { code, description: err.message };
  }
  return { code: 500, description: String(err) };
}

/** Sentinel: `Capabilities` set that contains every defined capability. */
export const ALL_CAPABILITIES: ReadonlySet<Capability> = new Set(CAPABILITIES);

/** Tag a `Protocol` as "first-party-supported by this build". */
export const FIRST_PARTY_PROTOCOLS: ReadonlySet<Protocol> = new Set([
  "geoservices-feature-service",
  "geoservices-map-service",
  "geoservices-image-service",
  "geoservices-geometry-service",
  "geoservices-gp-service",
  "ogc-features",
  "ogc-tiles",
  "ogc-maps",
  "ogc-records",
  "stac",
  "wfs",
  "wms",
  "wmts",
  "pmtiles",
] as const);
