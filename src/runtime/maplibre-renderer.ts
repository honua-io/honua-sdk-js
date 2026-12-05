import type { Query, Source } from "../contract/types.js";
import type {
  RendererAdapter,
  RendererMountRequest,
  RendererOwnership,
  RendererSession,
  RendererTarget,
} from "../kernel/renderer.js";
import {
  type AutomaticMapLibreDiagnostic,
  type AutomaticMapLibrePlan,
  type ExplainAutomaticMapLibreOptions,
  HonuaAutomaticMapLibreStrategyError,
  type MountedAutomaticMapLibreSource,
  explainAutomaticSourceToMapLibre,
  mountAutomaticSourceToMapLibre,
} from "../map/automatic-source-strategy.js";
import {
  type FeatureOverlaysMap,
  type FeaturePopupRenderer,
  type FeatureTooltipRenderer,
  attachFeatureOverlays,
} from "../map/feature-overlays.js";
import { HonuaMapLibreSourceAdapterError, type SourceToMapLibreMap } from "../map/source-to-maplibre.js";
import {
  type MapLibreArtifactMountSpec,
  findMapLibreArtifactConflict,
  mountMapLibreArtifactsTransactional,
} from "../map/strategy-engine.js";
import {
  type MountViewportQueryOption,
  type ViewportBoundsLike,
  attachOptionalViewportQuery,
} from "../map/viewport-query.js";
import type { VisualizationPresetResult } from "../map/visualization-preset-types.js";
import type { ExecuteQueryPlanOptions } from "../query-planner/types.js";
import {
  assertReadinessHost,
  disposeMapLibreResources,
  firstUsableFrame,
  isStyleLoadingError,
  throwIfAborted,
  waitForMapEvent,
  waitUntilStyleReady,
} from "./maplibre-renderer-readiness.js";
import type { OfflineRegionTileHandler } from "./offline-region-protocol.js";
import type { MaplibreProtocolRegistrar, PmtilesProtocolModuleLike } from "./pmtiles-protocol.js";
import { registerMaplibreProtocol, styleUsesProtocolScheme } from "./protocol-registry-core.js";

const OFFLINE_REGION_PROTOCOL_SCHEME = "honua-offline";
const PMTILES_PROTOCOL_SCHEME = "pmtiles";

/** MapLibre module slice consumed from the caller-injected optional peer. */
export interface MapLibreRendererPeer {
  /** Runtime-validated so the real MapLibre constructor remains structurally injectable. */
  readonly Map?: unknown;
  readonly addProtocol?: unknown;
  readonly removeProtocol?: unknown;
  readonly default?: unknown;
}

interface ResolvedMapLibreRendererPeer {
  readonly Map?: new (options: Readonly<Record<string, unknown>>) => unknown;
  readonly addProtocol?: (scheme: string, handler: unknown) => void;
  readonly removeProtocol?: (scheme: string) => void;
}

/** Host slice added to the existing source-mutation contract for lifecycle readiness. */
export interface MapLibreRendererMap extends SourceToMapLibreMap {
  loaded?(): boolean;
  /** Mirrors MapLibre v5, which returns void after the style has been destroyed. */
  isStyleLoaded?(): boolean | void;
  isSourceLoaded?(sourceId: string): boolean | void;
  getStyle?(): unknown;
  once?(event: string, listener: () => void): unknown;
  on?(event: string, listener: () => void): unknown;
  off?(event: string, listener: () => void): unknown;
  getBounds?(): ViewportBoundsLike | null | undefined;
  getZoom?(): number;
  triggerRepaint?(): void;
  remove?(): void;
}

export interface MapLibreRendererFactoryOptions {
  /** Inject PMTiles only when PMTiles sources are expected; no package is loaded implicitly. */
  readonly pmtiles?: PmtilesProtocolModuleLike;
}

