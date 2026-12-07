import type { Client, Interceptor } from "@connectrpc/connect";
import type {
  DescribeLayerResponse,
  DescribeServiceResponse,
  FeatureService,
} from "../gen/geospatial/v1/feature_service_pb.js";
import { type GrpcWebRuntimePlugin, getRegisteredGrpcWebRuntime } from "./grpc-runtime-registry.js";
import { guardTransportRequestUrl } from "./http-transport-helpers.js";
import { explainOptionalGrpcLoadFailure } from "./optional-grpc-peer.js";
import {
  type NormalizedRetryOptions,
  resolveGrpcRetryDelayMs,
  shouldRetryGrpcCall,
  sleep,
} from "./request-pipeline.js";
import { buildGrpcTelemetryInterceptor } from "./telemetry-grpc.js";
import type { HonuaTelemetryRecorder, HonuaTelemetrySpanHandle } from "./telemetry-types.js";
import type {
  ApplyEditsRequest,
  ApplyServiceEditsRequest,
  HonuaApplyEditsResponse,
  HonuaApplyServiceEditsResponse,
  HonuaFeature,
  HonuaQueryResponse,
  HonuaRelatedRecordsResponse,
  QueryFeaturesRequest,
  QueryRelatedRecordsRequest,
} from "./types.js";

const CONNECT_SPECIFIER = "@connectrpc/connect";
const CONNECT_WEB_SPECIFIER = "@connectrpc/connect-web";
const FEATURE_SERVICE_SPECIFIER = "../gen/geospatial/v1/feature_service_pb.js";
const GRPC_ADAPTER_SPECIFIER = "./grpc-adapter.js";
const GEOSERVICES_GRPC_BRIDGE_SPECIFIER = "./geoservices-grpc-bridge.js";

type ConnectModule = typeof import("@connectrpc/connect");
type ConnectWebModule = typeof import("@connectrpc/connect-web");
type FeatureServiceModule = typeof import("../gen/geospatial/v1/feature_service_pb.js");
export type GrpcAdapterModule = typeof import("./grpc-adapter.js");

/** Named Connect-RPC client handle owned by {@link HonuaClient}. */
export type HonuaGrpcConnectClient = Client<typeof FeatureService>;

export interface GrpcWebRuntimeHandles {
  readonly createClient: ConnectModule["createClient"];
  readonly createGrpcWebTransport: ConnectWebModule["createGrpcWebTransport"];
  readonly FeatureService: FeatureServiceModule["FeatureService"];
}

function importOptionalGrpcSpecifier(specifier: string): Promise<unknown> {
  return import(/* @vite-ignore */ specifier);
}

function isNamespace(value: unknown): value is Record<string, unknown> {
  return (typeof value === "object" && value !== null) || typeof value === "function";
}

export async function loadDefaultGrpcWebRuntime(): Promise<GrpcWebRuntimeHandles> {
  const [connect, connectWeb, featureService] = await Promise.all([
    importOptionalGrpcSpecifier(CONNECT_SPECIFIER),
    importOptionalGrpcSpecifier(CONNECT_WEB_SPECIFIER),
    importOptionalGrpcSpecifier(FEATURE_SERVICE_SPECIFIER),
  ]);
  if (!isNamespace(connect) || typeof connect.createClient !== "function") {
    throw new Error('The optional peer "@connectrpc/connect" loaded but did not export createClient.');
  }
  if (!isNamespace(connectWeb) || typeof connectWeb.createGrpcWebTransport !== "function") {
    throw new Error('The optional peer "@connectrpc/connect-web" loaded but did not export createGrpcWebTransport.');
  }
  const descriptor = isNamespace(featureService) ? featureService.FeatureService : undefined;
  if (descriptor == null || typeof descriptor !== "object") {
    throw new Error("The gRPC FeatureService descriptor loaded but was not a service descriptor.");
  }
  return {
    createClient: connect.createClient as ConnectModule["createClient"],
    createGrpcWebTransport: connectWeb.createGrpcWebTransport as ConnectWebModule["createGrpcWebTransport"],
    FeatureService: descriptor as FeatureServiceModule["FeatureService"],
  };
}

function isGrpcAdapterModule(value: unknown): value is GrpcAdapterModule {
  if (!isNamespace(value)) return false;
  return (
    typeof value.toProtoQueryRequest === "function" &&
    typeof value.toProtoApplyEditsRequest === "function" &&
    typeof value.fromProtoApplyEditsResponse === "function" &&
    typeof value.fromProtoQueryResponse === "function" &&
    typeof value.wrapConnectError === "function" &&
    typeof value.streamProtoPages === "function"
  );
}

export async function loadDefaultGrpcAdapter(plugin: GrpcWebRuntimePlugin | undefined): Promise<GrpcAdapterModule> {
  if (plugin) return plugin.adapter;
  let loaded: unknown;
  try {
    loaded = await importOptionalGrpcSpecifier(GRPC_ADAPTER_SPECIFIER);
  } catch (error) {
    throw explainOptionalGrpcLoadFailure(error);
  }
  if (!isGrpcAdapterModule(loaded)) {
    throw new Error("HonuaClient gRPC adapter loaded but did not export the query runtime.");
  }
  return loaded;
}

