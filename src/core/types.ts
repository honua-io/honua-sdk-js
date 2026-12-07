import type { HonuaCacheState, HonuaMetadataRequestOptions } from "./cache-state.js";
import type { GrpcWebRuntimePlugin } from "./grpc-runtime-registry.js";
import type { HonuaTelemetryOptions } from "./telemetry.js";

export type { GrpcWebRuntimePlugin };

export type QueryMethod = "GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface HonuaRequestContext {
  url: string;
  path: string;
  method: QueryMethod;
  init: RequestInit;
}

export interface HonuaRequestMutation {
  url?: string;
  method?: QueryMethod;
  init?: RequestInit;
}

export interface HonuaResponseContext {
  request: HonuaRequestContext;
  response: Response;
  /** Wall-clock duration of the fetch call in milliseconds. */
  durationMs: number;
}

export interface HonuaErrorContext {
  request: HonuaRequestContext;
  error: unknown;
  /** Wall-clock duration of the fetch call in milliseconds, if available. */
  durationMs?: number;
}

export interface HonuaRequestInterceptor {
  before?(context: HonuaRequestContext): void | HonuaRequestMutation | Promise<void | HonuaRequestMutation>;
  after?(context: HonuaResponseContext): void | Promise<void>;
  error?(context: HonuaErrorContext): void | Promise<void>;
}

export type HonuaAuthRefreshReason = "initial" | "expired" | "unauthorized" | "manual";

export interface HonuaAuthCredentials {
  /** API key sent as `X-API-Key`. Useful for server key rotation. */
  apiKey?: string;
  /** Bearer token sent as `Authorization: Bearer <token>`. */
  bearerToken?: string;
  /** Full Authorization header value for non-bearer schemes. */
  authorization?: string;
  /** Expiry time. Number values are epoch milliseconds. */
  expiresAt?: number | string | Date;
}

export interface HonuaAuthProviderContext {
  reason: HonuaAuthRefreshReason;
  forceRefresh: boolean;
  previousCredentials?: HonuaAuthCredentials;
}

export interface HonuaAuthRevocationContext {
  reason: "manual" | "unauthorized";
}

export type HonuaAuthProviderResult =
  | HonuaAuthCredentials
  | string
  | null
  | undefined
  | Promise<HonuaAuthCredentials | string | null | undefined>;

export type HonuaAuthCredentialsProvider = (context: HonuaAuthProviderContext) => HonuaAuthProviderResult;

export interface HonuaAuthProvider {
  getCredentials(context: HonuaAuthProviderContext): HonuaAuthProviderResult;
  revokeCredentials?(credentials: HonuaAuthCredentials, context: HonuaAuthRevocationContext): void | Promise<void>;
  /** Called when credentials the client may have cached stop being valid, such as on sign-out. */
  onInvalidate?(listener: () => void): { remove(): void };
}

/** Parameters for querying features from a feature layer. */
export interface QueryFeaturesRequest {
  serviceId: string;
  layerId: number;
  where?: string;
  outFields?: string | string[];
  returnGeometry?: boolean;
  returnZ?: boolean;
  returnM?: boolean;
  outSr?: HonuaSpatialReference | number | string;
  /**
   * Explicit transport override. By default, feature and map-layer queries use
   * GET up to a 2,000-character encoded request target and form POST above it.
   * Automatic POST uses JSON even when binary responses are preferred.
   */
  method?: QueryMethod;
  orderByFields?: string;
  objectIds?: number[] | string;
  /** gRPC only: select features by global ID (UUID); mutually exclusive with `objectIds`. */
  globalIds?: readonly string[];
  geometry?: string | Record<string, unknown>;
  geometryType?: HonuaGeometryType | GeoServicesGeometryType;
  spatialRel?: HonuaSpatialRel | GeoServicesSpatialRel;
  distance?: number;
  units?: string;
  nearestCount?: number;
  returnDistance?: boolean;
  returnDistinctValues?: boolean;
  returnCentroid?: boolean;
  groupByFieldsForStatistics?: string;
  outStatistics?: string | readonly Record<string, unknown>[];
  resultOffset?: number;
  resultRecordCount?: number;
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}

/** Parameters for querying features from a map service layer. */
export interface MapLayerQueryRequest {
  serviceId: string;
  layerId: number;
  where?: string;
  outFields?: string | string[];
  returnGeometry?: boolean;
  returnZ?: boolean;
  returnM?: boolean;
  outSr?: HonuaSpatialReference | number | string;
  method?: QueryMethod;
  orderByFields?: string;
  objectIds?: number[] | string;
  geometry?: string | Record<string, unknown>;
  geometryType?: HonuaGeometryType | GeoServicesGeometryType;
  spatialRel?: HonuaSpatialRel | GeoServicesSpatialRel;
  distance?: number;
  units?: string;
  nearestCount?: number;
  returnDistance?: boolean;
  returnDistinctValues?: boolean;
  returnCentroid?: boolean;
  groupByFieldsForStatistics?: string;
  outStatistics?: string | readonly Record<string, unknown>[];
  resultOffset?: number;
  resultRecordCount?: number;
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}

/** Parameters for querying related records from a feature layer. */
export interface QueryRelatedRecordsRequest {
  serviceId: string;
  layerId: number;
  relationshipId: number;
  objectIds?: number[] | string;
  where?: string;
  outFields?: string | string[];
  returnGeometry?: boolean;
  /** Zero-based position of the first related record in one window across every origin. */
  resultOffset?: number;
  /** Most related records to return in that window. */
  resultRecordCount?: number;
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}

/** Parameters for querying related records from a map service layer. */
export interface MapRelatedRecordsRequest {
  serviceId: string;
  layerId: number;
  relationshipId: number;
  objectIds?: number[] | string;
  where?: string;
  outFields?: string | string[];
  returnGeometry?: boolean;
  /** Zero-based position of the first related record in one window across every origin. */
  resultOffset?: number;
  /** Most related records to return in that window. */
  resultRecordCount?: number;
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
  signal?: AbortSignal;
}

/** Parameters for exporting a map image from a map service. */
export interface ExportMapRequest {
  serviceId: string;
  bbox: string | [number, number, number, number];
  size: string | [number, number];
  responseFormat?: "json" | "pjson";
  format?: string;
  dpi?: number;
  transparent?: boolean;
  layers?: string;
  bboxSr?: string | number;
  imageSr?: string | number;
  backgroundColor?: string;
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
}

/** Parameters for requesting legend information from a map service. */
export interface MapLegendRequest {
  serviceId: string;
  responseFormat?: "json" | "pjson";
  size?: string | number | [number, number];
  dynamicLayers?: string;
  extraParams?: Record<string, string | number | boolean>;
}

/** Parameters for identifying features at a point on a map service. */
export interface MapIdentifyRequest {
  serviceId: string;
  geometry: string | Record<string, unknown>;
  geometryType?: string;
  sr?: string | number;
  layers?: string;
  tolerance?: number;
  mapExtent: string | [number, number, number, number];
  imageDisplay: string | [number, number, number];
  returnGeometry?: boolean;
  responseFormat?: "json" | "pjson";
  maxAllowableOffset?: number;
  layerDefs?: string;
  dynamicLayers?: string;
  time?: string;
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
}

/** Parameters for finding features by attribute value in a map service. */
export interface MapFindRequest {
  serviceId: string;
  searchText: string;
  contains?: boolean;
  searchFields?: string | string[];
  layers?: string;
  sr?: string | number;
  layerDefs?: string;
  returnGeometry?: boolean;
  maxAllowableOffset?: number;
  dynamicLayers?: string;
  returnZ?: boolean;
  returnM?: boolean;
  gdbVersion?: string;
  time?: string;
  relationParam?: string;
  responseFormat?: "json" | "pjson";
  method?: QueryMethod;
  extraParams?: Record<string, string | number | boolean>;
}

/** Parameters for making a raw HTTP request through the client. */
export interface HonuaRawRequest {
  path: string;
  method?: QueryMethod;
  responseFormat?: "json" | "pjson";
  query?: Record<string, string | number | boolean>;
  headers?: HeadersInit;
  body?: BodyInit | null;
  signal?: AbortSignal;
}

// ── Migration Toolkit Admin Contracts ─────────

export const MIGRATION_SOURCE_INVENTORY_ARTIFACT_KIND = "honua.migration.source-inventory";
export const MIGRATION_SOURCE_INVENTORY_ARTIFACT_VERSION = "1.0";
export const MIGRATION_MANIFEST_ARTIFACT_KIND = "honua.migration.manifest";
export const MIGRATION_MANIFEST_ARTIFACT_VERSION = "1.0";
export const MIGRATION_PARITY_EVIDENCE_ARTIFACT_KIND = "honua.migration.parity-evidence-pack";
export const MIGRATION_PARITY_EVIDENCE_ARTIFACT_VERSION = "1.0";