/** Adapter-specific construction and automatic-strategy controls. */
export interface MapLibreRendererOptions extends Omit<ExplainAutomaticMapLibreOptions, "queryPlan" | "visualization"> {
  /** Map-constructor options for an owned selector/element target; invalid for an existing map host. */
  readonly mapOptions?: Readonly<Record<string, unknown>>;
  /** Defaults to `render`; GeoJSON mounts wait for their source when the host exposes source readiness. */
  readonly firstFrameEvent?: "render" | "idle";
  /**
   * Tile handler for a style that addresses a persisted offline region.
   *
   * Registered before an owned map is constructed, but only when the style
   * actually references the `offline-region://` scheme. A style that references
   * it without a handler fails construction instead of rendering blank tiles.
   */
  readonly offlineRegion?: { readonly tileHandler: OfflineRegionTileHandler };
  /** Optional debounced viewport pan/zoom requery configuration for `geojson-query` mounts. */
  readonly viewportQuery?: MountViewportQueryOption<Record<string, unknown>>;
  /** Optional compiled visualization preset from `buildVisualizationPreset()` (`cluster`, `heatmap`, `choropleth`). */
  readonly visualization?: VisualizationPresetResult;
  /** Optional declarative 1-line click popup formatter for mounted layers. */
  readonly popup?: FeaturePopupRenderer;
  /** Optional declarative 1-line hover tooltip formatter for mounted layers. */
  readonly tooltip?: FeatureTooltipRenderer;
}

const EMPTY_STYLE = Object.freeze({
  version: 8 as const,
  sources: Object.freeze({}),
  layers: Object.freeze([]),
});

/**
 * Create an executable MapLibre adapter without importing `maplibre-gl`.
 * The supplied module is retained only on this adapter instance. `style` and
 * `rendererOptions.mapOptions` configure owned map construction; an existing
 * map must already carry its caller-owned construction state.
 */
export function maplibreRenderer(
  peer: MapLibreRendererPeer,
  options: MapLibreRendererFactoryOptions = {},
): RendererAdapter<"maplibre", MapLibreRendererMap, MapLibreRendererOptions> {
  const maplibre = maplibrePeer(peer);
  const pmtiles = options.pmtiles;
  return Object.freeze({
    kind: "maplibre" as const,
    environments: Object.freeze(["browser" as const]),
    peer,
    defaultOwnership(target: RendererTarget): RendererOwnership {
      return isMapHost(target) ? "borrowed" : "owned";
    },
    async mount<T>(
      target: RendererTarget,
      request: RendererMountRequest<T, MapLibreRendererOptions>,
    ): Promise<RendererSession<MapLibreRendererMap>> {
      const rendererOptions = request.rendererOptions ?? {};
      if (
        styleUsesProtocolScheme(
          request.style as { sources?: Record<string, unknown> } | undefined,
          OFFLINE_REGION_PROTOCOL_SCHEME,
        )
      ) {
        await registerOfflineRegionForMount(maplibre, rendererOptions.offlineRegion);
      }
      const host = resolveMapHost(maplibre, target, request, rendererOptions);
      const map = host.map;
      try {
        await waitUntilStyleReady(host, request.signal);
        const autoOpts = resolveAutomaticOptions(rendererOptions);
        let queryPlan = request.queryPlan;
        const initial = explainRendererMount(request, autoOpts, queryPlan);
        let plan = initial.plan;
        if (initial.needsQueryPlan) {
          queryPlan = await request.planQuery();
          plan = explainAutomaticSourceToMapLibre(request.source, { ...autoOpts, queryPlan });
        }
        if (plan.selected?.strategy.startsWith("pmtiles")) {
          await registerPmtilesForMount(maplibre, pmtiles);
        }
        const mountOptions = {
          ...autoOpts,
          ...(queryPlan === undefined ? {} : { queryPlan }),
          ...request.execution,
          signal: request.signal,
        };
        const { mounted, sourceMap } = await mountRendererSource(host, request.source, {
          plan,
          options: mountOptions,
        });
        const artifacts = { map, mounted, sourceMap, event: rendererOptions.firstFrameEvent ?? "render" } as const;
        const cleanups = attachMountedFeatures(artifacts, request, { rendererOptions, queryPlan });
        if (host.owned) cleanups.push(() => map.remove?.());
        return createRendererSession(artifacts, request, cleanups);
      } catch (error) {
        rollbackOwnedHost(host, error);
        throw error;
      }
    },
  });
}

