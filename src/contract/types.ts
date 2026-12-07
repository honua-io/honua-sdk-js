/**
 * Shared client contract — canonical nouns that all protocol adapters
 * (`HonuaFeatureLayer`, `HonuaMapService`, `HonuaOgcFeatureCollection`, plus
 * future WFS / WMS / OData adapters) must speak. The contract is documented
 * in `docs/shared-client-contract.md`; capability coverage by protocol is
 * documented in `docs/protocol-capability-matrix.md`.
 *
 * The runtime classes in `src/core/surfaces.ts` are not replaced — they
 * remain the implementation. The contract here wraps their request /
 * response shapes (`QueryFeaturesRequest`, `OgcItemsRequest`,
 * `HonuaTypedQueryResponse`, `HonuaOgcFeatureCollectionResponse`) so that
 * cross-protocol code can speak one vocabulary without re-litigating the
 * surface in every downstream ticket.
 *
 * @module
 */

import type { HonuaClient } from "../core/client.js";
import type { SpatialFilter } from "../core/spatial-filter.js";
import type { HonuaExtent, HonuaFieldInfo, HonuaServerCompatibilityFeature, HonuaTypedFeature } from "../core/types.js";
import type { CapabilityId, CapabilityProfile } from "../source-capability-types.js";
import type { QueryFilterExpression, QueryTemporalFilter } from "./query-filter.js";
import type { SourceSchemaV2Envelope } from "./schema-envelope.js";
import type { SchemaIdentity } from "./schema.js";

// ── Protocol identifiers ──────────────────────────────────────

/**
 * Canonical protocol identifiers. Spatial / tabular protocols served
 * behind a `Source` come first, with the shared canonical gRPC
 * FeatureService transport leading the list. Render-only OGC tile and map
 * adapters (reachable through `Source.protocol()`), then OGC Records and
 * STAC catalog/search adapters, the WFS / WMS / WMTS / OData adapters, and
 * finally the
 * MapLibre-native sources composed alongside protocol sources by
 * `HonuaMap` and `MapBinding`.
 *
 * The five GeoServices identifiers correspond to the five Esri service
 * types Honua Server publishes: FeatureServer, MapServer, ImageServer,
 * Geometry Service, and GP Service. Geometry and GP services do not host
 * features, so their `Source` instances expose only the typed `protocol()`
 * escape hatch — every cross-protocol request shape goes through one
 * vocabulary even when the underlying protocol is utility-only.
 */
export type Protocol =
  | "grpc"
  | "geoservices-feature-service"
  | "geoservices-map-service"
  | "geoservices-image-service"
  | "geoservices-geometry-service"
  | "geoservices-gp-service"
  | "ogc-features"
  | "ogc-tiles"
  | "ogc-maps"
  | "ogc-records"
  | "stac"
  | "wfs"
  | "wms"
  | "wmts"
  | "odata"
  | "pmtiles"
  | "geoparquet"
  | "maplibre-vector"
  | "maplibre-raster"
  | "maplibre-geojson"
  | "ogc-coverages"
  | "wcs";

/** All protocol identifiers, in declaration order. */
export const PROTOCOLS: readonly Protocol[] = [
  "grpc",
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
  "odata",
  "pmtiles",
  "geoparquet",
  "maplibre-vector",
  "maplibre-raster",
  "maplibre-geojson",
  "ogc-coverages",
  "wcs",
] as const;

// ── Capabilities ──────────────────────────────────────────────

/**
 * Coarse-grained protocol capabilities negotiated across the canonical
 * `Source` methods and the typed `Source.adapter()` escape hatch. This
 * ticket intentionally standardizes only the query-family subset on
 * `Source`; capabilities such as `render`, `tiles`, `sql`, and
 * `queryObjectIds` stay in the shared registry so downstream adapter
 * tickets can reuse one vocabulary without widening the top-level API.
 *
 * Keep this list aligned with `docs/protocol-capability-matrix.md`.
 */
export type Capability =
  | "query"
  | "queryAggregate"
  | "spatialAggregate"
  | "queryExtent"
  | "queryObjectIds"
  | "queryRelated"
  | "applyEdits"
  | "attachments"
  | "render"
  | "tiles"
  | "sql"
  | "stream"
  | "pbf"
  | "image"
  | "geometry"
  | "geoprocess"
  | "processes";

/** All capability identifiers, in declaration order. */
export const CAPABILITIES: readonly Capability[] = [
  "query",
  "queryAggregate",
  "spatialAggregate",
  "queryExtent",
  "queryObjectIds",
  "queryRelated",
  "applyEdits",
  "attachments",
  "render",
  "tiles",
  "sql",
  "stream",
  "pbf",
  "image",
  "geometry",
  "geoprocess",
  "processes",
] as const;

/**
 * Per-source capability registry. Set membership = first-party support
 * (the adapter can fulfill the capability without client-side fallback).
 * Capabilities that require a client-side fallback should be omitted from
 * the set; callers either swap to a different protocol or opt into a
 * `degraded: true` policy at the `ExplorationContext` level.
 */
export type Capabilities = ReadonlySet<Capability>;

/**
 * Build a `Capabilities` set from a readonly array. Provided as a tiny
 * helper so callers do not need to import `Set` literals at every adapter
 * site.
 */
export function capabilities(values: readonly Capability[]): Capabilities {
  return new Set(values);
}

/**
 * Compute the **weakest** (intersected) capability set across one or
 * more participating sources / descriptors. This is the canonical helper
 * for cross-protocol capability negotiation in a mixed-source
 * composition (`#22`): a composition supports a capability only when
 * **every** participating source supports it.
 *
 * Promising a capability the weakest source lacks is the worst possible
 * mixed-source failure mode (silent wrong result), so consumers should
 * always intersect before fanning a query out to a heterogeneous set.
 *
 * Accepts anything with a `capabilities` field (live `Source` instances
 * or plain `SourceDescriptor`s). Empty input returns an empty set.
 *
 * For per-operation reasoning across a heterogeneous mix, partition
 * sources first (e.g., feature sources only) and intersect on the
 * partition; intersecting a render-only source with a feature source
 * yields the empty set, which is honest but rarely actionable on its
 * own.
 */