export const MIGRATION_EVIDENCE_STATES = {
  pass: "pass",
  fail: "fail",
  unknown: "unknown",
  notApplicable: "not-applicable",
} as const;

export type MigrationEvidenceState = (typeof MIGRATION_EVIDENCE_STATES)[keyof typeof MIGRATION_EVIDENCE_STATES];

export type MigrationInventorySourceKind =
  | "geoserver"
  | "geoserver-rest"
  | "geoservices"
  | "arcgis-geoservices-rest"
  | (string & {});

export interface MigrationInventoryScanRequest {
  sourceKind: MigrationInventorySourceKind;
  sourceUrl: string;
  username?: string;
  password?: string;
  timeoutSeconds?: number;
  includeStyleContent?: boolean;
  /** Request `/api/v1/admin/import/scan?export=json`; the response is still parsed as JSON. */
  exportJson?: boolean;
  signal?: AbortSignal;
}

export interface MigrationSourceInventoryArtifact {
  artifactKind: typeof MIGRATION_SOURCE_INVENTORY_ARTIFACT_KIND;
  artifactVersion: typeof MIGRATION_SOURCE_INVENTORY_ARTIFACT_VERSION;
  sourceKind: string;
  source: MigrationSourceIdentity;
  authPosture: MigrationInventoryAuthPosture;
  scanCompleteness: MigrationInventoryCompleteness;
  summary: MigrationInventorySummary;
  overallCompatibility: MigrationCompatibilityAssessment;
  containers: MigrationInventoryContainer[];
  resources: MigrationInventoryResource[];
  styles: MigrationInventoryStyle[];
  externalDependencies: MigrationExternalDependency[];
}

export interface MigrationSourceIdentity {
  displayName: string;
  baseUrl: string;
  product?: string;
  version?: string;
  build?: string;
  serviceType?: string;
}

export interface MigrationInventoryAuthPosture {
  mode: string;
  credentialsSupplied: boolean;
  accessConfirmed: boolean;
  notes: string[];
}

export interface MigrationInventoryCompleteness {
  /** `200 OK` can still carry `status: "failed"`; use this value as the planning gate. */
  status: "complete" | "partial" | "failed" | (string & {});
  warnings: string[];
  missingArtifacts: string[];
}

export interface MigrationInventorySummary {
  containerCount: number;
  resourceCount: number;
  styleCount: number;
  externalDependencyCount: number;
  compatibleCount: number;
  partiallyCompatibleCount: number;
  incompatibleCount: number;
}

export interface MigrationCompatibilityAssessment {
  level: "compatible" | "partial" | "incompatible" | (string & {});
  code?: string;
  reason: string;
  warnings: string[];
  manualSteps: string[];
}

export interface MigrationInventoryContainer {
  id: string;
  kind: string;
  name: string;
  title?: string;
  description?: string;
  isDefault?: boolean;
  compatibility: MigrationCompatibilityAssessment;
}

export interface MigrationInventoryResource {
  id: string;
  containerId: string;
  kind: string;
  name: string;
  title?: string;
  description?: string;
  geometryType?: string;
  featureCount?: number;
  hasAttachments?: boolean;
  capabilities: string[];
  spatialReferences: MigrationSpatialReferenceInfo[];
  fields: MigrationInventoryField[];
  styleIds: string[];
  externalDependencyIds: string[];
  compatibility: MigrationCompatibilityAssessment;
}

export interface MigrationInventoryField {
  name: string;
  alias?: string;
  fieldType: string;
  nullable?: boolean;
  domainType?: string;
  domainName?: string;
  domainValues?: MigrationInventoryCodedValue[];
}

export interface MigrationInventoryCodedValue {
  code: string;
  name: string;
}

export interface MigrationInventoryStyle {
  id: string;
  containerId: string;
  kind: string;
  name: string;
  format?: string;
  resourceIds: string[];
  externalDependencyIds: string[];
  metadata: Record<string, string>;
  compatibility: MigrationCompatibilityAssessment;
}

export interface MigrationExternalDependency {
  id: string;
  containerId: string;
  resourceId?: string;
  kind: string;
  name: string;
  dependencyType?: string;
  address?: string;
  metadata: Record<string, string>;
  spatialReferences: MigrationSpatialReferenceInfo[];
  compatibility: MigrationCompatibilityAssessment;
}

export interface MigrationSpatialReferenceInfo {
  role: string;
  sourceValue?: string;
  srid?: number;
  crsUri?: string;
  datum?: string;
  unit?: string;
  axisOrder?: string;
  isGeographic?: boolean;
}

export interface MigrationManifestArtifact {
  artifactKind: typeof MIGRATION_MANIFEST_ARTIFACT_KIND;
  artifactVersion: typeof MIGRATION_MANIFEST_ARTIFACT_VERSION;
  sourceArtifactKind: typeof MIGRATION_SOURCE_INVENTORY_ARTIFACT_KIND;
  sourceArtifactVersion: typeof MIGRATION_SOURCE_INVENTORY_ARTIFACT_VERSION;
  sourceKind: string;
  source: MigrationSourceIdentity;
  summary: MigrationManifestSummary;
  targetResources: MigrationManifestTargetResource[];
  styleActions: MigrationManifestStyleAction[];
  manualReviewItems: MigrationManifestReviewItem[];
  unsupportedItems: MigrationManifestReviewItem[];
}

export interface MigrationManifestSummary {
  sourceResourceCount: number;
  targetResourceCount: number;
  styleActionCount: number;
  manualReviewCount: number;
  unsupportedCount: number;
}

export interface MigrationManifestTargetResource {
  sourceResourceId: string;
  sourceKind: string;
  action: string;
  targetServiceName: string;
  targetResourceName: string;
  geometryType?: string;
  fields: MigrationInventoryField[];
  capabilities: string[];
  spatialReferences: MigrationSpatialReferenceInfo[];
  styleIds: string[];
  externalDependencyIds: string[];
  compatibility: MigrationCompatibilityAssessment;
}

export interface MigrationManifestStyleAction {
  sourceStyleId: string;
  action: string;
  format?: string;
  resourceIds: string[];
  externalDependencyIds: string[];
  compatibility: MigrationCompatibilityAssessment;
}

export interface MigrationManifestReviewItem {
  sourceId: string;
  kind: string;
  code: string;
  severity: string;
  reason: string;
  manualSteps: string[];
  warnings: string[];
}

export interface MigrationParityEvidenceArtifact {
  artifactKind: typeof MIGRATION_PARITY_EVIDENCE_ARTIFACT_KIND;
  artifactVersion: typeof MIGRATION_PARITY_EVIDENCE_ARTIFACT_VERSION;
  sourceKind: string;
  source: MigrationSourceIdentity;
  overallState: MigrationEvidenceState;
  summary: string;
  manifestAvailable: boolean;
  sections: MigrationParityEvidenceSection[];
  cutoverReadiness: MigrationCutoverReadinessSummary;
}

export interface MigrationParityEvidenceSection {
  id: string;
  title: string;
  state: MigrationEvidenceState;
  items: MigrationParityEvidenceItem[];
}

export interface MigrationParityEvidenceItem {
  id: string;
  state: MigrationEvidenceState;
  summary: string;
  evidence: string[];
  remediation: string[];
  relatedIds: string[];
}

export interface MigrationCutoverReadinessSummary {
  state: MigrationEvidenceState;
  items: MigrationCutoverReadinessItem[];
}

export interface MigrationCutoverReadinessItem {
  id: string;
  title: string;
  state: MigrationEvidenceState;
  evidence: string[];
  remediation: string[];
  owner?: string;
}

export interface MigrationReadinessAttestation {
  items: MigrationReadinessAttestationItem[];
}

export interface MigrationReadinessAttestationItem {
  id: string;
  state: MigrationEvidenceState;
  evidence: string[];
  owner?: string;
}