function registerOfflineRegionForMount(
  maplibre: ResolvedMapLibreRendererPeer,
  offlineRegion: MapLibreRendererOptions["offlineRegion"],
): Promise<void> {
  const registrar = protocolRegistrar(maplibre);
  if (offlineRegion === undefined || registrar === undefined) {
    throw new TypeError(
      "Rendering an offline-region style requires caller-injected MapLibre and a rendererOptions.offlineRegion tile handler.",
    );
  }
  return registerMaplibreProtocol({
    scheme: OFFLINE_REGION_PROTOCOL_SCHEME,
    createHandler: () => offlineRegion.tileHandler,
    maplibre: registrar,
  });
}

function explainRendererMount<T>(
  request: RendererMountRequest<T, MapLibreRendererOptions>,
  autoOpts: ExplainAutomaticMapLibreOptions,
  queryPlan: RendererMountRequest<T, MapLibreRendererOptions>["queryPlan"],
) {
  const plan = explainAutomaticSourceToMapLibre(request.source, {
    ...autoOpts,
    ...(queryPlan === undefined ? {} : { queryPlan }),
  });
  const queryCandidate = plan.candidates.find((candidate) => candidate.strategy === "geojson-query");
  if (queryPlan !== undefined && queryCandidate?.reason === "plan-context-mismatch") {
    throw new HonuaAutomaticMapLibreStrategyError(
      "stale-plan",
      "The accepted query plan no longer matches the mounted source.",
    );
  }
  if (request.queryIntent === "explicit" && plan.selected !== undefined && plan.selected.strategy !== "geojson-query") {
    throw new HonuaAutomaticMapLibreStrategyError(
      "no-eligible-strategy",
      `The selected ${plan.selected.strategy} strategy cannot apply the explicit query. Select the geojson-query override or omit the query.`,
    );
  }
  return { plan, needsQueryPlan: plan.selected === undefined && queryCandidate?.reason === "missing-query-plan" };
}

interface RendererArtifacts {
  readonly map: MapLibreRendererMap;
  readonly event: "render" | "idle";
  readonly mounted: MountedAutomaticMapLibreSource;
  readonly sourceMap: SourceToMapLibreMap;
}

function attachMountedFeatures<T>(
  { map, mounted, sourceMap }: RendererArtifacts,
  request: RendererMountRequest<T, MapLibreRendererOptions>,
  {
    rendererOptions,
    queryPlan,
  }: {
    readonly rendererOptions: MapLibreRendererOptions;
    readonly queryPlan: RendererMountRequest<T, MapLibreRendererOptions>["queryPlan"];
  },
): (() => void)[] {
  const cleanupMount = () => disposeTrackedMount(mounted, sourceMap);
  const cleanups: (() => void)[] = [];
  try {
    const overlays = attachOptionalOverlays(map, mounted.layerIds, rendererOptions);
    if (overlays) cleanups.push(() => overlays.dispose());
    const viewportHandle =
      mounted.strategy === "geojson-query"
        ? attachOptionalViewportQuery(sourceMap, request.source, {
            ...viewportBaseQueryFromPlan<T>(queryPlan),
            sourceId: mounted.sourceId,
            option: rendererOptions.viewportQuery as MountViewportQueryOption<T> | undefined,
            signal: request.signal,
          })
        : undefined;
    if (viewportHandle) cleanups.push(() => viewportHandle.dispose());
  } catch (error) {
    try {
      disposeMapLibreResources([...cleanups, cleanupMount]);
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "MapLibre attachment and rollback failed");
    }
    throw error;
  }
  cleanups.push(cleanupMount);
  return cleanups;
}

