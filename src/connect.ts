import type { LayerDescriptor } from "./gen/geospatial/v1/metadata_types_pb.js";
/**
 * Explicit, fail-closed connection discovery facade.
 *
 * Automatic detection is deliberately structural: canonical GeoServices
 * FeatureServer and MapServer URLs are recognized without trial requests.
 * Ambiguous URLs still require an explicit protocol. No endpoint is probed as
 * a different protocol when discovery fails.
 * Transport selection for feature services is separate; see `connect-transport.ts`.
 *
 * @experimental
 */

import type { GeoParquetSourceProfile, GeoParquetSourceProfiler } from "./connect-geoparquet.js";
import type {
  StacStaticDiscoveryInspection,
  StacStaticTraversalOptions,
  StacStaticTraversalPolicy,
} from "./connect-stac-static.js";
import { isOgcVectorTileTemplate } from "./core/ogc-vector-tile-template.js";
export type {
  StacAssetCandidate,
  StacAssetCandidateMetadata,
  StacAssetCandidateState,
  StacAssetClassificationEvidence,
  StacAssetConfidence,
  StacAssetKind,
  StacAssetSourceCandidate,
  StacStaticDiagnostic,
  StacStaticDiagnosticCode,
  StacStaticDiscoveryInspection,
  StacStaticObjectSummary,
  StacStaticObjectType,
  StacStaticTraversalOptions,
  StacStaticTraversalPolicy,
} from "./connect-stac-static.js";
import type { ConnectTarget } from "./connect-geoservices.js";
export type { GeoParquetSourceProfiler } from "./connect-geoparquet.js";
import { snapshotCacheData, validateCachedEvidence } from "./connect-cache-data.js";
import type {
  ConnectProtocolLoader,
  ConnectProtocolLoaderContext,
  ConnectProtocolLoaderRegistry,
} from "./connect-loaders.js";

export type { ConnectProtocolLoader, ConnectProtocolLoaderContext, ConnectProtocolLoaderRegistry };
import {
  HONUA_CONNECT_ADAPTER_VERSION,
  HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
  HONUA_CONNECT_PROJECTION_VERSION,
} from "./connect-constants.js";
import {
  assertClientEndpoint,
  awaitAbortable,
  isPmtilesSchemeInput,
  validateConnectEndpoint,
} from "./connect-endpoint.js";
import type { OgcProcessesDiscoveryResult } from "./connect-ogc.js";
import type { PmtilesDiscoveryLimits } from "./connect-pmtiles.js";
export { validateConnectEndpoint } from "./connect-endpoint.js";
export {
  HONUA_CONNECT_ADAPTER_VERSION,
  HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
  HONUA_CONNECT_PROJECTION_VERSION,
} from "./connect-constants.js";
export type {
  OgcProcessDiscoverySummary,
  OgcProcessesDiscoveryResult,
} from "./connect-ogc.js";
import {
  advertisedWmsAxisOrder,
  isAdvertisedWebMercatorCrs,
  mapLibreMatrixSetUnavailableReason,
  mapLibreTileMatrixTemplate,
} from "./connect-raster-evidence.js";
import { unavailableSourceSchemaState } from "./connect-schema.js";
import { canonicalizeUrlQuery, isCredentialQueryName } from "./connect-url-safety.js";
import {
  type DiscoveryCacheIdentity,
  type DiscoveryCapabilityEvidence,
  type DiscoveryCapabilityPolicy,
  type DiscoveryCapabilityResolution,
  type DiscoveryDiagnostic,
  type DiscoveryOperationMetadata,
  type DiscoveryProvenance,
  type DiscoverySourceMetadata,
  type SourceDiscoveryInspection,
  createDiscoveryCacheIdentity,
  inspectDiscoveredSource,
  resolveDiscoveryCapabilities,
  resolveTransportDiscoveryCapabilities,
} from "./contract/discovery.js";
import type { PmtilesArchiveDescription, PmtilesModuleLike } from "./contract/pmtiles.js";
import type { SourceSchemaV2Envelope } from "./contract/schema-envelope.js";
import { type SchemaIdentity, parseSchemaIdentity } from "./contract/schema.js";
import { normalizeCapabilityDescriptor } from "./contract/source-capability-support.js";
import type {
  CapabilityAwareSource,
  Dataset,
  Protocol,
  SourceDescriptor,
  SourceId,
  SourceLocator,
  SourceResolver,
  SourceSchema,
} from "./contract/types.js";
import { PROTOCOL_DEFAULT_CAPABILITIES } from "./contract/types.js";
import type { HonuaMetadataRequestOptions } from "./core/cache-state.js";
import type { HonuaClient } from "./core/client.js";
import { HonuaAbortError, HonuaDiscoveryError } from "./core/errors.js";
import type { HonuaOdataMetadata } from "./core/odata.js";
import { negotiateOgcCapabilities } from "./core/ogc-conformance.js";
import { findOgcLink, ogcApiFeaturesLayout } from "./core/ogc-endpoint-layout.js";
import { hasStacConformance } from "./core/stac-conformance.js";
import type {
  HonuaClientOptions,
  HonuaLayerMetadata,
  HonuaOgcCollectionSummary,
  HonuaOgcCollectionsResponse,
  HonuaOgcLandingResponse,
  HonuaStacLandingResponse,
  HonuaTransport,
  OgcEndpointLayout,
} from "./core/types.js";
import { classifyWmsFeatureInfoFormat, reviewedWmsQueryCrs } from "./core/wms-feature-info.js";
import type { CapabilityProfile } from "./source-capability-types.js";

export interface ConnectSourceSchemaProjectionContext {
  readonly source: string;
  readonly observedAt?: string;
  readonly validator?:
    | { readonly kind: "etag"; readonly value: string }
    | { readonly kind: "last-modified"; readonly value: string }
    | { readonly kind: "version"; readonly value: string };
}

/**
 * Internal opt-in seam used by the focused `./source-schema` entrypoint.
 * A projector returns `undefined` only when the protocol does not advertise a
 * field inventory. Invalid advertised metadata and projection failures throw.
 */
export interface ConnectSourceSchemaProjection {
  readonly cacheIdentity: string;
  parseCached(value: unknown): SourceSchemaV2Envelope;
  grpc(
    metadata: LayerDescriptor,
    context: ConnectSourceSchemaProjectionContext,
  ): SourceSchemaV2Envelope | Promise<SourceSchemaV2Envelope>;
  stac(context: ConnectSourceSchemaProjectionContext): SourceSchemaV2Envelope;
  geoServices(
    metadata: HonuaLayerMetadata,
    context: ConnectSourceSchemaProjectionContext & {
      readonly protocol: "geoservices-feature-service" | "geoservices-map-service";
    },
  ): SourceSchemaV2Envelope | undefined;
  odata(
    metadata: HonuaOdataMetadata,
    entitySet: string,
    context: ConnectSourceSchemaProjectionContext,
  ): SourceSchemaV2Envelope | undefined;
  geoParquet(
    profile: GeoParquetSourceProfile,
    context: ConnectSourceSchemaProjectionContext,
  ): SourceSchemaV2Envelope | undefined;
  geoservicesImage(
    metadata: Readonly<Record<string, unknown>>,
    context: ConnectSourceSchemaProjectionContext & {
      readonly protocol: "geoservices-image-service";
    },
  ): SourceSchemaV2Envelope;
  pmtiles(context: ConnectSourceSchemaProjectionContext): SourceSchemaV2Envelope;
  wfs(context: ConnectSourceSchemaProjectionContext): SourceSchemaV2Envelope;
  ogcFeatures(context: ConnectSourceSchemaProjectionContext): SourceSchemaV2Envelope;
  ogcRecords(context: ConnectSourceSchemaProjectionContext): SourceSchemaV2Envelope;
  ogcTiles(context: ConnectSourceSchemaProjectionContext): SourceSchemaV2Envelope;
  ogcMaps(context: ConnectSourceSchemaProjectionContext): SourceSchemaV2Envelope;
  wms(
    metadata: DiscoverySourceMetadata,
    context: ConnectSourceSchemaProjectionContext & { readonly protocol: "wms" },
  ): SourceSchemaV2Envelope;
  wmts(
    metadata: DiscoverySourceMetadata,
    context: ConnectSourceSchemaProjectionContext & { readonly protocol: "wmts" },
  ): SourceSchemaV2Envelope;
}

export interface ConnectSourceCapabilityProjectionContext {
  /** Retrieval instant of the raw discovery snapshot, including cache hits. */
  readonly observedAt: string;
}

/**
 * Internal opt-in seam used by the focused capability-discovery entrypoint.
 * The projection runs after raw discovery evidence has been validated and
 * policy-resolved, and its evaluated profile is never written to the raw
 * discovery cache.
 */
export interface ConnectSourceCapabilityProjection {
  readonly cacheIdentity: string;
  project(
    descriptor: SourceDescriptor,
    resolution: DiscoveryCapabilityResolution,
    context: ConnectSourceCapabilityProjectionContext,
  ): CapabilityProfile;
}

/** Protocol hint accepted by generic endpoint classification, including unsupported operation-only protocols. */
export type ConnectProtocolHint = Protocol | "auto";
/** Protocol hint accepted by the source-backed {@link ConnectOptions} discovery facade. */
export type ConnectSourceProtocolHint = ConnectResolvedProtocol | "auto";
export type ConnectCacheStatus = "bypass" | "hit" | "miss" | "refreshed";

export interface ConnectDiscoveryCacheContext {
  readonly signal?: AbortSignal;
}

/**
 * Caller-owned cache seam. Values are versioned raw discovery observations;
 * capability policy is reapplied after every read.
 */
export interface ConnectDiscoveryCache {
  get(
    identity: DiscoveryCacheIdentity,
    context: ConnectDiscoveryCacheContext,
  ): ConnectDiscoverySnapshot | undefined | Promise<ConnectDiscoverySnapshot | undefined>;
  set(
    identity: DiscoveryCacheIdentity,
    snapshot: ConnectDiscoverySnapshot,
    context: ConnectDiscoveryCacheContext,
  ): void | Promise<void>;
}

export interface ConnectDiscoverySourceSnapshot {
  readonly id: string;
  readonly locator: SourceLocator;
  readonly title?: string;
  readonly description?: string;
  readonly attribution?: string;
  readonly crs?: readonly string[];
  readonly extent?: ConnectDiscoveryExtent;
  readonly schema?: SourceSchema;
  /** Lightweight identity envelope for an opt-in v2 schema cache payload. */
  readonly schemaV2?: SourceSchemaV2Envelope;
  readonly schemaV2State?: SchemaIdentity;
  /** Validated protocol metadata retained for inspection and cache replay. */
  readonly metadata?: DiscoverySourceMetadata;
  readonly evidence?: readonly DiscoveryCapabilityEvidence[];
}

/** Normalized collection extent retained without querying collection items. */
export interface ConnectDiscoveryExtent {
  readonly spatial?: {
    readonly bbox: readonly (readonly number[])[];
    readonly crs?: string;
  };
  readonly temporal?: {
    readonly interval: readonly (readonly (string | null)[])[];
    readonly trs?: string;
  };
}

/** Serializable, versioned observation persisted through a discovery cache. */
export interface ConnectDiscoverySnapshot {
  readonly version: typeof HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION;
  readonly identityKey: string;
  readonly endpoint: string;
  readonly protocol: ConnectResolvedProtocol;
  readonly retrievedAt: string;
  readonly evidence: readonly DiscoveryCapabilityEvidence[];
  readonly sources: readonly ConnectDiscoverySourceSnapshot[];
  /** Present only for a bounded static Catalog/Collection/Item connection. */
  readonly stacStatic?: StacStaticDiscoveryInspection;
  /**
   * Transport the default client selected for a GeoServices feature service:
   * gRPC-Web where the server offers it, REST otherwise. A cache hit replays it
   * without probing; a snapshot without it replays as REST.
   */
  readonly transport?: HonuaTransport;
}