/** Parameters for applying feature edits (add, update, delete) to a feature layer. */
export interface ApplyEditsRequest {
  /** gRPC only: primary-key attribute used for Feature.id; defaults to objectid or id (case insensitive). */
  objectIdField?: string;
  /** gRPC only: stable server receipt key for an explicitly retried logical edit. Writes are never automatically retried. */
  idempotencyKey?: string;
  /**
   * Address updates and deletes by global ID instead of object ID; `deletes` then lists
   * global IDs. On gRPC, updates read the global ID from `HonuaFeature.globalId` or the
   * `globalIdField` attribute; on REST they keep it in the server's global-ID attribute.
   */
  useGlobalIds?: boolean;
  /** gRPC only: attribute that carries `Feature.global_id` on adds and global-ID updates. */
  globalIdField?: string;
  /**
   * gRPC only: declared types of attributes that need a precise wire value (ISO
   * date, local time, offset timestamp, exact decimal, or `json` for a JSON field,
   * where a string is sent as a JSON string). Other strings travel as plain strings;
   * objects and arrays always travel as JSON values.
   */
  attributeTypes?: Readonly<Record<string, GrpcPreciseAttributeType>>;
  serviceId: string;
  layerId: number;
  adds?: HonuaFeature[];
  updates?: HonuaFeature[];
  /** Object IDs, or global IDs when `useGlobalIds` is true. */
  deletes?: number[] | string | readonly string[];
  rollbackOnFailure?: boolean;
  signal?: AbortSignal;
}

export type {
  ApplyServiceEditsRequest,
  HonuaApplyServiceEditsResponse,
  ServiceLayerEditsRequest,
} from "./service-edit-types.js";

/**
 * Precise attribute value kinds carried by geospatial-grpc `AttributeValue`: date, time,
 * offset timestamp and decimal since 1.2, and `json` (one JSON value) since 1.7.
 */
export type GrpcPreciseAttributeType = "date" | "time" | "timestamp-offset" | "decimal" | "json";

export type HonuaTransport = "rest" | "grpc-web";

/**
 * Configuration passed to the {@link HonuaClient} constructor.
 *
 * @example Minimal config
 * ```ts
 * new HonuaClient({ baseUrl: "https://your-honua-server.example" });
 * ```
 *
 * @example With API key + retries
 * ```ts
 * new HonuaClient({
 *   baseUrl: "https://your-honua-server.example",
 *   apiKey: process.env.HONUA_API_KEY,
 *   retry: { maxRetries: 3, baseDelayMs: 250 },
 *   timeoutMs: 30_000,
 * });
 * ```
 *
 * @example With an OAuth-style credential provider
 * ```ts
 * new HonuaClient({
 *   baseUrl: "https://your-honua-server.example",
 *   auth: async () => {
 *     const token = await fetchAccessToken();
 *     return { bearerToken: token.access_token, expiresAt: token.expiresAt };
 *   },
 * });
 * ```
 */
export interface HonuaClientOptions {
  /**
   * Absolute origin of the Honua server (e.g. `https://api.honua.example`).
   * Trailing slashes are normalized.
   */
  baseUrl: string;
  /** Static API key sent as `X-API-Key`. Prefer {@link auth} for refreshable credentials. */
  apiKey?: string;
  /** Static bearer token sent as `Authorization: Bearer <token>`. Prefer {@link auth} for refreshable credentials. */
  bearerToken?: string;
  /**
   * Optional credential provider. The SDK calls it lazily, caches returned
   * credentials until `expiresAt` nears, and never persists secrets itself.
   * Returning a string is shorthand for `{ bearerToken: string }`.
   */
  auth?: HonuaAuthProvider | HonuaAuthCredentialsProvider;
  /**
   * Allow {@link apiKey}, {@link bearerToken} or an {@link auth} provider to be
   * used with a plain `http://` {@link baseUrl} on a non-loopback host.
   *
   * By default the constructor throws when credentials are configured for an
   * `http://` base URL whose host is not `localhost`, an address in
   * `127.0.0.0/8`, or `[::1]`, because the credentials would be sent in
   * cleartext. Loopback `http://` and every `https://` base URL are always
   * accepted, as is any base URL when no credentials are configured. Set this
   * to `true` only for trusted networks (for example a private test cluster).
   * Default: `false`.
   */
  allowInsecureHttp?: boolean;
  /** Milliseconds before `expiresAt` when credentials should be refreshed. Default: 60 seconds. */
  authRefreshSkewMs?: number;
  /** Override the global `fetch` implementation (useful in Node before built-in fetch, or for testing). */
  fetchFn?: typeof fetch;
  /** Per-request `before` / `after` / `error` hooks invoked on every HTTP call. */
  interceptors?: readonly HonuaRequestInterceptor[];
  /** Per-request hard timeout in milliseconds. Defaults to `30_000`; pass `0` to disable. Independent of any caller-supplied `AbortSignal`. */
  timeoutMs?: number;
  /**
   * Retry strategy for transient failures. Defaults to `{ maxRetries: 2 }`;
   * pass `false` or `{ maxRetries: 0 }` to opt out.
   *
   * Applies to both the REST and `"grpc-web"` transports. On gRPC-web the same
   * policy is applied to replay-safe **unary** calls only: transient gRPC
   * status codes (`resource_exhausted`, `unavailable`, `deadline_exceeded`,
   * `aborted`) are retried with the same exponential backoff + jitter and
   * `retry-after` handling as REST, and never past the abort/`timeoutMs`
   * deadline. Server-streaming calls are not retried (they cannot be safely
   * replayed mid-iteration).
   */
  retry?: HonuaRetryOptions | false;
  /**
   * When `true`, query methods use `f=pbf` for binary protobuf responses
   * and decode them transparently into the same JSON-compatible shape.
   * Falls back to `f=json` on decode failure. Default: `false`.
   */
  preferBinary?: boolean;
  /**
   * Transport protocol for this constructor. Defaults to `"grpc-web"` when
   * `grpcWebRuntime` is supplied or a gRPC-Web runtime plugin is registered via
   * `@honua/sdk-js/grpc-web`, falling back to `"rest"` otherwise.
   */
  transport?: HonuaTransport;
  /**
   * Optional statically bound gRPC-Web runtime plugin (exported as
   * `grpcWebRuntimePlugin` from `@honua/sdk-js/grpc-web`). Supplying this or
   * importing `@honua/sdk-js/grpc-web` prevents browser bundlers from silently
   * downgrading `createHonuaClient()` / `connect()` to REST.
   */
  grpcWebRuntime?: GrpcWebRuntimePlugin;
  /**
   * Optional zero-overhead OpenTelemetry instrumentation hook. When omitted or
   * `false`, no spans, metrics, or trace headers are created.
   */
  telemetry?: HonuaTelemetryOptions | false;
}

export interface HonuaRetryOptions {
  /**
   * Maximum number of transient-failure retry attempts after the initial
   * request. Retry is entirely opt-in: values below `1` (including the default
   * `0`) disable the retry loop, so no status, network, or timeout failure is
   * replayed.
   *
   * This option does not govern the authentication replay. When an
   * {@link HonuaClientOptions.auth} provider is configured, a replay-safe
   * request (`GET` / `HEAD` / `PUT` / `DELETE`, or an automatically selected
   * GeoServices query POST) answered with `401` or `403` is
   * still reissued once after a forced credential refresh, even with retries
   * disabled. Instrumentation that counts requests should expect that one extra
   * attempt.
   */
  maxRetries?: number;
  /** First backoff delay in milliseconds; doubles per attempt. Default: `100`. */
  baseDelayMs?: number;
  /** Upper bound on any single backoff delay, including a server `Retry-After`. Default: `2000`. */
  maxDelayMs?: number;
  /**
   * HTTP statuses the loop replays on replay-safe methods
   * (`GET` / `HEAD` / `PUT` / `DELETE`, or an automatically selected GeoServices
   * query POST). Default: `[429, 502, 503, 504]` — the
   * statuses that explicitly invite the same request again. This is
   * intentionally narrower than the broader `408, 429, 500, 502, 503, 504` set
   * that {@link HonuaHttpError} classifies as transient `retryable` metadata:
   * that classification is descriptive and never initiates a retry. Pass the
   * broader set here to opt into replaying `408` / `500`.
   */
  retryStatuses?: readonly number[];
}

export interface HonuaCompatibilityRequest {
  signal?: AbortSignal;
  refresh?: boolean;
}

export interface HonuaServerCompatibilityControlPlaneApi {
  major: number;
  basePath: string;
  deprecated: boolean;
}

export interface HonuaServerCompatibilityMetadataSchema {
  version: string;
  deprecated: boolean;
}

export interface HonuaServerCompatibilityFeatures {
  metadataResources: boolean;
  manifestExport: boolean;
  manifestApply: boolean;
  manifestDryRun: boolean;
  manifestPrune: boolean;
}

export type HonuaServerCompatibilityFeature = keyof HonuaServerCompatibilityFeatures;

