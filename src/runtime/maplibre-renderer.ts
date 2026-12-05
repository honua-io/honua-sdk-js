import type { Query, Source } from "../contract/types.js";
import { HonuaAbortError } from "../core/errors.js";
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
      // A style that addresses a persisted region needs its protocol before the
      // map is constructed with it; registration is driven by the style's own
      // evidence, and a style that names the scheme without a handler fails here
      // rather than rendering blank tiles.
      if (
        styleUsesProtocolScheme(
          request.style as { sources?: Record<string, unknown> } | undefined,
          OFFLINE_REGION_PROTOCOL_SCHEME,
        )
      ) {
        const registrar = protocolRegistrar(maplibre);
        const offlineRegion = rendererOptions.offlineRegion;
        if (offlineRegion === undefined || registrar === undefined) {
          throw new TypeError(
            "Rendering an offline-region style requires caller-injected MapLibre and a rendererOptions.offlineRegion tile handler.",
          );
        }
        await registerMaplibreProtocol({
          scheme: OFFLINE_REGION_PROTOCOL_SCHEME,
          createHandler: () => offlineRegion.tileHandler,
          maplibre: registrar,
        });
      }
      const host = resolveMapHost(maplibre, target, request, rendererOptions);
      const map = host.map;
      try {
        await waitUntilStyleReady(host, request.signal);
        const autoOpts = resolveAutomaticOptions(rendererOptions);
        let queryPlan = request.queryPlan;
        let plan = explainAutomaticSourceToMapLibre(request.source, {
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
        if (
          request.queryIntent === "explicit" &&
          plan.selected !== undefined &&
          plan.selected.strategy !== "geojson-query"
        ) {
          throw new HonuaAutomaticMapLibreStrategyError(
            "no-eligible-strategy",
            `The selected ${plan.selected.strategy} strategy cannot apply the explicit query. Select the geojson-query override or omit the query.`,
          );
        }
        if (plan.selected === undefined && queryCandidate?.reason === "missing-query-plan") {
          queryPlan = await request.planQuery();
          plan = explainAutomaticSourceToMapLibre(request.source, {
            ...autoOpts,
            queryPlan,
          });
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
        const frame = {
          event: rendererOptions.firstFrameEvent ?? "render",
          sourceMap,
          mounted,
        } as const;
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
        if (host.owned) cleanups.push(() => map.remove?.());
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
      } catch (error) {
        rollbackOwnedHost(host, error);
        throw error;
      }
    },
  });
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

interface ReadinessMapLibreRendererMap extends MapLibreRendererMap {
  once(event: string, listener: () => void): unknown;
  off(event: string, listener: () => void): unknown;
  triggerRepaint(): void;
}