function createRendererSession<T>(
  frame: RendererArtifacts,
  request: RendererMountRequest<T, MapLibreRendererOptions>,
  cleanups: readonly (() => void)[],
): RendererSession<MapLibreRendererMap> {
  const { map, mounted } = frame;
  const frameController = new AbortController();
  const sessionSignal = combineSignals(request.signal, frameController.signal);
  let disposePromise: Promise<void> | undefined;
  const dispose = (): Promise<void> => {
    if (disposePromise !== undefined) return disposePromise;
    disposePromise = Promise.resolve().then(() => disposeMapLibreResources(cleanups));
    frameController.abort();
    return disposePromise;
  };
  const ready = firstUsableFrame(map, frame, sessionSignal).catch(async (error: unknown) => {
    try {
      await dispose();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "MapLibre readiness and rollback failed");
    }
    throw error;
  });
  return {
    raw: map,
    diagnostics: mounted.diagnostics as readonly AutomaticMapLibreDiagnostic[],
    ready,
    async refresh(refreshOptions = {}) {
      const signal = combineSignals(sessionSignal, refreshOptions.signal);
      throwIfAborted(signal);
      await mounted.refresh({ ...request.execution, signal });
      await firstUsableFrame(map, frame, signal);
    },
    dispose,
  };
}

async function registerPmtilesForMount(
  maplibre: ResolvedMapLibreRendererPeer,
  pmtiles: PmtilesProtocolModuleLike | undefined,
): Promise<void> {
  const registrar = protocolRegistrar(maplibre);
  if (pmtiles === undefined || registrar === undefined) {
    throw new HonuaAutomaticMapLibreStrategyError(
      "no-eligible-strategy",
      "PMTiles mounting requires caller-injected MapLibre and PMTiles protocol peers.",
    );
  }
  await registerMaplibreProtocol({
    scheme: PMTILES_PROTOCOL_SCHEME,
    maplibre: registrar,
    createHandler: () => new pmtiles.Protocol({ metadata: true }).tile,
  });
}

function viewportBaseQueryFromPlan<T>(plan: RendererMountRequest<T, MapLibreRendererOptions>["queryPlan"]): {
  readonly query?: Readonly<Omit<Query<T>, "signal">>;
  readonly limit?: number;
} {
  const irQuery = plan?.ir.query;
  if (!irQuery) return {};
  const query: Omit<Query<T>, "signal"> = {
    ...(irQuery.where ? { where: irQuery.where.expression } : {}),
    ...(irQuery.filter ? { filter: irQuery.filter } : {}),
    ...(irQuery.temporalFilter ? { temporalFilter: irQuery.temporalFilter } : {}),
    ...(irQuery.fields ? { fields: [...irQuery.fields] } : {}),
    ...(irQuery.ids ? { ids: [...irQuery.ids] } : {}),
    ...(irQuery.orderBy ? { orderBy: [...irQuery.orderBy] } : {}),
    ...(irQuery.includeGeometry !== undefined ? { includeGeometry: irQuery.includeGeometry } : {}),
    ...(irQuery.crs !== undefined ? { crs: irQuery.crs } : {}),
  };
  return {
    query,
    ...(irQuery.pagination?.limit !== undefined ? { limit: irQuery.pagination.limit } : {}),
  };
}

function rollbackOwnedHost(host: { readonly map: MapLibreRendererMap; readonly owned: boolean }, error: unknown): void {
  if (!host.owned) return;
  try {
    host.map.remove?.();
  } catch (cleanupError) {
    throw new AggregateError([error, cleanupError], "MapLibre mount and owned-host rollback failed");
  }
}

function resolveAutomaticOptions(options: MapLibreRendererOptions): ExplainAutomaticMapLibreOptions {
  const {
    mapOptions: _mapOptions,
    firstFrameEvent: _firstFrameEvent,
    viewportQuery: _viewportQuery,
    popup: _popup,
    tooltip: _tooltip,
    visualization,
    ...automatic
  } = options;
  if (visualization === undefined) return automatic;
  if (typeof visualization !== "object" || visualization === null || !("renderer" in visualization)) {
    throw new TypeError("Pass a compiled preset from buildVisualizationPreset() to maplibreRenderer visualization.");
  }
  return { ...automatic, visualization };
}

function attachOptionalOverlays(
  map: MapLibreRendererMap,
  layerIds: readonly string[],
  options: MapLibreRendererOptions,
): { dispose(): void } | undefined {
  if (!options.popup && !options.tooltip) return undefined;
  return attachFeatureOverlays(map as unknown as FeatureOverlaysMap, layerIds, {
    popup: options.popup,
    tooltip: options.tooltip,
  });
}

