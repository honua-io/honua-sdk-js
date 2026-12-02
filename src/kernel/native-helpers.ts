/**
 * Native-first progressive-disclosure helpers for {@link HonuaKernel}:
 * 1-call `honua.mount()`, cloud-native locators (`pmtiles`, `geoparquet`, `cog`),
 * gRPC-first `honua.layer()` resolution, and automatic WGS84/4326 CRS selection
 * for MapLibre vector mounts.
 *
 * @module
 */
import type { ConnectProtocolHint, ConnectResolvedProtocol } from "../connect.js";
import type { Query, SourceId } from "../contract/types.js";
import { HonuaDiscoveryError } from "../core/errors.js";
import type { FeaturePopupRenderer, FeatureTooltipRenderer } from "../map/feature-overlays.js";
import type { MountViewportQueryOption } from "../map/viewport-query.js";
import type { VisualizationPresetResult } from "../map/visualization-preset-types.js";
import type { QueryExecutionPlanV1 } from "../query-planner/types.js";
import { resolveKernelLayerUrl } from "./fluent-locators.js";
import type {
  ConnectLocator,
  ConnectionInspection,
  HonuaKernel,
  HonuaKernelConnectOptions,
  HonuaKernelConnection,
} from "./index.js";
import type { MountOptions, MountedMap, MountedMapRefreshOptions, RendererKind, RendererTarget } from "./renderer.js";

const INVALID_ENDPOINT = "invalid-endpoint" as const;

const CRS_AUTO_4326_PROTOCOLS = new Set<ConnectResolvedProtocol>([
  "geoservices-feature-service",
  "geoservices-map-service",
  "grpc",
]);

const TILE_OR_RASTER_PROTOCOLS = new Set<ConnectResolvedProtocol>(["pmtiles", "ogc-tiles", "ogc-maps", "wms", "wmts"]);

/** Any source input accepted by {@link HonuaKernel.mount}. */
export type HonuaMountSource<T = Record<string, unknown>> =
  | string
  | URL
  | ConnectLocator
  | HonuaKernelConnection<T>
  | PromiseLike<HonuaKernelConnection<T>>;

/** Progressive-disclosure options for one-call {@link HonuaKernel.mount}. */
export interface KernelMountOptions<
  T = Record<string, unknown>,
  TKind extends RendererKind = RendererKind,
  TRaw = unknown,
  TRendererOptions = unknown,
> extends MountOptions<T, TKind, TRaw, TRendererOptions> {
  /** Layer/source URL, locator, active connection, or pending connection promise (e.g. `honua.layer(...)`). */
  readonly source: HonuaMountSource<T>;
  /** Convenience row cap applied when `query` is omitted or has no `pagination.limit`. */
  readonly limit?: number;
  /** Optional debounced viewport pan/zoom requery configuration for MapLibre GeoJSON mounts. */
  readonly viewportQuery?: MountViewportQueryOption<T>;
  /** Optional connection options used when `source` is a URL or locator. */
  readonly connectOptions?: HonuaKernelConnectOptions;
  /** Optional compiled visualization preset from `buildVisualizationPreset()` (`cluster`, `heatmap`, `choropleth`). */
  readonly visualization?: VisualizationPresetResult;
  /** Optional declarative 1-line click popup formatter for mounted layers. */
  readonly popup?: FeaturePopupRenderer;
  /** Optional declarative 1-line hover tooltip formatter for mounted layers. */
  readonly tooltip?: FeatureTooltipRenderer;
}

/** Native-first cloud-native & progressive-disclosure methods mixed into {@link HonuaKernel}. */
export interface HonuaKernelNativeMethods {
  pmtiles<T = Record<string, unknown>>(
    url: string | URL,
    options?: HonuaKernelConnectOptions,
  ): Promise<HonuaKernelConnection<T>>;
  geoparquet<T = Record<string, unknown>>(
    url: string | URL,
    options?: HonuaKernelConnectOptions,
  ): Promise<HonuaKernelConnection<T>>;
  cog<T = Record<string, unknown>>(
    url: string | URL,
    options?: HonuaKernelConnectOptions,
  ): Promise<HonuaKernelConnection<T>>;
  mount<
    T = Record<string, unknown>,
    TKind extends RendererKind = RendererKind,
    TRaw = unknown,
    TRendererOptions = unknown,
  >(
    target: RendererTarget,
    options: KernelMountOptions<T, TKind, TRaw, TRendererOptions>,
  ): Promise<MountedMap<TKind, TRaw>>;
}