export function intersectCapabilities(
  participants: ReadonlyArray<{ readonly capabilities: Capabilities }>,
): Capabilities {
  if (participants.length === 0) return new Set();
  const [first, ...rest] = participants;
  const out = new Set<Capability>(first.capabilities);
  for (const next of rest) {
    for (const cap of out) {
      if (!next.capabilities.has(cap)) out.delete(cap);
    }
    if (out.size === 0) return out;
  }
  return out;
}

/**
 * Companion of {@link intersectCapabilities}: the union (best-case)
 * capability set across participants. Useful for documenting what
 * capability fan-out under `degraded` policy could reach if every
 * source were queried independently — never use this to gate a single
 * fan-out call (that needs the intersection).
 */
export function unionCapabilities(participants: ReadonlyArray<{ readonly capabilities: Capabilities }>): Capabilities {
  const out = new Set<Capability>();
  for (const participant of participants) {
    for (const cap of participant.capabilities) out.add(cap);
  }
  return out;
}

/**
 * Default capability sets keyed by protocol. Callers that need a narrower
 * surface for a specific source must intersect the default set themselves
 * and pass the result on `SourceDescriptor.capabilities`; the built-in
 * adapter constructors do not read service metadata today.
 *
 * The matrix here mirrors the one in `docs/protocol-capability-matrix.md`.
 * Update both together.
 */
export const PROTOCOL_DEFAULT_CAPABILITIES: Readonly<Record<Protocol, Capabilities>> = {
  grpc: capabilities(["query", "queryExtent", "queryObjectIds", "applyEdits", "stream", "queryRelated", "attachments"]),
  "geoservices-feature-service": capabilities([
    "query",
    "queryAggregate",
    "queryExtent",
    "queryObjectIds",
    "queryRelated",
    "applyEdits",
    "attachments",
    "sql",
    "stream",
    "pbf",
  ]),
  "geoservices-map-service": capabilities([
    "query",
    "queryAggregate",
    "queryExtent",
    "queryObjectIds",
    "queryRelated",
    "render",
    "tiles",
    "sql",
    "stream",
  ]),
  "geoservices-image-service": capabilities(["query", "queryExtent", "queryObjectIds", "image", "render", "tiles"]),
  "geoservices-geometry-service": capabilities(["geometry"]),
  "geoservices-gp-service": capabilities(["geoprocess"]),
  "ogc-features": capabilities(["query", "queryObjectIds", "applyEdits", "stream"]),
  "ogc-tiles": capabilities(["render", "tiles"]),
  "ogc-maps": capabilities(["render"]),
  "ogc-records": capabilities(["query", "queryObjectIds", "stream"]),
  stac: capabilities(["query", "queryObjectIds", "stream"]),
  wfs: capabilities(["query", "queryExtent", "queryObjectIds", "applyEdits", "stream"]),
  wms: capabilities(["render", "tiles", "query"]),
  wmts: capabilities(["render", "tiles"]),
  odata: capabilities(["query", "queryObjectIds", "stream", "applyEdits"]),
  // PMTiles archives are a single immutable tile store (raster or vector).
  // They are tiles-only: the canonical query family throws
  // `HonuaCapabilityNotSupportedError`; archive metadata is inspected via
  // `Source.protocol("pmtiles").describe()`.
  pmtiles: capabilities(["tiles"]),
  geoparquet: capabilities(["query", "queryAggregate", "stream"]),
  "maplibre-vector": capabilities(["render", "tiles"]),
  "maplibre-raster": capabilities(["render", "tiles"]),
  // Reserved/recognized protocol token only: inline map document GeoJSON is supported,
  // but descriptor-to-runtime support for maplibre-geojson is not implemented.
  "maplibre-geojson": capabilities([]),
  "ogc-coverages": capabilities(["render"]),
  wcs: capabilities(["render"]),
};

// ── Source identity ───────────────────────────────────────────

export type SourceId = string;
export type DatasetId = string;
export type FeatureId = number | string;

/**
 * Validated raster request binding selected during WMS / WMTS discovery.
 *
 * The binding keeps the service identity in {@link SourceLocator.url} while
 * carrying the exact same-origin operation URL or ResourceURL template that
 * the existing MapLibre raster projection must execute. Callers constructing
 * descriptors manually may omit it and retain the canonical Honua endpoint
 * conventions.
 */
export type RasterRequestBinding =
  | {
      readonly kind: "wms-kvp";
      readonly url: string;
      readonly format: string;
    }
  | {
      readonly kind: "wmts-kvp" | "wmts-template";
      readonly url: string;
      readonly format: string;
      /** Exact matrix identifier pattern, with `{z}` as the MapLibre zoom token. */
      readonly tileMatrixTemplate: string;
    };

/**
 * Validated point feature-info request binding selected during WMS discovery.
 *
 * Mirrors {@link RasterRequestBinding} for the query lane: the binding carries
 * the exact same-origin `GetFeatureInfo` operation URL advertised by
 * `GetCapabilities`, the negotiated `INFO_FORMAT` the canonical adapter can
 * project into features, and the advertised CRS identifiers whose WMS 1.3 axis
 * order the SDK can prove. Its presence is what makes canonical `Source.query()`
 * executable against a third-party WMS; without it the query surface stays
 * fail-closed.
 */
export type FeatureInfoRequestBinding = {
  readonly kind: "wms-kvp";
  readonly url: string;
  readonly format: string;
  /** Advertised CRS identifiers usable for the point envelope, in advertised order. */
  readonly crs: readonly string[];
};

/**
 * Protocol-specific endpoint information. Field-compatible with the server
 * `SourceBinding.locator` shape documented in
 * `docs/source-binding-alignment.md` (a Honua SDK `SourceDescriptor` may be
 * exported into a server `SourceBinding` without re-shaping the locator).
 */