export interface HonuaGrpcChannelConfig {
  readonly baseUrl: string;
  readonly retryOptions: NormalizedRetryOptions | undefined;
  readonly timeoutMs: number | undefined;
  readonly grpcWebRuntime: GrpcWebRuntimePlugin | undefined;
  readonly composeHeaders: () => Promise<Record<string, string>>;
  readonly fetchWithSafeRedirects: (
    url: string,
    init: RequestInit,
    redirectPolicy: "preserve-method",
  ) => Promise<Response>;
  readonly loadRuntime: () => Promise<GrpcWebRuntimeHandles>;
  readonly loadAdapter: () => Promise<GrpcAdapterModule>;
  readonly getOverrideClient?: () => HonuaGrpcConnectClient | undefined;
  readonly telemetry?: HonuaTelemetryRecorder;
}

/** Lazy Connect-RPC / gRPC-Web channel owned by `HonuaClient`. */
export class HonuaGrpcChannel {
  private connectClient: HonuaGrpcConnectClient | undefined;
  private connectClientPromise: Promise<HonuaGrpcConnectClient> | undefined;
  private readonly activeTelemetryHandles = new WeakMap<object, HonuaTelemetrySpanHandle>();

  public constructor(private readonly config: HonuaGrpcChannelConfig) {}

  public get activeClient(): HonuaGrpcConnectClient | undefined {
    return this.config.getOverrideClient?.() ?? this.connectClient;
  }

  public get pendingClientPromise(): Promise<HonuaGrpcConnectClient> | undefined {
    return this.connectClientPromise;
  }

  public resolvePlugin(): GrpcWebRuntimePlugin | undefined {
    return this.config.grpcWebRuntime ?? getRegisteredGrpcWebRuntime();
  }

  public async ensureClient(): Promise<HonuaGrpcConnectClient> {
    const existing = this.activeClient;
    if (existing) return existing;
    let initPromise = this.connectClientPromise;
    if (!initPromise) {
      initPromise = this.config.loadRuntime().then(({ createClient, createGrpcWebTransport, FeatureService }) => {
        const transport = createGrpcWebTransport(this.buildTransportOptions());
        this.connectClient = createClient(FeatureService, transport);
        return this.connectClient;
      });
      this.connectClientPromise = initPromise;
    }
    try {
      return await initPromise;
    } catch (error) {
      if (this.connectClientPromise === initPromise) this.connectClientPromise = undefined;
      throw explainOptionalGrpcLoadFailure(error);
    }
  }

  public async *queryFeaturesStream(request: QueryFeaturesRequest): AsyncGenerator<HonuaFeature[], void, undefined> {
    const { client, grpcAdapter, protoRequest } = await this.prepareQuery(request);
    yield* grpcAdapter.streamProtoPages(
      client.queryFeaturesStream(protoRequest, request.signal ? { signal: request.signal } : undefined),
      protoRequest,
    );
  }

  public async queryFeatures(request: QueryFeaturesRequest): Promise<HonuaQueryResponse> {
    const { client, grpcAdapter, protoRequest } = await this.prepareQuery(request);
    try {
      const response = await client.queryFeatures(
        protoRequest,
        request.signal ? { signal: request.signal } : undefined,
      );
      return grpcAdapter.fromProtoQueryResponse(response, protoRequest) as HonuaQueryResponse;
    } catch (error) {
      throw grpcAdapter.wrapConnectError(error);
    }
  }

  public async applyEdits(request: ApplyEditsRequest): Promise<HonuaApplyEditsResponse> {
    const grpcAdapter = await this.config.loadAdapter();
    const protoRequest = grpcAdapter.toProtoApplyEditsRequest(request);
    const client = await this.ensureClient();
    try {
      const response = await client.applyEdits(protoRequest, request.signal ? { signal: request.signal } : undefined);
      return grpcAdapter.fromProtoApplyEditsResponse(response, protoRequest);
    } catch (error) {
      throw grpcAdapter.wrapConnectError(error);
    }
  }

  public async applyServiceEdits(request: ApplyServiceEditsRequest): Promise<HonuaApplyServiceEditsResponse> {
    const adapter = await this.config.loadAdapter();
    return adapter.applyServiceEditsOverGrpc(adapter, await this.ensureClient(), request);
  }

  public async queryRelatedRecords(request: QueryRelatedRecordsRequest): Promise<HonuaRelatedRecordsResponse> {
    const adapter = await this.config.loadAdapter();
    return adapter.queryRelatedRecordsOverGrpc(adapter, await this.ensureClient(), request);
  }

  public async callAttachment<T>(
    call: (client: Client<typeof FeatureService>) => Promise<T>,
    options?: { readonly signal?: AbortSignal },
  ): Promise<T> {
    options?.signal?.throwIfAborted();
    const [client, adapter] = await Promise.all([this.ensureClient(), this.config.loadAdapter()]);
    try {
      return await call(client);
    } catch (error) {
      throw adapter.wrapConnectError(error);
    }
  }