/** Resolve a native gRPC locator for {@link HonuaKernel.layer} while preserving full FeatureServer URLs. */
export function buildGrpcLayerLocator(baseUrl: string | undefined, serviceId: string, layerId: number): ConnectLocator {
  const resolvedUrl = resolveKernelLayerUrl(baseUrl, serviceId, layerId);
  const trimmed = serviceId.trim();
  if (/^https?:\/\//iu.test(trimmed)) {
    return { url: resolvedUrl, protocol: "grpc" };
  }
  return { url: baseUrl!, protocol: "grpc", serviceId: trimmed, layerId };
}

/** Resolve an absolute or baseUrl-relative cloud-native asset locator. */
export function resolveCloudNativeLocator(
  baseUrl: string | undefined,
  url: string | URL,
  protocol: ConnectProtocolHint,
): ConnectLocator {
  const raw = typeof url === "string" ? url.trim() : url.toString().trim();
  if (!raw) {
    throw new HonuaDiscoveryError(INVALID_ENDPOINT, `${protocol}() requires a non-empty URL.`);
  }
  if (/^(https?|pmtiles):\/\//iu.test(raw)) {
    return { url: raw, protocol };
  }
  if (!baseUrl) {
    throw new HonuaDiscoveryError(
      INVALID_ENDPOINT,
      `${protocol}() requires an absolute URL or createHonua({ baseUrl }).`,
    );
  }
  const normalizedPath = raw.startsWith("/") ? raw : `/${raw}`;
  return { url: `${baseUrl}${normalizedPath}`, protocol };
}

function isKernelConnection<T>(value: unknown): value is HonuaKernelConnection<T> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as HonuaKernelConnection<T>).inspect === "function" &&
    typeof (value as HonuaKernelConnection<T>).mount === "function"
  );
}

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return typeof value === "object" && value !== null && typeof (value as PromiseLike<T>).then === "function";
}

function isQueryExecutionPlan(value: unknown): value is QueryExecutionPlanV1 {
  return typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "honua.query-plan";
}

function normalizeQuickMountLimit(limit: number | undefined): number | undefined {
  if (limit === undefined) return undefined;
  if (!Number.isInteger(limit) || limit < 1) {
    throw new RangeError("honua.mount() limit must be a positive integer.");
  }
  return limit;
}

/** Build the default query for one-call `honua.mount()`, auto-selecting WGS84/4326 for MapLibre. */
export function buildQuickMountQuery<T>(
  input: {
    readonly query?: Readonly<Query<T>> | QueryExecutionPlanV1;
    readonly limit?: number;
  },
  rendererKind: RendererKind,
  protocol: ConnectResolvedProtocol,
): Readonly<Query<T>> | QueryExecutionPlanV1 | undefined {
  if (isQueryExecutionPlan(input.query)) return input.query;
  const limit = normalizeQuickMountLimit(input.limit);
  if (input.query === undefined && limit === undefined && TILE_OR_RASTER_PROTOCOLS.has(protocol)) {
    return undefined;
  }
  const baseQuery: Readonly<Query<T>> = input.query ?? {};
  const needsAuto4326 =
    rendererKind === "maplibre" && CRS_AUTO_4326_PROTOCOLS.has(protocol) && baseQuery.crs === undefined;
  const pagination =
    limit !== undefined && baseQuery.pagination?.limit === undefined
      ? { ...baseQuery.pagination, limit }
      : baseQuery.pagination;
  return {
    ...baseQuery,
    ...(baseQuery.includeGeometry === undefined ? { includeGeometry: true } : {}),
    ...(needsAuto4326 ? { crs: 4326 } : {}),
    ...(pagination !== undefined ? { pagination } : {}),
  };
}

async function resolveMountConnection<T>(
  kernel: HonuaKernel,
  source: HonuaMountSource<T>,
  connectOptions?: HonuaKernelConnectOptions,
): Promise<{ readonly connection: HonuaKernelConnection<T>; readonly createdHere: boolean }> {
  if (isPromiseLike<HonuaKernelConnection<T>>(source)) {
    return { connection: await source, createdHere: false };
  }
  if (isKernelConnection<T>(source)) {
    return { connection: source, createdHere: false };
  }
  return { connection: await kernel.connect<T>(source, connectOptions), createdHere: true };
}