export interface SourceLocator {
  /** Fully qualified URL to the protocol endpoint. */
  url: string;
  /** PMTiles payload kind selected from bounded archive-header evidence. */
  sourceType?: "vector" | "raster";
  /** GeoServices service identifier (FeatureServer / MapServer / ImageServer / Geometry / GP). */
  serviceId?: string;
  /** GeoServices layer identifier within the service. */
  layerId?: number;
  /** OGC API Features / Tiles / Maps collection identifier, or Records catalog id. */
  collectionId?: string | number;
  /**
   * OGC API / STAC endpoint-layout discovery mode.
   *
   *  - `honua-facade` (default) addresses Honua Server's fixed facade paths
   *    (`/ogc/features/...`, `/stac/...`) with zero discovery round-trips.
   *  - `ogc-api` (OGC API Features/Records) / `stac-api` (STAC) treat
   *    `url` as the service root and discover collection / item / search
   *    paths from the landing page links (spec-driven, backend-agnostic).
   *  - `auto` probes the facade first and falls back to discovery.
   *  - `stac-static` (STAC only) reads a static `catalog.json` tree by
   *    following `child` / `item` links.
   *
   * Existing Honua-Server callers omit this field and see no behaviour
   * change.
   */
  layout?: "honua-facade" | "ogc-api" | "auto" | "stac-api" | "stac-static";
  /**
   * Execution guardrails for a `stac-static` source. `connect()` records the
   * exact normalized discovery policy here so later `Source.query()` calls
   * cannot traverse a broader tree than the one that was admitted. Manually
   * constructed static-STAC sources use the same conservative defaults.
   */
  stacStatic?: {
    readonly maxDocuments: number;
    readonly maxDepth: number;
    readonly maxLinksPerDocument: number;
    readonly maxAssets: number;
    readonly maxAssetProbes: number;
    readonly maxDocumentBytes: number;
  };
  /**
   * Raw endpoint path prefix for the OGC API Tiles / Maps / Records / Processes
   * families when the service is a third-party root discovered by `connect()`
   * rather than the Honua facade. Defaults (when omitted) to the family's
   * facade prefix (`/ogc/tiles`, `/ogc/maps`, `/ogc/records`, `/ogc/processes`).
   * OGC API Features and STAC instead use {@link SourceLocator.layout}.
   */
  basePath?: string;
  /** OGC API Tiles tile-matrix-set identifier (e.g. `WebMercatorQuad`). */
  tileMatrixSetId?: string;
  /** Discovered WebMercatorQuad vector item URL, normalized to MapLibre XYZ placeholders. */
  tileUrlTemplate?: string;
  /** OGC API Maps / Tiles style identifier for styled-output endpoints. */
  styleId?: string;
  /** Exact, capability-reviewed raster operation selected by `connect()`. */
  raster?: RasterRequestBinding;
  /** Exact, capability-reviewed WMS `GetFeatureInfo` operation selected by `connect()`. */
  featureInfo?: FeatureInfoRequestBinding;
  /** WFS / WMS type-name identifier. */
  typeName?: string;
  /**
   * WFS feature namespace URI bound to the prefix in `typeName`. Required for
   * WFS-T `applyEdits` when `typeName` carries a namespace prefix
   * (e.g. `parcels:lot`) — the prefix is declared on the
   * `<wfs:Transaction>` root with this URI so the per-handle feature
   * element resolves to the schema element the server expects. The
   * namespace URI typically appears on the `<wfs:WFS_Capabilities>` root
   * (`xmlns:<prefix>=…`); record it on the descriptor so applyEdits does
   * not have to fetch capabilities synchronously.
   */
  featureNamespace?: string;
  /**
   * WFS coordinate reference system for the layer's native geometry (e.g.
   * `EPSG:4326`, a numeric WKID, or an OGC URN like
   * `urn:ogc:def:crs:EPSG::4326`). When set, WFS-T `applyEdits` emits it as the
   * `srsName` attribute on `<wfs:Insert>` / `<wfs:Update>` geometries. Servers
   * that require `srsName` on transaction geometry, or whose native CRS differs
   * from the unqualified default, otherwise reject or mis-place the written
   * feature.
   */
  srsName?: string | number;
  /**
   * WFS geometry property name (e.g. `the_geom`, `msGeometry`, `geom`) used by
   * FES spatial predicates and WFS-T `<wfs:Insert>` / `<wfs:Update>` payloads.
   * When omitted the adapter resolves it per feature type from
   * `DescribeFeatureType` and caches it; set this to pin the property on
   * schema-less servers, on types that declare several geometries, or to skip
   * the schema round-trip entirely. Resolution failure fails closed — the
   * adapter never falls back to a vendor default.
   */
  geometryName?: string;
  /** OData entity-set identifier. */
  entitySet?: string;
  /** GP Service task identifier (for `geoservices-gp-service`). */
  taskName?: string;
  /**
   * GeoParquet source addressing. `url` carries the primary file or a
   * hive-partitioned glob (e.g. an Overture theme prefix ending in
   * `/**\/*.parquet`); `urls` lists multiple files read as one relation via
   * `read_parquet([...])`. `geometryColumn` pins the geometry column when the
   * file lacks GeoParquet `geo` metadata (Parquet-native GEOMETRY/GEOGRAPHY).
   */
  geoparquet?: {
    /** Additional files unioned with `url` via `read_parquet([...])`. */
    urls?: readonly string[];
    /** Explicit geometry column name (overrides metadata detection). */
    geometryColumn?: string;
    /**
     * Physical geometry encoding (`wkb` GeoParquet BLOB, `native` Parquet
     * GEOMETRY/GEOGRAPHY, `geojson` string, or a GeoParquet 1.1 native
     * single-geometry `geoarrow-*` encoding — see `GeometryEncoding` in
     * `core/geoparquet-sql.ts`, mirrored here by value to keep this contract
     * module dependency-free of any protocol-specific compiler). Read by the
     * deterministic query planner (`@honua/sdk-js/query-planner`) to compile
     * DuckDB SQL without a profiling round-trip. Defaults to `wkb`.
     */
    geometryEncoding?:
      | "wkb"
      | "native"
      | "geojson"
      | "geoarrow-point"
      | "geoarrow-linestring"
      | "geoarrow-polygon"
      | "geoarrow-multipoint"
      | "geoarrow-multilinestring"
      | "geoarrow-multipolygon";
    /**
     * Optional GeoParquet 1.1 bbox-covering struct column (e.g. `bbox`) used by
     * the query planner to push an envelope filter down to row-group pruning.
     */
    bboxColumn?: string;
    /**
     * Coordinate dimensions physically stored by a `geoarrow-*`
     * `geometryEncoding`. Meaningful only for those encodings.
     */
    nativeDimensions?: "xy" | "xyz";
  };
}