export interface ConnectOptions {
  /** Native gRPC-Web base URL, OGC API, STAC API, WFS, WMS/WMTS, or canonical GeoServices URL. */
  readonly endpoint: string | URL;
  /** Native gRPC service identity, independent of the endpoint URL. */
  readonly serviceId?: string;
  /** Restrict native gRPC discovery to one layer. */
  readonly layerId?: number;
  /** Protocol hint. `auto` recognizes canonical GeoServices URL structure without probing. */
  readonly protocol: ConnectSourceProtocolHint;
  /** Restrict discovery to one collection while retaining the service root URL. */
  readonly collectionId?: string;
  /** Restrict WFS discovery to one feature type or WMS/WMTS discovery to one named layer. */
  readonly typeName?: string;
  /** Restrict WMS/WMTS discovery to one advertised style. */
  readonly styleId?: string;
  /** Restrict WMTS discovery to one advertised tile matrix set. */
  readonly tileMatrixSetId?: string;
  /** Hard bounds for the one capabilities response; caller values may only lower SDK maxima. */
  readonly capabilitiesLimits?: {
    readonly maxBytes?: number;
    readonly timeoutMs?: number;
  };
  /** Optional dataset id; defaults to the redacted normalized endpoint. */
  readonly id?: string;
  /** Stable ACL/audience fingerprint. Never pass a bearer token or API key. */
  readonly authorizationScopeFingerprint: string;
  /** Existing client configured for the endpoint's service root, useful for persistent metadata validators. */
  readonly client?: HonuaClient;
  /** Auth, retry, timeout, interceptor, and fetch options for an owned client. */
  readonly clientOptions?: Omit<HonuaClientOptions, "baseUrl">;
  readonly capabilityPolicy?: DiscoveryCapabilityPolicy;
  readonly cache?: ConnectDiscoveryCache;
  /** Skip a caller cache read and revalidate metadata through the protocol adapter. */
  readonly refresh?: boolean;
  readonly signal?: AbortSignal;
  readonly metadata?: Omit<HonuaMetadataRequestOptions, "signal" | "refresh">;
  /** Optional per-protocol discovery loader overrides for custom or tree-shaken protocol support. */
  readonly protocolLoaders?: ConnectProtocolLoaderRegistry;
  /**
   * Resolver for descriptors the built-in resolvers do not handle. Required to
   * execute a discovered `geoparquet` source through `connection.source()`
   * (pass `geoparquetResolver()` from `@honua/sdk-js/geoparquet`); the DuckDB
   * engine must never enter the connect static graph, so it is injected here.
   */
  readonly resolveSource?: SourceResolver;
  /** GeoParquet / static-file discovery inputs; required for `protocol: "geoparquet"`. */
  readonly geoparquet?: {
    /**
     * Footer / `geo` metadata reader. `GeoparquetRuntime` (from
     * `@honua/sdk-js/geoparquet`) satisfies this interface via its `profile()`
     * method, so one runtime can both discover and execute.
     */
    readonly profiler: GeoParquetSourceProfiler;
    /** Additional Parquet files unioned with the endpoint via `read_parquet([...])`. */
    readonly urls?: readonly string[];
    /** Explicit geometry column name (overrides GeoParquet metadata detection). */
    readonly geometryColumn?: string;
  };
  /** Bounded direct-PMTiles archive discovery policy. */
  readonly pmtiles?: {
    /**
     * Reader constructor from the app's own `pmtiles` import. A Vite build does
     * not follow the SDK's non-literal import of that optional peer, so browser
     * discovery passes the constructor it bundled.
     */
    readonly PMTiles?: PmtilesModuleLike;
    readonly limits?: {
      /** Physical HTTP attempts, including retries/auth replays; defaults to and cannot exceed 2. */
      readonly maxRequests?: number;
      /** Bytes in any one range; defaults to and cannot exceed 512 KiB. */
      readonly maxRangeBytes?: number;
      /** Reserved bytes across the complete inspection; defaults to and cannot exceed 1 MiB. */
      readonly maxTotalBytes?: number;
      /** Inflated internal directory/metadata bytes; defaults to and cannot exceed 4 MiB. */
      readonly maxDecompressedBytes?: number;
    };
  };
  /** Hard-bounded static-STAC traversal/probe policy. Ignored by STAC API discovery. */
  readonly stac?: StacStaticTraversalOptions;
}

export interface HonuaConnectionInspection {
  readonly id: string;
  readonly endpoint: string;
  readonly protocol: ConnectResolvedProtocol;
  readonly defaultSourceId?: SourceId;
  readonly sources: readonly SourceDiscoveryInspection[];
  readonly diagnostics: readonly DiscoveryDiagnostic[];
  readonly cacheIdentity: DiscoveryCacheIdentity;
  readonly cacheStatus: ConnectCacheStatus;
  /** Transport of the connection's client; on `grpc-web` capabilities resolve to the gRPC FeatureService set. */
  readonly transport: HonuaTransport;
  /** Static object tree and classified asset candidates, when the endpoint is static STAC. */
  readonly stacStatic?: StacStaticDiscoveryInspection;
}

export interface HonuaConnection {
  readonly id: string;
  readonly dataset: Dataset;
  readonly inspection: HonuaConnectionInspection;
  source<T = Record<string, unknown>>(id?: SourceId): CapabilityAwareSource<T>;
}

/** Source-backed protocols with a reviewed top-level {@link connect} discovery adapter. */
export const CONNECT_SOURCE_PROTOCOLS = [
  "grpc",
  "ogc-features",
  "stac",
  "wfs",
  "odata",
  "pmtiles",
  "geoparquet",
  "ogc-records",
  "ogc-tiles",
  "ogc-maps",
  "wms",
  "wmts",
  "geoservices-feature-service",
  "geoservices-map-service",
  "geoservices-image-service",
] as const satisfies readonly Protocol[];

export type ConnectResolvedProtocol = (typeof CONNECT_SOURCE_PROTOCOLS)[number];

/** Canonical static-format inventory reviewed across connect, STAC, and renderer boundaries. */
export const CONNECT_STATIC_FORMATS = [
  "static-stac",
  "pmtiles",
  "geoparquet",
  "cog",
  "tile-template",
  "geojson",
] as const;

export type ConnectStaticFormat = (typeof CONNECT_STATIC_FORMATS)[number];

/**
 * Discover an explicitly identified endpoint and return reviewed descriptors.
 *
 * `auto` uses canonical URL structure only; it never sends trial requests to
 * guess a protocol and never falls back to another authenticated endpoint
 * layout. Unsupported or ambiguous hints fail before client/auth or cache
 * hooks are invoked.
 *
 * @experimental
 */
export async function connect(options: ConnectOptions): Promise<HonuaConnection> {
  return connectWithSourceSchemaProjection(options);
}

/** @internal Focused source-schema entrypoint hook; not exported from root barrels. */
export async function connectWithSourceSchemaProjection(
  options: ConnectOptions,
  sourceSchemaProjection?: ConnectSourceSchemaProjection,
  sourceCapabilityProjection?: ConnectSourceCapabilityProjection,
): Promise<HonuaConnection> {
  throwIfAborted(options.signal);
  const target = await resolveConnectTargetLazy(options);
  const { stacPolicy, stacProfile, pmtilesLimits, pmtilesProfile } = await loadConnectProtocolPolicies(target, options);
  if (
    options.collectionId !== undefined &&
    (typeof options.collectionId !== "string" ||
      !options.collectionId.trim() ||
      options.collectionId.trim() !== options.collectionId)
  ) {
    throw new HonuaDiscoveryError("invalid-endpoint", "collectionId must be a non-empty, trimmed identifier.");
  }
  if (target.protocol !== "ogc-features" && target.protocol !== "stac" && options.collectionId !== undefined) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "collectionId is only valid for OGC API Features or STAC API connections; select a GeoServices layer in the endpoint URL.",
    );
  }
  if (
    target.protocol !== "wfs" &&
    target.protocol !== "wms" &&
    target.protocol !== "wmts" &&
    options.typeName !== undefined
  ) {
    throw new HonuaDiscoveryError("invalid-endpoint", "typeName is only valid for WFS, WMS, or WMTS connections.");
  }
  if (options.typeName !== undefined && (!options.typeName.trim() || options.typeName.trim() !== options.typeName)) {
    throw new HonuaDiscoveryError("invalid-endpoint", "typeName must be a non-empty, trimmed identifier.");
  }
  if (options.styleId !== undefined && target.protocol !== "wms" && target.protocol !== "wmts") {
    throw new HonuaDiscoveryError("invalid-endpoint", "styleId is only valid for WMS or WMTS connections.");
  }
  if (options.styleId !== undefined && (!options.styleId.trim() || options.styleId.trim() !== options.styleId)) {
    throw new HonuaDiscoveryError("invalid-endpoint", "styleId must be a non-empty, trimmed identifier.");
  }
  if (options.tileMatrixSetId !== undefined && target.protocol !== "wmts") {
    throw new HonuaDiscoveryError("invalid-endpoint", "tileMatrixSetId is only valid for WMTS connections.");
  }
  if (
    options.tileMatrixSetId !== undefined &&
    (!options.tileMatrixSetId.trim() || options.tileMatrixSetId.trim() !== options.tileMatrixSetId)
  ) {
    throw new HonuaDiscoveryError("invalid-endpoint", "tileMatrixSetId must be a non-empty, trimmed identifier.");
  }
  if (options.client && options.clientOptions) {
    throw new HonuaDiscoveryError("invalid-endpoint", "Pass either client or clientOptions to connect(), not both.");
  }
  if (sourceCapabilityProjection && !sourceSchemaProjection) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "Capability-aware discovery requires the focused SourceSchemaV2 projection for source identity binding.",
    );
  }

  // GeoParquet's discovered profile/locator depends on inputs beyond the
  // endpoint URL (the additional file set and geometry-column override), so
  // fold a stable digest of them into the cache identity — otherwise distinct
  // inputs for the same primary asset URL would collide on one cached snapshot.
  const assetVariant = geoParquetAssetVariant(target.protocol, options.geoparquet);

  const focusedProjectionIdentity = [sourceSchemaProjection?.cacheIdentity, sourceCapabilityProjection?.cacheIdentity]
    .filter((value): value is string => value !== undefined)
    .join(":");
  const identity = await createDiscoveryCacheIdentity({
    endpoint: target.endpoint,
    protocol: target.protocol,
    authorizationScopeFingerprint: options.authorizationScopeFingerprint,
    adapterVersion: focusedProjectionIdentity
      ? `${HONUA_CONNECT_ADAPTER_VERSION}:${focusedProjectionIdentity}`
      : HONUA_CONNECT_ADAPTER_VERSION,
    projectionVersion: focusedProjectionIdentity
      ? `${HONUA_CONNECT_PROJECTION_VERSION}:${focusedProjectionIdentity}`
      : HONUA_CONNECT_PROJECTION_VERSION,
    ...(options.collectionId ? { collectionId: options.collectionId } : {}),
    ...(options.typeName ? { typeName: options.typeName } : {}),
    ...(options.styleId ? { styleId: options.styleId } : {}),
    ...(options.tileMatrixSetId ? { tileMatrixSetId: options.tileMatrixSetId } : {}),
    ...(target.serviceId ? { serviceId: target.serviceId } : {}),
    ...(target.layerId !== undefined ? { layerId: target.layerId } : {}),
    ...(assetVariant ? { assetVariant } : {}),
    ...(pmtilesProfile ? { profile: pmtilesProfile } : {}),
    ...(target.protocol === "grpc" ? { profile: "grpc-native-descriptors@1.1" } : {}),
    ...(stacProfile ? { profile: stacProfile } : {}),
  });
  if (options.client) assertClientEndpoint(options.client, target.clientBaseUrl);
  const cacheContext = Object.freeze({ ...(options.signal ? { signal: options.signal } : {}) });
  let snapshot: ConnectDiscoverySnapshot | undefined;
  let cacheStatus: ConnectCacheStatus = options.cache ? "miss" : "bypass";

  if (options.cache && options.refresh !== true) {
    snapshot = await awaitAbortable(options.cache.get(identity, cacheContext), options.signal);
    throwIfAborted(options.signal);
    if (snapshot) {
      snapshot = await validateSnapshot(
        snapshot,
        identity,
        target,
        options.collectionId,
        options.typeName,
        options.styleId,
        options.tileMatrixSetId,
        sourceSchemaProjection,
        stacPolicy,
        pmtilesLimits,
      );
      cacheStatus = "hit";
    }
  }

  const transport =
    options.client || target.protocol !== "geoservices-feature-service"
      ? undefined
      : await (await import("./connect-transport.js")).defaultFeatureServiceTransport(snapshot, options, target);
  const client = await discoveryClient(options, target, transport);
  if (!snapshot) {
    const customLoader = options.protocolLoaders?.[target.protocol];
    snapshot = customLoader
      ? await customLoader({
          client,
          identity,
          endpoint: target.endpoint,
          protocol: target.protocol,
          options,
          sourceSchemaProjection,
        })
      : target.protocol === "grpc"
        ? await discoverGrpc(client, identity, target, options, sourceSchemaProjection)
        : target.protocol === "ogc-features"
          ? await discoverOgcFeatures(client, identity, options, sourceSchemaProjection)
          : target.protocol === "stac"
            ? await discoverStac(client, identity, options, stacPolicy!, sourceSchemaProjection)
            : target.protocol === "wfs"
              ? await discoverWfs(client, identity, options, sourceSchemaProjection)
              : target.protocol === "odata"
                ? await discoverOdata(client, identity, target, options, sourceSchemaProjection)
                : target.protocol === "geoparquet"
                  ? await discoverGeoParquet(identity, options, sourceSchemaProjection)
                  : target.protocol === "pmtiles"
                    ? await discoverPmtiles(client, identity, options, pmtilesLimits!, sourceSchemaProjection)
                    : target.protocol === "ogc-records"
                      ? await discoverOgcRecords(client, identity, target, options, sourceSchemaProjection)
                      : target.protocol === "ogc-tiles"
                        ? await discoverOgcTiles(client, identity, target, options, sourceSchemaProjection)
                        : target.protocol === "ogc-maps"
                          ? await discoverOgcMaps(client, identity, target, options, sourceSchemaProjection)
                          : target.protocol === "geoservices-image-service"
                            ? await discoverGeoServicesImage(client, identity, target, options, sourceSchemaProjection)
                            : target.protocol === "wms" || target.protocol === "wmts"
                              ? await (await import("./connect-wms-wmts.js")).discoverWmsWmtsSources(
                                  client,
                                  identity,
                                  target,
                                  options,
                                  sourceSchemaProjection,
                                )
                              : await discoverGeoServices(client, identity, target, options, sourceSchemaProjection);
    if (transport) snapshot = Object.freeze({ ...snapshot, transport });
    if (
      options.cache &&
      (!sourceSchemaProjection ||
        !sourceSchemaProjectionApplies(target.protocol) ||
        snapshot.sources.every((source) => source.schemaV2 !== undefined || source.schemaV2State !== undefined))
    ) {
      // Give caller-owned caches an isolated, deeply frozen serializable
      // observation rather than the adapter's working object graph.
      snapshot = snapshotCacheData(snapshot);
      await awaitAbortable(options.cache.set(identity, snapshot, cacheContext), options.signal);
      throwIfAborted(options.signal);
    }
    cacheStatus = options.refresh === true ? "refreshed" : cacheStatus;
  }

  // A gRPC-Web client serves only the gRPC FeatureService set for feature services.
  const transportLimit =
    client.isGrpcWeb && snapshot.protocol === "geoservices-feature-service"
      ? PROTOCOL_DEFAULT_CAPABILITIES.grpc
      : undefined;
  const inspections = Object.freeze(
    snapshot.sources.map((source) => {
      const resolution = resolveTransportDiscoveryCapabilities({
        protocol: snapshot.protocol,
        evidence: source.evidence ?? snapshot.evidence,
        policy: options.capabilityPolicy,
        transportLimit,
      });
      const descriptor: SourceDescriptor = {
        id: source.id,
        protocol: snapshot.protocol,
        locator: source.locator,
        capabilities: resolution.capabilities,
        ...(source.schema ? { schema: source.schema } : {}),
        ...(source.schemaV2 ? { schemaV2: source.schemaV2 } : {}),
        ...(source.schemaV2State
          ? { schemaV2State: source.schemaV2State }
          : source.schemaV2
            ? { schemaV2State: { state: "known" as const, fingerprint: source.schemaV2.fingerprint } }
            : {}),
        ...(source.attribution
          ? { attribution: source.attribution }
          : source.title
            ? { attribution: source.title }
            : {}),
      };
      const discovered = inspectDiscoveredSource(descriptor, resolution);
      const projectedDescriptor = sourceCapabilityProjection
        ? descriptorWithCapabilityProfile(
            discovered.descriptor,
            sourceCapabilityProjection.project(descriptor, resolution, { observedAt: snapshot.retrievedAt }),
          )
        : discovered.descriptor;
      const partialReasons = source.metadata?.partialReasons ?? [];
      const diagnostics =
        partialReasons.length > 0 &&
        !discovered.diagnostics.some((diagnostic) => diagnostic.code === "partial-discovery")
          ? uniqueDiagnostics([
              ...discovered.diagnostics,
              Object.freeze({
                code: "partial-discovery" as const,
                severity: "warning" as const,
                message: `${snapshot.protocol.toUpperCase()} metadata retained ${partialReasons.length} structured partial-discovery reason${partialReasons.length === 1 ? "" : "s"}.`,
              }),
            ])
          : discovered.diagnostics;
      return Object.freeze({
        ...discovered,
        descriptor: projectedDescriptor,
        diagnostics,
        ...(source.metadata || source.crs || source.extent
          ? {
              metadata: Object.freeze({
                ...(source.metadata ?? {}),
                ...(source.crs ? { crs: source.crs } : {}),
                ...(source.extent ? { extent: source.extent } : {}),
              }),
            }
          : {}),
      });
    }),
  );
  const id = options.id?.trim() || identity.endpoint;
  const { createDatasetWithAdapterSeeds } = await import("./contract/source.js");
  const dataset = createDatasetWithAdapterSeeds(
    {
      id,
      client,
      sources: inspections.map((entry) => entry.descriptor),
      skipCompatibilityCheck: true,
      ...(options.resolveSource ? { resolveSource: options.resolveSource } : {}),
    },
    {
      ...(snapshot.protocol === "pmtiles"
        ? { pmtilesDescriptions: reviewedPmtilesDescriptions(snapshot.sources, identity.endpoint) }
        : {}),
    },
  );
  const defaultSourceId = inspections.length === 1 ? inspections[0]?.descriptor.id : undefined;
  const inspection: HonuaConnectionInspection = Object.freeze({
    id,
    endpoint: identity.endpoint,
    protocol: snapshot.protocol,
    ...(defaultSourceId ? { defaultSourceId } : {}),
    sources: inspections,
    diagnostics: uniqueDiagnostics(inspections.flatMap((entry) => [...entry.diagnostics])),
    cacheIdentity: identity,
    cacheStatus,
    transport: client.isGrpcWeb ? "grpc-web" : "rest",
    ...(snapshot.stacStatic ? { stacStatic: snapshot.stacStatic } : {}),
  });

  return Object.freeze({
    id,
    dataset,
    inspection,
    source<T = Record<string, unknown>>(sourceId?: SourceId): CapabilityAwareSource<T> {
      const resolvedId = sourceId ?? defaultSourceId;
      if (!resolvedId) {
        throw new HonuaDiscoveryError(
          "ambiguous-source",
          `Connection has ${inspections.length} sources; pass one of: ${inspections
            .map((entry) => entry.descriptor.id)
            .join(", ")}.`,
          { sourceIds: inspections.map((entry) => entry.descriptor.id) },
        );
      }
      const source = dataset.source<T>(resolvedId);
      if (!source) {
        throw new HonuaDiscoveryError("ambiguous-source", `Unknown source "${resolvedId}".`, {
          sourceId: resolvedId,
          sourceIds: dataset.sourceIds(),
        });
      }
      return source;
    },
  });
}