function wrapOwnedMountConnection<TKind extends RendererKind, TRaw, T>(
  mounted: MountedMap<TKind, TRaw>,
  connection: HonuaKernelConnection<T>,
): MountedMap<TKind, TRaw> {
  let disposePromise: Promise<void> | undefined;
  const dispose = (): Promise<void> => {
    disposePromise ??= (async () => {
      try {
        await mounted.dispose();
      } finally {
        await connection.dispose();
      }
    })();
    return disposePromise;
  };
  return Object.freeze({
    id: mounted.id,
    renderer: mounted.renderer,
    raw: (kind: TKind) => mounted.raw(kind),
    ready: mounted.ready,
    diagnostics: mounted.diagnostics,
    refresh: (refreshOptions?: MountedMapRefreshOptions) => mounted.refresh(refreshOptions),
    dispose,
    [Symbol.asyncDispose]: () => dispose(),
  });
}

function resolveMountSourceId<T>(
  connection: HonuaKernelConnection<T>,
  inspection: ConnectionInspection,
  options: { readonly sourceId?: SourceId; readonly query?: Readonly<Query<T>> | QueryExecutionPlanV1 },
): SourceId | undefined {
  if (options.sourceId !== undefined) return options.sourceId;
  if (isQueryExecutionPlan(options.query)) return undefined;
  try {
    connection.source();
    return undefined;
  } catch {
    return inspection.sources[0]?.descriptor.id;
  }
}

function resolveKernelRendererOptions<TRendererOptions>(options: {
  readonly rendererOptions?: TRendererOptions;
  readonly viewportQuery?: unknown;
  readonly visualization?: VisualizationPresetResult;
  readonly popup?: FeaturePopupRenderer;
  readonly tooltip?: FeatureTooltipRenderer;
}): TRendererOptions | undefined {
  const { rendererOptions, viewportQuery, visualization, popup, tooltip } = options;
  if (viewportQuery === undefined && visualization === undefined && popup === undefined && tooltip === undefined) {
    return rendererOptions;
  }
  const base =
    rendererOptions && typeof rendererOptions === "object" ? (rendererOptions as Record<string, unknown>) : {};
  return {
    ...base,
    ...(viewportQuery !== undefined ? { viewportQuery } : {}),
    ...(visualization !== undefined ? { visualization } : {}),
    ...(popup !== undefined ? { popup } : {}),
    ...(tooltip !== undefined ? { tooltip } : {}),
  } as TRendererOptions;
}

function prepareKernelMountRequest<T, TKind extends RendererKind, TRaw, TRendererOptions>(
  options: KernelMountOptions<T, TKind, TRaw, TRendererOptions>,
) {
  const {
    source,
    limit,
    viewportQuery: _vq,
    connectOptions,
    visualization: _vis,
    popup: _p,
    tooltip: _t,
    ...mountOptions
  } = options;
  const rendererOptions = resolveKernelRendererOptions(options);
  const connectOpts =
    mountOptions.signal && !connectOptions?.signal
      ? { ...connectOptions, signal: mountOptions.signal }
      : connectOptions;
  return { source, limit, connectOpts, mountOptions, rendererOptions };
}

/** One-call progressive-disclosure mount: connect/await source, inspect, auto-4326, mount, await ready. */
export async function mountSourceOnKernel<
  T = Record<string, unknown>,
  TKind extends RendererKind = RendererKind,
  TRaw = unknown,
  TRendererOptions = unknown,
>(
  kernel: HonuaKernel,
  target: RendererTarget,
  options: KernelMountOptions<T, TKind, TRaw, TRendererOptions>,
): Promise<MountedMap<TKind, TRaw>> {
  const { source, limit, connectOpts, mountOptions, rendererOptions } = prepareKernelMountRequest(options);
  const { connection, createdHere } = await resolveMountConnection(kernel, source, connectOpts);
  let mounted: MountedMap<TKind, TRaw> | undefined;
  try {
    const inspection = await connection.inspect(mountOptions.signal ? { signal: mountOptions.signal } : undefined);
    const sourceId = resolveMountSourceId(connection, inspection, mountOptions);
    const query = buildQuickMountQuery(
      { query: mountOptions.query, limit },
      mountOptions.renderer.kind,
      inspection.protocol,
    );
    mounted = await connection.mount(target, {
      ...mountOptions,
      ...(rendererOptions !== undefined ? { rendererOptions } : {}),
      ...(sourceId !== undefined ? { sourceId } : {}),
      ...(query !== undefined ? { query } : {}),
    });
    await mounted.ready;
    return createdHere ? wrapOwnedMountConnection(mounted, connection) : mounted;
  } catch (error) {
    if (mounted) await mounted.dispose().catch(() => undefined);
    if (createdHere) await connection.dispose().catch(() => undefined);
    throw error;
  }
}