/** Optional schema description; mirrors `HonuaLayerMetadata.fields`. */
export interface SourceSchema {
  fields?: readonly HonuaFieldInfo[];
  primaryKey?: string;
  /** Hint that the source's records carry temporal validity. */
  timeField?: string;
  /** Declared coordinate layout of the primary geometry field, when known. */
  geometryLayout?: "xy" | "xyz" | "xym" | "xyzm" | "unknown";
}

export interface SourceFreshnessContract {
  readonly mode: "snapshot" | "watermark" | "cursor" | "delta" | "realtime";
  readonly ttlMs?: number;
  readonly watermarkField?: string;
  readonly cursorField?: string;
  readonly updatedAtField?: string;
}

export interface SourceHistogramCapabilityMetadata {
  readonly fields?: readonly string[];
  readonly maxBins?: number;
}

export interface SourceTimeSeriesCapabilityMetadata {
  readonly fields?: readonly string[];
  readonly intervals?: readonly AggregationTimeIntervalUnit[];
}

export interface SourceAnalyticsCapabilities {
  readonly histogram?: boolean | SourceHistogramCapabilityMetadata;
  readonly timeSeries?: boolean | SourceTimeSeriesCapabilityMetadata;
  readonly freshness?: SourceFreshnessContract;
}

/**
 * Canonical descriptor for one protocol-backed data source. Carries
 * everything required to construct a `Source`, negotiate capabilities, and
 * project the source onto a server `SourceBinding`.
 *
 * Generic over `TProtocol` (defaulting to the built-in {@link Protocol}
 * union) so a third-party `ProtocolModule<TKind>`
 * (`src/contract/protocol-module.ts`, issue #671) can type a descriptor
 * carrying its own custom protocol id — e.g. `SourceDescriptor<"cloud-tiles">`
 * — without widening every built-in call site that still expects
 * `descriptor.protocol` to be a `Protocol`.
 */
export interface SourceDescriptor<TProtocol extends string = Protocol> {
  id: SourceId;
  protocol: TProtocol;
  locator: SourceLocator;
  capabilities: Capabilities;
  schema?: SourceSchema;
  /**
   * Identity envelope for an experimental vendor-neutral schema projected
   * alongside legacy `schema`. Use `@honua/sdk-js/source-schema` to validate
   * and inspect the complete schema value.
   */
  schemaV2?: SourceSchemaV2Envelope;
  /** Explicit schema truth; unavailable states must not be represented by a fabricated schemaV2. */
  schemaV2State?: SchemaIdentity;
  /**
   * Evaluated, immutable capability truth for this source. When present it is
   * authoritative over the legacy `capabilities` set; the set is retained as
   * a derived compatibility view for built-in capability identifiers.
   *
   * Profiles must be produced or parsed by
   * `@honua/sdk-js/source-capabilities` and match both this descriptor's
   * `schemaV2` fingerprint and its canonical protocol endpoint identity.
   * Protocol discovery attaches them in the focused capability-aware
   * connection path.
   */
  capabilityProfile?: CapabilityProfile;
  analytics?: SourceAnalyticsCapabilities;
  attribution?: string;
}

// ── Query envelope ────────────────────────────────────────────

export interface PaginationSpec {
  /** Zero-based offset of the first record. */
  offset?: number;
  /** Maximum records per page. Implementation may clamp. */
  limit?: number;
  /**
   * Maximum number of pages that multi-page operations (`queryAll`,
   * `queryExtent`, `queryObjectIds`, `queryAggregate`, `stream`) may fetch.
   * Defaults to a finite ceiling of 1,000 pages when omitted.
   */
  maxPages?: number;
}

export interface SortSpec {
  field: string;
  direction?: "asc" | "desc";
}

export type AggregationFn = "count" | "sum" | "avg" | "min" | "max" | "stddev" | "var";

export type AggregationTimeIntervalUnit = "minute" | "hour" | "day" | "week" | "month" | "quarter" | "year";

export interface AggregationHistogramBucketAliases {
  /** Bucket index or id emitted by a server histogram response. */
  bucket?: string;
  /** Inclusive lower bucket boundary. */
  min?: string;
  /** Upper bucket boundary. */
  max?: string;
  /** Optional display label emitted by the server. */
  label?: string;
}

export interface AggregationHistogramBucketSpec {
  readonly field: string;
  readonly bins: number;
  readonly min?: number;
  readonly max?: number;
  readonly boundary?: "inclusive-exclusive" | "inclusive";
  readonly aliases?: AggregationHistogramBucketAliases;
}

export interface AggregationTimeIntervalSpec {
  readonly unit: AggregationTimeIntervalUnit;
  readonly step?: number;
  readonly timezone?: string;
}

export interface AggregationTimeSeriesAliases {
  /** Inclusive interval start emitted by a server time-series response. */
  start?: string;
  /** Exclusive interval end emitted by a server time-series response. */
  end?: string;
  /** Optional display label emitted by the server. */
  label?: string;
}

export interface AggregationTimeSeriesSpec {
  readonly field: string;
  readonly interval: AggregationTimeIntervalSpec;
  readonly start?: string | number;
  readonly end?: string | number;
  readonly aliases?: AggregationTimeSeriesAliases;
}

export interface AggregationSpec {
  /** Optional grouping fields. Empty / omitted = single-row aggregate. */
  groupBy?: readonly string[];
  /** Aggregation expressions. */
  metrics: readonly AggregationMetric[];
  /** Optional numeric bucketization intent for server-side histograms. */
  histogram?: AggregationHistogramBucketSpec;
  /** Optional temporal interval intent for server-side time-series widgets. */
  timeSeries?: AggregationTimeSeriesSpec;
}

export interface AggregationMetric {
  fn: AggregationFn;
  field: string;
  alias?: string;
}

