import type { Client } from "@connectrpc/connect";
import type {
  DescribeLayerResponse,
  DescribeServiceResponse,
  FeatureService,
} from "../gen/geospatial/v1/feature_service_pb.js";
import { HonuaSceneClient, type HonuaSceneClientOptions } from "../scenes/client.js";
import type { HonuaMetadataRequestOptions } from "./cache-state.js";
import { getCatalogItem, listCatalog } from "./catalog.js";
import type { HonuaCatalogItem, HonuaCatalogPage, HonuaCatalogQuery, HonuaCatalogRequestOptions } from "./catalog.js";
import {
  type GrpcAdapterModule,
  type GrpcWebRuntimeHandles,
  HonuaGrpcChannel,
  loadDefaultGrpcAdapter,
  loadDefaultGrpcWebRuntime,
} from "./client-grpc.js";
import {
  HONUA_MINIMUM_SUPPORTED_SERVER_VERSION,
  MINIMUM_SUPPORTED_SERVER_RELEASE_CHANNEL,
  describeCompatibilityError,
  evaluateCompatibility,
  parseCompatibilityEnvelope,
} from "./compatibility.js";
import { getRegisteredGrpcWebRuntime } from "./grpc-runtime-registry.js";
import { mergePathWithQueryParams, normalizePath } from "./http-transport-helpers.js";
import { HonuaHttpTransport } from "./http-transport.js";
import { createNativeAttachments } from "./native-attachments.js";
import { HonuaOdataEntitySet } from "./odata.js";
import { type HonuaOgcAggregateResponse, type OgcAggregateRequest, aggregateOgcItems } from "./ogc-aggregate.js";
import { type OgcApiLayoutMode, honuaFacadeFeaturesLayout, resolveOgcEndpointLayout } from "./ogc-endpoint-layout.js";
import { HonuaOgcMaps, getOgcMapImage, getOgcMapsConformance, getOgcMapsLanding } from "./ogc-maps.js";
import type { HonuaOgcProcessesOptions } from "./ogc-processes.js";
import {
  HonuaOgcProcesses,
  cancelOgcProcessJob,
  executeOgcProcess,
  getOgcProcess,
  getOgcProcessJob,
  getOgcProcessJobResults,
  getOgcProcessesConformance,
  getOgcProcessesLanding,
  listOgcProcesses,
} from "./ogc-processes.js";
import {
  HonuaOgcRecords,
  fetchOgcRecordRaw,
  fetchOgcRecordsRaw,
  getOgcRecord,
  getOgcRecordCollection,
  getOgcRecordsConformance,
  getOgcRecordsLanding,
  listOgcRecordCollections,
  searchOgcRecords,
} from "./ogc-records.js";
import {
  HonuaOgcTiles,
  fetchOgcTile,
  getOgcCollectionTileset,
  getOgcTileMatrixSet,
  getOgcTilesConformance,
  getOgcTilesLanding,
  listOgcCollectionTilesets,
  listOgcTileMatrixSets,
} from "./ogc-tiles.js";
import { PrintingClient, type PrintingClientOptions } from "./printing.js";
import {
  type GeospatialGrpcProcessClient,
  type HonuaProcessAdapter,
  type HonuaProcessRunner,
  createGeoServicesGpAdapter,
  createGeospatialGrpcProcessAdapter,
  createHonuaProcessRunner,
  createOgcProcessesAdapter,
} from "./process-runner.js";
import type { HonuaProtocolTransport, HonuaProtocolTransportCarrier } from "./protocol-transport.js";
import { assertDistinctServiceLayers } from "./service-edit-layers.js";
import { HonuaSpecClient, type HonuaSpecClientOptions } from "./spec.js";
import {
  HonuaStacSearch,
  getStacCollection,
  getStacItem,
  getStacLanding,
  listStacCollections,
  searchStac,
} from "./stac.js";
import { StaticMapClient, type StaticMapClientOptions } from "./static-map.js";
import {
  HonuaFeatureLayer,
  HonuaGeometryService,
  HonuaGeoprocessingService,
  HonuaImageService,
  HonuaMapLayer,
  HonuaMapService,
  type HonuaOgcFeatureCollection,
  HonuaOgcFeatures,
  HonuaService,
} from "./surfaces.js";
import { HonuaTemporalClient, type TemporalClientOptions } from "./temporal.js";
import { TerrainClient, type TerrainClientOptions } from "./terrain.js";
import type {
  ApplyEditsRequest,
  ApplyServiceEditsRequest,
  ExportMapRequest,
  HonuaApiEnvelope,
  HonuaApplyEditsResponse,
  HonuaApplyServiceEditsResponse,
  HonuaClientOptions,
  HonuaCompatibilityRequest,
  HonuaExportMapResponse,
  HonuaFeature,
  HonuaFindResponse,
  HonuaIdentifyResponse,
  HonuaLayerMetadata,
  HonuaLegendResponse,
  HonuaOgcCollectionMetadata,
  HonuaOgcCollectionsResponse,
  HonuaOgcConformanceResponse,
  HonuaOgcFeatureCollectionResponse,
  HonuaOgcFeatureResponse,
  HonuaOgcLandingResponse,
  HonuaOgcMapImageResponse,
  HonuaOgcProcessDescription,
  HonuaOgcProcessJobAccepted,
  HonuaOgcProcessJobResults,
  HonuaOgcProcessJobStatus,
  HonuaOgcProcessesResponse,
  HonuaOgcQueryablesResponse,
  HonuaOgcRecordResponse,
  HonuaOgcRecordsResponse,
  HonuaOgcTileMatrixSet,
  HonuaOgcTileMatrixSetsResponse,
  HonuaOgcTileResponse,
  HonuaOgcTilesetMetadata,
  HonuaOgcTilesetsResponse,
  HonuaQueryResponse,
  HonuaRawRequest,
  HonuaRelatedRecordsResponse,
  HonuaServerCapabilitiesResponse,
  HonuaServerCompatibility,
  HonuaServerCompatibilityFeature,
  HonuaServerCompatibilityStatus,
  HonuaServiceMetadata,
  HonuaServicesResponse,
  HonuaStacItemCollectionResponse,
  HonuaStacItemResponse,
  HonuaStacLandingResponse,
  HonuaTransport,
  MapFindRequest,
  MapIdentifyRequest,
  MapLayerQueryRequest,
  MapLegendRequest,
  MapRelatedRecordsRequest,
  MigrationInventoryScanRequest,
  MigrationSourceInventoryArtifact,
  OgcCollectionRequest,
  OgcCreateItemRequest,
  OgcDeleteItemRequest,
  OgcEndpointLayout,
  OgcH3Request,
  OgcItemRequest,
  OgcItemsRequest,
  OgcMapImageRequest,
  OgcMetadataRequest,
  OgcPatchItemRequest,
  OgcProcessExecuteRequest,
  OgcProcessJobRequest,
  OgcRecordItemRequest,
  OgcRecordRawItemRequest,
  OgcRecordsRawSearchRequest,
  OgcRecordsSearchRequest,
  OgcReplaceItemRequest,
  OgcTileRequest,
  OgcTilesetRequest,
  OgcTilesetsRequest,
  QueryFeaturesRequest,
  QueryMethod,
  QueryRelatedRecordsRequest,
  StacSearchRequest,
} from "./types.js";
import { VectorTileServerClient, type VectorTileServerClientOptions } from "./vector-tiles.js";
import { VersionManagementClient, type VersionManagementClientOptions } from "./version-management.js";
import { HonuaWfs } from "./wfs.js";
import type { WmsCapabilities } from "./wms-capabilities.js";
import type {
  HonuaWmsFeatureInfoResponse,
  HonuaWmsImageResponse,
  HonuaWmtsFeatureInfoResponse,
  HonuaWmtsTileResponse,
  WmsFeatureInfoRequest,
  WmsLegendRequest,
  WmsMapRequest,
  WmtsFeatureInfoRequest,
  WmtsTileRequest,
} from "./wms-types.js";
import { HonuaWms, getWmsCapabilities, getWmsFeatureInfo, getWmsLegend, getWmsMap } from "./wms.js";
import type { WmtsCapabilities } from "./wmts-capabilities.js";
import { HonuaWmts, fetchWmtsTile, getWmtsCapabilities, getWmtsFeatureInfo } from "./wmts.js";