export interface HonuaServerCompatibility {
  serverVersion: string;
  releaseChannel: string;
  controlPlaneApi: HonuaServerCompatibilityControlPlaneApi;
  metadataSchemas: HonuaServerCompatibilityMetadataSchema[];
  features: HonuaServerCompatibilityFeatures;
}

export interface HonuaServerCapabilitiesResponse {
  metadataApiVersions?: string[];
  resourceKinds?: string[];
  manifestSupported?: boolean;
  manifestDryRunSupported?: boolean;
  manifestPruneSupported?: boolean;
  compatibility: HonuaServerCompatibility;
}

export interface HonuaApiEnvelope<T> {
  success: boolean;
  data: T;
  message?: string;
  timestamp?: string;
}

export interface HonuaServerCompatibilityStatus {
  supported: boolean;
  minimumSupportedServerVersion: string;
  compatibility?: HonuaServerCompatibility;
  reasons: string[];
}

export type OgcResponseFormat = "json" | "html" | "geojson" | "gml" | "csv" | "schemajson" | "schema+json";

/**
 * Resolved OGC API endpoint layout — the concrete resource paths (or
 * absolute URLs) a Features / Records client addresses for one server.
 *
 * Two shapes are produced by {@link ../ogc-endpoint-layout}:
 *
 *  - `honua-facade` — the fixed `/ogc/features/...` facade paths. This is
 *    the zero-round-trip fast path and the default, so existing callers
 *    pointing at a Honua Server see identical behaviour.
 *  - `ogc-api` — a spec-discovered raw layout. The collections and
 *    conformance URLs come from the landing page's `rel="data"` /
 *    `rel="conformance"` links (OGC API - Common Requirement 5), and the
 *    per-collection item paths follow the mandated
 *    `{collections}/{collectionId}/items` template (OGC API - Features
 *    Requirement 17). Lets the same typed `Query` run against pygeoapi,
 *    ldproxy, GeoServer OGC API, etc. without a Honua facade.
 *
 * Every method returns a path or absolute URL WITHOUT a query string; the
 * wire layer appends the shared `f=`/param string.
 */
export interface OgcEndpointLayout {
  readonly mode: "honua-facade" | "ogc-api";
  landing(): string;
  conformance(): string;
  collections(): string;
  collection(collectionId: string | number): string;
  queryables(collectionId: string | number): string;
  items(collectionId: string | number): string;
  item(collectionId: string | number, featureId: string | number): string;
}

export interface OgcMetadataRequest extends HonuaMetadataRequestOptions {
  responseFormat?: OgcResponseFormat | string;
  extraParams?: Record<string, string | number | boolean>;
  /**
   * Resolved endpoint layout. Omitted requests use the Honua facade fast
   * path (`/ogc/features/...`); the backend-agnostic surfaces resolve a
   * spec-driven layout once and thread it onto every request.
   */
  layout?: OgcEndpointLayout;
  /**
   * STAC-only: path prefix the STAC endpoints are mounted under. Defaults
   * to `/stac` (Honua facade). A raw STAC API root passes `""`. Ignored by
   * the OGC API Features methods (which use {@link layout}).
   */
  stacBasePath?: string;
  /**
   * Raw endpoint path prefix for the OGC API Tiles / Maps / Records /
   * Processes families (the ones that do not use {@link layout}). Defaults to
   * the family's Honua facade prefix (`/ogc/tiles`, `/ogc/maps`,
   * `/ogc/records`, `/ogc/processes`). A raw third-party endpoint mounted at
   * a different root (discovered by `connect()`) passes its service-root path
   * here so every request resolves against the advertised layout. Ignored by
   * OGC API Features (which uses {@link layout}) and STAC (which uses
   * {@link stacBasePath}).
   */
  basePath?: string;
}

export interface OgcCollectionRequest extends OgcMetadataRequest {
  collectionId: string | number;
}

export interface OgcH3Request extends OgcCollectionRequest {
  /** H3 hexagonal grid resolution (integer 0–15). */
  resolution: number;
  headers?: HeadersInit;
  signal?: AbortSignal;
}

export interface OgcItemsRequest extends OgcCollectionRequest {
  limit?: number;
  offset?: number;
  bbox?: string;
  datetime?: string;
  filter?: string;
  /** CQL2 encoding used by `filter` when the server advertises Part 3 filtering. */
  filterLang?: "cql2-text" | "cql2-json" | (string & {});
  ids?: string | readonly (string | number)[];
  properties?: string | readonly string[];
  sortby?: string;
  crs?: string;
  signal?: AbortSignal;
}

export interface OgcItemRequest extends OgcCollectionRequest {
  featureId: string | number;
  crs?: string;
  signal?: AbortSignal;
}

/** Query parameters for OGC API Records `/collections/{catalogId}/items`. */
export interface OgcRecordsSearchRequest extends OgcCollectionRequest {
  limit?: number;
  offset?: number;
  bbox?: string | readonly [number, number, number, number];
  datetime?: string;
  /** Free-text record search terms. Arrays serialize as OGC form-style CSV. */
  q?: string | readonly string[];
  ids?: string | readonly (string | number)[];
  /** Record resource type filter, e.g. `dataset`, `service`, `map`, `collection`. */
  type?: string | readonly string[];
  /** External resource identifiers associated with the record. */
  externalIds?: string | readonly string[];
  /** Optional CQL2 filter when the server advertises the Records filtering class. */
  filter?: string;
  filterLang?: "cql2-text" | "cql2-json" | (string & {});
  filterCrs?: string;
  properties?: string | readonly string[];
  sortby?: string;
  profile?: string | readonly string[];
  signal?: AbortSignal;
}

/** Request envelope for one OGC API Records record. */
export interface OgcRecordItemRequest extends OgcCollectionRequest {
  recordId: string | number;
  profile?: string | readonly string[];
  signal?: AbortSignal;
}

/** Raw response access for record searches. */
export interface OgcRecordsRawSearchRequest extends OgcRecordsSearchRequest {
  accept?: string;
  headers?: HeadersInit;
}

/** Raw response access for one record. */
export interface OgcRecordRawItemRequest extends OgcRecordItemRequest {
  accept?: string;
  headers?: HeadersInit;
}

export interface OgcCreateItemRequest extends OgcCollectionRequest {
  feature: GeoJsonFeature | Record<string, unknown>;
  headers?: HeadersInit;
  signal?: AbortSignal;
}

export interface OgcReplaceItemRequest extends OgcItemRequest {
  feature: GeoJsonFeature | Record<string, unknown>;
  headers?: HeadersInit;
}

export interface OgcPatchItemRequest extends OgcItemRequest {
  patch: Record<string, unknown>;
  headers?: HeadersInit;
}

export interface OgcDeleteItemRequest extends OgcItemRequest {}

// ── Canonical Honua Geometry, Spatial & Field Types ───────────

/** Canonical Honua / GeoJSON geometry type identifiers used by native protocols (including gRPC-Web). */
export type HonuaGeometryType =
  | "Point"
  | "MultiPoint"
  | "LineString"
  | "MultiLineString"
  | "Polygon"
  | "MultiPolygon"
  | "None";

/** Canonical Honua spatial relationship identifiers used by native protocols (including gRPC-Web). */
export type HonuaSpatialRel =
  | "intersects"
  | "contains"
  | "within"
  | "envelope-intersects"
  | "crosses"
  | "touches"
  | "overlaps"
  | "disjoint";

/** Canonical Honua attribute field type identifiers used by native protocols (including gRPC-Web). */
export type HonuaFieldType =
  | "string"
  | "integer"
  | "big-integer"
  | "double"
  | "float"
  | "boolean"
  | "date-time"
  | "date"
  | "time"
  | "timestamp-offset"
  | "decimal"
  | "geometry"
  | "json"
  | "binary"
  | "uuid";

// ── Esri Geometry Types (GeoServices REST / compat wire format) ─

/** Well-known Esri geometry type identifiers with open-ended fallback. */
export type GeoServicesGeometryType =
  | "esriGeometryPoint"
  | "esriGeometryPolyline"
  | "esriGeometryPolygon"
  | "esriGeometryEnvelope"
  | "esriGeometryMultipoint"
  | (string & {});

/** Well-known Esri spatial relationship identifiers. */
export type GeoServicesSpatialRel =
  | "esriSpatialRelIntersects"
  | "esriSpatialRelContains"
  | "esriSpatialRelCrosses"
  | "esriSpatialRelEnvelopeIntersects"
  | "esriSpatialRelIndexIntersects"
  | "esriSpatialRelOverlaps"
  | "esriSpatialRelTouches"
  | "esriSpatialRelWithin"
  | (string & {});