function maplibrePeer(value: MapLibreRendererPeer): ResolvedMapLibreRendererPeer {
  if (typeof value !== "object" || value === null) throw new TypeError("maplibreRenderer() requires an injected peer.");
  const fallback =
    value.default !== null && typeof value.default === "object" ? (value.default as MapLibreRendererPeer) : undefined;
  const MapConstructor = fallback?.Map ?? value.Map;
  const addProtocol = value.addProtocol ?? fallback?.addProtocol;
  const removeProtocol = value.removeProtocol ?? fallback?.removeProtocol;
  return Object.freeze({
    ...(typeof MapConstructor === "function" ? { Map: MapConstructor as ResolvedMapLibreRendererPeer["Map"] } : {}),
    ...(typeof addProtocol === "function"
      ? { addProtocol: addProtocol as ResolvedMapLibreRendererPeer["addProtocol"] }
      : {}),
    ...(typeof removeProtocol === "function"
      ? { removeProtocol: removeProtocol as ResolvedMapLibreRendererPeer["removeProtocol"] }
      : {}),
  });
}

/**
 * Adapt the injected peer to the shared protocol registrar, or report that it
 * cannot register protocols. This adapter never imports `maplibre-gl` itself, so
 * an absent `addProtocol` is a caller-visible failure rather than a lazy import.
 */
function protocolRegistrar(peer: ResolvedMapLibreRendererPeer): MaplibreProtocolRegistrar | undefined {
  const addProtocol = peer.addProtocol;
  if (typeof addProtocol !== "function") return undefined;
  const removeProtocol = peer.removeProtocol;
  return {
    addProtocol: (scheme: string, handler: unknown) => addProtocol(scheme, handler),
    ...(typeof removeProtocol === "function" ? { removeProtocol: (scheme: string) => removeProtocol(scheme) } : {}),
  };
}

/**
 * MapLibre reads a string container as an element id, while the kernel accepts
 * a selector or an element (`connection.mount("#map", ...)`). In a DOM host,
 * resolve the string first: MapLibre's id form wins, then a CSS selector. A
 * host without `document` keeps the string for the injected Map constructor.
 */
function resolveContainerTarget(target: string): string | object {
  const doc = (globalThis as { document?: Pick<Document, "getElementById" | "querySelector"> }).document;
  if (typeof doc?.getElementById !== "function" || typeof doc.querySelector !== "function") return target;
  const byId = doc.getElementById(target);
  if (byId) return byId;
  let element: Element | null = null;
  try {
    element = doc.querySelector(target);
  } catch {
    element = null;
  }
  if (!element) {
    throw new TypeError(
      `The map container "${target}" matches no element; pass an element id, a CSS selector or an element.`,
    );
  }
  return element;
}

function resolveMapHost<T>(
  peer: ResolvedMapLibreRendererPeer,
  target: RendererTarget,
  request: RendererMountRequest<T, MapLibreRendererOptions>,
  options: MapLibreRendererOptions,
): { readonly map: MapLibreRendererMap; readonly owned: boolean } {
  if (isMapHost(target)) {
    if (request.style !== undefined) {
      throw new TypeError(
        "MapLibre style is an owned-host construction option and cannot be applied to an existing map.",
      );
    }
    if (options.mapOptions !== undefined) {
      throw new TypeError(
        "MapLibre mapOptions are owned-host construction options and cannot be applied to an existing map.",
      );
    }
    assertReadinessHost(target);
    if (request.ownership === "owned") assertOwnedHost(target);
    return { map: target, owned: request.ownership === "owned" };
  }
  if (request.ownership === "borrowed") {
    throw new TypeError("A selector or element target cannot be borrowed without an existing MapLibre map.");
  }
  const MapConstructor = peer.Map;
  if (typeof MapConstructor !== "function") {
    throw new TypeError("The injected MapLibre peer does not expose a Map constructor.");
  }
  const style = request.style === undefined || request.style === "auto" ? EMPTY_STYLE : request.style;
  const container = typeof target === "string" ? resolveContainerTarget(target) : target;
  const map = new MapConstructor({ ...options.mapOptions, container, style });
  if (!isMapHost(map)) {
    removeHostCandidate(map);
    throw new TypeError("The injected MapLibre Map constructor returned an incompatible host.");
  }
  try {
    assertReadinessHost(map);
    assertOwnedHost(map);
  } catch (error) {
    removeHostCandidate(map);
    throw error;
  }
  return { map, owned: true };
}