import * as geoServicesWire from "./geoservices.js";
import * as ogcFeaturesWire from "./ogc-features.js";

export { HONUA_MINIMUM_SUPPORTED_SERVER_VERSION } from "./compatibility.js";

/**
 * The main Honua HTTP/gRPC-Web client facade.
 *
 * Delegates HTTP/auth/retry/cache primitives to {@link HonuaHttpTransport},
 * Connect-RPC calls to {@link HonuaGrpcChannel}, and wire operations to the
 * per-protocol modules over {@link protocolTransport}.
 *
 * @public
 */
export class HonuaClient extends HonuaHttpTransport implements HonuaProtocolTransportCarrier {
  /** The minimum Honua server version this SDK is contractually tested against. */
  public static readonly minimumSupportedServerVersion = HONUA_MINIMUM_SUPPORTED_SERVER_VERSION;
  public static readonly minimumSupportedServerReleaseChannel = MINIMUM_SUPPORTED_SERVER_RELEASE_CHANNEL;

  /** Native unary attachment operations; requires transport: grpc-web. */
  public readonly attachments = createNativeAttachments((call, options) => this.callAttachment(call, options));

  /** Shared low-level protocol transport bound to this client's auth/retry/cache pipeline. */
  public readonly protocolTransport: HonuaProtocolTransport = this;