function assertReadinessHost(map: MapLibreRendererMap): asserts map is ReadinessMapLibreRendererMap {
  if (typeof map.once !== "function" || typeof map.off !== "function" || typeof map.triggerRepaint !== "function") {
    throw new HonuaAutomaticMapLibreStrategyError(
      "map-mutation-failed",
      "The MapLibre host does not expose once(), off(), and triggerRepaint(); first-frame readiness is unavailable.",
    );
  }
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

async function waitUntilStyleReady(
  { map, owned }: { readonly map: MapLibreRendererMap; readonly owned: boolean },
  signal: AbortSignal,
): Promise<void> {
  throwIfAborted(signal);
  assertReadinessHost(map);
  const event = owned ? "load" : "style.load";
  if (typeof map.isStyleLoaded === "function") {
    const isReady = (): boolean => styleReadyForMutation(map);
    const events = owned ? [event, "style.load"] : [event, "data"];
    while (!isReady()) await waitForMapEvent(map, signal, { events, isReady });
    return;
  }
  if (typeof map.loaded === "function") {
    const isReady = (): boolean => map.loaded?.() === true;
    while (!isReady()) await waitForMapEvent(map, signal, { events: [event], isReady });
    return;
  }
  if (!owned && typeof map.getStyle === "function" && map.getStyle() !== undefined) return;
  await waitForMapEvent(map, signal, { events: [event] });
}

function styleReadyForMutation(map: MapLibreRendererMap): boolean {
  if (map.isStyleLoaded?.() === true) return true;
  const style = "style" in map ? map.style : undefined;
  if (
    typeof style !== "object" ||
    style === null ||
    !("map" in style) ||
    style.map !== map ||
    !("_checkLoaded" in style) ||
    typeof style._checkLoaded !== "function"
  ) {
    return false;
  }
  // MapLibre uses this guard for source and layer mutations even while unrelated tiles are pending.
  try {
    style._checkLoaded();
    return true;
  } catch (error) {
    if (isStyleLoadingError(error)) return false;
    throw error;
  }
}

function isStyleLoadingError(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "message" in error && error.message === "Style is not done loading."
  );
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
  const staged: {
    specification?: Pick<MapLibreArtifactMountSpec, "sourceId" | "source">;
    layers: Readonly<Record<string, unknown>>[];
  } = { layers: [] };
  // The feature query can outlast the original style. Stage the projection until the current style can accept it.
  const mounted = await mountAutomaticSourceToMapLibre(
    {
      ...sourceMap,
      addSource(id, source) {
        staged.specification = { sourceId: id, source };
      },
      addLayer(layer) {
        staged.layers.push(layer as Readonly<Record<string, unknown>>);
      },
    },
    source,
    plan,
    options,
  );
  const { specification, layers } = staged;
  if (!specification) throw new Error("The GeoJSON mount did not supply a source.");
  await applyGeoJsonProjection(
    sourceMap,
    { ...specification, layers, beforeId: options.beforeId },
    { host: map, signal: options.signal, rollback: () => disposeTrackedMount(mounted, sourceMap) },
  );
  return { mounted, sourceMap };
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
  const { sourceId, layers } = specification;
  const layerIds = layers.map((layer) => String(layer.id));
  const currentStyle = {
    ...map,
    getSource: (id: string) => host.getSource(id) || undefined,
    getLayer: (id: string) => host.getLayer(id) || undefined,
  };
  let applied = false;
  const attempt = (): boolean => {
    throwIfAborted(signal);
    const conflict = findMapLibreArtifactConflict(currentStyle, sourceId, layerIds);
    if (conflict) {
      throw new HonuaMapLibreSourceAdapterError(
        conflict.kind === "source" ? "source-conflict" : "layer-conflict",
        `MapLibre ${conflict.kind} "${conflict.id}" already exists.`,
      );
    }
    const result = mountMapLibreArtifactsTransactional(map, specification);
    if (result.ok) {
      applied = true;
      return true;
    }
    // A full style reload can interrupt the initial query even on a host that only forwards public methods.
    if (isStyleLoadingError(result.cause) && result.rollbackFailures.length === 0) {
      return false;
    }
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

async function firstUsableFrame(
  map: MapLibreRendererMap,
  {
    event,
    sourceMap,
    mounted,
  }: {
    readonly event: "render" | "idle";
    readonly sourceMap: SourceToMapLibreMap;
    readonly mounted: MountedAutomaticMapLibreSource;
  },
  signal: AbortSignal,
): Promise<void> {
  throwIfAborted(signal);
  assertReadinessHost(map);
  const { sourceId, layerIds, strategy } = mounted;
  await waitForMapEvent(map, signal, {
    events: [event],
    requestEvent: () => map.triggerRepaint(),
    acceptEvent: () => {
      if (!sourceMap.getSource(sourceId)) {
        throw new HonuaAutomaticMapLibreStrategyError(
          "map-mutation-failed",
          `Mounted source "${sourceId}" changed before rendering.`,
        );
      }
      const changedLayer = layerIds.find((id) => !sourceMap.getLayer(id));
      if (changedLayer !== undefined) {
        throw new HonuaAutomaticMapLibreStrategyError(
          "map-mutation-failed",
          `Mounted layer "${changedLayer}" changed before rendering.`,
        );
      }
      return (
        strategy !== "geojson-query" ||
        typeof map.isSourceLoaded !== "function" ||
        map.isSourceLoaded(sourceId) === true
      );
    },
  });
}

function waitForMapEvent(
  map: ReadinessMapLibreRendererMap,
  signal: AbortSignal,
  {
    events,
    isReady,
    acceptEvent,
    requestEvent,
  }: {
    readonly events: readonly string[];
    readonly isReady?: () => boolean;
    readonly acceptEvent?: () => boolean;
    readonly requestEvent?: () => void;
  },
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (failure?: { readonly error: unknown }) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", aborted);
      try {
        disposeMapLibreResources(subscriptions.map(({ unsubscribe }) => unsubscribe));
      } catch (cleanupError) {
        reject(
          failure
            ? new AggregateError([failure.error, cleanupError], "MapLibre event wait and cleanup failed")
            : cleanupError,
        );
        return;
      }
      if (failure) reject(failure.error);
      else resolve();
    };
    const completed = () => finish();
    const failed = (error: unknown) => finish({ error });
    const aborted = () => failed(new HonuaAbortError());
    const subscriptions = events.map((event) => {
      let active: (() => void) | undefined;
      const subscribe = (): void => {
        const listener = (): void => {
          if (settled || active !== listener) return;
          try {
            if (acceptEvent?.() !== false) completed();
            else if (!settled) subscribe();
          } catch (error) {
            failed(error);
          }
        };
        active = listener;
        map.once(event, listener);
        if (settled) map.off(event, listener);
      };
      const unsubscribe = (): void => {
        const listener = active;
        active = undefined;
        if (listener !== undefined) map.off(event, listener);
      };
      return { subscribe, unsubscribe };
    });
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) {
      aborted();
      return;
    }
    try {
      for (const { subscribe } of subscriptions) {
        if (settled) break;
        subscribe();
      }
      if (!settled && isReady?.()) completed();
      if (signal.aborted) aborted();
      if (!settled) requestEvent?.();
    } catch (error) {
      failed(error);
    }
  });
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

function disposeMapLibreResources(cleanups: readonly (() => void)[]): void {
  const failures: unknown[] = [];
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "MapLibre mounted-session cleanup failed");
}

function combineSignals(primary: AbortSignal, secondary: AbortSignal | undefined): AbortSignal {
  if (secondary === undefined || secondary === primary) return primary;
  return AbortSignal.any([primary, secondary]);
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new HonuaAbortError();
}