function descriptorWithCapabilityProfile(
  descriptor: SourceDescriptor,
  capabilityProfile: CapabilityProfile,
): SourceDescriptor {
  return Object.freeze(normalizeCapabilityDescriptor({ ...descriptor, capabilityProfile }));
}

async function resolveConnectTargetLazy(options: ConnectOptions): Promise<ConnectTarget> {
  const pmtilesAutoEvidence = options.protocol === "auto" && isPmtilesSchemeInput(options.endpoint);
  const endpoint = validateConnectEndpoint(options.endpoint, options.protocol);
  const { resolveConnectTarget } = await import("./connect-geoservices.js");
  return resolveConnectTarget(endpoint, pmtilesAutoEvidence ? "pmtiles" : options.protocol, options);
}

async function loadConnectProtocolPolicies(
  target: ConnectTarget,
  options: ConnectOptions,
): Promise<{
  readonly stacPolicy: StacStaticTraversalPolicy | undefined;
  readonly stacProfile: string | undefined;
  readonly pmtilesLimits: PmtilesDiscoveryLimits | undefined;
  readonly pmtilesProfile: string | undefined;
}> {
  if (target.protocol !== "stac" && options.stac !== undefined) {
    throw new HonuaDiscoveryError("invalid-endpoint", "stac traversal options are only valid for STAC connections.");
  }
  if (target.protocol !== "pmtiles" && options.pmtiles !== undefined) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "pmtiles discovery options are only valid for PMTiles connections.",
    );
  }
  let stacPolicy: StacStaticTraversalPolicy | undefined;
  let stacProfile: string | undefined;
  if (target.protocol === "stac") {
    const stacStatic = await import("./connect-stac-static.js");
    stacPolicy = stacStatic.normalizeStacStaticTraversalPolicy(options.stac);
    stacProfile = stacStatic.stacStaticTraversalPolicyIdentity(stacPolicy);
  }
  let pmtilesLimits: PmtilesDiscoveryLimits | undefined;
  let pmtilesProfile: string | undefined;
  if (target.protocol === "pmtiles") {
    const pmtilesMod = await import("./connect-pmtiles.js");
    pmtilesLimits = pmtilesMod.normalizePmtilesDiscoveryLimits(options.pmtiles?.limits);
    pmtilesProfile = pmtilesMod.pmtilesDiscoveryPolicyIdentity(pmtilesLimits);
  }
  return { stacPolicy, stacProfile, pmtilesLimits, pmtilesProfile };
}

/** Options for {@link discoverOgcProcesses}. */
export interface OgcProcessesDiscoveryOptions {
  /** OGC API Processes service root URL (facade or third-party). */
  readonly endpoint: string | URL;
  /** Existing client bound to the endpoint origin (mutually exclusive with clientOptions). */
  readonly client?: HonuaClient;
  /** Auth, retry, timeout, interceptor, and fetch options for an owned client. */
  readonly clientOptions?: Omit<HonuaClientOptions, "baseUrl">;
  readonly signal?: AbortSignal;
  /** Skip a metadata cache read and revalidate through the protocol adapter. */
  readonly refresh?: boolean;
  readonly metadata?: Omit<HonuaMetadataRequestOptions, "signal" | "refresh">;
  /** Optional per-protocol discovery loader overrides for custom or tree-shaken protocol support. */
  readonly protocolLoaders?: ConnectProtocolLoaderRegistry;
}

/**
 * Discover a raw (third-party) OGC API Processes service as a
 * capability/metadata result.
 *
 * OGC API Processes is deliberately **not** a Source-backed protocol: a process
 * is an invocable operation, not a queryable dataset, so it never becomes a
 * `connect()` `Source`. This function is the raw-Processes counterpart to
 * `connect()` — it threads the discovered service-root path through the
 * Processes wire methods (the same `basePath` seam the Tiles / Maps / Records
 * adapters use), performs three bounded metadata requests (landing,
 * conformance, process list), and returns the advertised process list plus the
 * effective `processes` capability intersected from conformance. A service that
 * advertises no Processes conformance reports an empty capability set with a
 * structured diagnostic rather than inventing support.
 *
 * @experimental
 */
export async function discoverOgcProcesses(
  options: OgcProcessesDiscoveryOptions,
): Promise<OgcProcessesDiscoveryResult> {
  throwIfAborted(options.signal);
  const endpoint = validateConnectEndpoint(options.endpoint);
  if (options.client && options.clientOptions) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "Pass either client or clientOptions to discoverOgcProcesses(), not both.",
    );
  }
  const url = new URL(endpoint);
  // A raw OGC API Processes service root is mounted under a path (or at the
  // origin). Bind the client to the origin and carry the service-root prefix so
  // landing / conformance / process-list requests resolve against the same
  // advertised layout — identical to the raw OGC Records / Tiles / Maps seam.
  const basePath = url.pathname && url.pathname !== "/" ? url.pathname : "";
  const clientBaseUrl = url.origin;
  if (options.client) assertClientEndpoint(options.client, clientBaseUrl);
  const client =
    options.client ??
    new (await import("./core/client.js")).HonuaClient({ ...options.clientOptions, baseUrl: clientBaseUrl });
  const { discoverOgcProcessesMetadata } = await import("./connect-ogc.js");
  return discoverOgcProcessesMetadata(client, endpoint, basePath, {
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.refresh !== undefined ? { refresh: options.refresh } : {}),
    ...(options.metadata ? { metadata: options.metadata } : {}),
  });
}

/**
 * Deterministic per-asset discriminator for GeoParquet discovery: the sorted
 * additional file set plus any geometry-column override. Returns `undefined`
 * for other protocols or when no discriminating input is present so the cache
 * key is unchanged for the common single-file case.
 */
function geoParquetAssetVariant(
  protocol: ConnectResolvedProtocol,
  geoparquet: ConnectOptions["geoparquet"],
): string | undefined {
  if (protocol !== "geoparquet" || !geoparquet) return undefined;
  const urls = Array.isArray(geoparquet.urls) ? [...geoparquet.urls].sort() : [];
  const geometryColumn = geoparquet.geometryColumn ?? "";
  if (urls.length === 0 && geometryColumn === "") return undefined;
  return JSON.stringify({ urls, geometryColumn });
}

async function discoverOgcFeatures(
  client: HonuaClient,
  identity: DiscoveryCacheIdentity,
  options: ConnectOptions,
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
): Promise<ConnectDiscoverySnapshot> {
  const request: HonuaMetadataRequestOptions = {
    ...options.metadata,
    ...(options.signal ? { signal: options.signal } : {}),
    refresh: options.refresh === true,
  };
  const initialLayout = layoutFromEndpoint(identity.endpoint);
  const landing = await client.getOgcFeaturesLanding({ ...request, layout: initialLayout });
  const layout = layoutFromLanding(identity.endpoint, landing);
  const [conformance, collections] = await Promise.all([
    client.getOgcFeaturesConformance({ ...request, layout }),
    client.listOgcCollections({ ...request, layout }),
  ]);
  throwIfAborted(options.signal);

  const selected = selectCollections(collections, options.collectionId);
  const retrievedAt = new Date().toISOString();
  const provenance = metadataProvenance(layout, retrievedAt, landing, conformance, collections);
  const advertised = [...negotiateOgcCapabilities("ogc-features", conformance)];
  const evidence: readonly DiscoveryCapabilityEvidence[] = Object.freeze([
    Object.freeze({ kind: "metadata" as const, capabilities: Object.freeze(advertised), provenance }),
  ]);
  const sources = sourceSchemaProjection
    ? Object.freeze(
        selected.map((source) =>
          Object.freeze({
            ...discoveredOgcSourceSnapshot(identity.endpoint, source),
            schemaV2State: unavailableSourceSchemaState(
              { protocol: "ogc-features", source: identity.endpoint, observedAt: retrievedAt },
              "OGC API Features collection metadata does not advertise a feature-field schema.",
            ),
          }),
        ),
      )
    : Object.freeze(selected.map((source) => discoveredOgcSourceSnapshot(identity.endpoint, source)));
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "ogc-features",
    retrievedAt,
    evidence,
    sources,
  });
}

