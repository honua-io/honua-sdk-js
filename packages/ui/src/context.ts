import { createSubscription, evaluateFilter, filter } from "@honua/sdk";
import type {
  FilterExpr,
  HonuaSource,
  HonuaSubscription,
  SourceCapabilities,
  SourceField,
  VisualizationPreset,
} from "@honua/sdk";
import {
  aggregateMetric,
  clampLayerOpacity,
  computeLayerFeaturesBBox,
  exportFeaturesCsv,
  filterFeaturesBySearch,
  inferFields,
  reorderLayerList,
} from "@honua/sdk/cartography";
import { computeGeometryBBox, geometryIntersects } from "@honua/sdk/geometry";
import type { LoadedRows, QueryFeature } from "@honua/sdk/query";
import type { BBox, Geometry } from "geojson";
import {
  type AggregationStore,
  type RasterBandStats,
  type TablePageQuery,
  type TablePageResult,
  type WidgetAggregationProvider,
  type WidgetAggregationQuery,
  type WidgetAggregationResult,
  bboxesEqual,
  bboxesIntersect,
  combineFilterExprs,
  errMsg,
  filterFeaturesByExtent,
  getFeatureId,
  makeMetric,
  normalizeLayerEntry,
  readingStatus,
  runTablePageQuery,
  runWidgetAggregation,
  tableSlot,
  upsertBy,
  widgetSlot,
} from "./context-aggregation.js";
import { formatLabel } from "./format.js";
import { buildFilterFromRule, compileInteractions, resolveEventExpression } from "./interactions.js";
import type { LayerFeed } from "./layer-feed.js";
import { BoundedPropertyCache, DEFAULT_CAPTURE_CACHE_CAPACITY } from "./lru.js";
import {
  type AlertMessage,
  type AttachSourceOptions,
  type CameraState,
  type ChartGroupDatum,
  type ChartGroups,
  DEFAULT_CAPABILITIES,
  DEFAULT_CATEGORY_PALETTE,
  type ExplorationListenerOptions,
  type ExplorationSnapshot,
  type FilterClause,
  type InteractionEventPayload,
  type InteractionRule,
  type LayerEntry,
  type MetricResult,
  type MetricStat,
  type MutationOptions,
  type ReadingStatus,
  type StoryState,
  type SwipeState,
  type ViewportState,
  type VisibleFeaturesOptions,
} from "./types.js";

export { bboxesIntersect, combineFilterExprs, getFeatureId };

export type {
  RasterBandStats,
  TablePageQuery,
  TablePageRequest,
  TablePageResult,
  WidgetAggregationKind,
  WidgetAggregationProvider,
  WidgetAggregationRequest,
  WidgetAggregationResult,
} from "./context-aggregation.js";

interface SubscriberEntry {
  readonly listener: (snapshot: ExplorationSnapshot) => void;
  readonly actorId?: string;
}

const FALLBACK_COLOR = "#94a3b8";

const nowIso = () => new Date().toISOString();

interface ContextUiState {
  hoveredFeature: QueryFeature | null;
  viewport: ViewportState | null;
  camera: CameraState | null;
  visualization: VisualizationPreset | null;
  basemap: string;
  swipe: SwipeState | null;
  story: StoryState | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  rasterStats: RasterBandStats | null;
}

export interface ExplorationContextOptions {
  readonly sourceId?: string;
  readonly features?: readonly QueryFeature[];
  readonly fields?: readonly SourceField[];
  readonly capabilities?: Partial<SourceCapabilities>;
  readonly baseFilter?: FilterExpr;
  readonly colorField?: string;
  readonly palette?: readonly string[];
  readonly layers?: readonly LayerEntry[];
  readonly rules?: readonly InteractionRule[];
  readonly captureCacheCapacity?: number;
  readonly visualization?: VisualizationPreset;
  readonly basemap?: string;
  readonly camera?: CameraState;
  readonly viewportFilter?: boolean;
  readonly aggregationProvider?: WidgetAggregationProvider | null;
  readonly rasterStats?: RasterBandStats | null;
}

const PROVIDER_ALERT = "agg";

export class ExplorationContext implements Disposable {
  readonly #subscribers = new Set<SubscriberEntry>();
  readonly #propertyCache: BoundedPropertyCache;
  readonly #palette: readonly string[];
  readonly #aggregation: AggregationStore;

  #sourceId: string | null;
  #fields: SourceField[];
  #allFeatures: QueryFeature[];
  #filterClauses = new Map<string, FilterClause>();
  #searchText = "";
  #selectedFeature: QueryFeature | null = null;
  #selectedFeatureId: string | null = null;
  #drawerOpen = false;
  #extent: BBox | null = null;
  #viewportFilter: boolean;
  #cameraSeq = 0;
  #layers: LayerEntry[];
  #capabilities: SourceCapabilities;
  #alerts: AlertMessage[] = [];
  #colorField: string | null;
  #categoryColors: Record<string, string> = {};
  #compiledRules = compileInteractions([]);
  #version = 0;
  #disposed = false;
  #alertSeq = 0;
  #snapshot: ExplorationSnapshot;
  #notifyScheduled = false;
  #pendingActors = new Set<string | null>();
  #spatialGeometries: Geometry[] = [];
  #state: ContextUiState;
  #ownProvider: WidgetAggregationProvider | null;
  #attached: { readonly source: HonuaSource<any>; readonly options: AttachSourceOptions } | null = null;
  #opening: { readonly open: () => Promise<HonuaSource<any>>; readonly options: AttachSourceOptions } | null = null;
  #feed: LayerFeed | null = null;
  /** How much of the Layer is loaded, when that is only a part. */
  #window: LoadedRows | null = null;
  #hasData: boolean;
  #expectedViews = 0;
  #isWaitingForMap = false;