  private readonly grpcChannel: HonuaGrpcChannel;
  private readonly transport: HonuaTransport;
  private serverCompatibilityCache: HonuaServerCompatibility | undefined;
  private readonly ogcLayoutCache = new Map<OgcApiLayoutMode, Promise<OgcEndpointLayout>>();
  private readonly wfsRootCache = new Map<string, HonuaWfs>();
  private defaultTerrainClient: TerrainClient | undefined;
  private defaultPrintingClient: PrintingClient | undefined;
  private defaultStaticMapClient: StaticMapClient | undefined;
  private defaultTemporalClient: HonuaTemporalClient | undefined;
  private defaultScenesClient: HonuaSceneClient | undefined;
  private defaultSpecClient: HonuaSpecClient | undefined;

  public constructor(options: HonuaClientOptions) {
    super(options);
    this.transport =
      options.transport ?? (options.grpcWebRuntime || getRegisteredGrpcWebRuntime() ? "grpc-web" : "rest");
    this.grpcChannel = new HonuaGrpcChannel({
      baseUrl: this.baseUrl,
      retryOptions: this.retryOptions,
      timeoutMs: this.timeoutMs,
      grpcWebRuntime: options.grpcWebRuntime,
      composeHeaders: () => this.composeHeaders(),
      fetchWithSafeRedirects: (url, init, policy) => this.fetchWithSafeRedirects(url, init, policy),
      loadRuntime: () => this.loadGrpcWebRuntime(),
      loadAdapter: () => this.loadGrpcAdapter(),
      getOverrideClient: () => {
        if (!Object.prototype.hasOwnProperty.call(this, "connectClient")) return undefined;
        return (this as unknown as { connectClient?: Client<typeof FeatureService> }).connectClient;
      },
    });
  }

  /** @internal */
  protected get connectClient(): Client<typeof FeatureService> | undefined {
    return this.grpcChannel.activeClient;
  }

  /** @internal */
  protected get connectClientPromise(): Promise<Client<typeof FeatureService>> | undefined {
    return this.grpcChannel.pendingClientPromise;
  }

  /** Override in the explicit browser entrypoint to bind the optional runtime. */
  protected loadGrpcWebRuntime(): Promise<GrpcWebRuntimeHandles> {
    const plugin = this.grpcChannel.resolvePlugin();
    if (plugin) {
      return Promise.resolve({
        createClient: plugin.createClient,
        createGrpcWebTransport: plugin.createGrpcWebTransport,
        FeatureService: plugin.FeatureService,
      });
    }
    return loadDefaultGrpcWebRuntime();
  }

  protected loadGrpcAdapter(): Promise<GrpcAdapterModule> {
    return loadDefaultGrpcAdapter(this.grpcChannel.resolvePlugin());
  }

  public get isGrpcWeb(): boolean {
    return this.transport === "grpc-web";
  }

  public async *queryFeaturesStream(request: QueryFeaturesRequest): AsyncGenerator<HonuaFeature[], void, undefined> {
    yield* this.grpcChannel.queryFeaturesStream(request);
  }

  // ── Service & protocol handle factories ─────────────────────

  public service(serviceId: string): HonuaService {
    return new HonuaService({ client: this, serviceId });
  }

  public featureLayer<T = Record<string, unknown>>(serviceId: string, layerId: number): HonuaFeatureLayer<T> {
    return new HonuaFeatureLayer<T>({ client: this, serviceId, layerId });
  }

  public layer<T = Record<string, unknown>>(serviceId: string, layerId: number): HonuaFeatureLayer<T> {
    return this.featureLayer<T>(serviceId, layerId);
  }

  public collection(collectionId: string | number): HonuaOgcFeatureCollection {
    return this.ogcFeatures().collection(collectionId);
  }

  public mapService(serviceId: string): HonuaMapService {
    return new HonuaMapService({ client: this, serviceId });
  }

  public mapLayer(serviceId: string, layerId: number): HonuaMapLayer {
    return new HonuaMapLayer({ client: this, serviceId, layerId });
  }

  public ogcFeatures(): HonuaOgcFeatures {
    return new HonuaOgcFeatures({ client: this });
  }

  public ogcTiles(): HonuaOgcTiles {
    return new HonuaOgcTiles({ client: this });
  }

  public ogcMaps(): HonuaOgcMaps {
    return new HonuaOgcMaps({ client: this });
  }