async function discoverStac(
  client: HonuaClient,
  identity: DiscoveryCacheIdentity,
  options: ConnectOptions,
  stacPolicy: StacStaticTraversalPolicy,
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
): Promise<ConnectDiscoverySnapshot> {
  const request: HonuaMetadataRequestOptions = {
    ...options.metadata,
    ...(options.signal ? { signal: options.signal } : {}),
    refresh: options.refresh === true,
  };
  const stacStaticMod = await import("./connect-stac-static.js");
  const rootResponse = await stacStaticMod.fetchStacRootDocument(client, identity.endpoint, {
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.refresh !== undefined ? { refresh: options.refresh } : {}),
    ...(options.metadata ? { metadata: options.metadata } : {}),
    authorizationScopeDigest: identity.authorizationScopeDigest,
    policy: stacPolicy,
  });
  const landing = rootResponse.value as HonuaStacLandingResponse;
  throwIfAborted(options.signal);
  if (stacStaticMod.isStaticStacDocument(landing)) {
    const discovered = await stacStaticMod.discoverStaticStac(client, identity.endpoint, rootResponse, {
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.refresh !== undefined ? { refresh: options.refresh } : {}),
      ...(options.metadata ? { metadata: options.metadata } : {}),
      authorizationScopeDigest: identity.authorizationScopeDigest,
      policy: stacPolicy,
      ...(options.collectionId ? { collectionId: options.collectionId } : {}),
    });
    const source = sourceSchemaProjection
      ? Object.freeze({
          ...discovered.source,
          schemaV2State: unavailableSourceSchemaState(
            {
              protocol: "stac",
              source: identity.endpoint,
              observedAt: discovered.inspection.root.provenance[0]?.retrievedAt ?? new Date().toISOString(),
            },
            "STAC collection metadata does not advertise a feature-field schema.",
          ),
        })
      : discovered.source;
    return Object.freeze({
      version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
      identityKey: identity.key,
      endpoint: identity.endpoint,
      protocol: "stac",
      retrievedAt: discovered.inspection.root.provenance[0]?.retrievedAt ?? new Date().toISOString(),
      evidence: Object.freeze([]),
      sources: Object.freeze([source]),
      stacStatic: discovered.inspection,
    });
  }
  if (validateConnectEndpoint(rootResponse.url) !== identity.endpoint) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "A STAC API landing redirect must resolve to the explicitly connected service root.",
    );
  }
  const advertised = validateStacLanding(identity.endpoint, landing);
  const collections = await client.listStacCollections({ ...request, stacBasePath: "" });
  throwIfAborted(options.signal);

  const selected = selectCollections(collections, options.collectionId, "STAC API");
  const retrievedAt = new Date().toISOString();
  const provenance = stacMetadataProvenance(rootResponse.url, rootResponse.validator, retrievedAt, collections);
  const capabilities = advertised.itemSearch
    ? Object.freeze(["query", "queryObjectIds", "stream"] as const)
    : Object.freeze([]);
  const evidence: readonly DiscoveryCapabilityEvidence[] = Object.freeze([
    Object.freeze({
      kind: "metadata" as const,
      capabilities,
      scope: Object.freeze(["query", "queryObjectIds", "stream"] as const),
      provenance,
    }),
  ]);
  const sources = sourceSchemaProjection
    ? Object.freeze(
        selected.map((source) =>
          Object.freeze({
            ...discoveredStacSourceSnapshot(identity.endpoint, source),
            schemaV2State: unavailableSourceSchemaState(
              { protocol: "stac", source: identity.endpoint, observedAt: retrievedAt },
              "STAC collection metadata does not advertise a feature-field schema.",
            ),
          }),
        ),
      )
    : Object.freeze(selected.map((source) => discoveredStacSourceSnapshot(identity.endpoint, source)));
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "stac",
    retrievedAt,
    evidence,
    sources,
  });
}

async function discoverGeoServices(
  client: HonuaClient,
  identity: DiscoveryCacheIdentity,
  target: ConnectTarget,
  options: ConnectOptions,
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
): Promise<ConnectDiscoverySnapshot> {
  const { discoverGeoServicesSources } = await import("./connect-geoservices.js");
  const discovered = await discoverGeoServicesSources(client, target, options, sourceSchemaProjection);
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: target.protocol,
    retrievedAt: discovered.retrievedAt,
    evidence: Object.freeze([]),
    sources: discovered.sources,
  });
}

async function discoveryClient(
  options: ConnectOptions,
  target: ConnectTarget,
  transport: HonuaTransport | undefined,
): Promise<HonuaClient> {
  const client =
    options.client ??
    new (await import("./core/client.js")).HonuaClient({
      ...(target.protocol === "grpc" ? { transport: "grpc-web" as const } : {}),
      ...options.clientOptions,
      ...(transport ? { transport } : {}),
      baseUrl: target.clientBaseUrl,
    });
  if (target.protocol === "grpc" && !client.isGrpcWeb) {
    throw new HonuaDiscoveryError("invalid-endpoint", "Native discovery requires transport: grpc-web.");
  }
  return client;
}

async function discoverGrpc(
  client: HonuaClient,
  identity: DiscoveryCacheIdentity,
  target: ConnectTarget,
  options: ConnectOptions,
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
): Promise<ConnectDiscoverySnapshot> {
  const { discoverGrpcSources } = await import("./connect-grpc.js");
  const discovered = await discoverGrpcSources(client, target, {
    ...options,
    ...(sourceSchemaProjection ? { sourceSchemaProjection } : {}),
  });
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "grpc",
    retrievedAt: discovered.retrievedAt,
    evidence: Object.freeze([]),
    sources: discovered.sources,
  });
}

async function discoverGeoServicesImage(
  client: HonuaClient,
  identity: DiscoveryCacheIdentity,
  target: ConnectTarget,
  options: ConnectOptions,
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
): Promise<ConnectDiscoverySnapshot> {
  const { discoverGeoServicesImageSources } = await import("./connect-geoservices.js");
  const discovered = await discoverGeoServicesImageSources(client, target, options, sourceSchemaProjection);
  if (discovered.sources.length === 0) {
    throw new HonuaDiscoveryError(
      "unsupported-protocol",
      "ImageServer metadata did not prove an executable raster-catalog Source; use discoverGeoServices() for imagery service and operation discovery.",
      { endpoint: identity.endpoint, protocol: target.protocol },
    );
  }
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "geoservices-image-service",
    retrievedAt: discovered.retrievedAt,
    evidence: discovered.evidence,
    sources: discovered.sources,
  });
}

async function discoverWfs(
  client: HonuaClient,
  identity: DiscoveryCacheIdentity,
  options: ConnectOptions,
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
): Promise<ConnectDiscoverySnapshot> {
  const { discoverWfsSources } = await import("./connect-wfs.js");
  const discovered = await discoverWfsSources(client, identity, options);
  const sources = sourceSchemaProjection
    ? Object.freeze(
        discovered.sources.map((source) =>
          Object.freeze({
            ...source,
            schemaV2State: unavailableSourceSchemaState(
              { protocol: "wfs", source: source.locator.url, observedAt: discovered.retrievedAt },
              "WFS GetCapabilities does not advertise a feature-field schema.",
            ),
          }),
        ),
      )
    : discovered.sources;
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "wfs",
    retrievedAt: discovered.retrievedAt,
    evidence: discovered.evidence,
    sources,
  });
}

async function discoverOdata(
  client: HonuaClient,
  identity: DiscoveryCacheIdentity,
  target: ConnectTarget,
  options: ConnectOptions,
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
): Promise<ConnectDiscoverySnapshot> {
  const { discoverOdataSources } = await import("./connect-odata.js");
  const discovered = await discoverOdataSources(
    client,
    identity,
    target.odataBasePath ?? "/odata",
    options,
    sourceSchemaProjection,
  );
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "odata",
    retrievedAt: discovered.retrievedAt,
    evidence: discovered.evidence,
    sources: discovered.sources,
  });
}

async function discoverOgcRecords(
  client: HonuaClient,
  identity: DiscoveryCacheIdentity,
  target: ConnectTarget,
  options: ConnectOptions,
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
): Promise<ConnectDiscoverySnapshot> {
  const { discoverOgcRecordsSources } = await import("./connect-ogc.js");
  const discovered = await discoverOgcRecordsSources(
    client,
    identity,
    target.clientBaseUrl,
    target.ogcBasePath ?? "",
    options,
  );
  const sources = sourceSchemaProjection
    ? Object.freeze(
        discovered.sources.map((source) =>
          Object.freeze({
            ...source,
            schemaV2State: unavailableSourceSchemaState(
              { protocol: "ogc-records", source: identity.endpoint, observedAt: discovered.retrievedAt },
              "OGC API Records metadata does not advertise a feature-field schema.",
            ),
          }),
        ),
      )
    : discovered.sources;
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "ogc-records",
    retrievedAt: discovered.retrievedAt,
    evidence: discovered.evidence,
    sources,
  });
}

async function discoverOgcTiles(
  client: HonuaClient,
  identity: DiscoveryCacheIdentity,
  target: ConnectTarget,
  options: ConnectOptions,
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
): Promise<ConnectDiscoverySnapshot> {
  const { discoverOgcTilesSources } = await import("./connect-ogc.js");
  const discovered = await discoverOgcTilesSources(
    client,
    identity,
    target.clientBaseUrl,
    target.ogcBasePath ?? "",
    options,
  );
  const sources = sourceSchemaProjection
    ? Object.freeze(
        discovered.sources.map((source) =>
          Object.freeze({
            ...source,
            schemaV2State: unavailableSourceSchemaState(
              { protocol: "ogc-tiles", source: identity.endpoint, observedAt: discovered.retrievedAt },
              "OGC API Tiles metadata does not advertise a feature-field schema.",
            ),
          }),
        ),
      )
    : discovered.sources;
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "ogc-tiles",
    retrievedAt: discovered.retrievedAt,
    evidence: discovered.evidence,
    sources,
  });
}

async function discoverOgcMaps(
  client: HonuaClient,
  identity: DiscoveryCacheIdentity,
  target: ConnectTarget,
  options: ConnectOptions,
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
): Promise<ConnectDiscoverySnapshot> {
  const { discoverOgcMapsSources } = await import("./connect-ogc.js");
  const discovered = await discoverOgcMapsSources(
    client,
    identity,
    target.clientBaseUrl,
    target.ogcBasePath ?? "",
    options,
  );
  const sources = sourceSchemaProjection
    ? Object.freeze(
        discovered.sources.map((source) =>
          Object.freeze({
            ...source,
            schemaV2State: unavailableSourceSchemaState(
              { protocol: "ogc-maps", source: identity.endpoint, observedAt: discovered.retrievedAt },
              "OGC API Maps metadata does not advertise a feature-field schema.",
            ),
          }),
        ),
      )
    : discovered.sources;
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "ogc-maps",
    retrievedAt: discovered.retrievedAt,
    evidence: discovered.evidence,
    sources,
  });
}

async function discoverGeoParquet(
  identity: DiscoveryCacheIdentity,
  options: ConnectOptions,
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
): Promise<ConnectDiscoverySnapshot> {
  const profiler = options.geoparquet?.profiler;
  if (!profiler) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "GeoParquet discovery requires a footer metadata reader; pass geoparquet.profiler (for example a GeoparquetRuntime from @honua/sdk-js/geoparquet).",
    );
  }
  const { discoverGeoParquetSources } = await import("./connect-geoparquet.js");
  const discovered = await discoverGeoParquetSources(profiler, identity, options, sourceSchemaProjection);
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "geoparquet",
    retrievedAt: discovered.retrievedAt,
    evidence: discovered.evidence,
    sources: discovered.sources,
  });
}

async function discoverPmtiles(
  client: HonuaClient,
  identity: DiscoveryCacheIdentity,
  options: ConnectOptions,
  limits: PmtilesDiscoveryLimits,
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
): Promise<ConnectDiscoverySnapshot> {
  const { discoverPmtilesSources } = await import("./connect-pmtiles.js");
  const discovered = await awaitAbortable(
    discoverPmtilesSources(client, identity, options, limits, sourceSchemaProjection),
    options.signal,
  );
  return Object.freeze({
    version: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
    identityKey: identity.key,
    endpoint: identity.endpoint,
    protocol: "pmtiles",
    retrievedAt: discovered.retrievedAt,
    evidence: discovered.evidence,
    sources: discovered.sources,
  });
}