  public async describeService(request: {
    readonly serviceId: string;
    readonly pageSize?: number;
    readonly pageToken?: string;
    readonly signal?: AbortSignal;
  }): Promise<DescribeServiceResponse> {
    const [client, adapter] = await Promise.all([this.ensureClient(), this.config.loadAdapter()]);
    try {
      return await client.describeService(request, request.signal ? { signal: request.signal } : undefined);
    } catch (error) {
      throw adapter.wrapConnectError(error);
    }
  }

  public async describeLayer(request: {
    readonly serviceId: string;
    readonly layerId: number;
    readonly signal?: AbortSignal;
  }): Promise<DescribeLayerResponse> {
    const [client, adapter] = await Promise.all([this.ensureClient(), this.config.loadAdapter()]);
    try {
      return await client.describeLayer(request, request.signal ? { signal: request.signal } : undefined);
    } catch (error) {
      throw adapter.wrapConnectError(error);
    }
  }

  private async prepareQuery(request: QueryFeaturesRequest) {
    const [client, grpcAdapter] = await Promise.all([this.ensureClient(), this.config.loadAdapter()]);
    const plugin = this.resolvePlugin();
    let normalized = request;
    if (plugin?.normalizeGeoServicesRequest) {
      normalized = plugin.normalizeGeoServicesRequest(request);
    } else {
      const bridge = await importOptionalGrpcSpecifier(GEOSERVICES_GRPC_BRIDGE_SPECIFIER);
      if (isNamespace(bridge) && typeof bridge.normalizeGeoServicesGrpcRequest === "function") {
        normalized = (bridge.normalizeGeoServicesGrpcRequest as (r: QueryFeaturesRequest) => QueryFeaturesRequest)(
          request,
        );
      }
    }
    return { client, grpcAdapter, protoRequest: grpcAdapter.toProtoQueryRequest(normalized) };
  }

  public buildAuthInterceptor(): Interceptor {
    return (next) => async (req) => {
      const headers = await this.config.composeHeaders();
      for (const [key, value] of Object.entries(headers)) {
        req.header.set(key, value);
      }
      return next(req);
    };
  }

  public buildRetryInterceptor(): Interceptor {
    return (next) => async (req) => {
      if (req.stream || !this.config.retryOptions) return next(req);
      const { REPLAY_SAFE_GRPC_METHODS } = await this.config.loadAdapter();
      if (!REPLAY_SAFE_GRPC_METHODS.has(req.method?.name ?? "")) return next(req);
      const telemetryHandle = this.activeTelemetryHandles.get(req);
      return executeWithGrpcRetries(this.config.retryOptions, () => next(req), {
        signal: req.signal,
        onRetry: telemetryHandle ? (error) => telemetryHandle.recordRetry?.(error) : undefined,
      });
    };
  }

  public buildTelemetryInterceptor(): Interceptor {
    const telemetry = this.config.telemetry;
    if (!telemetry) return (next) => (req) => next(req);
    return buildGrpcTelemetryInterceptor(telemetry, this.activeTelemetryHandles) as Interceptor;
  }

  public buildTransportOptions() {
    const interceptors: Interceptor[] = [this.buildAuthInterceptor()];
    if (this.config.retryOptions) interceptors.unshift(this.buildRetryInterceptor());
    if (this.config.telemetry) interceptors.unshift(this.buildTelemetryInterceptor());
    return {
      baseUrl: this.config.baseUrl,
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const resolvedUrl = guardTransportRequestUrl(this.config.baseUrl, rawUrl);
        const requestInit: RequestInit =
          input instanceof Request
            ? { method: input.method, headers: input.headers, body: input.body, signal: input.signal, ...init }
            : (init ?? {});
        return this.config.fetchWithSafeRedirects(resolvedUrl, requestInit, "preserve-method");
      },
      interceptors,
      ...(this.config.timeoutMs !== undefined ? { defaultTimeoutMs: this.config.timeoutMs } : {}),
    };
  }
}

async function executeWithGrpcRetries<T>(
  retryOptions: NormalizedRetryOptions,
  invoke: () => Promise<T>,
  options: { readonly signal?: AbortSignal; readonly onRetry?: (error: unknown) => void },
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    const settled = await tryGrpcInvocation(invoke);
    if (settled.ok) return settled.value;
    if (!shouldRetryGrpcCall(retryOptions, attempt, settled.error, options.signal?.aborted === true)) {
      throw settled.error;
    }
    await sleep(resolveGrpcRetryDelayMs(retryOptions, attempt, settled.error), options.signal);
    options.onRetry?.(settled.error);
  }
}

async function tryGrpcInvocation<T>(
  invoke: () => Promise<T>,
): Promise<{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown }> {
  try {
    return { ok: true, value: await invoke() };
  } catch (error) {
    return { ok: false, error };
  }
}