  public ogcRecords(): HonuaOgcRecords {
    return new HonuaOgcRecords({ client: this });
  }

  public wms(serviceId: string): HonuaWms {
    return new HonuaWms({ client: this, serviceId });
  }

  public wmts(serviceId: string): HonuaWmts {
    return new HonuaWmts({ client: this, serviceId });
  }

  public ogcProcesses(options: Omit<HonuaOgcProcessesOptions, "client"> = {}): HonuaOgcProcesses {
    return new HonuaOgcProcesses({ ...options, client: this });
  }

  public stac(): HonuaStacSearch {
    return new HonuaStacSearch({ client: this });
  }

  public imageService(serviceId: string): HonuaImageService {
    return new HonuaImageService({ client: this, serviceId });
  }

  public geometryService(): HonuaGeometryService {
    return new HonuaGeometryService({ client: this });
  }

  public geoprocessing(serviceId: string, taskName?: string): HonuaGeoprocessingService {
    return new HonuaGeoprocessingService({ client: this, serviceId, taskName });
  }

  public processRunner(adapter: HonuaProcessAdapter): HonuaProcessRunner {
    return createHonuaProcessRunner(adapter);
  }

  public ogcProcessRunner(options: Omit<HonuaOgcProcessesOptions, "client"> = {}): HonuaProcessRunner {
    return createHonuaProcessRunner(createOgcProcessesAdapter(this.ogcProcesses(options)));
  }

  public geoprocessingRunner(serviceId: string, taskName?: string): HonuaProcessRunner {
    return createHonuaProcessRunner(createGeoServicesGpAdapter(this.geoprocessing(serviceId, taskName)));
  }

  public geospatialGrpcProcessRunner(processClient: GeospatialGrpcProcessClient): HonuaProcessRunner {
    return createHonuaProcessRunner(createGeospatialGrpcProcessAdapter(processClient));
  }

  public wfs(endpointUrl = "/wfs", options: { version?: string } = {}): HonuaWfs {
    const version = options.version ?? "2.0.0";
    const key = `${endpointUrl}\u0000${version}`;
    const cached = this.wfsRootCache.get(key);
    if (cached) return cached;
    const root = new HonuaWfs({ client: this, endpointUrl, version });
    this.wfsRootCache.set(key, root);
    return root;
  }

  public odata(entitySet: string, options: { basePath?: string } = {}): HonuaOdataEntitySet {
    return new HonuaOdataEntitySet({ client: this, entitySet, basePath: options.basePath });
  }

  /** Lazily create (and cache with default options) a Terrain-RGB / Quantized-Mesh client. */
  public terrain(options?: TerrainClientOptions): TerrainClient {
    if (!options) {
      this.defaultTerrainClient ??= new TerrainClient(this);
      return this.defaultTerrainClient;
    }
    return new TerrainClient(this, options);
  }

  /** Create a GeoServices `VectorTileServer` client bound to this client's transport. */
  public vectorTiles(
    serviceId: string,
    options?: Omit<VectorTileServerClientOptions, "serviceId">,
  ): VectorTileServerClient {
    return new VectorTileServerClient(this, { ...options, serviceId });
  }

  /** Lazily create (and cache with default options) a `PrintingTools` GPServer client. */
  public printing(options?: PrintingClientOptions): PrintingClient {
    if (!options) {
      this.defaultPrintingClient ??= new PrintingClient(this);
      return this.defaultPrintingClient;
    }
    return new PrintingClient(this, options);
  }

  /** Lazily create (and cache with default options) a Static Map client sharing this client's transport. */
  public staticMap(options?: Omit<StaticMapClientOptions, "baseUrl" | "client">): StaticMapClient {
    if (!options) {
      this.defaultStaticMapClient ??= new StaticMapClient({ baseUrl: this.baseUrl, client: this });
      return this.defaultStaticMapClient;
    }
    return new StaticMapClient({ baseUrl: this.baseUrl, client: this, ...options });
  }

  /** Lazily create (and cache with default options) a Temporal Data History client. */
  public temporal(options?: TemporalClientOptions): HonuaTemporalClient {
    if (!options) {
      this.defaultTemporalClient ??= new HonuaTemporalClient(this);
      return this.defaultTemporalClient;
    }
    return new HonuaTemporalClient(this, options);
  }

  /** Create a GeoServices `VersionManagementServer` branch-versioning client. */
  public versionManagement(
    serviceId: string,
    options?: Omit<VersionManagementClientOptions, "serviceId">,
  ): VersionManagementClient {
    return new VersionManagementClient(this, { ...options, serviceId });
  }