/** Well-known Esri field type identifiers. */
export type GeoServicesFieldType =
  | "esriFieldTypeString"
  | "esriFieldTypeInteger"
  | "esriFieldTypeSmallInteger"
  | "esriFieldTypeDouble"
  | "esriFieldTypeSingle"
  | "esriFieldTypeDate"
  | "esriFieldTypeDateOnly"
  | "esriFieldTypeOID"
  | "esriFieldTypeGeometry"
  | "esriFieldTypeBlob"
  | "esriFieldTypeRaster"
  | "esriFieldTypeGUID"
  | "esriFieldTypeGlobalID"
  | "esriFieldTypeXML"
  | (string & {});

/** An Esri point geometry. */
export interface GeoServicesPoint {
  x: number;
  y: number;
  z?: number;
  m?: number;
  spatialReference?: HonuaSpatialReference;
}

/** An Esri polyline geometry. */
export interface GeoServicesPolyline {
  paths: number[][][];
  hasZ?: boolean;
  hasM?: boolean;
  spatialReference?: HonuaSpatialReference;
}

/** An Esri polygon geometry. */
export interface GeoServicesPolygon {
  rings: number[][][];
  hasZ?: boolean;
  hasM?: boolean;
  spatialReference?: HonuaSpatialReference;
}

/** An Esri envelope (bounding box) geometry. */
export interface GeoServicesEnvelope {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
  spatialReference?: HonuaSpatialReference;
}

/** An Esri multipoint geometry. */
export interface GeoServicesMultipoint {
  points: number[][];
  hasZ?: boolean;
  hasM?: boolean;
  spatialReference?: HonuaSpatialReference;
}

/** Union of all Esri geometry shapes. */
export type GeoServicesGeometry =
  | GeoServicesPoint
  | GeoServicesPolyline
  | GeoServicesPolygon
  | GeoServicesEnvelope
  | GeoServicesMultipoint;

/** A GeoJSON Feature object. */
export interface GeoJsonFeature {
  type: "Feature";
  id?: string | number;
  geometry: import("../expr/expression.js").GeoJsonGeometry | null;
  properties: Record<string, unknown> | null;
}

// ── Response Types ────────────────────────────────────────────

// ── Geometry & Spatial Reference ──────────────

/** A coordinate system reference, identified by WKID or WKT. */
export interface HonuaSpatialReference {
  wkid?: number;
  latestWkid?: number;
  wkt?: string;
}

/** An axis-aligned bounding box with an optional spatial reference. */
export interface HonuaExtent {
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
  spatialReference?: HonuaSpatialReference;
}

// ── Field Definitions ─────────────────────────

/** Metadata for a single attribute field in a layer. */
export interface HonuaFieldInfo {
  name: string;
  /** Canonical Honua field type (e.g. `"string"`, `"integer"`) or GeoServices wire type. */
  type: HonuaFieldType | GeoServicesFieldType;
  alias?: string;
  length?: number;
  nullable?: boolean;
  editable?: boolean;
  defaultValue?: unknown;
  /** Raw GeoServices field domain. Kept on this explicit native surface. */
  domain?: HonuaFieldDomain | null;
}

/** Raw GeoServices coded-value member. */
export interface HonuaCodedValue {
  name?: string;
  code: string | number;
}

/** Raw GeoServices field-domain metadata. */
export type HonuaFieldDomain =
  | {
      type: "codedValue";
      name?: string;
      codedValues?: HonuaCodedValue[];
      mergePolicy?: string;
      splitPolicy?: string;
    }
  | {
      type: "range";
      name?: string;
      range?: [string | number, string | number];
      mergePolicy?: string;
      splitPolicy?: string;
    }
  | ({ type: string } & Record<string, unknown>);

// ── Feature ───────────────────────────────────

/** A single feature with attribute values and optional geometry. */
export interface HonuaFeature {
  attributes: Record<string, unknown>;
  geometry?: GeoServicesGeometry | Record<string, unknown> | null;
  /**
   * gRPC only: stable global ID sent as `Feature.global_id` on adds and on `useGlobalIds`
   * updates. REST callers put the global ID in `attributes` instead.
   */
  globalId?: string;
}

// ── Query Responses ───────────────────────────

/** Response from a feature or map-layer query returning features. */
export interface HonuaQueryResponse {
  objectIdFieldName?: string;
  globalIdFieldName?: string;
  geometryType?: HonuaGeometryType | GeoServicesGeometryType;
  spatialReference?: HonuaSpatialReference;
  fields?: HonuaFieldInfo[];
  features?: HonuaFeature[];
  exceededTransferLimit?: boolean;
}

/** Response from a count-only query (`returnCountOnly=true`). */
export interface HonuaCountResponse {
  count: number | string;
}

/** Response from an IDs-only query (`returnIdsOnly=true`). */
export interface HonuaObjectIdsResponse {
  objectIdFieldName: string;
  objectIds: Array<number | string>;
}

/** Response from an extent-only query (`returnExtentOnly=true`). */
export interface HonuaExtentResponse {
  extent: HonuaExtent;
  count?: number | string;
}

// ── Apply Edits Response ──────────────────────

/** Result for a single add, update, or delete operation. */
export interface HonuaEditResult {
  /** gRPC int64 IDs outside the safe integer range are returned as decimal strings. */
  objectId: number | string;
  /** Stable global ID of the affected feature, when the layer has one. */
  globalId?: string;
  success: boolean;
  error?: { code: number; description: string };
}

/** Response from `applyEdits` containing results for each operation type. */
export interface HonuaApplyEditsResponse {
  addResults?: HonuaEditResult[];
  updateResults?: HonuaEditResult[];
  deleteResults?: HonuaEditResult[];
  /** Esri FeatureLayer.applyEdits names for the same results. */
  addFeatureResults?: HonuaEditResult[];
  updateFeatureResults?: HonuaEditResult[];
  deleteFeatureResults?: HonuaEditResult[];
}

// ── Related Records Response ──────────────────

/** A group of related records for a single source object ID. */
export interface HonuaRelatedRecordGroup {
  objectId: number;
  relatedRecords?: HonuaFeature[];
}

/** Response from `queryRelatedRecords`. */
export interface HonuaRelatedRecordsResponse {
  relatedRecordGroups?: HonuaRelatedRecordGroup[];
  /** True when related records exist past the requested window. */
  exceededTransferLimit?: boolean;
  fields?: HonuaFieldInfo[];
  geometryType?: HonuaGeometryType | GeoServicesGeometryType;
  spatialReference?: HonuaSpatialReference;
}

// ── Map Service Responses ─────────────────────

/** Response from `exportMap` / `export`. */
export interface HonuaExportMapResponse {
  href?: string;
  width?: number;
  height?: number;
  extent?: HonuaExtent;
  scale?: number;
}

/** A single legend entry (swatch) for a layer. */
export interface HonuaLegendEntry {
  label?: string;
  url?: string;
  imageData?: string;
  contentType?: string;
  width?: number;
  height?: number;
}

/** Legend information for a single layer. */
export interface HonuaLegendLayer {
  layerId: number;
  layerName?: string;
  layerType?: string;
  minScale?: number;
  maxScale?: number;
  legend?: HonuaLegendEntry[];
}

/** Response from `legend`. */
export interface HonuaLegendResponse {
  layers?: HonuaLegendLayer[];
}

/** A single identified feature with layer info. */
export interface HonuaIdentifyResult {
  layerId: number;
  layerName?: string;
  displayFieldName?: string;
  value?: string;
  attributes?: Record<string, unknown>;
  geometryType?: string;
  geometry?: Record<string, unknown> | null;
}

/** Response from `identify`. */
export interface HonuaIdentifyResponse {
  results?: HonuaIdentifyResult[];
}

/** A single result from `find`. */
export interface HonuaFindResult {
  layerId: number;
  layerName?: string;
  displayFieldName?: string;
  foundFieldName?: string;
  value?: string;
  attributes?: Record<string, unknown>;
  geometryType?: string;
  geometry?: Record<string, unknown> | null;
}

/** Response from `find`. */
export interface HonuaFindResponse {
  results?: HonuaFindResult[];
}

// ── Attachment Responses ──────────────────────

/** Metadata for a single attachment on a feature. */
export interface HonuaAttachmentInfo {
  id: number;
  name?: string;
  contentType?: string;
  size?: number;
  parentObjectId?: number;
}

/** Response from `listAttachments`. */
export interface HonuaAttachmentListResponse {
  attachmentInfos?: HonuaAttachmentInfo[];
}