function reviewedPmtilesDescriptions(
  sources: readonly ConnectDiscoverySourceSnapshot[],
  endpoint: string,
): ReadonlyMap<SourceId, PmtilesArchiveDescription> {
  return new Map(
    sources.map((source) => {
      const pmtiles = source.metadata?.pmtiles;
      if (!pmtiles) {
        throw new HonuaDiscoveryError(
          "invalid-endpoint",
          "Reviewed PMTiles discovery did not retain its bounded archive description.",
        );
      }
      const vectorLayers = Object.freeze(pmtiles.vectorLayers.map((layer) => Object.freeze({ ...layer })));
      const metadata = parseReviewedPmtilesMetadata(pmtiles.metadataJson);
      return [
        source.id,
        Object.freeze({
          url: endpoint,
          specVersion: pmtiles.specVersion,
          tileKind: pmtiles.tileKind,
          bounds: pmtiles.bounds,
          minZoom: pmtiles.minZoom,
          maxZoom: pmtiles.maxZoom,
          center: pmtiles.center,
          vectorLayers,
          ...(pmtiles.attribution ? { attribution: pmtiles.attribution } : {}),
          metadata,
        }),
      ] as const;
    }),
  );
}

function parseReviewedPmtilesMetadata(value: string): Readonly<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isPlainObject(parsed)) throw new TypeError("metadata is not an object");
    return Object.freeze(parsed);
  } catch (cause) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "Reviewed PMTiles discovery did not retain a valid raw metadata document.",
      {},
      { cause },
    );
  }
}

function layoutFromEndpoint(endpoint: string): OgcEndpointLayout {
  const root = endpoint.replace(/\/+$/, "");
  return ogcApiFeaturesLayout({
    landingUrl: root,
    collectionsUrl: `${root}/collections`,
    conformanceUrl: `${root}/conformance`,
  });
}

function layoutFromLanding(endpoint: string, landing: HonuaOgcLandingResponse): OgcEndpointLayout {
  const root = endpoint.replace(/\/+$/, "");
  return ogcApiFeaturesLayout({
    landingUrl: root,
    collectionsUrl: resolveAdvertisedUrl(findOgcLink(landing.links, "data"), root, "collections"),
    conformanceUrl: resolveAdvertisedUrl(findOgcLink(landing.links, "conformance"), root, "conformance"),
  });
}

function resolveAdvertisedUrl(href: string | undefined, endpoint: string, fallback: string): string {
  if (!href) return `${endpoint}/${fallback}`;
  try {
    const resolved = new URL(href, endpoint.endsWith("/") ? endpoint : `${endpoint}/`);
    if (resolved.username || resolved.password) {
      throw new HonuaDiscoveryError("invalid-endpoint", `OGC ${fallback} links must not contain credentials.`);
    }
    const queryNames = [...resolved.searchParams.keys()].map((name) => name.toLowerCase());
    if (queryNames.some((name) => name !== "f" && name !== "format")) {
      throw new HonuaDiscoveryError(
        "invalid-endpoint",
        `OGC ${fallback} links may only carry a removable format query parameter.`,
        { href },
      );
    }
    resolved.search = "";
    resolved.hash = "";
    return resolved.toString();
  } catch (cause) {
    if (cause instanceof HonuaDiscoveryError) throw cause;
    throw new HonuaDiscoveryError("invalid-endpoint", `OGC landing page contains an invalid ${fallback} link.`, {
      href,
      cause: cause instanceof Error ? cause.message : String(cause),
    });
  }
}

function selectCollections(
  response: HonuaOgcCollectionsResponse,
  collectionId: string | undefined,
  family = "OGC API Features",
): readonly HonuaOgcCollectionSummary[] {
  if (!Array.isArray(response.collections) || response.collections.length === 0) {
    throw new HonuaDiscoveryError("invalid-endpoint", `${family} discovery returned no collections.`);
  }
  const seen = new Set<string>();
  for (const collection of response.collections) {
    if (typeof collection.id !== "string" || collection.id.length === 0 || seen.has(collection.id)) {
      throw new HonuaDiscoveryError(
        "invalid-endpoint",
        "OGC collection identifiers must be unique non-empty strings.",
        {
          collectionId: collection.id,
        },
      );
    }
    seen.add(collection.id);
  }
  if (!collectionId) return response.collections;
  const selected = response.collections.find((collection) => collection.id === collectionId);
  if (!selected) {
    throw new HonuaDiscoveryError("ambiguous-source", `Collection "${collectionId}" was not advertised.`, {
      collectionId,
      sourceIds: response.collections.map((collection) => collection.id),
    });
  }
  return [selected];
}

function validateStacLanding(endpoint: string, landing: HonuaStacLandingResponse): { readonly itemSearch: boolean } {
  if (
    !isPlainObject(landing) ||
    !Array.isArray(landing.conformsTo) ||
    landing.conformsTo.some((entry) => typeof entry !== "string")
  ) {
    throw new HonuaDiscoveryError("invalid-endpoint", "STAC API landing metadata must contain a conformsTo array.");
  }
  if (landing.links !== undefined && !Array.isArray(landing.links)) {
    throw new HonuaDiscoveryError("invalid-endpoint", "STAC API landing links must be an array.");
  }
  if (
    landing.links?.some((link) => !isPlainObject(link) || typeof link.rel !== "string" || typeof link.href !== "string")
  ) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "STAC API landing links must contain string rel and href values.",
    );
  }
  const core = hasStacConformance(landing.conformsTo, "core");
  const itemSearch = hasStacConformance(landing.conformsTo, "item-search");
  const searchLinks = (landing.links ?? []).filter((link) => link.rel?.toLowerCase() === "search");
  const dataLinks = (landing.links ?? []).filter((link) => link.rel?.toLowerCase() === "data");
  if (!core) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "STAC API discovery requires exact STAC API Core 1.0.0 conformance.",
    );
  }
  if (dataLinks.length === 0) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "STAC API Core discovery requires an advertised collections data link.",
    );
  }
  for (const link of dataLinks) validateStacOperationLink(endpoint, link.href, "collections");
  if (itemSearch && searchLinks.length === 0) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      "STAC API item-search conformance requires an advertised search link.",
    );
  }
  for (const link of searchLinks) validateStacOperationLink(endpoint, link.href, "search");
  return Object.freeze({ itemSearch });
}

function validateStacOperationLink(endpoint: string, href: string, operation: "search" | "collections"): void {
  let resolved: URL;
  try {
    resolved = new URL(href, endpoint.endsWith("/") ? endpoint : `${endpoint}/`);
  } catch {
    throw new HonuaDiscoveryError("invalid-endpoint", `STAC API contains an invalid ${operation} link.`);
  }
  const root = new URL(endpoint);
  const expectedPath = `${root.pathname.replace(/\/+$/, "")}/${operation}`;
  if (
    resolved.origin !== root.origin ||
    resolved.username ||
    resolved.password ||
    resolved.search ||
    resolved.hash ||
    resolved.pathname.replace(/\/+$/, "") !== expectedPath
  ) {
    throw new HonuaDiscoveryError(
      "invalid-endpoint",
      `STAC API ${operation} link must resolve to the credential-free operation under the connected service root.`,
    );
  }
}

function discoveredStacSourceSnapshot(
  endpoint: string,
  source: HonuaOgcCollectionSummary,
): ConnectDiscoverySourceSnapshot {
  return Object.freeze({
    id: source.id,
    locator: Object.freeze({ url: endpoint, collectionId: source.id, layout: "stac-api" as const }),
    ...(source.title ? { title: source.title } : {}),
    ...(source.description ? { description: source.description } : {}),
    ...(source.crs ? { crs: immutableStrings(source.crs, "STAC collection crs") } : {}),
    ...(source.extent ? { extent: normalizeCollectionExtent(source.extent) } : {}),
  });
}

function normalizeCollectionExtent(source: {
  readonly spatial?: { readonly bbox?: readonly (readonly number[])[]; readonly crs?: string };
  readonly temporal?: {
    readonly interval?: readonly (readonly (string | null)[])[];
    readonly trs?: string;
  };
}): ConnectDiscoveryExtent {
  const spatial = source.spatial?.bbox;
  const temporal = source.temporal?.interval;
  if (spatial !== undefined && (!Array.isArray(spatial) || spatial.some((bbox) => !validBbox(bbox)))) {
    throw new HonuaDiscoveryError("invalid-endpoint", "STAC collection spatial extent contains an invalid bbox.");
  }
  if (
    temporal !== undefined &&
    (!Array.isArray(temporal) ||
      temporal.some(
        (interval) =>
          !Array.isArray(interval) ||
          interval.length !== 2 ||
          interval.some((value) => value !== null && (typeof value !== "string" || Number.isNaN(Date.parse(value)))),
      ))
  ) {
    throw new HonuaDiscoveryError("invalid-endpoint", "STAC collection temporal extent contains an invalid interval.");
  }
  return Object.freeze({
    ...(spatial
      ? {
          spatial: Object.freeze({
            bbox: Object.freeze(spatial.map((bbox) => Object.freeze([...bbox]))),
            ...(source.spatial?.crs
              ? { crs: immutableString(source.spatial.crs, "STAC collection spatial extent crs") }
              : {}),
          }),
        }
      : {}),
    ...(temporal
      ? {
          temporal: Object.freeze({
            interval: Object.freeze(temporal.map((interval) => Object.freeze([...interval]))),
            ...(source.temporal?.trs
              ? { trs: immutableString(source.temporal.trs, "STAC collection temporal extent trs") }
              : {}),
          }),
        }
      : {}),
  });
}

function validBbox(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    (value.length === 4 || value.length === 6) &&
    value.every((entry) => typeof entry === "number" && Number.isFinite(entry)) &&
    value[0]! <= value[value.length / 2]! &&
    value[1]! <= value[value.length / 2 + 1]! &&
    (value.length === 4 || value[2]! <= value[5]!)
  );
}

function immutableStrings(values: unknown, label: string): readonly string[] {
  if (!Array.isArray(values) || values.some((value) => typeof value !== "string" || !value.trim())) {
    throw new HonuaDiscoveryError("invalid-endpoint", `${label} must contain non-empty strings.`);
  }
  return Object.freeze([...values] as string[]);
}

function immutableString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new HonuaDiscoveryError("invalid-endpoint", `${label} must be a non-empty string.`);
  }
  return value;
}

function stacMetadataProvenance(
  landingSource: string,
  landingValidator: string | undefined,
  retrievedAt: string,
  collections: HonuaOgcCollectionsResponse,
): readonly DiscoveryProvenance[] {
  const collectionsValidator = collections.cache?.validator?.etag ?? collections.cache?.validator?.lastModified;
  return Object.freeze([
    Object.freeze({ source: landingSource, retrievedAt, ...(landingValidator ? { validator: landingValidator } : {}) }),
    Object.freeze({
      source: `${landingSource}/collections`,
      retrievedAt,
      ...(collectionsValidator ? { validator: collectionsValidator } : {}),
    }),
  ]);
}

function discoveredOgcSourceSnapshot(
  endpoint: string,
  source: HonuaOgcCollectionSummary,
): ConnectDiscoverySourceSnapshot {
  return Object.freeze({
    id: source.id,
    locator: Object.freeze({ url: endpoint, collectionId: source.id, layout: "ogc-api" as const }),
    ...(source.title ? { title: source.title } : {}),
    ...(source.description ? { description: source.description } : {}),
    ...(source.crs ? { crs: Object.freeze([...source.crs]) } : {}),
  });
}

function metadataProvenance(
  layout: OgcEndpointLayout,
  retrievedAt: string,
  ...values: Array<{
    readonly cache?: { readonly validator?: { readonly etag?: string; readonly lastModified?: string } };
  }>
): readonly DiscoveryProvenance[] {
  const names = [layout.landing(), layout.conformance(), layout.collections()];
  return Object.freeze(
    values.map((value, index) => {
      const validator = value.cache?.validator?.etag ?? value.cache?.validator?.lastModified;
      return Object.freeze({
        source: names[index] ?? layout.landing(),
        retrievedAt,
        ...(validator ? { validator } : {}),
      });
    }),
  );
}