function assertOwnedHost(map: MapLibreRendererMap): asserts map is MapLibreRendererMap & { remove(): void } {
  if (typeof map.remove !== "function") {
    throw new HonuaAutomaticMapLibreStrategyError(
      "map-mutation-failed",
      "An owned MapLibre host must expose remove() for deterministic disposal.",
    );
  }
}

function removeHostCandidate(value: unknown): void {
  if (typeof value !== "object" || value === null) return;
  try {
    const remove = (value as { readonly remove?: unknown }).remove;
    if (typeof remove === "function") Reflect.apply(remove, value, []);
  } catch {
    // The incompatible host error remains the primary construction failure.
  }
}

function isMapHost(value: unknown): value is MapLibreRendererMap {
  if (typeof value !== "object" || value === null) return false;
  try {
    const map = value as Partial<SourceToMapLibreMap>;
    return (
      typeof map.getSource === "function" &&
      typeof map.addSource === "function" &&
      typeof map.removeSource === "function" &&
      typeof map.getLayer === "function" &&
      typeof map.addLayer === "function" &&
      typeof map.removeLayer === "function"
    );
  } catch {
    return false;
  }
}

async function mountRendererSource<T>(
  host: { readonly map: MapLibreRendererMap; readonly owned: boolean },
  source: Source<T>,
  {
    plan,
    options,
  }: {
    readonly plan: AutomaticMapLibrePlan;
    readonly options: ExplainAutomaticMapLibreOptions & ExecuteQueryPlanOptions & { readonly signal: AbortSignal };
  },
): Promise<{ mounted: MountedAutomaticMapLibreSource; sourceMap: MapLibreRendererMap }> {
  const { map } = host;
  const sourceMap = trackMapLibreArtifacts(map);
  if (plan.selected?.strategy !== "geojson-query") {
    return { mounted: await mountAutomaticSourceToMapLibre(sourceMap, source, plan, options), sourceMap };
  }
  const staged = stageGeoJsonArtifacts();
  // The feature query can outlast the original style.
  const mounted = await mountAutomaticSourceToMapLibre({ ...sourceMap, ...staged.mutations }, source, plan, options);
  const { specification, layers } = staged.projection;
  if (!specification) throw new Error("The GeoJSON mount did not supply a source.");
  await applyGeoJsonProjection(
    sourceMap,
    { ...specification, layers, beforeId: options.beforeId },
    { host: map, signal: options.signal, rollback: () => disposeTrackedMount(mounted, sourceMap) },
  );
  return { mounted, sourceMap };
}

function stageGeoJsonArtifacts() {
  const projection: {
    specification?: Pick<MapLibreArtifactMountSpec, "sourceId" | "source">;
    layers: Readonly<Record<string, unknown>>[];
  } = { layers: [] };
  const mutations = {
    addSource(id, source) {
      projection.specification = { sourceId: id, source };
    },
    addLayer(layer: unknown) {
      projection.layers.push(layer as Readonly<Record<string, unknown>>);
    },
  } satisfies Pick<SourceToMapLibreMap, "addSource" | "addLayer">;
  return { projection, mutations };
}

async function applyGeoJsonProjection(
  map: SourceToMapLibreMap,
  specification: MapLibreArtifactMountSpec,
  {
    host,
    signal,
    rollback,
  }: {
    readonly host: MapLibreRendererMap;
    readonly signal: AbortSignal;
    readonly rollback: () => void;
  },
): Promise<void> {
  assertReadinessHost(host);
  let applied = false;
  const attempt = (): boolean => {
    throwIfAborted(signal);
    applied = tryGeoJsonProjection(map, specification, host);
    return applied;
  };
  try {
    while (!applied && !attempt()) {
      await waitForMapEvent(host, signal, { events: ["style.load", "load", "data"], isReady: attempt });
    }
    throwIfAborted(signal);
  } catch (error) {
    if (applied) {
      try {
        rollback();
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], "MapLibre projection and rollback failed");
      }
    }
    throw error;
  }
}