  constructor(options: ExplorationContextOptions = {}) {
    this.#propertyCache = new BoundedPropertyCache(options.captureCacheCapacity ?? DEFAULT_CAPTURE_CACHE_CAPACITY);
    this.#palette = options.palette?.length ? options.palette : DEFAULT_CATEGORY_PALETTE;
    this.#ownProvider = options.aggregationProvider ?? null;
    this.#hasData = options.features !== undefined;
    this.#aggregation = [
      this.#ownProvider,
      0,
      new Map(),
      () => this.#showAnswer(),
      (d) => this.#notifyAggregationError(d),
      (followExtent) => ((followExtent ?? this.#viewportFilter) ? JSON.stringify(this.#extent) : ""),
    ];
    this.#sourceId = options.sourceId ?? null;
    this.#allFeatures = [...(options.features ?? [])];
    this.#fields = options.fields ? [...options.fields] : inferFields(this.#allFeatures);
    this.#capabilities = { ...DEFAULT_CAPABILITIES, ...options.capabilities };
    this.#layers = (options.layers ?? []).map(normalizeLayerEntry);
    this.#colorField = options.colorField ?? null;
    this.#viewportFilter = options.viewportFilter ?? false;
    this.#state = {
      hoveredFeature: null,
      viewport: null,
      camera: options.camera ? { ...options.camera, seq: ++this.#cameraSeq } : null,
      visualization: options.visualization ?? null,
      basemap: options.basemap ?? "daylight",
      swipe: null,
      story: null,
      loading: false,
      refreshing: false,
      error: null,
      rasterStats: options.rasterStats ?? null,
    };
    if (options.baseFilter) this.#setBaseFilter(options.baseFilter);
    if (options.rules?.length) this.#compiledRules = compileInteractions(options.rules);
    this.#buildCategoryColors();
    this.#snapshot = this.#buildSnapshot();
  }

  get isDisposed(): boolean {
    return this.#disposed;
  }
  get subscriberCount(): number {
    return this.#subscribers.size;
  }
  get capturedPropertyCacheSize(): number {
    return this.#propertyCache.size;
  }
  getSnapshot = (): ExplorationSnapshot => this.#snapshot;

  subscribe = (
    listener: (snapshot: ExplorationSnapshot) => void,
    options?: ExplorationListenerOptions,
  ): HonuaSubscription => {
    if (this.#disposed) return createSubscription(() => {});
    const entry: SubscriberEntry = { listener, actorId: options?.actorId };
    this.#subscribers.add(entry);
    return createSubscription(() => this.#subscribers.delete(entry), options?.signal);
  };

  captureLayerProperties(feature: QueryFeature | null | undefined): Readonly<Record<string, unknown>> | null {
    if (!feature) return null;
    const id = getFeatureId(feature);
    return id
      ? this.#propertyCache.capture(id, feature.properties as Record<string, unknown> | undefined)
      : { ...(feature.properties ?? {}) };
  }

  getCapturedProperties(featureId: string): Readonly<Record<string, unknown>> | undefined {
    return this.#propertyCache.get(featureId);
  }
  setRules(rules: readonly InteractionRule[]): void {
    this.#compiledRules = compileInteractions(rules);
  }
  addRules(rules: readonly InteractionRule[]): void {
    this.setRules([...this.#compiledRules.rules, ...rules]);
  }

  setColorField(field: string | null, options?: MutationOptions): void {
    if (this.#colorField === field) return;
    this.#colorField = field;
    this.#categoryColors = {};
    this.#buildCategoryColors();
    this.#commitKeepingAggregation(options);
  }

  getCategoryColor(category: string): string {
    const cc = this.#categoryColors;
    if (Object.hasOwn(cc, category)) return cc[category];
    const color = this.#palette[Object.keys(cc).length] ?? FALLBACK_COLOR;
    this.#categoryColors = { ...cc, [category]: color };
    return color;
  }

  #applyFeatures(features: readonly QueryFeature[], fields: readonly SourceField[] | undefined, label?: string): void {
    this.#allFeatures = [...features];
    this.#fields = fields?.length ? [...fields] : inferFields(this.#allFeatures);
    this.#hasData = true;
    Object.assign(this.#state, { loading: false, refreshing: false, error: null });
    this.#buildCategoryColors();
    if (this.#sourceId) this.#syncPrimaryLayer(label ?? this.#sourceId);
  }

  /** Stop following the source, so that nothing it still sends can replace what comes next. */
  #leaveSource(): void {
    this.#feed?.stop();
    this.#attached = this.#feed = this.#window = this.#opening = null;
    this.#aggregation[0] = this.#ownProvider;
    this.#resetAggregation("clear");
  }

  #forgetRows(): void {
    this.#allFeatures = [];
    this.#layers = this.#layers.filter(({ id, kind }) => kind !== "primary" || id !== this.#sourceId);
  }

  /** Attach a source that must be opened first. Until then the dashboard is loading, and a failure is its error. */
  async openSource(open: () => Promise<HonuaSource<any>>, options: AttachSourceOptions = {}): Promise<void> {
    if (this.#disposed) return;
    this.#leaveSource();
    const opening = { open, options };
    this.#opening = opening;
    const isCurrent = () => !this.#disposed && this.#opening === opening;
    this.#hasData = false;
    Object.assign(this.#state, { loading: true, refreshing: false, error: null });
    this.#commit();
    try {
      const source = await open();
      if (isCurrent()) await this.attachSource(source, options);
    } catch (err) {
      if (!isCurrent()) return;
      this.#forgetRows();
      Object.assign(this.#state, { loading: false, error: errMsg(err) });
      this.#commit();
      throw err;
    }
  }

  async attachSource(source: HonuaSource<any>, options: AttachSourceOptions = {}): Promise<void> {
    if (this.#disposed) return;
    this.#leaveSource();
    const attached = { source, options };
    this.#attached = attached;
    this.#hasData = false;
    if (this.#sourceId !== source.id) this.#forgetRows();
    this.#sourceId = source.id;
    Object.assign(this.#state, { loading: true, refreshing: false, error: null });
    if (options.colorField) this.#colorField = options.colorField;
    if (options.baseFilter) this.#setBaseFilter(options.baseFilter);
    this.#commit();
    const { LayerFeed } = await import("./layer-feed.js");
    if (this.#disposed || this.#attached !== attached) return;
    this.#feed = new LayerFeed(source, options);
    await this.#loadRows(this.#feed);
  }

  /** Every outcome of a load goes through here. One that a newer load has overtaken changes nothing. */
  async #loadRows(feed: LayerFeed): Promise<void> {
    try {
      const layer = await feed.load({
        readScope: () => this.#feedScope(),
        expectsVisibleArea: () => this.#expectedViews > 0,
      });
      if (!layer || this.#feed !== feed) return;
      const { metadata, features, loadedRows } = layer;
      if (metadata) this.#capabilities = { ...DEFAULT_CAPABILITIES, ...metadata.capabilities };
      const isFirst = this.#state.loading;
      this.#window = feed.isWindow ? loadedRows : null;
      this.#aggregation[0] = this.#effectiveProvider(feed);
      this.#applyFeatures(features, metadata?.fields, feed.label ?? metadata?.name);
      this.#state.refreshing = this.#isWaitingForMap = layer.isWaiting;
      if (isFirst) this.#commit();
      else this.#commitKeepingAggregation();
    } catch (err) {
      if (this.#feed !== feed) return;
      this.#isWaitingForMap = false;
      Object.assign(this.#state, { loading: false, refreshing: false, error: errMsg(err) });
      this.#commit();
    }
  }

  #effectiveProvider(feed: LayerFeed): WidgetAggregationProvider | null {
    return this.#window ? feed.complete(this.#ownProvider) : this.#ownProvider;
  }

  #feedScope() {
    const [, filterExpr, , geometries] = this.#evaluateFilters();
    return { filter: filterExpr, geometries, searchText: this.#searchText, visibleArea: this.#extent };
  }

  /** Show the change, and read the rows again when they are a window on the Layer. */
  #commitScope(options?: MutationOptions): void {
    this.#refreshRows();
    this.#commit(options);
  }

  #commitExtent(options?: MutationOptions | string): void {
    if (this.#feed?.followsVisibleArea) this.#refreshRows();
    this.#commitKeepingAggregation(options);
  }

  #refreshRows(): void {
    if (!this.#feed || (!this.#feed.isWindow && !this.#state.error)) return;
    if (!this.#state.loading) this.#state.refreshing = true;
    void this.#loadRows(this.#feed);
  }

  /**
   * A map calls this before it can say which area it shows, so that no rows are loaded for nothing. It calls the
   * result when it has no area to give.
   */
  expectVisibleArea(): () => void {
    this.#expectedViews += 1;
    let isExpected = true;
    return () => {
      if (!isExpected) return;
      isExpected = false;
      this.#expectedViews -= 1;
      if (this.#expectedViews === 0 && !this.#extent && this.#feed?.followsVisibleArea) this.#refreshRows();
    };
  }

  /** Continue with the provider and the data of a disposed context. A source is loaded again. */
  continueFrom(previous: ExplorationContext, { withData }: { readonly withData: boolean }): void {
    if (previous.#ownProvider) this.setAggregationProvider(previous.#ownProvider);
    if (!withData) return;
    if (previous.#opening) {
      const { open, options } = previous.#opening;
      void this.openSource(open, { ...options, signal: undefined }).catch(() => {});
    } else if (previous.#attached) {
      const { source, options } = previous.#attached;
      void this.attachSource(source, { ...options, signal: undefined });
    } else if (previous.#hasData) {
      this.setFeatures(previous.#allFeatures, {
        sourceId: previous.#sourceId ?? undefined,
        fields: previous.#fields,
        capabilities: previous.#capabilities,
        colorField: previous.#colorField ?? undefined,
      });
    }
  }

  setFeatures(
    features: readonly QueryFeature[],
    options?: {
      readonly sourceId?: string;
      readonly fields?: readonly SourceField[];
      readonly capabilities?: Partial<SourceCapabilities>;
      readonly colorField?: string;
      readonly label?: string;
      readonly actorId?: string;
    },
  ): void {
    if (this.#disposed) return;
    if (this.#attached || this.#opening) this.#leaveSource();
    if (options?.sourceId !== undefined) this.#sourceId = options.sourceId;
    if (options?.capabilities) this.#capabilities = { ...this.#capabilities, ...options.capabilities };
    if (options?.colorField !== undefined && options.colorField !== this.#colorField) {
      this.#colorField = options.colorField;
      this.#categoryColors = {};
    }
    this.#applyFeatures(features, options?.fields, options?.label);
    this.#commit(options);
  }

  upsertFeature(feature: QueryFeature, options?: MutationOptions): void {
    if (this.#disposed) return;
    const id = getFeatureId(feature);
    this.#allFeatures = upsertBy(this.#allFeatures, (item) => getFeatureId(item) === id, feature);
    if (id && this.#selectedFeatureId === id) this.#selectedFeature = feature;
    this.captureLayerProperties(feature);
    if (!this.#fields.length) this.#fields = inferFields(this.#allFeatures);
    this.#hasData = true;
    this.#feed?.forgetTotals();
    this.#buildCategoryColors();
    this.#commit(options);
  }

  deleteFeature(id: string | number, options?: MutationOptions): void {
    if (this.#disposed) return;
    const targetId = `${id}`;
    this.#allFeatures = this.#allFeatures.filter((feature) => getFeatureId(feature) !== targetId);
    if (this.#selectedFeatureId === targetId) this.#selectedFeature = this.#selectedFeatureId = null;
    this.#feed?.forgetTotals();
    this.#commit(options);
  }

  setCapabilities(capabilities: Partial<SourceCapabilities>, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#capabilities = { ...this.#capabilities, ...capabilities };
    this.#commitKeepingAggregation(options);
  }

  #setBaseFilter(expr: FilterExpr): void {
    this.#filterClauses.set("base", { ownerId: "base", expr, label: "Base filter" });
  }

  #setClause(ownerId: string, clause: FilterClause | null, options?: MutationOptions): void {
    if (clause === null) {
      if (!this.#filterClauses.delete(ownerId)) return;
    } else this.#filterClauses.set(ownerId, options?.pinned ? { ...clause, pinned: true } : clause);
    this.#commitScope(options);
  }

  setFilter(ownerId: string, expr: FilterExpr | null, options?: MutationOptions): void {
    if (this.#disposed || (!this.#capabilities.filter && ownerId !== "base")) return;
    this.#setClause(ownerId, expr ? { ownerId, expr, label: options?.label } : null, options);
  }

  setSpatialFilter(ownerId: string, geometry: Geometry | null, options?: MutationOptions): void {
    const cap = this.#capabilities;
    if (this.#disposed || (!cap.spatialFilter && !cap.filter && ownerId !== "base")) return;
    const clause = geometry
      ? { ownerId, expr: filter.and(), geometry, label: options?.label ?? `Spatial filter (${ownerId})` }
      : null;
    this.#setClause(ownerId, clause, options);
  }

  clearFilter(ownerId: string, options?: MutationOptions): void {
    this.setFilter(ownerId, null, options);
  }

  clearFilters(options?: {
    readonly keepBase?: boolean;
    readonly keepPinned?: boolean;
    readonly actorId?: string;
  }): void {
    if (this.#disposed) return;
    for (const [id, c] of this.#filterClauses) {
      if ((id !== "base" || options?.keepBase === false) && (!c.pinned || options?.keepPinned === false)) {
        this.#filterClauses.delete(id);
      }
    }
    this.#searchText = "";
    this.#commitScope(options);
  }

  setSearch(text: string, options?: MutationOptions): void {
    if (this.#disposed || this.#searchText === text) return;
    this.#searchText = text;
    this.#commitScope(options);
  }

  #normalizeSelection(feature: QueryFeature) {
    const featureId = getFeatureId(feature);
    const mergedProps: Record<string, unknown> = {
      ...(featureId ? this.#propertyCache.get(featureId) : undefined),
      ...(feature.properties as Record<string, unknown> | undefined),
    };
    const normalized: QueryFeature<Record<string, unknown>> = {
      ...feature,
      id: feature.id ?? featureId,
      properties: mergedProps,
    };
    this.captureLayerProperties(normalized);
    this.#selectedFeature = normalized;
    this.#selectedFeatureId = featureId;
    return [featureId, normalized, mergedProps] as const;
  }

  selectFeature(feature: QueryFeature | null, options?: MutationOptions & { readonly openDrawer?: boolean }): void {
    if (this.#disposed) return;
    if (!feature) {
      this.#selectedFeature = this.#selectedFeatureId = null;
      if (options?.openDrawer === false) this.#drawerOpen = false;
      this.#commitKeepingAggregation(options);
      return;
    }
    const [featureId, normalized, mergedProps] = this.#normalizeSelection(feature);
    if (options?.openDrawer) this.#drawerOpen = true;
    this.#commitKeepingAggregation(options);
    this.dispatchInteraction({
      type: "feature.selected",
      sourceId: this.#sourceId ?? undefined,
      from: options?.actorId,
      feature: normalized,
      featureId,
      properties: mergedProps,
    });
  }

  hoverFeature(feature: QueryFeature | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    if (feature) this.captureLayerProperties(feature);
    const prev = this.#state.hoveredFeature;
    if ((prev ? getFeatureId(prev) : null) === (feature ? getFeatureId(feature) : null)) return;
    this.#state.hoveredFeature = feature;
    this.#commitKeepingAggregation(options);
  }

  openDrawer(feature?: QueryFeature | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    if (feature) this.#normalizeSelection(feature);
    this.#drawerOpen = true;
    this.#commitKeepingAggregation(options);
  }

  closeDrawer(options?: MutationOptions): void {
    if (this.#disposed || !this.#drawerOpen) return;
    this.#drawerOpen = false;
    this.#commitKeepingAggregation(options);
  }

  setViewport(viewport: ViewportState, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#state.viewport = viewport;
    this.#extent = viewport.bbox;
    this.#commitExtent(options);
  }

  setExtent(bbox: BBox | null, actorIdOrOptions?: string | MutationOptions): void {
    if (this.#disposed || bboxesEqual(this.#extent, bbox)) return;
    this.#extent = bbox ? (bbox.slice(0, 4) as BBox) : null;
    this.#commitExtent(actorIdOrOptions);
  }

  setViewportFilter(enabled: boolean, options?: MutationOptions): void {
    if (this.#disposed || this.#viewportFilter === enabled) return;
    this.#viewportFilter = enabled;
    this.#commit(options);
  }

  #evaluateFilters(excludeOwnerId?: string) {
    const clauseRecord: Record<string, FilterClause> = {};
    const exprs: FilterExpr[] = [];
    const geometries: Geometry[] = [];
    for (const [ownerId, clause] of this.#filterClauses) {
      clauseRecord[ownerId] = clause;
      if (ownerId === excludeOwnerId) continue;
      if (clause.geometry) geometries.push(clause.geometry);
      if (clause.expr.op !== "and" || clause.expr.exprs.length) exprs.push(clause.expr);
    }
    const combinedFilter = combineFilterExprs(exprs);
    // The server has already filtered the rows of a window.
    if (this.#window) return [this.#allFeatures, combinedFilter, clauseRecord, geometries] as const;
    let filtered = combinedFilter
      ? this.#allFeatures.filter((f) => evaluateFilter(f, combinedFilter))
      : this.#allFeatures;
    if (geometries.length) {
      filtered = filtered.filter((f) => f.geometry && geometries.every((g) => geometryIntersects(f.geometry, g)));
    }
    return [
      filterFeaturesBySearch(filtered, this.#searchText, getFeatureId),
      combinedFilter,
      clauseRecord,
      geometries,
    ] as const;
  }

  getVisibleFeatures(options?: VisibleFeaturesOptions): readonly QueryFeature[] {
    const ext = (options?.followExtent ?? this.#viewportFilter) ? this.#extent : null;
    if (!options?.ignoreFilters && !options?.excludeOwnerId) {
      return ext ? this.#snapshot.extentFeatures : this.#snapshot.features;
    }
    const base = options?.ignoreFilters ? this.#allFeatures : this.#evaluateFilters(options.excludeOwnerId)[0];
    return ext ? filterFeaturesByExtent(base, ext) : base;
  }

  setCamera(camera: CameraState | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#state.camera = camera ? { ...camera, seq: ++this.#cameraSeq } : null;
    this.#commitKeepingAggregation(options);
  }

  flyToFeature(
    feature: QueryFeature | null | undefined,
    options?: MutationOptions & { readonly zoom?: number; readonly duration?: number },
  ): void {
    const bbox = !this.#disposed && feature?.geometry ? computeGeometryBBox(feature.geometry) : null;
    if (!bbox) return;
    const [x0, y0, x1, y1] = bbox;
    const isPoint = Math.abs(x1 - x0) < 1e-6 && Math.abs(y1 - y0) < 1e-6;
    this.setCamera(
      {
        ...(isPoint ? {} : { bounds: bbox }),
        center: [(x0 + x1) / 2, (y0 + y1) / 2],
        zoom: options?.zoom ?? (isPoint ? 14 : undefined),
        duration: options?.duration ?? 450,
      },
      options,
    );
  }

  setVisualization(preset: VisualizationPreset | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#state.visualization = preset;
    if (preset?.kind === "categorical" && preset.field && this.#colorField !== preset.field) {
      this.#colorField = preset.field;
      this.#categoryColors = { ...preset.categories };
      this.#buildCategoryColors();
    }
    this.#commitKeepingAggregation(options);
  }

  setBasemap(basemap: string, options?: MutationOptions): void {
    const next = basemap.trim() || "daylight";
    if (this.#disposed || this.#state.basemap === next) return;
    this.#state.basemap = next;
    this.#commitKeepingAggregation(options);
  }

  setSwipe(swipe: SwipeState | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#state.swipe = swipe ? { ...swipe, position: Math.max(0, Math.min(100, swipe.position)) } : null;
    this.#commitKeepingAggregation(options);
  }

  setStoryStep(story: StoryState | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#state.story = story;
    this.#commitKeepingAggregation(options);
  }

  registerLayer(entry: LayerEntry, options?: MutationOptions): void {
    if (this.#disposed) return;
    const normalized = normalizeLayerEntry(entry);
    this.#layers = upsertBy(this.#layers, (layer) => layer.id === normalized.id, normalized);
    this.#commitKeepingAggregation(options);
  }

  get rasterStats(): RasterBandStats | null {
    return this.#state.rasterStats;
  }
  setRasterStats(stats: RasterBandStats | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#state.rasterStats = stats;
    this.#commit(options);
  }
  get aggregationProvider(): WidgetAggregationProvider | null {
    return this.#aggregation[0];
  }
  setAggregationProvider(provider: WidgetAggregationProvider | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#ownProvider = provider;
    this.#aggregation[0] = this.#feed ? this.#effectiveProvider(this.#feed) : provider;
    this.#resetAggregation("clear");
    this.#commitKeepingAggregation(options);
  }

  #resetAggregation(mode?: "clear"): void {
    this.#aggregation[1] += 1;
    for (const entry of this.#aggregation[2].values()) entry[3]?.abort();
    if (mode !== "clear") return;
    this.#aggregation[2].clear();
    this.#dropProviderAlert();
  }

  /** The warning about a failed answer goes away once no widget waits for one that failed. */
  #showAnswer(): void {
    const [, version, readings] = this.#aggregation;
    const hasFailed = [...readings.values()].some((entry) => entry[0] === version && entry[4] !== undefined);
    if (!hasFailed) this.#dropProviderAlert();
    this.#commitKeepingAggregation();
  }

  #dropProviderAlert(): void {
    this.#alerts = this.#alerts.filter(({ id }) => id !== PROVIDER_ALERT);
  }

  #notifyAggregationError(detail: string): void {
    this.notify({ id: PROVIDER_ALERT, severity: "warning", title: "Aggregation provider error", detail });
  }

  #aggScope(opts: {
    readonly followExtent?: boolean;
    readonly ignoreFilters?: boolean;
    readonly excludeOwnerId?: string;
  }) {
    const ig = opts.ignoreFilters;
    const ex = !ig && opts.excludeOwnerId ? this.#evaluateFilters(opts.excludeOwnerId) : null;
    const f = ig ? null : ex ? ex[1] : this.#snapshot.combinedFilter;
    return {
      filter: f,
      filters: f,
      spatialFilters: ig ? [] : ex ? ex[3] : this.#spatialGeometries,
      extent: (opts.followExtent ?? this.#viewportFilter) ? this.#extent : null,
      searchText: ig ? "" : this.#searchText,
    };
  }

  #describeRows(): LoadedRows | null {
    const rowsLoaded = this.#allFeatures.length;
    if (this.#window) return this.#isWaitingForMap ? null : this.#window;
    return this.#hasData ? { rowsLoaded, rowsTotal: rowsLoaded, partialReason: null } : null;
  }

  /** Totals come from the server, because the rows here are only a part of the Layer. */
  get readsStatistics(): boolean {
    return this.#window !== null;
  }

  aggregateWidget(req: WidgetAggregationQuery): WidgetAggregationResult | null {
    const isDistribution = req.kind === "histogram" || req.kind === "timeseries";
    if (this.#disposed || (isDistribution && this.#window && !this.#ownProvider)) return null;
    return runWidgetAggregation(this.#aggregation, req, () => this.#aggScope(req));
  }

  /** How far the provider has come with a question. Ready without an answer means that it has none to give. */
  aggregationStatus(query: WidgetAggregationQuery): ReadingStatus {
    return readingStatus(this.#aggregation, widgetSlot(query));
  }

  /** Whether a total is known. Without an answer the loaded rows give it, unless they are only a part of the Layer. */
  #statusOf(query: WidgetAggregationQuery, hasAnswer: boolean): ReadingStatus {
    const status = this.aggregationStatus(query);
    return status === "ready" && !hasAnswer && this.#window ? "failed" : status;
  }

  tablePageStatus(slotId?: string): ReadingStatus {
    return readingStatus(this.#aggregation, tableSlot(slotId));
  }

  /** Ask again for a page that could not be read. */
  retryTablePage(slotId?: string): void {
    this.#aggregation[2].delete(tableSlot(slotId));
    this.#commitKeepingAggregation();
  }

  queryTablePage(options: TablePageQuery): TablePageResult | null {
    return this.#disposed ? null : runTablePageQuery(this.#aggregation, options, () => this.#aggScope(options));
  }

  toggleLayer(layerId: string, visible?: boolean, options?: MutationOptions): void {
    this.#updateLayers((l) => {
      const next = visible ?? !l.visible;
      return l.id === layerId && l.visible !== next ? { ...l, visible: next } : null;
    }, options);
  }

  #updateLayers(fn: (layer: LayerEntry) => LayerEntry | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    let changed = false;
    this.#layers = this.#layers.map((layer) => {
      const next = fn(layer);
      if (next) changed = true;
      return next ?? layer;
    });
    if (changed) this.#commitKeepingAggregation(options);
  }

  setLayerOpacity(layerId: string, opacity: number, options?: MutationOptions): void {
    const nextOpacity = clampLayerOpacity(opacity);
    this.#updateLayers(
      (l) => (l.id === layerId && (l.opacity ?? 1) !== nextOpacity ? { ...l, opacity: nextOpacity } : null),
      options,
    );
  }

  #setLayerGroupVisibility(group: string, visibility: 1 | 0, options?: MutationOptions): void {
    const target = group.trim();
    const next = visibility === 1;
    if (!target) return;
    this.#updateLayers(
      (l) => (l.group?.trim() === target && l.visible !== next ? { ...l, visible: next } : null),
      options,
    );
  }

  showLayerGroup(group: string, options?: MutationOptions): void {
    this.#setLayerGroupVisibility(group, 1, options);
  }
  hideLayerGroup(group: string, options?: MutationOptions): void {
    this.#setLayerGroupVisibility(group, 0, options);
  }

  reorderLayer(layerId: string, toIndex: number, options?: MutationOptions): void {
    const next = !this.#disposed ? reorderLayerList(this.#layers, layerId, toIndex) : null;
    if (next) {
      this.#layers = next;
      this.#commitKeepingAggregation(options);
    }
  }

  zoomToLayer(layerId: string, options?: MutationOptions): void {
    const layer = !this.#disposed ? this.#layers.find((entry) => entry.id === layerId) : null;
    const wholeExtent = layer?.kind === "primary" && this.#window ? this.#feed?.extent : null;
    const bounds = wholeExtent ?? (layer ? computeLayerFeaturesBBox(layer, this.#allFeatures) : null);
    if (bounds) this.setCamera({ bounds, duration: 550 }, options);
  }

  #setAlerts(next: AlertMessage[], options?: MutationOptions): void {
    this.#alerts = next;
    this.#commitKeepingAggregation(options);
  }

  notify(
    alert: Omit<AlertMessage, "id" | "timestamp" | "dismissible"> & {
      readonly id?: string;
      readonly timestamp?: string;
      readonly dismissible?: boolean;
    },
    options?: MutationOptions,
  ): string {
    if (this.#disposed) return "";
    const id = alert.id ?? `alert-${++this.#alertSeq}`;
    const entry: AlertMessage = {
      ...alert,
      id,
      timestamp: alert.timestamp ?? nowIso(),
      dismissible: alert.dismissible ?? true,
    };
    this.#setAlerts([entry, ...this.#alerts.filter((item) => item.id !== id)].slice(0, 20), options);
    return id;
  }

  acknowledgeAlert(id: string, options?: MutationOptions): void {
    if (this.#disposed || !this.#alerts.some((a) => a.id === id && !a.acknowledged)) return;
    const now = nowIso();
    this.#setAlerts(
      this.#alerts.map((a) => (a.id === id ? { ...a, acknowledged: true, acknowledgedAt: now } : a)),
      options,
    );
  }

  dismissAlert(id: string, options?: MutationOptions): void {
    if (this.#disposed) return;
    const next = this.#alerts.filter((alert) => alert.id !== id);
    if (next.length !== this.#alerts.length) this.#setAlerts(next, options);
  }

  clearAlerts(options?: MutationOptions): void {
    if (!this.#disposed && this.#alerts.length) this.#setAlerts([], options);
  }

  dispatchInteraction(payload: InteractionEventPayload): void {
    if (!this.#disposed) for (const rule of this.#compiledRules.match(payload)) this.executeRule(rule, payload);
  }

  executeRule(rule: InteractionRule, payload: InteractionEventPayload): void {
    const o = { actorId: payload.from };
    const r = (v: unknown) => resolveEventExpression(v as string, payload);
    const a = rule.action;
    if (a === "setFilter" && rule.field) {
      const v = r(rule.value);
      const id = rule.ownerId ?? `${payload.from ?? "rule"}:${rule.field}`;
      this.setFilter(id, buildFilterFromRule(rule.field, rule.op, v), {
        ...o,
        label: rule.label ?? `${rule.field} = ${v ?? ""}`,
      });
    } else if (a === "clearFilter") {
      if (rule.ownerId) this.setFilter(rule.ownerId, null, o);
      else this.clearFilters(o);
    } else if (a === "selectFeature" && payload.feature) this.selectFeature(payload.feature, o);
    else if (a === "openDrawer") this.openDrawer(payload.feature, o);
    else if (a === "closeDrawer") this.closeDrawer(o);
    else if (a === "notify") {
      this.notify(
        {
          severity: rule.severity ?? "info",
          title: `${r(rule.title ?? "Alert")}`,
          detail: rule.detail ? `${r(rule.detail)}` : undefined,
        },
        o,
      );
    } else if (a === "setViewport" && payload.viewport) this.setViewport(payload.viewport, o);
  }

  computeMetric(
    stat: MetricStat,
    field?: string,
    options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean; readonly where?: FilterExpr | null },
  ): MetricResult {
    const query = { kind: stat, field, stat, ...options };
    const agg = this.aggregateWidget(query);
    const status = this.#statusOf(query, typeof agg?.value === "number");
    if (typeof agg?.value === "number") {
      const count = agg.count ?? (stat === "count" ? agg.value : Number.NaN);
      const counts = [count, agg.totalCount ?? count] as const;
      return { status, ...makeMetric(agg.value, agg.baseline ?? agg.value, counts) };
    }
    if (status !== "ready") return { status, ...makeMetric(Number.NaN, Number.NaN, [Number.NaN, Number.NaN]) };
    const visible = this.getVisibleFeatures(options);
    const where = options?.where;
    const pick = (list: readonly QueryFeature[]) => (where ? list.filter((f) => evaluateFilter(f, where)) : list);
    const [active, base] = [pick(visible), pick(this.#allFeatures)];
    const counts = [active.length, where ? visible.length : this.#allFeatures.length] as const;
    return { status, ...makeMetric(aggregateMetric(active, stat, field), aggregateMetric(base, stat, field), counts) };
  }

  computeGroups(...query: Parameters<ExplorationContext["readGroups"]>): readonly ChartGroupDatum[] {
    return this.readGroups(...query).groups;
  }

  readGroups(
    groupBy: string,
    stat: MetricStat = "count",
    valueField?: string,
    ownerId?: string,
    options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean },
  ): ChartGroups {
    const ex = ownerId && !options?.ignoreFilters ? this.#filterClauses.get(ownerId)?.expr : null;
    const activeCat = ex?.op === "eq" && ex.field === groupBy && ex.value !== null ? `${ex.value}` : null;
    const scope = { ...options, excludeOwnerId: ownerId };
    const query = { kind: "groupBy", field: groupBy, stat, valueField, ...scope } as const;
    const agg = this.aggregateWidget(query);
    const status = this.#statusOf(query, Boolean(agg?.groups));
    if (!agg?.groups && status !== "ready") return { status, groups: [] };
    let entries: { category: string; count: number; value: number }[];
    if (agg?.groups) entries = [...agg.groups];
    else {
      const groups = new Map<string, QueryFeature[]>();
      for (const f of this.getVisibleFeatures(scope)) {
        const raw = f.properties?.[groupBy];
        const k = raw == null || raw === "" ? "Unknown" : `${raw}`;
        (groups.get(k) ?? groups.set(k, []).get(k)!).push(f);
      }
      entries = [...groups].map(([category, items]) => ({
        category,
        count: items.length,
        value: aggregateMetric(items, stat, valueField),
      }));
    }
    entries.sort((a, b) => b.value - a.value || a.category.localeCompare(b.category));
    const total = entries.reduce((s, e) => s + Math.max(0, e.value), 0);
    const matchColor = !this.#colorField || groupBy === this.#colorField;
    const data = entries.map((e, i) => ({
      ...e,
      share: total > 0 ? e.value / total : 0,
      color:
        e.category === "Unknown"
          ? "#cbd5e1"
          : matchColor
            ? this.getCategoryColor(e.category)
            : (this.#palette[i] ?? FALLBACK_COLOR),
      active: activeCat === e.category,
    }));
    return { status, groups: data };
  }

  exportCsv(
    fields?: readonly string[],
    options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean },
  ): string {
    const rows = this.getVisibleFeatures(options);
    const cols = fields?.length
      ? fields
      : this.#fields.length
        ? this.#fields.map((f) => f.name)
        : Object.keys(rows[0]?.properties ?? {});
    return exportFeaturesCsv(rows, cols);
  }

  exportGeoJson(options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean }): string {
    return JSON.stringify({ type: "FeatureCollection", features: this.getVisibleFeatures(options) }, null, 2);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#feed?.stop();
    this.#feed = null;
    this.#resetAggregation("clear");
    for (const s of [this.#subscribers, this.#propertyCache, this.#filterClauses, this.#pendingActors]) s.clear();
  }
  [Symbol.dispose](): void {
    this.dispose();
  }

  #syncPrimaryLayer(label: string): void {
    const id = this.#sourceId;
    if (!id) return;
    const cats = this.#colorField ? Object.entries(this.#categoryColors) : [];
    const legendItems = cats.length ? cats.map(([l, color]) => ({ label: l, color })) : undefined;
    if (!this.#layers.some((l) => l.id === id)) {
      this.#layers = [
        {
          id,
          label: label === id && /^\S*[-_]\S*$/.test(label) ? formatLabel(label) : label,
          visible: true,
          kind: "primary",
          color: this.#palette[0],
          legendItems,
          interactive: true,
        },
        ...this.#layers,
      ];
    } else if (legendItems) {
      this.#layers = this.#layers.map((l) => (l.id === id ? { ...l, legendItems } : l));
    }
  }

  #buildCategoryColors(): void {
    if (!this.#colorField) return;
    const counts = new Map<string, number>();
    for (const f of this.#allFeatures) {
      const r = f.properties?.[this.#colorField];
      if (r != null && r !== "") counts.set(`${r}`, (counts.get(`${r}`) ?? 0) + 1);
    }
    for (const [k] of [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) this.getCategoryColor(k);
  }

  #buildSnapshot(): ExplorationSnapshot {
    const [filtered, combinedFilter, clauseRecord, geometries] = this.#evaluateFilters();
    this.#spatialGeometries = geometries;
    const extentFeatures = this.#extent ? filterFeaturesByExtent(filtered, this.#extent) : filtered;
    return {
      ...this.#state,
      loadedRows: this.#describeRows(),
      layerExtent: this.#window && this.#feed ? this.#feed.extent : null,
      sourceId: this.#sourceId,
      fields: this.#fields,
      allFeatures: this.#allFeatures,
      features: this.#viewportFilter && this.#extent ? extentFeatures : filtered,
      extentFeatures,
      filterClauses: clauseRecord,
      combinedFilter,
      searchText: this.#searchText,
      selectedFeature: this.#selectedFeature,
      selectedFeatureId: this.#selectedFeatureId,
      drawerOpen: this.#drawerOpen,
      extent: this.#extent,
      viewportFilter: this.#viewportFilter,
      layers: this.#layers,
      capabilities: this.#capabilities,
      alerts: this.#alerts,
      colorField: this.#colorField,
      categoryColors: this.#categoryColors,
      version: this.#version,
    };
  }

  #commitKeepingAggregation(optionsOrActor?: MutationOptions | string): void {
    const actorId = typeof optionsOrActor === "string" ? optionsOrActor : optionsOrActor?.actorId;
    this.#version += 1;
    this.#snapshot = this.#buildSnapshot();
    this.#pendingActors.add(actorId ?? null);
    if (!this.#notifyScheduled) {
      this.#notifyScheduled = true;
      queueMicrotask(() => {
        this.#notifyScheduled = false;
        if (this.#disposed) return;
        const actors = [...this.#pendingActors];
        this.#pendingActors.clear();
        const current = this.#snapshot;
        const singleActor = actors.length === 1 ? actors[0] : null;
        for (const entry of [...this.#subscribers]) {
          if (singleActor && entry.actorId === singleActor) continue;
          entry.listener(current);
        }
      });
    }
  }

  #commit(optionsOrActor?: MutationOptions | string): void {
    this.#resetAggregation();
    this.#commitKeepingAggregation(optionsOrActor);
  }
}

export function createExplorationContext(options?: ExplorationContextOptions): ExplorationContext {
  return new ExplorationContext(options);
}