/**
 * Protocol-neutral query intent. `Source.query()` adapters translate this
 * into a `QueryFeaturesRequest`, `MapLayerQueryRequest`, `OgcItemsRequest`,
 * or the corresponding WFS / OData request.
 *
 * `filter` is the typed, protocol-neutral semantic filter: the same expression
 * compiles to GeoServices SQL-92, CQL2, FES 2.0, OData `$filter`, and DuckDB
 * SQL. `spatialFilter` is a `SpatialFilter` produced by the spatial-filter
 * builders (`envelope`, `point`, `polygon`, `bufferEnvelope`, …), and
 * `temporalFilter` is the canonical time constraint (instant or interval).
 *
 * @example
 * ```ts
 * import { envelope, queryFilter, type Query } from "@honua/sdk-js";
 *
 * const query: Query<{ OBJECTID: number; NAME: string }> = {
 *   fields: ["OBJECTID", "NAME"],
 *   filter: queryFilter.and(
 *     queryFilter.eq("STATUS", "open"),
 *     queryFilter.spatial("intersects", envelope(-158.5, 21.2, -157.6, 21.7)),
 *   ),
 *   temporalFilter: { kind: "interval", start: "2026-01-01T00:00:00Z", end: null },
 *   orderBy: [{ field: "REPORTED_AT", direction: "desc" }],
 *   pagination: { limit: 500 },
 *   includeGeometry: true,
 * };
 * ```
 */
export interface Query<_T = Record<string, unknown>> {
  /**
   * Typed semantic filter. Protocol neutral: adapters compile it to the target
   * dialect and throw `HonuaCapabilityNotSupportedError` naming the construct
   * and protocol when the target cannot express it exactly — a construct is
   * never silently dropped or widened.
   *
   * Composes with `spatialFilter`, `temporalFilter`, and (during migration)
   * `where`; every present constraint is conjunctive.
   */
  filter?: QueryFilterExpression;
  /**
   * Canonical time constraint. Without `field` it targets the source's own time
   * dimension (GeoServices `time=`, OGC / STAC `datetime=`); with `field` it
   * compiles to an explicit temporal predicate, which is the only form OData,
   * WFS, and GeoParquet can express.
   */
  temporalFilter?: QueryTemporalFilter;
  /**
   * Source-native filter text retained for v1 compatibility. Its language is
   * selected by the source adapter (for example GeoServices SQL-92, CQL2 text,
   * OData, or DuckDB SQL) and is never protocol neutral.
   *
   * @deprecated Use the typed `filter` member, which is protocol neutral and
   * fails closed. `where` is retained only for raw, source-native migration
   * compatibility; `legacyWhereToNativeFilter` tags existing protocol-bound
   * text while it is being ported.
   */
  where?: string;
  /** Spatial constraint. Reuses `core/spatial-filter.ts`. */
  spatialFilter?: SpatialFilter;
  /** Subset of fields to return. Adapters default to all when omitted. */
  fields?: readonly string[];
  /** Optional feature IDs to select. */
  ids?: readonly FeatureId[];
  /** Sort order. */
  orderBy?: readonly SortSpec[];
  /** Pagination. */
  pagination?: PaginationSpec;
  /** Aggregation request; if present the `Result` contains aggregate rows. */
  aggregation?: AggregationSpec;
  /** Whether the result envelope should include geometry. */
  includeGeometry?: boolean;
  /** Output coordinate reference system (WKID, EPSG string, or `"auto"`). */
  crs?: string | number;
  /** Caller-supplied cancellation. */
  signal?: AbortSignal;
}

// ── Result envelope ───────────────────────────────────────────

/**
 * Reasons that a `Source` may have fulfilled a `Query` with a degraded
 * strategy. Surfaced in `Result.degraded`. Downstream views should check
 * this field before reporting numbers as authoritative.
 *
 * `sourceId` is populated by mixed-source consumers (`#22`) so a fan-out
 * across multiple sources can attribute each degradation back to the
 * exact source that triggered it without parsing the human-readable
 * `reason`.
 */
export interface DegradedReason {
  /** The capability that was missing or partially supported. */
  capability: Capability;
  /** Human-readable explanation. */
  reason: string;
  /** Which protocol the degradation was relative to. */
  protocol?: Protocol;
  /**
   * Optional id of the source that emitted this degradation. Set by the
   * adapter when the degradation can be attributed to a specific source
   * (the common case once mixed-source compositions are in play).
   */
  sourceId?: SourceId;
}

/**
 * Unified query result envelope. Wraps (does not replace)
 * `HonuaTypedQueryResponse<T>` and `HonuaOgcFeatureCollectionResponse`;
 * adapters fill the optional fields that their underlying response carries
 * and leave the rest undefined.
 *
 * @example
 * ```ts
 * const result: Result<{ name: string }> = await source.query({ pagination: { limit: 100 } });
 * for (const feature of result.features) {
 *   console.log(feature.attributes.name, feature.geometry?.type);
 * }
 * if (result.exceededTransferLimit) {
 *   // re-issue with pagination.offset or use source.queryAll() to drain
 * }
 * ```
 */
export interface Result<T = Record<string, unknown>> {
  /** Returned features. Empty array (not undefined) when nothing matched. */
  features: readonly HonuaTypedFeature<T>[];
  /** True if the server signalled that more records exist than were returned. */
  exceededTransferLimit: boolean;
  /** Total count when known (counts request, OGC `numberMatched`). */
  totalCount?: number;
  /** Aggregated rows when the query carried an `aggregation` spec. */
  aggregateRows?: ReadonlyArray<Record<string, unknown>>;
  /** Spatial extent of the returned features (extent-only query response). */
  extent?: HonuaExtent;
  /** Field schema as returned by the protocol, when the response carried one. */
  fields?: readonly HonuaFieldInfo[];
  /** Degradation flags emitted by the source while serving this query. */
  degraded?: readonly DegradedReason[];
}

// ── Edit, related, attachment envelopes ──────────────────────

/**
 * Canonical feature shape used by edit envelopes. Mirrors the canonical
 * `HonuaTypedFeature<T>` (attributes + optional geometry) so the same value
 * an adapter returns from `query()` may be fed back into `applyEdits()`.
 */