async function validateSnapshot(
  value: ConnectDiscoverySnapshot,
  identity: DiscoveryCacheIdentity,
  target: ConnectTarget,
  collectionId: string | undefined,
  typeName: string | undefined,
  styleId: string | undefined,
  tileMatrixSetId: string | undefined,
  sourceSchemaProjection: ConnectSourceSchemaProjection | undefined,
  stacPolicy: StacStaticTraversalPolicy | undefined,
  pmtilesLimits: PmtilesDiscoveryLimits | undefined,
): Promise<ConnectDiscoverySnapshot> {
  if (target.protocol === "pmtiles") {
    const { validateCachedPmtilesSnapshot } = await import("./connect-pmtiles-cache-validation.js");
    return validateCachedPmtilesSnapshot(value, identity, pmtilesLimits!, sourceSchemaProjection);
  }
  const projectionApplies = Boolean(sourceSchemaProjection && sourceSchemaProjectionApplies(target.protocol));
  const owned = snapshotCacheData(value);
  if (
    owned.version !== HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION ||
    owned.identityKey !== identity.key ||
    owned.endpoint !== identity.endpoint ||
    owned.protocol !== target.protocol ||
    typeof owned.retrievedAt !== "string" ||
    !owned.retrievedAt ||
    !Array.isArray(owned.evidence) ||
    !Array.isArray(owned.sources) ||
    owned.sources.length === 0
  ) {
    throw new HonuaDiscoveryError("invalid-discovery-cache", "Discovery cache returned an incompatible snapshot.", {
      expectedVersion: HONUA_CONNECT_DISCOVERY_SNAPSHOT_VERSION,
      expectedIdentityKey: identity.key,
    });
  }
  if (owned.transport !== undefined) {
    const { assertCachedTransport } = await import("./connect-transport.js");
    assertCachedTransport(owned.transport, target.protocol);
  }
  const sharedEvidence = validateCachedEvidence(target.protocol, owned.evidence, true);
  const sourceIds = new Set<string>();
  const sources = owned.sources.map((source) => {
    if (!source || typeof source.id !== "string" || !source.id || !isPlainObject(source.locator)) {
      throw new HonuaDiscoveryError("invalid-discovery-cache", "Discovery cache contains an invalid source.");
    }
    if (sourceIds.has(source.id)) {
      throw new HonuaDiscoveryError(
        "invalid-discovery-cache",
        "Discovery cache source identifiers must be unique non-empty strings.",
      );
    }
    sourceIds.add(source.id);
    validateSnapshotLocator(source.id, source.locator, target, owned.stacStatic !== undefined, stacPolicy);
    if (source.schema?.fields !== undefined && !Array.isArray(source.schema.fields)) {
      throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached source schema fields must be an array.");
    }
    let schemaV2: SourceSchemaV2Envelope | undefined;
    let schemaV2State: SchemaIdentity | undefined;
    if (source.schemaV2State !== undefined) {
      try {
        schemaV2State = parseSchemaIdentity(source.schemaV2State);
      } catch (cause) {
        throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached source schemaV2State is invalid.", undefined, {
          cause,
        });
      }
    }
    if (source.schemaV2 !== undefined) {
      if (!sourceSchemaProjection || !projectionApplies) {
        throw new HonuaDiscoveryError(
          "invalid-discovery-cache",
          "Cached source schemaV2 requires the focused source-schema connection path.",
        );
      }
      if (schemaV2State?.state === "unavailable") {
        throw new HonuaDiscoveryError(
          "invalid-discovery-cache",
          "Cached source cannot carry both schemaV2 and an unavailable schemaV2State.",
        );
      }
      if (schemaV2State?.state === "known" && schemaV2State.fingerprint !== source.schemaV2.fingerprint) {
        throw new HonuaDiscoveryError(
          "invalid-discovery-cache",
          "Cached source schemaV2State does not match its schemaV2 fingerprint.",
        );
      }
      try {
        schemaV2 = sourceSchemaProjection.parseCached(source.schemaV2);
      } catch (cause) {
        throw new HonuaDiscoveryError(
          "invalid-discovery-cache",
          "Cached source schemaV2 is invalid or its fingerprint has drifted.",
          undefined,
          { cause },
        );
      }
    } else if (projectionApplies && schemaV2State?.state !== "unavailable") {
      throw new HonuaDiscoveryError(
        "invalid-discovery-cache",
        "Focused discovery cache source is missing its validated schemaV2 payload.",
      );
    }
    if (source.evidence !== undefined && (!Array.isArray(source.evidence) || source.evidence.length === 0)) {
      throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached source evidence must be a non-empty array.");
    }
    if (source.evidence === undefined && sharedEvidence.length === 0) {
      throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached source has no capability evidence.");
    }
    const sourceEvidence = source.evidence
      ? validateCachedEvidence(target.protocol, source.evidence, false)
      : undefined;
    if ((target.protocol === "wms" || target.protocol === "wmts") && source.metadata === undefined) {
      throw new HonuaDiscoveryError(
        "invalid-discovery-cache",
        `Cached ${target.protocol.toUpperCase()} source lacks discovery metadata.`,
      );
    }
    const metadata =
      source.metadata !== undefined ? validateCachedDiscoveryMetadata(source.metadata, target.endpoint) : undefined;
    const extent = source.extent !== undefined ? validateCachedDiscoveryExtent(source.extent) : undefined;
    if (metadata && (target.protocol === "wms" || target.protocol === "wmts")) {
      validateCachedRasterMetadataBinding(source.locator, metadata, target.protocol, sourceEvidence ?? sharedEvidence);
    }
    return Object.freeze({
      id: source.id,
      locator: freezeCachedLocator(source.locator, stacPolicy),
      ...(source.title ? { title: source.title } : {}),
      ...(source.description ? { description: source.description } : {}),
      ...(source.attribution ? { attribution: source.attribution } : {}),
      ...(source.crs ? { crs: immutableStrings(source.crs, "Cached source crs") } : {}),
      ...(extent ? { extent } : {}),
      ...(metadata ? { metadata } : {}),
      ...(source.schema
        ? {
            schema: Object.freeze({
              ...source.schema,
              ...(source.schema.fields ? { fields: Object.freeze([...source.schema.fields]) } : {}),
            }),
          }
        : {}),
      ...(schemaV2 ? { schemaV2 } : {}),
      ...(schemaV2State ? { schemaV2State } : {}),
      ...(sourceEvidence ? { evidence: sourceEvidence } : {}),
    });
  });
  if (collectionId && (sources.length !== 1 || String(sources[0]?.locator.collectionId ?? "") !== collectionId)) {
    throw new HonuaDiscoveryError(
      "invalid-discovery-cache",
      "Discovery cache snapshot does not match the requested collection.",
      { collectionId },
    );
  }
  if (typeName && (sources.length !== 1 || String(sources[0]?.locator.typeName ?? "") !== typeName)) {
    throw new HonuaDiscoveryError(
      "invalid-discovery-cache",
      "Discovery cache snapshot does not match the selected type/layer.",
      {
        typeName,
      },
    );
  }
  if (styleId && (sources.length !== 1 || sources[0]?.locator.styleId !== styleId)) {
    throw new HonuaDiscoveryError(
      "invalid-discovery-cache",
      "Discovery cache snapshot does not match the selected style.",
      {
        styleId,
      },
    );
  }
  if (tileMatrixSetId && (sources.length !== 1 || sources[0]?.locator.tileMatrixSetId !== tileMatrixSetId)) {
    throw new HonuaDiscoveryError(
      "invalid-discovery-cache",
      "Discovery cache snapshot does not match the selected tile matrix set.",
      { tileMatrixSetId },
    );
  }
  let stacStatic: StacStaticDiscoveryInspection | undefined;
  if (owned.stacStatic !== undefined) {
    if (target.protocol !== "stac" || !stacPolicy) {
      throw new HonuaDiscoveryError("invalid-discovery-cache", "Static STAC cache details require a STAC target.");
    }
    const { validateCachedStacStaticInspection } = await import("./connect-stac-static.js");
    stacStatic = await validateCachedStacStaticInspection(owned.stacStatic, identity.endpoint, stacPolicy);
    if (sources.length !== 1 || sources[0]?.locator.layout !== "stac-static") {
      throw new HonuaDiscoveryError(
        "invalid-discovery-cache",
        "Static STAC cache details require exactly one static STAC source.",
      );
    }
    const expectedObject = collectionId
      ? stacStatic.documents.find((document) => document.type === "collection" && document.id === collectionId)
      : stacStatic.root;
    const expectedCollectionId =
      expectedObject?.type === "collection" ? expectedObject.id : expectedObject?.collectionId;
    if (
      !expectedObject ||
      sources[0]?.id !== expectedObject.id ||
      sources[0]?.locator.collectionId !== expectedCollectionId
    ) {
      throw new HonuaDiscoveryError(
        "invalid-discovery-cache",
        "Cached static STAC source identity is not bound to its traversed root or selected collection.",
      );
    }
  } else if (sources.some((source) => source.locator.layout === "stac-static")) {
    throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached static STAC source is missing its tree binding.");
  }
  return Object.freeze({
    ...owned,
    evidence: sharedEvidence,
    sources: Object.freeze(sources),
    ...(stacStatic ? { stacStatic } : {}),
  });
}

function sourceSchemaProjectionApplies(protocol: ConnectResolvedProtocol): boolean {
  return (
    protocol === "odata" ||
    protocol === "geoparquet" ||
    protocol === "stac" ||
    protocol === "geoservices-image-service" ||
    protocol === "wms" ||
    protocol === "wmts" ||
    protocol === "wfs" ||
    protocol === "ogc-features" ||
    protocol === "ogc-records" ||
    protocol === "ogc-tiles" ||
    protocol === "ogc-maps" ||
    protocol === "pmtiles" ||
    protocol === "geoservices-feature-service" ||
    protocol === "geoservices-map-service" ||
    protocol === "grpc"
  );
}

function validateSnapshotLocator(
  sourceId: string,
  locator: SourceLocator,
  target: ConnectTarget,
  staticStac: boolean,
  stacPolicy: StacStaticTraversalPolicy | undefined,
): void {
  if (target.protocol === "ogc-features" || target.protocol === "stac") {
    const expectedLayout = target.protocol === "stac" ? (staticStac ? "stac-static" : "stac-api") : "ogc-api";
    if (target.protocol === "stac" && staticStac) {
      if (
        locator.url !== target.endpoint ||
        locator.layout !== expectedLayout ||
        !sourceId ||
        !stacPolicy ||
        !sameStacLocatorPolicy(locator.stacStatic, stacPolicy)
      ) {
        throw new HonuaDiscoveryError(
          "invalid-discovery-cache",
          "Cached static STAC source locator does not match the endpoint.",
        );
      }
      return;
    }
    if (
      locator.url !== target.endpoint ||
      locator.layout !== expectedLayout ||
      locator.stacStatic !== undefined ||
      typeof locator.collectionId !== "string" ||
      !locator.collectionId ||
      sourceId !== locator.collectionId
    ) {
      throw new HonuaDiscoveryError(
        "invalid-discovery-cache",
        `Cached ${target.protocol === "stac" ? "STAC" : "OGC"} source locator does not match the endpoint.`,
      );
    }
    return;
  }
  if (target.protocol === "wfs") {
    if (
      locator.url !== target.endpoint ||
      typeof locator.typeName !== "string" ||
      !locator.typeName ||
      sourceId !== locator.typeName
    ) {
      throw new HonuaDiscoveryError(
        "invalid-discovery-cache",
        "Cached WFS source locator does not match the endpoint.",
      );
    }
    return;
  }
  if (target.protocol === "wms" || target.protocol === "wmts") {
    assertCachedKeys(
      locator as unknown as Record<string, unknown>,
      ["url", "serviceId", "typeName", "styleId", "tileMatrixSetId", "raster", "featureInfo"],
      `${target.protocol.toUpperCase()} source locator`,
    );
    if (locator.url !== target.endpoint || locator.typeName !== sourceId) {
      throw new HonuaDiscoveryError(
        "invalid-discovery-cache",
        `Cached ${target.protocol.toUpperCase()} source locator does not match the service endpoint.`,
      );
    }
    if (locator.serviceId !== target.serviceId) {
      throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached raster-service id does not match the endpoint.");
    }
    if (
      locator.styleId !== undefined &&
      (typeof locator.styleId !== "string" || !locator.styleId || locator.styleId.trim() !== locator.styleId)
    ) {
      throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached raster style id is invalid.");
    }
    if (target.protocol === "wms" && locator.tileMatrixSetId !== undefined) {
      throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached WMS locator contains WMTS metadata.");
    }
    if (
      target.protocol === "wmts" &&
      locator.tileMatrixSetId !== undefined &&
      (typeof locator.tileMatrixSetId !== "string" ||
        !locator.tileMatrixSetId ||
        locator.tileMatrixSetId.trim() !== locator.tileMatrixSetId)
    ) {
      throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached WMTS tile matrix set id is invalid.");
    }
    validateCachedRasterLocatorBinding(locator.raster, target.protocol, target.endpoint);
    validateCachedFeatureInfoLocatorBinding(locator.featureInfo, target.protocol, target.endpoint);
    return;
  }
  if (target.protocol === "odata") {
    if (
      locator.url !== target.endpoint ||
      typeof locator.entitySet !== "string" ||
      !locator.entitySet ||
      sourceId !== locator.entitySet
    ) {
      throw new HonuaDiscoveryError(
        "invalid-discovery-cache",
        "Cached OData source locator does not match the endpoint.",
      );
    }
    return;
  }
  if (target.protocol === "geoparquet") {
    if (locator.url !== target.endpoint || typeof sourceId !== "string" || !sourceId) {
      throw new HonuaDiscoveryError(
        "invalid-discovery-cache",
        "Cached GeoParquet source locator does not match the asset endpoint.",
      );
    }
    return;
  }
  if (target.protocol === "pmtiles") {
    assertCachedKeys(locator as unknown as Record<string, unknown>, ["url", "sourceType"], "PMTiles source locator");
    if (
      locator.url !== target.endpoint ||
      sourceId !== "pmtiles" ||
      (locator.sourceType !== undefined && locator.sourceType !== "vector" && locator.sourceType !== "raster")
    ) {
      throw new HonuaDiscoveryError(
        "invalid-discovery-cache",
        "Cached PMTiles source locator does not match the asset endpoint.",
      );
    }
    return;
  }
  if (target.protocol === "ogc-records" || target.protocol === "ogc-tiles" || target.protocol === "ogc-maps") {
    if (
      locator.tileUrlTemplate !== undefined &&
      (target.protocol !== "ogc-tiles" || !isOgcVectorTileTemplate(locator.tileUrlTemplate))
    ) {
      throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached OGC vector tile template is invalid.");
    }
    if (
      locator.url !== target.clientBaseUrl ||
      locator.basePath !== (target.ogcBasePath ?? "") ||
      typeof locator.collectionId !== "string" ||
      !locator.collectionId ||
      sourceId !== locator.collectionId
    ) {
      const family =
        target.protocol === "ogc-records"
          ? "OGC API Records"
          : target.protocol === "ogc-tiles"
            ? "OGC API Tiles"
            : "OGC API Maps";
      throw new HonuaDiscoveryError(
        "invalid-discovery-cache",
        `Cached ${family} source locator does not match the service endpoint.`,
      );
    }
    return;
  }
  if (target.protocol === "geoservices-image-service") {
    if (
      locator.url !== target.clientBaseUrl ||
      locator.serviceId !== target.serviceId ||
      locator.layerId !== undefined ||
      sourceId !== target.serviceId
    ) {
      throw new HonuaDiscoveryError(
        "invalid-discovery-cache",
        "Cached ImageServer source locator does not match the service endpoint.",
      );
    }
    return;
  }
  if (
    locator.url !== target.clientBaseUrl ||
    locator.serviceId !== target.serviceId ||
    !Number.isInteger(locator.layerId) ||
    sourceId !== String(locator.layerId) ||
    (target.layerId !== undefined && locator.layerId !== target.layerId)
  ) {
    throw new HonuaDiscoveryError(
      "invalid-discovery-cache",
      "Cached source locator does not match the service endpoint.",
    );
  }
}