/** Result of an add/update/delete attachment operation. */
export interface HonuaAttachmentEditResult {
  objectId?: number;
  success: boolean;
  error?: { code: number; description: string };
}

/** Response from `addAttachment`. */
export interface HonuaAddAttachmentResponse {
  addAttachmentResult: HonuaAttachmentEditResult;
}

/** Response from `updateAttachment`. */
export interface HonuaUpdateAttachmentResponse {
  updateAttachmentResult: HonuaAttachmentEditResult;
}

/** Response from `deleteAttachments`. */
export interface HonuaDeleteAttachmentsResponse {
  deleteAttachmentResults: HonuaAttachmentEditResult[];
}

/** Response from attachment query with grouped results. */
export interface HonuaAttachmentGroup {
  parentObjectId: number;
  attachmentInfos?: HonuaAttachmentInfo[];
}

/** Response from `queryAttachments`. */
export interface HonuaQueryAttachmentsResponse {
  attachmentGroups?: HonuaAttachmentGroup[];
}

// ── Layer / Service Metadata ──────────────────

/** Metadata for a relationship between two layers/tables. */
export interface HonuaRelationshipInfo {
  id: number;
  name?: string;
  relatedTableId: number;
  role?: string;
  cardinality?: string;
  keyField?: string;
  keyFieldInRelationshipTable?: string;
}

/** Full metadata for a single feature or map layer. */
export interface HonuaLayerMetadata {
  id: number;
  name: string;
  type?: string;
  geometryType?: HonuaGeometryType | GeoServicesGeometryType;
  /** Whether GeoServices coordinates include a z ordinate. */
  hasZ?: boolean;
  /** Whether GeoServices coordinates include a measure ordinate. */
  hasM?: boolean;
  description?: string;
  /** Attribution text advertised by the GeoServices layer. */
  copyrightText?: string;
  fields?: HonuaFieldInfo[];
  objectIdField?: string;
  globalIdField?: string;
  displayField?: string;
  timeInfo?: {
    startTimeField?: string;
    endTimeField?: string;
    trackIdField?: string;
    timeExtent?: [number, number];
    timeReference?: {
      timeZone?: string;
      respectsDaylightSaving?: boolean;
    };
  };
  extent?: HonuaExtent;
  spatialReference?: HonuaSpatialReference;
  maxRecordCount?: number;
  /** Canonical GeoServices layer-metadata flag for attachment support. */
  hasAttachments?: boolean;
  /** @deprecated Compatibility alias accepted only when `hasAttachments` is absent. */
  supportsAttachments?: boolean;
  relationships?: HonuaRelationshipInfo[];
  /** Comma-delimited GeoServices operation names advertised by the layer. */
  capabilities?: string;
  /** Wire formats accepted by the query operation (for example JSON, geoJSON, PBF). */
  supportedQueryFormats?: string;
  supportsStatistics?: boolean;
  useStandardizedQueries?: boolean;
  advancedQueryCapabilities?: {
    supportsPagination?: boolean;
    supportsStatistics?: boolean;
    supportsOrderBy?: boolean;
    supportsDistinct?: boolean;
    supportsReturningQueryExtent?: boolean;
  };
  cache?: HonuaCacheState;
}

/** Top-level metadata for a FeatureServer or MapServer service. */
export interface HonuaServiceMetadata {
  serviceDescription?: string;
  layers?: Array<{ id: number; name: string }>;
  tables?: Array<{ id: number; name: string }>;
  spatialReference?: HonuaSpatialReference;
  fullExtent?: HonuaExtent;
  maxRecordCount?: number;
  /** Comma-delimited GeoServices operation names advertised by the service. */
  capabilities?: string;
  supportedQueryFormats?: string;
  supportsStatistics?: boolean;
  useStandardizedQueries?: boolean;
  singleFusedMapCache?: boolean;
  cache?: HonuaCacheState;
}

/** Response from `listServices()` — the REST services directory. */
export interface HonuaServicesResponse {
  currentVersion?: number;
  folders?: string[];
  services?: Array<{ name: string; type: string }>;
  cache?: HonuaCacheState;
}

// ── OGC Responses ─────────────────────────────

/** OGC API Features collection response (GeoJSON FeatureCollection). */
export interface HonuaOgcFeatureCollectionResponse {
  type: "FeatureCollection";
  features: HonuaOgcFeatureResponse[];
  numberMatched?: number;
  numberReturned?: number;
  links?: HonuaOgcLink[];
}

/** A single OGC API Feature (GeoJSON Feature). */
export interface HonuaOgcFeatureResponse {
  type: "Feature";
  id?: string | number;
  geometry: import("../expr/expression.js").GeoJsonGeometry | null;
  properties: Record<string, unknown> | null;
  links?: HonuaOgcLink[];
}

/** Core record metadata carried in an OGC API Records GeoJSON feature. */
export interface HonuaOgcRecordProperties extends Record<string, unknown> {
  type?: string;
  title?: string;
  description?: string;
  keywords?: readonly string[];
  themes?: readonly unknown[];
  language?: string;
  languages?: readonly string[];
  contacts?: readonly unknown[];
  formats?: readonly string[];
  license?: string;
  created?: string;
  updated?: string;
  externalIds?: readonly string[];
  links?: HonuaOgcLink[];
}

/** A single OGC API Records record (GeoJSON Feature with record metadata). */
export interface HonuaOgcRecordResponse extends Omit<HonuaOgcFeatureResponse, "properties"> {
  properties: HonuaOgcRecordProperties | null;
}

/** Response from OGC API Records `/collections/{catalogId}/items`. */
export interface HonuaOgcRecordsResponse {
  type: "FeatureCollection";
  features: HonuaOgcRecordResponse[];
  numberMatched?: number;
  numberReturned?: number;
  links?: HonuaOgcLink[];
  timeStamp?: string;
}

/** A hypermedia link in an OGC API response. */
export interface HonuaOgcLink {
  href: string;
  rel?: string;
  type?: string;
  title?: string;
  /**
   * HTTP method the link target expects. STAC API uses it on the landing
   * page (`rel="search"` advertised for `GET` and/or `POST`) and on
   * pagination links (a `POST` `rel="next"` carries its cursor in `body`
   * rather than on the href query string).
   */
  method?: string;
  /** Request-body members a `POST` link contributes to the next request. */
  body?: Record<string, unknown>;
  /** When true, `body` merges over the originating request body. */
  merge?: boolean;
}

// ── OGC Metadata Responses ───────────────────

/** Response from the OGC API landing page (`/ogc/features`). */
export interface HonuaOgcLandingResponse {
  title?: string;
  description?: string;
  links?: HonuaOgcLink[];
  cache?: HonuaCacheState;
}

/** Response from OGC API conformance (`/ogc/features/conformance`). */
export interface HonuaOgcConformanceResponse {
  conformsTo: string[];
  cache?: HonuaCacheState;
}

/** A single collection summary in an OGC collections listing. */
export interface HonuaOgcCollectionSummary {
  id: string;
  title?: string;
  description?: string;
  links?: HonuaOgcLink[];
  extent?: {
    spatial?: { bbox?: number[][]; crs?: string };
    temporal?: { interval?: (string | null)[][]; trs?: string };
  };
  itemType?: string;
  crs?: string[];
}

/** Response from OGC API collections listing (`/ogc/features/collections`). */
export interface HonuaOgcCollectionsResponse {
  collections: HonuaOgcCollectionSummary[];
  links?: HonuaOgcLink[];
  cache?: HonuaCacheState;
}

/** Response from a single OGC API collection (`/ogc/features/collections/{id}`). */
export interface HonuaOgcCollectionMetadata extends HonuaOgcCollectionSummary {
  cache?: HonuaCacheState;
}

/** A single queryable property definition. */
export interface HonuaOgcQueryableProperty {
  title?: string;
  description?: string;
  type?: string;
  enum?: unknown[];
}

/** Response from OGC API queryables (`/ogc/features/collections/{id}/queryables`). */
export interface HonuaOgcQueryablesResponse {
  type?: string;
  title?: string;
  description?: string;
  properties?: Record<string, HonuaOgcQueryableProperty>;
  cache?: HonuaCacheState;
}

// ── OGC API Tiles ─────────────────────────────

/** Identifier of an OGC tile-matrix-set (e.g. `WebMercatorQuad`). */
export type OgcTileMatrixSetId = string;

/** Identifier for a tileset variant (vector or raster) within a collection. */
export type OgcTileDataType = "vector" | "map" | "coverage" | (string & {});