export interface CanonicalFeature<T = Record<string, unknown>> {
  /** Optional row identity. Required for updates and deletes. */
  id?: FeatureId;
  /**
   * Stable global ID (UUID), when the layer declares a global-ID field. On
   * adds it is a client-generated identity; with `useGlobalIds` it addresses
   * the updated row.
   */
  globalId?: string;
  attributes: T;
  geometry?: Record<string, unknown> | null;
}

/**
 * Single-source edit envelope. Adapters that do not advertise `applyEdits`
 * throw `HonuaCapabilityNotSupportedError` rather than dropping records.
 */
export interface EditEnvelope<T = Record<string, unknown>> {
  adds?: ReadonlyArray<CanonicalFeature<T>>;
  updates?: ReadonlyArray<CanonicalFeature<T>>;
  /** Object IDs, or global IDs when `useGlobalIds` is true. */
  deletes?: ReadonlyArray<FeatureId>;
  /**
   * Address updates (by `globalId`) and deletes by global ID instead of object
   * ID. Integer and global-ID selectors cannot be mixed in one envelope.
   */
  useGlobalIds?: boolean;
  /** When true (and the protocol honors it) the edit batch is atomic. */
  rollbackOnFailure?: boolean;
  /** Caller-supplied cancellation. */
  signal?: AbortSignal;
}

/** Per-feature edit outcome. */
export interface EditOutcome {
  id?: FeatureId;
  /** Stable global ID of the affected row, when the layer has one. */
  globalId?: string;
  success: boolean;
  error?: { code: number; description: string };
}

/** Canonical edit response. Buckets mirror `EditEnvelope`. */
export interface EditResult {
  added: ReadonlyArray<EditOutcome>;
  updated: ReadonlyArray<EditOutcome>;
  deleted: ReadonlyArray<EditOutcome>;
  /** Degradation flags for partial-success or fallback paths. */
  degraded?: readonly DegradedReason[];
}

/**
 * Canonical related-records request. The `relationshipId` is protocol-specific
 * (GeoServices uses numeric ids; OData uses navigation property names) so
 * adapters that lack relationships throw `HonuaCapabilityNotSupportedError`
 * rather than silently dropping the request.
 */
export interface RelatedQuery {
  relationshipId: number;
  /** Source feature ids whose related records to return. */
  sourceIds: ReadonlyArray<FeatureId>;
  /**
   * Source-native related-record filter text retained for compatibility.
   *
   * @deprecated Use the typed protocol adapter escape hatch until semantic
   * related-record filtering is available.
   */
  where?: string;
  outFields?: readonly string[];
  returnGeometry?: boolean;
  /**
   * One window over the related records of every `sourceIds` entry together,
   * in origin order; `limit` is required. A response larger than `limit` is
   * refused. GeoServices REST relies on the server honoring `resultOffset`.
   */
  pagination?: PaginationSpec;
  signal?: AbortSignal;
}

/** One source feature plus its related records. */
export interface RelatedGroup<T = Record<string, unknown>> {
  sourceId: FeatureId;
  features: ReadonlyArray<HonuaTypedFeature<T>>;
}

/** Canonical related-records response. */
export interface RelatedResult<T = Record<string, unknown>> {
  groups: ReadonlyArray<RelatedGroup<T>>;
  /** True if the server signalled related records past the requested window. */
  exceededTransferLimit?: boolean;
  fields?: readonly HonuaFieldInfo[];
  degraded?: readonly DegradedReason[];
}

/** Metadata for a single attachment on a feature. */
export interface AttachmentInfo {
  id: FeatureId;
  parentId: FeatureId;
  name?: string;
  contentType?: string;
  size?: number;
}

/** Canonical attachment-query envelope. */
export interface AttachmentQuery {
  /** Optional caller-supplied parent ids. Empty = all matching `where`. */
  parentIds?: ReadonlyArray<FeatureId>;
  /**
   * Source-native attachment filter text retained for compatibility.
   *
   * @deprecated Use the typed protocol adapter escape hatch until semantic
   * attachment filtering is available.
   */
  where?: string;
  signal?: AbortSignal;
}

/** Group of attachments for a single parent feature. */
export interface AttachmentGroup {
  parentId: FeatureId;
  attachments: ReadonlyArray<AttachmentInfo>;
}

/** Add-attachment request. `attachment` accepts `Blob`, `File`, or string. */
export interface AttachmentAdd {
  /** Reuse for an identical native upload retry. Defaults to a fresh operation key. */
  idempotencyKey?: string;
  parentId: FeatureId;
  attachment: Blob | File | string;
  name?: string;
  contentType?: string;
  signal?: AbortSignal;
  /** Called after the server acknowledges uploaded bytes; adapters without byte-level acknowledgement never call it. */
  onProgress?: (progress: AttachmentUploadProgress) => void;
}

/** Bytes of one upload the server has acknowledged so far. */
export interface AttachmentUploadProgress {
  loadedBytes: number;
  totalBytes: number;
}

/** Update an existing attachment in place. */
export interface AttachmentUpdate extends AttachmentAdd {
  attachmentId: FeatureId;
}

/** Delete one or more attachments from a parent feature. */
export interface AttachmentDelete {
  /** Native retry key prefix; one independent operation key is derived per attachment. */
  idempotencyKey?: string;
  parentId: FeatureId;
  attachmentIds: ReadonlyArray<FeatureId>;
  signal?: AbortSignal;
}

/** Outcome envelope for add / update / delete operations. */
export interface AttachmentEditOutcome {
  parentId?: FeatureId;
  attachmentId?: FeatureId;
  success: boolean;
  error?: { code: number; description: string };
}

/**
 * Namespace returned by `Source.attachments`. Adapters that do not advertise
 * the `attachments` capability throw `HonuaCapabilityNotSupportedError`
 * from each method rather than ship a `null`-ish placeholder.
 */