function sameStacLocatorPolicy(value: SourceLocator["stacStatic"], expected: StacStaticTraversalPolicy): boolean {
  return (
    value !== undefined &&
    value.maxDocuments === expected.maxDocuments &&
    value.maxDepth === expected.maxDepth &&
    value.maxLinksPerDocument === expected.maxLinksPerDocument &&
    value.maxAssets === expected.maxAssets &&
    value.maxAssetProbes === expected.maxAssetProbes &&
    value.maxDocumentBytes === expected.maxDocumentBytes
  );
}

function freezeCachedLocator(locator: SourceLocator, stacPolicy?: StacStaticTraversalPolicy): SourceLocator {
  const raster = locator.raster ? Object.freeze({ ...locator.raster }) : undefined;
  const featureInfo = locator.featureInfo
    ? Object.freeze({ ...locator.featureInfo, crs: Object.freeze([...locator.featureInfo.crs]) })
    : undefined;
  return Object.freeze({
    ...locator,
    ...(locator.layout === "stac-static" && stacPolicy ? { stacStatic: stacPolicy } : {}),
    ...(raster ? { raster } : {}),
    ...(featureInfo ? { featureInfo } : {}),
  });
}

function validateCachedRasterMetadataBinding(
  locator: SourceLocator,
  metadata: DiscoverySourceMetadata,
  protocol: "wms" | "wmts",
  evidence: readonly DiscoveryCapabilityEvidence[],
): void {
  const expectedVersion = protocol === "wms" ? "1.3.0" : "1.0.0";
  if (metadata.protocolVersion !== expectedVersion) {
    cacheMetadataError(`Cached ${protocol.toUpperCase()} metadata version is not ${expectedVersion}.`);
  }
  const styleIds = metadata.styles?.map((style) => style.id) ?? [];
  if (new Set(styleIds).size !== styleIds.length) {
    cacheMetadataError(`Cached ${protocol.toUpperCase()} style identifiers must be unique.`);
  }
  if (locator.styleId !== undefined && !styleIds.includes(locator.styleId)) {
    cacheMetadataError(`Cached ${protocol.toUpperCase()} locator style was not advertised.`);
  }
  const matrixSetIds = metadata.tileMatrixSets?.map((matrixSet) => matrixSet.id) ?? [];
  if (new Set(matrixSetIds).size !== matrixSetIds.length) {
    cacheMetadataError("Cached WMTS tile matrix set identifiers must be unique.");
  }
  if (locator.tileMatrixSetId !== undefined && !matrixSetIds.includes(locator.tileMatrixSetId)) {
    cacheMetadataError("Cached WMTS locator tile matrix set was not advertised.");
  }
  const resolved = resolveDiscoveryCapabilities(protocol, evidence).capabilities;
  if (protocol === "wms") {
    const render = metadata.operations?.render?.available === true;
    const query = metadata.operations?.featureInfo?.available === true;
    if (render !== resolved.has("render") || render !== resolved.has("tiles") || query !== resolved.has("query")) {
      cacheMetadataError("Cached WMS operations contradict cached capability evidence.");
    }
    validateCachedExecutableRasterBinding(locator, metadata.operations?.render, render);
    validateCachedExecutableFeatureInfoBinding(locator, metadata, query);
    validateCachedWmsAxisOrders(metadata);
    if (render && !metadata.crs?.some(isAdvertisedWebMercatorCrs)) {
      cacheMetadataError("Cached executable WMS source does not advertise an exact EPSG:3857 CRS.");
    }
    if (locator.raster && !metadata.formats?.render?.includes(locator.raster.format)) {
      cacheMetadataError("Cached WMS raster format was not advertised by GetMap metadata.");
    }
  } else {
    const tiles = metadata.operations?.tiles?.available === true;
    if (tiles !== resolved.has("render") || tiles !== resolved.has("tiles")) {
      cacheMetadataError("Cached WMTS tile operation contradicts cached capability evidence.");
    }
    validateCachedExecutableRasterBinding(locator, metadata.operations?.tiles, tiles);
    if (tiles) {
      validateCachedTileMatrixBinding(locator, metadata);
      if (locator.raster && !metadata.formats?.render?.includes(locator.raster.format)) {
        cacheMetadataError("Cached WMTS raster format was not advertised by layer metadata.");
      }
    }
    validateCachedTemplateOperation(metadata.operations?.tiles, ["TileMatrix", "TileRow", "TileCol"], "tile");
    validateCachedTemplateOperation(
      metadata.operations?.featureInfo,
      ["TileMatrix", "TileRow", "TileCol", "I", "J"],
      "FeatureInfo",
    );
  }
}

function validateCachedRasterLocatorBinding(
  value: SourceLocator["raster"],
  protocol: "wms" | "wmts",
  endpoint: string,
): void {
  if (value === undefined) return;
  if (!isPlainObject(value)) cacheMetadataError("Cached raster binding must be an object.");
  if (protocol === "wms") {
    assertCachedKeys(value, ["kind", "url", "format"], "WMS raster binding");
    if (value.kind !== "wms-kvp") cacheMetadataError("Cached WMS raster binding kind is invalid.");
  } else {
    assertCachedKeys(value, ["kind", "url", "format", "tileMatrixTemplate"], "WMTS raster binding");
    if (value.kind !== "wmts-kvp" && value.kind !== "wmts-template") {
      cacheMetadataError("Cached WMTS raster binding kind is invalid.");
    }
    if (
      typeof value.tileMatrixTemplate !== "string" ||
      !/^[A-Za-z0-9_.:-]{0,128}\{z\}$/.test(value.tileMatrixTemplate)
    ) {
      cacheMetadataError("Cached WMTS tile-matrix template is invalid.");
    }
    if (
      value.kind === "wmts-template" &&
      (typeof value.url !== "string" ||
        !["TileMatrix", "TileRow", "TileCol"].every((name) => value.url.includes(`{${name}}`)))
    ) {
      cacheMetadataError("Cached WMTS ResourceURL binding lacks required placeholders.");
    }
  }
  validateCachedMetadataUrl(value.url, "raster binding", endpoint);
  immutableString(value.format, "Cached raster binding format");
}

function validateCachedFeatureInfoLocatorBinding(
  value: SourceLocator["featureInfo"],
  protocol: "wms" | "wmts",
  endpoint: string,
): void {
  if (value === undefined) return;
  if (protocol !== "wms") {
    cacheMetadataError("Cached WMTS locator contains a WMS GetFeatureInfo binding.");
  }
  if (!isPlainObject(value)) cacheMetadataError("Cached feature-info binding must be an object.");
  assertCachedKeys(value, ["kind", "url", "format", "crs"], "WMS feature-info binding");
  if (value.kind !== "wms-kvp") cacheMetadataError("Cached WMS feature-info binding kind is invalid.");
  validateCachedMetadataUrl(value.url, "feature-info binding", endpoint);
  immutableString(value.format, "Cached feature-info binding format");
  if (classifyWmsFeatureInfoFormat(value.format) === undefined) {
    cacheMetadataError("Cached WMS feature-info format cannot be projected into canonical features.");
  }
  const crs = Array.isArray(value.crs) ? value.crs : undefined;
  if (!crs || crs.length === 0) {
    cacheMetadataError("Cached WMS feature-info binding must carry at least one reviewed CRS.");
  }
  for (const code of crs) {
    immutableString(code, "Cached feature-info binding CRS");
  }
  if (reviewedWmsQueryCrs(crs as readonly string[]).length !== crs.length) {
    cacheMetadataError("Cached WMS feature-info CRS list contains an identifier with no provable axis order.");
  }
}

function validateCachedExecutableFeatureInfoBinding(
  locator: SourceLocator,
  metadata: DiscoverySourceMetadata,
  available: boolean,
): void {
  const binding = locator.featureInfo;
  if (available !== (binding !== undefined)) {
    cacheMetadataError("Cached WMS query capability and executable feature-info binding contradict each other.");
  }
  if (!binding) return;
  const operation = metadata.operations?.featureInfo;
  if (!operation?.urls.includes(binding.url) || !operation.formats.includes(binding.format)) {
    cacheMetadataError("Cached WMS feature-info binding was not present in the reviewed operation metadata.");
  }
  const advertised = metadata.crs ?? [];
  if (binding.crs.some((code) => !advertised.includes(code))) {
    cacheMetadataError("Cached WMS feature-info CRS was not advertised by the layer.");
  }
}

function validateCachedExecutableRasterBinding(
  locator: SourceLocator,
  operation: DiscoveryOperationMetadata | undefined,
  available: boolean,
): void {
  const binding = locator.raster;
  if (available !== (binding !== undefined)) {
    cacheMetadataError("Cached raster capability and executable binding contradict each other.");
  }
  if (!binding) return;
  if (!operation?.urls.includes(binding.url) || !operation.formats.includes(binding.format)) {
    cacheMetadataError("Cached raster binding was not present in the reviewed operation metadata.");
  }
}

function validateCachedTileMatrixBinding(locator: SourceLocator, metadata: DiscoverySourceMetadata): void {
  const binding = locator.raster;
  if (!binding || binding.kind === "wms-kvp") return;
  const matrixSet = metadata.tileMatrixSets?.find((candidate) => candidate.id === locator.tileMatrixSetId);
  if (
    !matrixSet ||
    mapLibreMatrixSetUnavailableReason(matrixSet) !== undefined ||
    mapLibreTileMatrixTemplate(matrixSet.matrices.map((matrix) => matrix.id)) !== binding.tileMatrixTemplate
  ) {
    cacheMetadataError("Cached WMTS raster binding does not match a proven GoogleMapsCompatible tile matrix set.");
  }
}

function validateCachedWmsAxisOrders(metadata: DiscoverySourceMetadata): void {
  const crs = metadata.crs ?? [];
  const axes = metadata.axisOrders ?? [];
  const axisCrs = axes.map((axis) => axis.crs);
  if (axes.length !== crs.length || new Set(axisCrs).size !== axisCrs.length) {
    cacheMetadataError("Cached WMS axis metadata must contain exactly one entry per advertised CRS.");
  }
  for (const advertised of crs) {
    const axis = axes.find((candidate) => candidate.crs === advertised);
    if (!axis || axis.order !== advertisedWmsAxisOrder(advertised)) {
      cacheMetadataError("Cached WMS axis metadata contradicts the advertised CRS identifiers.");
    }
  }
}

function validateCachedTemplateOperation(
  operation: DiscoveryOperationMetadata | undefined,
  required: readonly string[],
  label: string,
): void {
  if (!operation?.methods.includes("TEMPLATE")) return;
  const templates = operation.urls.filter((url) => url.includes("{") || url.includes("}"));
  if (
    templates.length === 0 ||
    templates.some((template) => required.some((placeholder) => !template.includes(`{${placeholder}}`)))
  ) {
    cacheMetadataError(`Cached WMTS ${label} template lacks required placeholders.`);
  }
}

function validateCachedDiscoveryExtent(extent: unknown): ConnectDiscoveryExtent {
  if (!isPlainObject(extent)) {
    throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached source extent must be an object.");
  }
  if (
    (extent.spatial !== undefined && (!isPlainObject(extent.spatial) || !Array.isArray(extent.spatial.bbox))) ||
    (extent.temporal !== undefined && (!isPlainObject(extent.temporal) || !Array.isArray(extent.temporal.interval)))
  ) {
    throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached source extent structure is invalid.");
  }
  try {
    return normalizeCollectionExtent(extent);
  } catch (cause) {
    if (cause instanceof HonuaDiscoveryError) {
      throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached source extent is invalid.", {
        cause: cause.message,
      });
    }
    throw cause;
  }
}