  /** Lazily create (and cache with default options) a zero-UI 3D Scene catalog & asset client. */
  public scenes(options?: HonuaSceneClientOptions): HonuaSceneClient {
    if (!options) {
      this.defaultScenesClient ??= new HonuaSceneClient(this);
      return this.defaultScenesClient;
    }
    return new HonuaSceneClient(this, options);
  }

  /** Lazily create (and cache with default options) a Spec plan/apply/status client (`/v1/spec/*`). */
  public spec(options?: HonuaSpecClientOptions): HonuaSpecClient {
    if (!options) {
      this.defaultSpecClient ??= new HonuaSpecClient(this);
      return this.defaultSpecClient;
    }
    return new HonuaSpecClient(this, options);
  }

  // ── Compatibility, migration scan & raw pipeline ────────────

  public async listServices(
    formatOrOptions: "json" | "pjson" | HonuaMetadataRequestOptions = "json",
    options: HonuaMetadataRequestOptions = {},
  ): Promise<HonuaServicesResponse> {
    const format = typeof formatOrOptions === "string" ? formatOrOptions : "json";
    const metadataOptions = typeof formatOrOptions === "string" ? options : formatOrOptions;
    return geoServicesWire.listServices(this, format, metadataOptions);
  }

  public async getCompatibility(options: HonuaCompatibilityRequest = {}): Promise<HonuaServerCompatibility> {
    if (!options.refresh && this.serverCompatibilityCache) return this.serverCompatibilityCache;
    const response = await this.requestJson<HonuaApiEnvelope<HonuaServerCapabilitiesResponse>>(
      "GET",
      "/api/v1/admin/capabilities",
      undefined,
      options.signal,
    );
    const compatibility = parseCompatibilityEnvelope(response);
    this.serverCompatibilityCache = compatibility;
    return compatibility;
  }

  public async checkCompatibility(options: HonuaCompatibilityRequest = {}): Promise<HonuaServerCompatibilityStatus> {
    try {
      const compatibility = await this.getCompatibility(options);
      const reasons = evaluateCompatibility(compatibility);
      return {
        supported: reasons.length === 0,
        minimumSupportedServerVersion: HonuaClient.minimumSupportedServerVersion,
        compatibility,
        reasons,
      };
    } catch (error) {
      return {
        supported: false,
        minimumSupportedServerVersion: HonuaClient.minimumSupportedServerVersion,
        reasons: [describeCompatibilityError(error)],
      };
    }
  }

  public async supportsFeature(
    feature: HonuaServerCompatibilityFeature,
    options: HonuaCompatibilityRequest = {},
  ): Promise<boolean> {
    return (await this.getCompatibility(options)).features[feature];
  }