/** Metadata for one tile-matrix entry (zoom level). */
export interface HonuaOgcTileMatrix {
  id: string;
  scaleDenominator?: number;
  cellSize?: number;
  matrixWidth?: number;
  matrixHeight?: number;
  tileWidth?: number;
  tileHeight?: number;
  pointOfOrigin?: readonly number[];
  cornerOfOrigin?: "topLeft" | "bottomLeft";
}

/** Metadata for one tile-matrix-set (CRS and supported tile matrices). */
export interface HonuaOgcTileMatrixSet {
  id: string;
  uri?: string;
  title?: string;
  description?: string;
  crs?: string;
  orderedAxes?: readonly string[];
  tileMatrices?: readonly HonuaOgcTileMatrix[];
  links?: HonuaOgcLink[];
  cache?: HonuaCacheState;
}

/** Response from `/tileMatrixSets`. */
export interface HonuaOgcTileMatrixSetsResponse {
  tileMatrixSets: HonuaOgcTileMatrixSet[];
  links?: HonuaOgcLink[];
  cache?: HonuaCacheState;
}

/** Metadata for a single tileset (a tile-matrix-set bound to a collection). */
export interface HonuaOgcTilesetMetadata {
  tileMatrixSetURI?: string;
  tileMatrixSetId?: string;
  dataType?: OgcTileDataType;
  crs?: string;
  links?: HonuaOgcLink[];
  /** Optional explicit CRS for tile bounds, otherwise inferred from TMS. */
  boundingBox?: { lowerLeft?: readonly number[]; upperRight?: readonly number[]; crs?: string };
  /** Pre-baked styles available on the tileset (for styled-tile access). */
  styles?: Array<{ id: string; title?: string }>;
  cache?: HonuaCacheState;
}

/** Response from `/collections/{id}/tiles` (list of tilesets). */
export interface HonuaOgcTilesetsResponse {
  tilesets: HonuaOgcTilesetMetadata[];
  links?: HonuaOgcLink[];
  cache?: HonuaCacheState;
}

/** Request envelope for tileset-discovery operations. */
export interface OgcTilesetsRequest extends OgcMetadataRequest {
  collectionId: string | number;
}

/** Request envelope for one tileset's metadata. */
export interface OgcTilesetRequest extends OgcTilesetsRequest {
  tileMatrixSetId: OgcTileMatrixSetId;
}

/** Request envelope for fetching a single tile. */
export interface OgcTileRequest {
  collectionId: string | number;
  tileMatrixSetId: OgcTileMatrixSetId;
  tileMatrix: string | number;
  tileRow: number;
  tileCol: number;
  /** `Accept` header (`application/vnd.mapbox-vector-tile`, `image/png`, …). */
  accept?: string;
  signal?: AbortSignal;
  extraParams?: Record<string, string | number | boolean>;
  /**
   * Raw endpoint path prefix (defaults to the Honua facade `/ogc/tiles`). A raw
   * third-party OGC API Tiles service root discovered by `connect()` threads its
   * service-root path here so the tile route resolves against the advertised
   * layout instead of the facade.
   */
  basePath?: string;
}

/** Raw bytes returned from a tile fetch, plus the negotiated content type. */
export interface HonuaOgcTileResponse {
  bytes: Uint8Array;
  contentType: string;
  /** True when the server returned a non-error empty payload (sparse tile). */
  empty: boolean;
}

// ── OGC API Maps ──────────────────────────────

/**
 * Output format token for an OGC API Maps request. The OGC standard
 * defines the `f` query value as a short-name token (`png`, `jpeg`,
 * `jpg`, `tiff`, `tif`); the server validates against that set. The SDK
 * also accepts the matching media-type aliases (`image/png`, etc.) and
 * normalizes them to the short name on the wire. The Accept header is
 * media-type based regardless.
 */
export type OgcMapFormat =
  | "png"
  | "jpeg"
  | "jpg"
  | "tiff"
  | "tif"
  | "image/png"
  | "image/jpeg"
  | "image/tiff"
  | (string & {});

/**
 * Request envelope for an OGC API Maps render. `collectionId` is omitted
 * for dataset-level renders. `styleId` selects a server-managed style;
 * inline style overrides are not exposed here (the server-side spec
 * does not standardize an inline-style channel).
 */
export interface OgcMapImageRequest {
  collectionId?: string | number;
  styleId?: string;
  width?: number;
  height?: number;
  bbox?: readonly [number, number, number, number] | string;
  bboxCrs?: string;
  crs?: string;
  format?: OgcMapFormat;
  /** Optional comma-separated list of collections (dataset-level only). */
  collections?: readonly string[];
  /** Optional transparency hint. */
  transparent?: boolean;
  signal?: AbortSignal;
  extraParams?: Record<string, string | number | boolean>;
  /**
   * Raw endpoint path prefix (defaults to the Honua facade `/ogc/maps`). A raw
   * third-party OGC API Maps service root discovered by `connect()` threads its
   * service-root path here so the render route resolves against the advertised
   * layout instead of the facade.
   */
  basePath?: string;
}

/** Raw bytes returned from a map render, plus the negotiated content type. */
export interface HonuaOgcMapImageResponse {
  bytes: Uint8Array;
  contentType: string;
}

// ── OGC API Processes ─────────────────────────

/** Process input/output literal envelope. */
export type OgcProcessIoValue = string | number | boolean | null | Record<string, unknown> | unknown[];

/** Process input bag — id → value (or qualified value). */
export type OgcProcessInputs = Record<string, OgcProcessIoValue>;

/** OGC API Processes process metadata (subset; servers may include more). */
export interface HonuaOgcProcessSummary {
  id: string;
  title?: string;
  description?: string;
  version?: string;
  jobControlOptions?: readonly string[];
  outputTransmission?: readonly string[];
  links?: HonuaOgcLink[];
}

/** Detailed process description (input / output schemas). */
export interface HonuaOgcProcessDescription extends HonuaOgcProcessSummary {
  inputs?: Record<string, Record<string, unknown>>;
  outputs?: Record<string, Record<string, unknown>>;
  cache?: HonuaCacheState;
}

/** Response from `/processes`. */
export interface HonuaOgcProcessesResponse {
  processes: HonuaOgcProcessSummary[];
  links?: HonuaOgcLink[];
  cache?: HonuaCacheState;
}

/** OGC API Processes 1.0 status values. */
export type OgcProcessStatus = "accepted" | "running" | "successful" | "failed" | "dismissed";

/**
 * Job-status payload returned from `/jobs/{jobId}`. Mirrors the OGC
 * Processes 1.0 statusInfo schema.
 */
export interface HonuaOgcProcessJobStatus {
  jobID: string;
  processID?: string;
  status: OgcProcessStatus;
  message?: string;
  progress?: number;
  created?: string;
  started?: string;
  finished?: string;
  updated?: string;
  links?: HonuaOgcLink[];
  /** Server-reported error envelope on failure. */
  exception?: { code: string; message: string; details?: unknown };
}

/**
 * Process-execution request envelope for `POST /processes/{id}/execution`
 * (OGC API — Processes Part 1: Core §7.11).
 *
 * `mode` selects the OGC API Processes execution negotiation behavior:
 *
 * - `"async"` → `Prefer: respond-async`. A conformant server answers `201` with
 *   a `Location` header and a `statusInfo` body.
 * - `"sync"` → no `Prefer` header (OGC Requirement 25), and the caller asserts
 *   the process declares `sync-execute`. A supporting server answers `200` with
 *   the results document.
 * - `"auto"` (default) → no `Prefer` header; whichever shape the server returns
 *   is adapted onto the same `IJobRun` surface.
 *
 * A server that answers a `"sync"` request with a job, or an `"async"` request
 * synchronously, still yields the corresponding `IJobRun` shape; response
 * status/body/links remain authoritative over the requested preference.
 */
export interface OgcProcessExecuteRequest {
  processId: string;
  inputs?: OgcProcessInputs;
  outputs?: Record<string, { transmissionMode?: "value" | "reference"; format?: { mediaType?: string } }>;
  /** Execution preference; see the interface docs. Defaults to `"auto"`. */
  mode?: "sync" | "async" | "auto";
  /**
   * The process's advertised `jobControlOptions` (from `describe()` or a
   * discovery snapshot). Supplied — or already memoized from a `describe()` on
   * the same handle — it lets `mode` be gated against what the process actually
   * declares, so an undeclared `sync-execute` / `async-execute` fails closed with
   * `HonuaCapabilityNotSupportedError` instead of being posted blindly.
   */
  jobControlOptions?: readonly string[];
  headers?: HeadersInit;
  signal?: AbortSignal;
  /**
   * Raw endpoint path prefix (defaults to the Honua facade `/ogc/processes`). A
   * raw third-party Processes service root discovered by `discoverOgcProcesses()`
   * threads its service-root path here so the execution route resolves against
   * the advertised layout instead of the facade.
   */
  basePath?: string;
}