export interface AttachmentApi {
  query(request?: AttachmentQuery): Promise<ReadonlyArray<AttachmentGroup>>;
  list(parentId: FeatureId, options?: { signal?: AbortSignal }): Promise<ReadonlyArray<AttachmentInfo>>;
  /**
   * One window of a feature's attachments, bounded by the server. Implemented
   * where the protocol pages attachment lists (gRPC-Web); absent elsewhere.
   */
  listPage?(parentId: FeatureId, window: AttachmentWindow): Promise<AttachmentPage>;
  add(request: AttachmentAdd): Promise<AttachmentEditOutcome>;
  update(request: AttachmentUpdate): Promise<AttachmentEditOutcome>;
  delete(request: AttachmentDelete): Promise<ReadonlyArray<AttachmentEditOutcome>>;
  /**
   * Short-lived signed download URL for `<img src>`, links and CDN fetches.
   * Implemented on gRPC-Web sources; absent where the protocol has no signed URLs.
   */
  downloadUrl?(
    parentId: FeatureId,
    attachmentId: FeatureId,
    options?: { signal?: AbortSignal },
  ): Promise<AttachmentDownloadUrl>;
}

/** A zero-based window over one feature's attachments. */
export interface AttachmentWindow {
  offset: number;
  limit: number;
  signal?: AbortSignal;
}

/** One window of attachments and whether more follow it. */
export interface AttachmentPage {
  items: ReadonlyArray<AttachmentInfo>;
  truncated: boolean;
}

/** Signed attachment download URL and its expiry. */
export interface AttachmentDownloadUrl {
  url: string;
  expiresAt: Date;
  attachment: AttachmentInfo;
}

// ── Map binding ───────────────────────────────────────────────

/**
 * Formalizes the `HonuaMap.addSource` / `addLayer` binding. A `MapBinding`
 * names the source that backs one or more rendering layers and carries an
 * optional partial style block. `MapBinding` arrays serialize to
 * `MapPackage.sourceBindings` + `MapPackage.mapSpec` on the server side.
 */
export interface MapBinding {
  /** ID of the `Source` whose data backs the layers. */
  sourceId: SourceId;
  /** Layer ids consuming the source. */
  layerIds: readonly string[];
  /** Style overrides; merged with the source-driven defaults. */
  style?: Record<string, unknown>;
  /** Optional minimum zoom for visibility (forwarded to layer specs). */
  minzoom?: number;
  /** Optional maximum zoom for visibility (forwarded to layer specs). */
  maxzoom?: number;
}

// ── Source handle ─────────────────────────────────────────────

/**
 * Discriminated union of the runtime adapter classes that implement
 * `Source`. `Source.protocol()` (and the legacy `Source.adapter()` alias)
 * narrows the typed escape hatch to one of these without forcing callers
 * to cast through `unknown`.
 */
export type AdapterKind =
  | "grpc"
  | "geoservices-feature-service"
  | "geoservices-map-service"
  | "geoservices-map-layer"
  | "geoservices-image-service"
  | "geoservices-geometry-service"
  | "geoservices-gp-service"
  | "ogc-features"
  | "ogc-features-aggregate"
  | "ogc-tiles"
  | "ogc-maps"
  | "ogc-records"
  | "ogc-processes"
  | "stac"
  | "wfs"
  | "wms"
  | "wms-layer"
  | "wmts"
  | "wmts-layer"
  | "wmts-tileset"
  | "odata"
  | "pmtiles"
  | "geoparquet";

/**
 * Compile-time map from `AdapterKind` → underlying class instance. Adapter
 * tickets extend this map by augmenting the `AdapterTypeMap` interface in
 * their own module so `Source.protocol("wfs")` returns the right type
 * without a cast. The interface ships empty by design — built-in adapters
 * augment it from `src/contract/source.ts`.
 */
// biome-ignore lint/suspicious/noEmptyInterface: declaration-merging seam for adapter tickets
export interface AdapterTypeMap {}

export type AdapterFor<K extends AdapterKind> = K extends keyof AdapterTypeMap ? AdapterTypeMap[K] : unknown;

/**
 * Protocol-neutral data-source handle. Adapters returned by
 * `Dataset.source()` implement this interface directly; the existing
 * `HonuaFeatureLayer`, `HonuaMapService`, and `HonuaOgcFeatureCollection`
 * classes are reachable through the typed `protocol()` escape hatch
 * (alias `adapter()`).
 *
 * The canonical surface covers the query family plus edit / related /
 * attachment operations. Protocol-specific operations (GeoServices
 * `calculate` / `validateSQL` / `replica`, for example) live behind
 * `protocol()` so the top-level API stays free of ArcGIS-typed structures.
 * The deprecated `Query.where` member is a source-native migration exception;
 * it is not a protocol-neutral filter.
 *
 * @example
 * ```ts
 * const parcels = dataset.source<{ NAME: string }>("parcels")!;
 * const result = await parcels.queryAll({ pagination: { limit: 500 } });
 * for await (const page of parcels.stream({ pagination: { limit: 100 } })) {
 *   console.log(page.features.length);
 * }
 * const fs = parcels.protocol("geoservices-feature-service");
 * // `where` is raw GeoServices SQL on this protocol-specific escape hatch.
 * await fs?.calculate({ where: "1=1", calcExpression: { field: "AREA", sqlExpression: "ST_Area(SHAPE)" } });
 * ```
 */
export interface Source<T = Record<string, unknown>> {
  readonly descriptor: SourceDescriptor;
  readonly capabilities: Capabilities;

  /** Single-page query. */
  query(request?: Query<T>): Promise<Result<T>>;
  /** Drain all pages into a single result. Honors `Query.pagination.limit`. */
  queryAll(request?: Query<T>): Promise<Result<T>>;
  /** Server-side aggregation; falls back to client-side under `degraded` policy. */
  queryAggregate(request: Query<T> & { aggregation: AggregationSpec }): Promise<Result<T>>;
  /** Extent of the records that match `request`. */
  queryExtent(request?: Query<T>): Promise<{ extent: HonuaExtent | null; count?: number }>;
  /** Async-generator paging stream. */
  stream(request?: Query<T>): AsyncGenerator<Result<T>, void, undefined>;