  public scanMigrationSource(request: MigrationInventoryScanRequest): Promise<MigrationSourceInventoryArtifact> {
    const { signal, exportJson, ...body } = request;
    const path = `/api/v1/admin/import/scan${exportJson ? "?export=json" : ""}`;
    return this.requestJson<MigrationSourceInventoryArtifact>(
      "POST",
      path,
      { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      signal,
    );
  }

  public request<T = unknown>(request: HonuaRawRequest): Promise<T> {
    const method: QueryMethod = request.method ?? "GET";
    const params = new URLSearchParams();
    params.set("f", request.responseFormat ?? "json");
    if (request.query) {
      for (const [key, value] of Object.entries(request.query)) {
        params.set(key, String(value));
      }
    }
    const pathWithQuery = mergePathWithQueryParams(normalizePath(request.path), params);
    return this.requestJson<T>(method, pathWithQuery, { headers: request.headers, body: request.body }, request.signal);
  }

  // ── GeoServices & gRPC-Web ──────────────────────────────────

  public getLayerMetadata(
    serviceId: string,
    layerId: number,
    options: HonuaMetadataRequestOptions = {},
  ): Promise<HonuaLayerMetadata> {
    return geoServicesWire.getLayerMetadata(this, serviceId, layerId, options);
  }

  public getFeatureServiceMetadata(
    serviceId: string,
    options: HonuaMetadataRequestOptions = {},
  ): Promise<HonuaServiceMetadata> {
    return geoServicesWire.getFeatureServiceMetadata(this, serviceId, options);
  }

  public getMapServiceMetadata(
    serviceId: string,
    options: HonuaMetadataRequestOptions = {},
  ): Promise<HonuaServiceMetadata> {
    return geoServicesWire.getMapServiceMetadata(this, serviceId, options);
  }

  public getMapLayerMetadata(
    serviceId: string,
    layerId: number,
    options: HonuaMetadataRequestOptions = {},
  ): Promise<HonuaLayerMetadata> {
    return geoServicesWire.getMapLayerMetadata(this, serviceId, layerId, options);
  }

  public describeService(request: {
    readonly serviceId: string;
    readonly pageSize?: number;
    readonly pageToken?: string;
    readonly signal?: AbortSignal;
  }): Promise<DescribeServiceResponse> {
    if (!this.isGrpcWeb) return Promise.reject(new Error("describeService requires transport: grpc-web."));
    return this.grpcChannel.describeService(request);
  }

  public describeLayer(request: {
    readonly serviceId: string;
    readonly layerId: number;
    readonly signal?: AbortSignal;
  }): Promise<DescribeLayerResponse> {
    if (!this.isGrpcWeb) return Promise.reject(new Error("describeLayer requires transport: grpc-web."));
    return this.grpcChannel.describeLayer(request);
  }

  public queryFeatures(request: QueryFeaturesRequest): Promise<HonuaQueryResponse> {
    if (this.transport === "grpc-web") return this.grpcChannel.queryFeatures(request);
    return geoServicesWire.queryFeaturesRest(this, request, this.preferBinary);
  }

  public queryMapLayer(request: MapLayerQueryRequest): Promise<HonuaQueryResponse> {
    return geoServicesWire.queryMapLayer(this, request);
  }

  public applyEdits(request: ApplyEditsRequest): Promise<HonuaApplyEditsResponse> {
    if (this.transport === "grpc-web") return this.grpcChannel.applyEdits(request);
    return geoServicesWire.applyEdits(this, request);
  }

  public async applyServiceEdits(request: ApplyServiceEditsRequest): Promise<HonuaApplyServiceEditsResponse> {
    assertDistinctServiceLayers(request);
    if (this.transport === "grpc-web") return this.grpcChannel.applyServiceEdits(request);
    return geoServicesWire.applyServiceEdits(this, request);
  }

  public queryRelatedRecords(request: QueryRelatedRecordsRequest): Promise<HonuaRelatedRecordsResponse> {
    if (this.transport === "grpc-web") return this.grpcChannel.queryRelatedRecords(request);
    return geoServicesWire.queryRelatedRecords(this, request);
  }

  public queryMapRelatedRecords(request: MapRelatedRecordsRequest): Promise<HonuaRelatedRecordsResponse> {
    return geoServicesWire.queryMapRelatedRecords(this, request);
  }

  public exportMap(request: ExportMapRequest): Promise<HonuaExportMapResponse> {
    return geoServicesWire.exportMap(this, request);
  }

  public getMapLegend(request: MapLegendRequest): Promise<HonuaLegendResponse> {
    return geoServicesWire.getMapLegend(this, request);
  }

  public identifyMap(request: MapIdentifyRequest): Promise<HonuaIdentifyResponse> {
    return geoServicesWire.identifyMap(this, request);
  }

  public findMap(request: MapFindRequest): Promise<HonuaFindResponse> {
    return geoServicesWire.findMap(this, request);
  }

  // ── OGC API Features / Tiles / Maps / Records / Processes ───

  public resolveOgcFeaturesLayout(mode: OgcApiLayoutMode = "honua-facade"): Promise<OgcEndpointLayout> {
    if (mode === "honua-facade") return Promise.resolve(honuaFacadeFeaturesLayout());
    let cached = this.ogcLayoutCache.get(mode);
    if (!cached) {
      cached = resolveOgcEndpointLayout(this, mode).catch((err) => {
        this.ogcLayoutCache.delete(mode);
        throw err;
      });
      this.ogcLayoutCache.set(mode, cached);
    }
    return cached;
  }

  public getOgcFeaturesLanding(request: OgcMetadataRequest = {}): Promise<HonuaOgcLandingResponse> {
    return ogcFeaturesWire.getOgcFeaturesLanding(this, request);
  }

  public getOgcFeaturesConformance(request: OgcMetadataRequest = {}): Promise<HonuaOgcConformanceResponse> {
    return ogcFeaturesWire.getOgcFeaturesConformance(this, request);
  }

  public listOgcCollections(request: OgcMetadataRequest = {}): Promise<HonuaOgcCollectionsResponse> {
    return ogcFeaturesWire.listOgcCollections(this, request);
  }

  public getOgcCollection(request: OgcCollectionRequest): Promise<HonuaOgcCollectionMetadata> {
    return ogcFeaturesWire.getOgcCollection(this, request);
  }

  public getOgcQueryables(request: OgcCollectionRequest): Promise<HonuaOgcQueryablesResponse> {
    return ogcFeaturesWire.getOgcQueryables(this, request);
  }

  public listOgcItems(request: OgcItemsRequest): Promise<HonuaOgcFeatureCollectionResponse> {
    return ogcFeaturesWire.listOgcItems(this, request);
  }

  public aggregateOgcItems(request: OgcAggregateRequest): Promise<HonuaOgcAggregateResponse> {
    return aggregateOgcItems(this, request);
  }

  public queryOgcH3(request: OgcH3Request): Promise<HonuaOgcFeatureCollectionResponse> {
    return ogcFeaturesWire.queryOgcH3(this, request);
  }

  public getOgcItem(request: OgcItemRequest): Promise<HonuaOgcFeatureResponse> {
    return ogcFeaturesWire.getOgcItem(this, request);
  }

  public createOgcItem(request: OgcCreateItemRequest): Promise<HonuaOgcFeatureResponse> {
    return ogcFeaturesWire.createOgcItem(this, request);
  }

  public replaceOgcItem(request: OgcReplaceItemRequest): Promise<HonuaOgcFeatureResponse> {
    return ogcFeaturesWire.replaceOgcItem(this, request);
  }

  public patchOgcItem(request: OgcPatchItemRequest): Promise<HonuaOgcFeatureResponse> {
    return ogcFeaturesWire.patchOgcItem(this, request);
  }

  public deleteOgcItem(request: OgcDeleteItemRequest): Promise<void> {
    return ogcFeaturesWire.deleteOgcItem(this, request);
  }

  public getOgcTilesLanding(request: OgcMetadataRequest = {}): Promise<HonuaOgcLandingResponse> {
    return getOgcTilesLanding(this, request);
  }

  public getOgcTilesConformance(request: OgcMetadataRequest = {}): Promise<HonuaOgcConformanceResponse> {
    return getOgcTilesConformance(this, request);
  }

  public listOgcTileMatrixSets(request: OgcMetadataRequest = {}): Promise<HonuaOgcTileMatrixSetsResponse> {
    return listOgcTileMatrixSets(this, request);
  }

  public getOgcTileMatrixSet(
    request: {
      tileMatrixSetId: string;
      responseFormat?: string;
      extraParams?: Record<string, string | number | boolean>;
    } & HonuaMetadataRequestOptions,
  ): Promise<HonuaOgcTileMatrixSet> {
    return getOgcTileMatrixSet(this, request);
  }

  public listOgcCollectionTilesets(request: OgcTilesetsRequest): Promise<HonuaOgcTilesetsResponse> {
    return listOgcCollectionTilesets(this, request);
  }

  public getOgcCollectionTileset(request: OgcTilesetRequest): Promise<HonuaOgcTilesetMetadata> {
    return getOgcCollectionTileset(this, request);
  }

  public fetchOgcTile(request: OgcTileRequest): Promise<HonuaOgcTileResponse> {
    return fetchOgcTile(this, request);
  }

  public getOgcMapsLanding(request: OgcMetadataRequest = {}): Promise<HonuaOgcLandingResponse> {
    return getOgcMapsLanding(this, request);
  }

  public getOgcMapsConformance(request: OgcMetadataRequest = {}): Promise<HonuaOgcConformanceResponse> {
    return getOgcMapsConformance(this, request);
  }

  public getOgcMapImage(request: OgcMapImageRequest): Promise<HonuaOgcMapImageResponse> {
    return getOgcMapImage(this, request);
  }

  public getOgcRecordsLanding(request: OgcMetadataRequest = {}): Promise<HonuaOgcLandingResponse> {
    return getOgcRecordsLanding(this, request);
  }

  public getOgcRecordsConformance(request: OgcMetadataRequest = {}): Promise<HonuaOgcConformanceResponse> {
    return getOgcRecordsConformance(this, request);
  }

  public listOgcRecordCollections(request: OgcMetadataRequest = {}): Promise<HonuaOgcCollectionsResponse> {
    return listOgcRecordCollections(this, request);
  }

  public getOgcRecordCollection(request: OgcCollectionRequest): Promise<HonuaOgcCollectionMetadata> {
    return getOgcRecordCollection(this, request);
  }

  public searchOgcRecords(request: OgcRecordsSearchRequest): Promise<HonuaOgcRecordsResponse> {
    return searchOgcRecords(this, request);
  }

  public getOgcRecord(request: OgcRecordItemRequest): Promise<HonuaOgcRecordResponse> {
    return getOgcRecord(this, request);
  }

  public fetchOgcRecordsRaw(request: OgcRecordsRawSearchRequest): Promise<Response> {
    return fetchOgcRecordsRaw(this, request);
  }

  public fetchOgcRecordRaw(request: OgcRecordRawItemRequest): Promise<Response> {
    return fetchOgcRecordRaw(this, request);
  }

  public listCatalog(query: HonuaCatalogQuery = {}): Promise<HonuaCatalogPage> {
    return listCatalog(this, query);
  }

  public getCatalogItem(id: string, options: HonuaCatalogRequestOptions = {}): Promise<HonuaCatalogItem> {
    return getCatalogItem(this, id, options);
  }

  public getWmsCapabilities(request: {
    serviceId: string;
    version?: string;
    signal?: AbortSignal;
    maxResponseBytes?: number;
  }): Promise<WmsCapabilities> {
    return getWmsCapabilities(this, request);
  }

  public getWmsMap(request: { serviceId: string } & WmsMapRequest): Promise<HonuaWmsImageResponse> {
    return getWmsMap(this, request);
  }

  public getWmsFeatureInfo<T = Record<string, unknown>>(
    request: { serviceId: string } & WmsFeatureInfoRequest,
  ): Promise<HonuaWmsFeatureInfoResponse<T>> {
    return getWmsFeatureInfo<T>(this, request);
  }

  public getWmsLegend(request: { serviceId: string } & WmsLegendRequest): Promise<HonuaWmsImageResponse> {
    return getWmsLegend(this, request);
  }

  public getWmtsCapabilities(request: {
    serviceId: string;
    version?: string;
    signal?: AbortSignal;
    maxResponseBytes?: number;
  }): Promise<WmtsCapabilities> {
    return getWmtsCapabilities(this, request);
  }

  public fetchWmtsTile(request: { serviceId: string } & WmtsTileRequest): Promise<HonuaWmtsTileResponse> {
    return fetchWmtsTile(this, request);
  }

  public getWmtsFeatureInfo<T = Record<string, unknown>>(
    request: { serviceId: string } & WmtsFeatureInfoRequest,
  ): Promise<HonuaWmtsFeatureInfoResponse<T>> {
    return getWmtsFeatureInfo<T>(this, request);
  }

  public getOgcProcessesLanding(request: OgcMetadataRequest = {}): Promise<HonuaOgcLandingResponse> {
    return getOgcProcessesLanding(this, request);
  }

  public getOgcProcessesConformance(request: OgcMetadataRequest = {}): Promise<HonuaOgcConformanceResponse> {
    return getOgcProcessesConformance(this, request);
  }

  public listOgcProcesses(request: OgcMetadataRequest = {}): Promise<HonuaOgcProcessesResponse> {
    return listOgcProcesses(this, request);
  }

  public getOgcProcess(request: { processId: string } & OgcMetadataRequest): Promise<HonuaOgcProcessDescription> {
    return getOgcProcess(this, request);
  }

  public executeOgcProcess(request: OgcProcessExecuteRequest): Promise<HonuaOgcProcessJobAccepted> {
    return executeOgcProcess(this, request);
  }

  public getOgcProcessJob(request: OgcProcessJobRequest): Promise<HonuaOgcProcessJobStatus> {
    return getOgcProcessJob(this, request);
  }

  public getOgcProcessJobResults(request: OgcProcessJobRequest): Promise<HonuaOgcProcessJobResults> {
    return getOgcProcessJobResults(this, request);
  }

  public cancelOgcProcessJob(request: OgcProcessJobRequest): Promise<HonuaOgcProcessJobStatus> {
    return cancelOgcProcessJob(this, request);
  }

  public getStacLanding(request: OgcMetadataRequest = {}): Promise<HonuaStacLandingResponse> {
    return getStacLanding(this, request);
  }

  public listStacCollections(request: OgcMetadataRequest = {}): Promise<HonuaOgcCollectionsResponse> {
    return listStacCollections(this, request);
  }

  public getStacCollection(request: OgcCollectionRequest): Promise<HonuaOgcCollectionMetadata> {
    return getStacCollection(this, request);
  }

  public getStacItem(request: Parameters<typeof getStacItem>[1]): Promise<HonuaStacItemResponse> {
    return getStacItem(this, request);
  }

  public searchStac(request: StacSearchRequest = {}): Promise<HonuaStacItemCollectionResponse> {
    return searchStac(this, request);
  }

  /** @internal */
  protected ensureConnectClient() {
    return this.grpcChannel.ensureClient();
  }

  /** @internal */
  protected buildConnectAuthInterceptor() {
    return this.grpcChannel.buildAuthInterceptor();
  }

  /** @internal */
  protected buildConnectRetryInterceptor() {
    return this.grpcChannel.buildRetryInterceptor();
  }

  /** @internal */
  protected connectTransportOptions() {
    return this.grpcChannel.buildTransportOptions();
  }

  private callAttachment<T>(
    call: (client: Client<typeof FeatureService>) => Promise<T>,
    options?: { readonly signal?: AbortSignal },
  ): Promise<T> {
    if (!this.isGrpcWeb) return Promise.reject(new Error("Native attachments require transport: grpc-web."));
    return this.grpcChannel.callAttachment(call, options);
  }
}