/**
 * Request envelope for the OGC API Processes job routes (status, results,
 * dismiss). Carries the same `basePath` seam as the metadata requests so a job
 * created against a raw service root keeps polling that root.
 */
export interface OgcProcessJobRequest {
  jobId: string;
  signal?: AbortSignal;
  responseFormat?: string;
  extraParams?: Record<string, string | number | boolean>;
  /** Raw endpoint path prefix (defaults to the Honua facade `/ogc/processes`). */
  basePath?: string;
  /**
   * Server-advertised route for this job resource, already reduced to a
   * same-origin request path. When present it replaces the Core-templated
   * `{basePath}/jobs/{jobId}[/results]` route so the lifecycle follows the
   * server's own `Location` header and `links[]` rather than a guessed path.
   */
  routePath?: string;
}

/**
 * Outcome of `POST /processes/{id}/execution`.
 *
 * The same envelope carries both Core response shapes so one typed surface
 * covers a raw third-party server and the Honua facade:
 *
 * - asynchronous — `jobID` names the created job and `synchronous` is `false`.
 * - synchronous — the server answered `200` with the results document inline.
 *   `jobID` is `""` (Core assigns no job identifier to a synchronous
 *   execution), `status` is `"successful"`, `synchronous` is `true`, and
 *   `results` holds the document.
 */
export interface HonuaOgcProcessJobAccepted {
  /** Server-assigned job id; `""` for a synchronous execution (no job exists). */
  jobID: string;
  status: OgcProcessStatus;
  processID?: string;
  links?: HonuaOgcLink[];
  /** Initial (often `accepted` or `running`) status payload, when reported. */
  statusInfo?: HonuaOgcProcessJobStatus;
  /**
   * Same-origin request path derived from the async `Location` header (or the
   * accepted document's `self` link). Polling follows it instead of templating
   * `{basePath}/jobs/{jobId}`.
   */
  statusPath?: string;
  /** Results document, populated only when `synchronous` is `true`. */
  results?: HonuaOgcProcessJobResults;
  /** `true` when the server answered inline with the results document. */
  synchronous?: boolean;
}

/**
 * Result document returned from `/jobs/{jobId}/results`. OGC API Processes
 * Part 1 §7.11.1 defines the document-mode body as a map keyed by output
 * identifier; the body is the map itself, not an `{ outputs: ... }`
 * envelope. honua-server returns `{}` until populated entries land via the
 * artifact store.
 */
export type HonuaOgcProcessJobResults = Record<string, unknown>;

// ── STAC API ──────────────────────────────────

/** Subset of the STAC core API search request shape. */
export interface StacSearchRequest {
  bbox?: readonly [number, number, number, number];
  datetime?: string;
  intersects?: Record<string, unknown>;
  ids?: readonly string[];
  collections?: readonly string[];
  filter?: string | Readonly<Record<string, unknown>>;
  filterLang?: "cql2-text" | "cql2-json";
  limit?: number;
  /**
   * Numeric page offset. honua-server's `/stac/search` uses `offset` as
   * the canonical paging token (its `rel=next` link href carries
   * `?offset=N`). Prefer this over `next` for honua-server compatibility.
   */
  offset?: number;
  /**
   * Server-driven page token. Optional support for STAC servers that
   * advertise an opaque `?next=…` token instead of `offset`.
   */
  next?: string;
  /**
   * Opaque continuation query params captured verbatim from a server
   * `rel="next"` link whose cursor is neither `offset` nor `next` (pgstac /
   * stac-fastapi emit `?token=next:…`). Merged over the serialized search
   * params so the next page is requested exactly the way the server asked.
   */
  nextParams?: Readonly<Record<string, string>>;
  /**
   * Opaque continuation body members captured from a `POST` `rel="next"`
   * link (`{ "method": "POST", "body": { "token": "next:…" }, "merge": true }`).
   * Merged over the serialized `POST /search` body.
   */
  nextBody?: Readonly<Record<string, unknown>>;
  /** Subset of asset / item properties to return. */
  fields?: { include?: readonly string[]; exclude?: readonly string[] };
  sortby?: string | readonly StacSortField[];
  signal?: AbortSignal;
  /** When `true`, the adapter posts the body to `/search`. */
  usePost?: boolean;
  /**
   * When `false`, a failed first POST is surfaced instead of replayed as GET.
   * Dynamic workflow callers use this for an explicitly requested POST;
   * discovered `auto` POST support leaves fallback enabled.
   */
  allowPostFallback?: boolean;
  /**
   * Path prefix the STAC endpoints are mounted under. Defaults to `/stac`
   * (the Honua Server facade). Backend-agnostic callers pointing at a raw
   * STAC API root (e.g. Earth Search at `.../v1`) pass `""` so the search
   * and collection paths resolve directly under the client baseUrl.
   */
  stacBasePath?: string;
  /**
   * Landing-page `conformsTo` URIs already read for this catalog. Extension
   * parameters (`filter`, `filterLang`, `sortby`, `fields`) require it:
   * omitted means the list was not read and the search fails before HTTP;
   * `[]` means the landing page was read and declared nothing.
   * `HonuaStacSearch` fills this from the landing page. The legacy Query
   * extension is not a request field — test it with
   * `hasStacConformance(conformsTo, "query")`.
   */
  conformsTo?: readonly string[];
}

/** Structured STAC Item Search sort expression, primarily for POST requests. */
export interface StacSortField {
  readonly field: string;
  readonly direction: "asc" | "desc";
}

/** One band declaration from the STAC Raster extension. */
export interface HonuaStacRasterBand extends Record<string, unknown> {
  name?: string;
  common_name?: string;
  description?: string;
  data_type?: string;
  nodata?: number | null;
  unit?: string;
  scale?: number;
  offset?: number;
  spatial_resolution?: number;
}

/**
 * Asset metadata carried by a STAC item.
 *
 * The index signature intentionally preserves extension fields that the SDK
 * does not yet interpret. Common Projection, Raster, File, and Checksum
 * fields are named so applications can inspect provenance and compatibility
 * without casting the entire asset to an untyped record.
 */
export interface HonuaStacAsset extends Record<string, unknown> {
  href: string;
  type?: string;
  title?: string;
  description?: string;
  roles?: readonly string[];
  "proj:code"?: string;
  "proj:epsg"?: number;
  "raster:bands"?: readonly HonuaStacRasterBand[];
  "file:size"?: number;
  "file:checksum"?: string;
  "checksum:multihash"?: string;
}

/** Single STAC item (a GeoJSON feature with STAC-specific extensions). */
export interface HonuaStacItemResponse extends HonuaOgcFeatureResponse {
  collection?: string;
  bbox?: readonly number[];
  stac_version?: string;
  stac_extensions?: readonly string[];
  assets?: Record<string, HonuaStacAsset>;
}

/** Response from STAC `/search`. */
export interface HonuaStacItemCollectionResponse {
  type: "FeatureCollection";
  features: HonuaStacItemResponse[];
  links?: HonuaOgcLink[];
  numberMatched?: number;
  numberReturned?: number;
  context?: { matched?: number; returned?: number; limit?: number };
}

/** Subset of the STAC catalog landing page. */
export interface HonuaStacLandingResponse extends HonuaOgcLandingResponse {
  conformsTo?: readonly string[];
  /** Stac-specific catalog id. */
  id?: string;
}

// ── Schema-Aware Typed Collections ────────────

/**
 * A feature with a typed attribute schema. Use with `HonuaFeatureLayer<T>` to
 * get autocompletion and type checking on attribute access.
 */
export interface HonuaTypedFeature<T = Record<string, unknown>> {
  attributes: T;
  geometry?: GeoServicesGeometry | Record<string, unknown> | null;
}

/**
 * A query response with typed feature attributes. The generic parameter `T`
 * flows from `HonuaFeatureLayer<T>` to provide typed attribute access.
 */
export interface HonuaTypedQueryResponse<T = Record<string, unknown>> {
  objectIdFieldName?: string;
  geometryType?: HonuaGeometryType | GeoServicesGeometryType;
  spatialReference?: HonuaSpatialReference;
  fields?: HonuaFieldInfo[];
  features?: HonuaTypedFeature<T>[];
  exceededTransferLimit?: boolean;
}