  /** Object ids of the records matching `request`. */
  queryObjectIds(request?: Query<T>): Promise<readonly FeatureId[]>;
  /** Apply add / update / delete edits to the source. */
  applyEdits(envelope: EditEnvelope<T>): Promise<EditResult>;
  /** Pull related records for the addressed source ids. */
  queryRelated<R = Record<string, unknown>>(request: RelatedQuery): Promise<RelatedResult<R>>;
  /** Attachment operations namespace; methods throw if `attachments` is missing. */
  readonly attachments: AttachmentApi;

  /**
   * Typed escape hatch to the underlying protocol-specific class. Use this
   * when a caller needs raw protocol semantics (e.g. raw `where`, raw
   * `outFields`, GeoServices `calculate` / `validateSQL` / replica /
   * `queryBins` / `getEstimates`) that the canonical surface intentionally
   * does not expose.
   */
  protocol<K extends AdapterKind>(kind: K): AdapterFor<K> | undefined;
  /**
   * Legacy alias of {@link Source.protocol}. Retained for callers written
   * against the original ticket-23 surface; new code should prefer
   * `protocol()` because the name reflects the design intent of
   * protocol-namespaced escape hatches.
   */
  adapter<K extends AdapterKind>(kind: K): AdapterFor<K> | undefined;
}

/**
 * Protocol-neutral shape of a {@link Source} without typed `protocol()` /
 * `adapter()` escape hatches.
 *
 * Allows a source created by `@honua/sdk-js` or `@honua/sdk` to pass into
 * `@honua/app-platform` components structurally without casts or nominal
 * adapter-class mismatches across package boundaries.
 */
export type ProtocolNeutralSource<T = Record<string, unknown>> = Omit<Source<T>, "protocol" | "adapter"> & {
  protocol(kind: AdapterKind): unknown;
  adapter(kind: AdapterKind): unknown;
};

declare const supportedSourceCapability: unique symbol;

/**
 * Nominal proof carried only after a successful literal `source.supports()`
 * check. The invariant marker prevents a check of a dynamic capability union
 * from being mistaken for proof of any one member while allowing independent
 * literal checks to accumulate safely.
 */
interface SupportedSourceCapability<C extends CapabilityId> {
  readonly [supportedSourceCapability]: {
    readonly accepts: (capability: C) => void;
    readonly capability: C;
  };
}

/**
 * Runtime `Source` returned by `Dataset.source()` and `connect().source()`.
 *
 * A v2 profile, when attached, is the authoritative truth. Legacy sources
 * without a profile continue to answer built-in checks from their existing
 * `ReadonlySet` and return `false` for extension identifiers.
 */
export interface CapabilityAwareSource<T = Record<string, unknown>> extends Source<T> {
  readonly capabilityProfile?: CapabilityProfile;

  /**
   * Test effective support and narrow this source for a literal capability.
   * Only the exact `"supported"` effective state passes; unknown, disabled,
   * unavailable, and authorization states all fail closed.
   */
  supports<const C extends CapabilityId>(capability: C): this is this & SupportedSourceCapability<C>;
}

/** A source proven to support `C` by a successful `source.supports(C)` check. */
export type SourceWithCapability<T, C extends CapabilityId> = CapabilityAwareSource<T> & SupportedSourceCapability<C>;

// ── Dataset ───────────────────────────────────────────────────

/**
 * Logical grouping of one or more sources sharing identity and (optionally)
 * a field schema. `Dataset` is the canonical entry point: `createDataset`
 * gates the compatibility check and caches it per `HonuaClient`.
 *
 * @example
 * ```ts
 * const dataset = createDataset({ id: "parcels", client, sources: [...] });
 * if (!(await dataset.isCompatible())) throw new Error("server too old");
 * for (const id of dataset.sourceIds()) {
 *   console.log(id, dataset.source(id)?.capabilities);
 * }
 * ```
 */
export interface Dataset {
  readonly id: DatasetId;
  readonly client: HonuaClient;
  readonly sourceDescriptors: ReadonlyArray<SourceDescriptor>;

  /** Get a `Source` handle by id. Returns `undefined` if not registered. */
  source<T = Record<string, unknown>>(id: SourceId): CapabilityAwareSource<T> | undefined;
  /** Iterate registered source ids, in registration order. */
  sourceIds(): readonly SourceId[];
  /**
   * Returns `true` when `client.checkCompatibility()` reported a supported
   * server. The dataset caches the negotiation per `HonuaClient` instance.
   */
  isCompatible(): Promise<boolean>;
  /** Server-feature gate that mirrors `HonuaClient.supportsFeature`. */
  supportsFeature(feature: HonuaServerCompatibilityFeature): Promise<boolean>;
}

export type CapabilityPolicy = "strict" | "degraded";

/**
 * Context passed to a `SourceResolver`. Carries the active `HonuaClient`
 * and the dataset's capability policy so adapters can react to either.
 */
export interface ResolveSourceContext {
  readonly client: HonuaClient;
  readonly capabilityPolicy: CapabilityPolicy;
}

/**
 * Adapter factory invoked for descriptors the built-in resolvers cannot
 * handle (today: `wfs`, `wms`, MapLibre-native sources). Downstream
 * tickets register their adapters by passing one through
 * `CreateDatasetOptions.resolveSource`.
 */
export type SourceResolver = (descriptor: SourceDescriptor, ctx: ResolveSourceContext) => Source | undefined;

export interface CreateDatasetOptions {
  id: DatasetId;
  client: HonuaClient;
  /** Source descriptors; `Source` instances are constructed lazily. */
  sources: ReadonlyArray<SourceDescriptor>;
  /**
   * Capability policy. `"strict"` (default) refuses to construct a `Source`
   * whose required capability is missing. `"degraded"` allows client-side
   * fallback paths that report via `Result.degraded`.
   */
  capabilityPolicy?: CapabilityPolicy;
  /**
   * When `true`, skips the `client.checkCompatibility()` gate. Reserved for
   * test fixtures and conformance suites; production code should leave this
   * unset.
   */
  skipCompatibilityCheck?: boolean;
  /**
   * Resolver invoked for descriptors the built-in resolvers do not know how
   * to handle. Built-in coverage includes GeoServices, OGC API
   * Features/Tiles/Maps/Records, STAC, WFS, WMS, WMTS, and OData.
   */
  resolveSource?: SourceResolver;
}