function tryGeoJsonProjection(
  map: SourceToMapLibreMap,
  specification: MapLibreArtifactMountSpec,
  host: MapLibreRendererMap,
): boolean {
  const { sourceId, layers } = specification;
  const currentStyle = {
    ...map,
    getSource: (id: string) => host.getSource(id) || undefined,
    getLayer: (id: string) => host.getLayer(id) || undefined,
  };
  const conflict = findMapLibreArtifactConflict(
    currentStyle,
    sourceId,
    layers.map((layer) => String(layer.id)),
  );
  if (conflict) {
    throw new HonuaMapLibreSourceAdapterError(
      conflict.kind === "source" ? "source-conflict" : "layer-conflict",
      `MapLibre ${conflict.kind} "${conflict.id}" already exists.`,
    );
  }
  const result = mountMapLibreArtifactsTransactional(map, specification);
  if (result.ok) return true;
  // A style reload can interrupt the query even on a host that only forwards public methods.
  if (isStyleLoadingError(result.cause) && result.rollbackFailures.length === 0) return false;
  throw new HonuaMapLibreSourceAdapterError(
    "map-mutation-failed",
    `Failed to mount source "${sourceId}" transactionally.`,
    {
      sourceId,
      attemptedLayerIds: result.attemptedLayerIds,
      rollbackFailureCount: result.rollbackFailures.length,
      rollbackFailures: result.rollbackFailures.map((failure) =>
        failure instanceof Error ? failure.message : String(failure),
      ),
    },
    { cause: result.cause },
  );
}

function trackArtifactLookup(kind: "source" | "layer", read: (id: string) => unknown) {
  const installed = new Map<string, unknown>();
  const callerOwned = Symbol();
  return {
    beforeInsert(id: string) {
      if (read(id)) {
        installed.set(id, callerOwned);
        throw new Error(`MapLibre ${kind} "${id}" already exists.`);
      }
      installed.delete(id);
    },
    remember(id: string) {
      const handle = read(id);
      if (!handle) throw new Error(`MapLibre did not install ${kind} "${id}".`);
      // The structural host may return a fresh facade on every lookup.
      if (handle === read(id)) installed.set(id, handle);
    },
    get(id: string) {
      const current = read(id) || undefined;
      return !installed.has(id) || current === installed.get(id) ? current : undefined;
    },
  };
}

function trackMapLibreArtifacts(map: MapLibreRendererMap): MapLibreRendererMap {
  const sources = trackArtifactLookup("source", map.getSource.bind(map));
  const layers = trackArtifactLookup("layer", map.getLayer.bind(map));
  return {
    addSource(id, source) {
      sources.beforeInsert(id);
      map.addSource(id, source);
      sources.remember(id);
    },
    addLayer(layer, beforeId) {
      const id = String((layer as { readonly id: unknown }).id);
      layers.beforeInsert(id);
      map.addLayer(layer, beforeId);
      layers.remember(id);
    },
    getSource: sources.get,
    getLayer: layers.get,
    removeSource: map.removeSource.bind(map),
    removeLayer: map.removeLayer.bind(map),
    getBounds: map.getBounds?.bind(map),
    getZoom: map.getZoom?.bind(map),
    on: map.on?.bind(map),
    off: map.off?.bind(map),
  };
}

function disposeTrackedMount(mounted: MountedAutomaticMapLibreSource, map: SourceToMapLibreMap): void {
  mounted.dispose();
  if (map.getSource(mounted.sourceId)) {
    throw new Error(`MapLibre did not remove source "${mounted.sourceId}".`);
  }
  const remainingLayer = mounted.layerIds.find((id) => map.getLayer(id));
  if (remainingLayer !== undefined) {
    throw new Error(`MapLibre did not remove layer "${remainingLayer}".`);
  }
}

function combineSignals(primary: AbortSignal, secondary: AbortSignal | undefined): AbortSignal {
  if (secondary === undefined || secondary === primary) return primary;
  return AbortSignal.any([primary, secondary]);
}