function validateCachedDiscoveryMetadata(value: DiscoverySourceMetadata, endpoint: string): DiscoverySourceMetadata {
  if (!isPlainObject(value)) {
    throw new HonuaDiscoveryError("invalid-discovery-cache", "Cached source metadata must be an object.");
  }
  assertCachedKeys(
    value,
    [
      "crs",
      "extent",
      "protocolVersion",
      "formats",
      "styles",
      "dimensions",
      "operations",
      "axisOrders",
      "tileMatrixSets",
      "pmtiles",
      "partialReasons",
    ],
    "source metadata",
  );
  const crs = value.crs !== undefined ? immutableStrings(value.crs, "Cached source metadata crs") : undefined;
  const extent = value.extent !== undefined ? validateCachedDiscoveryExtent(value.extent) : undefined;
  const protocolVersion =
    value.protocolVersion !== undefined
      ? immutableString(value.protocolVersion, "Cached source metadata protocolVersion")
      : undefined;
  const formats = value.formats !== undefined ? validateCachedFormats(value.formats) : undefined;
  const styles =
    value.styles !== undefined
      ? Object.freeze(
          checkedArray(value.styles, "Cached source metadata styles", 512).map((style) => {
            if (!isPlainObject(style)) cacheMetadataError("Cached source style must be an object.");
            assertCachedKeys(style, ["id", "title", "isDefault", "legendUrl", "legendFormat"], "source style");
            if (typeof style.isDefault !== "boolean")
              cacheMetadataError("Cached source style isDefault must be boolean.");
            return Object.freeze({
              id: immutableString(style.id, "Cached source style id"),
              ...(style.title !== undefined
                ? { title: immutableString(style.title, "Cached source style title") }
                : {}),
              isDefault: style.isDefault,
              ...(style.legendUrl !== undefined
                ? { legendUrl: validateCachedMetadataUrl(style.legendUrl, "style legend", endpoint) }
                : {}),
              ...(style.legendFormat !== undefined
                ? { legendFormat: immutableString(style.legendFormat, "Cached source style legendFormat") }
                : {}),
            });
          }),
        )
      : undefined;
  const dimensions =
    value.dimensions !== undefined
      ? Object.freeze(
          checkedArray(value.dimensions, "Cached source metadata dimensions", 512).map((dimension) => {
            if (!isPlainObject(dimension)) cacheMetadataError("Cached source dimension must be an object.");
            assertCachedKeys(dimension, ["id", "units", "default", "current", "values"], "source dimension");
            if (dimension.current !== undefined && typeof dimension.current !== "boolean") {
              cacheMetadataError("Cached source dimension current must be boolean.");
            }
            return Object.freeze({
              id: immutableString(dimension.id, "Cached source dimension id"),
              ...(dimension.units !== undefined
                ? { units: immutableString(dimension.units, "Cached source dimension units") }
                : {}),
              ...(dimension.default !== undefined
                ? { default: immutableString(dimension.default, "Cached source dimension default") }
                : {}),
              ...(dimension.current !== undefined ? { current: dimension.current } : {}),
              values: immutableStrings(
                checkedArray(dimension.values, "Cached source dimension values", 10_000),
                "Cached source dimension values",
              ),
            });
          }),
        )
      : undefined;
  const operations = value.operations !== undefined ? validateCachedOperations(value.operations, endpoint) : undefined;
  const axisOrders =
    value.axisOrders !== undefined
      ? Object.freeze(
          checkedArray(value.axisOrders, "Cached source metadata axisOrders", 512).map((axis) => {
            if (!isPlainObject(axis)) cacheMetadataError("Cached axis order must be an object.");
            assertCachedKeys(axis, ["crs", "order"], "axis order");
            if (axis.order !== "xy" && axis.order !== "yx" && axis.order !== "unknown") {
              cacheMetadataError("Cached axis order is invalid.");
            }
            return Object.freeze({ crs: immutableString(axis.crs, "Cached axis order crs"), order: axis.order });
          }),
        )
      : undefined;
  const tileMatrixSets =
    value.tileMatrixSets !== undefined
      ? Object.freeze(
          checkedArray(value.tileMatrixSets, "Cached source metadata tileMatrixSets", 256).map((matrixSet) => {
            if (!isPlainObject(matrixSet)) cacheMetadataError("Cached tile matrix set must be an object.");
            assertCachedKeys(matrixSet, ["id", "crs", "wellKnownScaleSet", "matrices"], "tile matrix set");
            const matrices = Object.freeze(
              checkedArray(matrixSet.matrices, "Cached tile matrix set matrices", 2048).map((matrix) => {
                if (!isPlainObject(matrix)) cacheMetadataError("Cached tile matrix must be an object.");
                assertCachedKeys(
                  matrix,
                  ["id", "scaleDenominator", "matrixWidth", "matrixHeight", "tileWidth", "tileHeight", "topLeftCorner"],
                  "tile matrix",
                );
                const topLeftCorner = checkedArray(matrix.topLeftCorner, "Cached tile matrix topLeftCorner", 2);
                if (
                  topLeftCorner.length !== 2 ||
                  topLeftCorner.some((entry) => typeof entry !== "number" || !Number.isFinite(entry))
                ) {
                  cacheMetadataError("Cached tile matrix topLeftCorner must contain two finite numbers.");
                }
                for (const key of [
                  "scaleDenominator",
                  "matrixWidth",
                  "matrixHeight",
                  "tileWidth",
                  "tileHeight",
                ] as const) {
                  if (typeof matrix[key] !== "number" || !Number.isFinite(matrix[key]) || matrix[key] <= 0) {
                    cacheMetadataError(`Cached tile matrix ${key} must be a positive finite number.`);
                  }
                }
                return Object.freeze({
                  id: immutableString(matrix.id, "Cached tile matrix id"),
                  scaleDenominator: positiveCachedNumber(matrix.scaleDenominator, "scaleDenominator"),
                  matrixWidth: positiveCachedInteger(matrix.matrixWidth, "matrixWidth"),
                  matrixHeight: positiveCachedInteger(matrix.matrixHeight, "matrixHeight"),
                  tileWidth: positiveCachedInteger(matrix.tileWidth, "tileWidth"),
                  tileHeight: positiveCachedInteger(matrix.tileHeight, "tileHeight"),
                  topLeftCorner: Object.freeze([topLeftCorner[0] as number, topLeftCorner[1] as number] as const),
                });
              }),
            );
            return Object.freeze({
              id: immutableString(matrixSet.id, "Cached tile matrix set id"),
              ...(matrixSet.crs !== undefined
                ? { crs: immutableString(matrixSet.crs, "Cached tile matrix set crs") }
                : {}),
              ...(matrixSet.wellKnownScaleSet !== undefined
                ? {
                    wellKnownScaleSet: immutableString(
                      matrixSet.wellKnownScaleSet,
                      "Cached tile matrix set wellKnownScaleSet",
                    ),
                  }
                : {}),
              matrices,
            });
          }),
        )
      : undefined;
  if (value.pmtiles !== undefined)
    cacheMetadataError("Cached PMTiles metadata is present outside a PMTiles discovery boundary.");
  const partialReasons =
    value.partialReasons !== undefined
      ? immutableStrings(
          checkedArray(value.partialReasons, "Cached source metadata partialReasons", 512),
          "Cached source metadata partialReasons",
        )
      : undefined;
  return Object.freeze({
    ...(crs ? { crs } : {}),
    ...(extent ? { extent } : {}),
    ...(protocolVersion ? { protocolVersion } : {}),
    ...(formats ? { formats } : {}),
    ...(styles ? { styles } : {}),
    ...(dimensions ? { dimensions } : {}),
    ...(operations ? { operations } : {}),
    ...(axisOrders ? { axisOrders } : {}),
    ...(tileMatrixSets ? { tileMatrixSets } : {}),
    ...(partialReasons ? { partialReasons } : {}),
  });
}

function validateCachedFormats(value: unknown) {
  if (!isPlainObject(value)) cacheMetadataError("Cached source formats must be an object.");
  assertCachedKeys(value, ["render", "featureInfo", "legend"], "source formats");
  return Object.freeze({
    ...(value.render !== undefined ? { render: immutableStrings(value.render, "Cached render formats") } : {}),
    ...(value.featureInfo !== undefined
      ? { featureInfo: immutableStrings(value.featureInfo, "Cached featureInfo formats") }
      : {}),
    ...(value.legend !== undefined ? { legend: immutableStrings(value.legend, "Cached legend formats") } : {}),
  });
}

function validateCachedOperations(value: unknown, endpoint: string) {
  if (!isPlainObject(value)) cacheMetadataError("Cached source operations must be an object.");
  assertCachedKeys(value, ["render", "tiles", "featureInfo", "legend"], "source operations");
  const operation = (entry: unknown, label: string) => {
    if (!isPlainObject(entry)) cacheMetadataError(`Cached ${label} operation must be an object.`);
    assertCachedKeys(entry, ["available", "methods", "urls", "formats", "reason"], `${label} operation`);
    if (typeof entry.available !== "boolean")
      cacheMetadataError(`Cached ${label} operation available must be boolean.`);
    const methods = checkedArray(entry.methods, `Cached ${label} operation methods`, 3);
    if (methods.some((method) => method !== "GET" && method !== "POST" && method !== "TEMPLATE")) {
      cacheMetadataError(`Cached ${label} operation method is invalid.`);
    }
    const urls = checkedArray(entry.urls, `Cached ${label} operation urls`, 16).map((url) =>
      validateCachedMetadataUrl(url, `${label} operation`, endpoint),
    );
    const formats = immutableStrings(
      checkedArray(entry.formats, `Cached ${label} operation formats`, 128),
      `Cached ${label} operation formats`,
    );
    if (entry.reason !== undefined && (typeof entry.reason !== "string" || !entry.reason.trim())) {
      cacheMetadataError(`Cached ${label} operation reason is invalid.`);
    }
    if (entry.available && (urls.length === 0 || formats.length === 0 || methods.length === 0)) {
      cacheMetadataError(`Cached available ${label} operation lacks a URL, method, or format.`);
    }
    if (methods.includes("TEMPLATE") && !urls.some((url) => url.includes("{") && url.includes("}"))) {
      cacheMetadataError(`Cached ${label} template operation lacks placeholders.`);
    }
    return Object.freeze({
      available: entry.available,
      methods: Object.freeze([...methods] as Array<"GET" | "POST" | "TEMPLATE">),
      urls: Object.freeze(urls),
      formats,
      ...(entry.reason ? { reason: entry.reason } : {}),
    });
  };
  return Object.freeze({
    ...(value.render !== undefined ? { render: operation(value.render, "render") } : {}),
    ...(value.tiles !== undefined ? { tiles: operation(value.tiles, "tiles") } : {}),
    ...(value.featureInfo !== undefined ? { featureInfo: operation(value.featureInfo, "featureInfo") } : {}),
    ...(value.legend !== undefined ? { legend: operation(value.legend, "legend") } : {}),
  });
}

function checkedArray(value: unknown, label: string, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximum) {
    cacheMetadataError(`${label} must be an array with at most ${maximum} entries.`);
  }
  return value;
}

function positiveCachedNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    cacheMetadataError(`Cached tile matrix ${label} must be a positive finite number.`);
  }
  return value;
}

function positiveCachedInteger(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    cacheMetadataError(`Cached tile matrix ${label} must be a positive safe integer.`);
  }
  return value as number;
}

function validateCachedMetadataUrl(value: unknown, label: string, endpoint: string): string {
  if (typeof value !== "string" || !value.trim()) cacheMetadataError(`Cached ${label} URL must be a string.`);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    cacheMetadataError(`Cached ${label} URL must be absolute.`);
  }
  if (
    (parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
    parsed.username ||
    parsed.password ||
    parsed.hash
  ) {
    cacheMetadataError(`Cached ${label} URL is unsafe.`);
  }
  if (parsed.origin !== new URL(endpoint).origin) {
    cacheMetadataError(`Cached ${label} URL must remain on the discovery endpoint origin.`);
  }
  for (const name of parsed.searchParams.keys()) {
    if (isCredentialQueryName(name)) {
      cacheMetadataError(`Cached ${label} URL contains credential-bearing query state.`);
    }
  }
  canonicalizeUrlQuery(parsed);
  return parsed.toString().replace(/%7B([A-Za-z_][A-Za-z0-9_.:-]{0,127})%7D/gi, (_match, name: string) => `{${name}}`);
}

function assertCachedKeys(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  const allowedKeys = new Set(allowed);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) {
    cacheMetadataError(`Cached ${label} contains unknown fields.`);
  }
}

function cacheMetadataError(message: string): never {
  throw new HonuaDiscoveryError("invalid-discovery-cache", message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new HonuaAbortError(undefined, { cause: signal.reason });
}

function uniqueDiagnostics(values: readonly DiscoveryDiagnostic[]): readonly DiscoveryDiagnostic[] {
  const seen = new Set<string>();
  return Object.freeze(
    values.filter((value) => {
      const key = `${value.code}\u0000${value.message}\u0000${value.capabilities?.join(",") ?? ""}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  );
}
