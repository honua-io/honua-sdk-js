import { createSubscription, filter } from "@honua/sdk";
import type {
  FilterExpr,
  HonuaSource,
  HonuaSubscription,
  SourceCapabilities,
  SourceField,
  VisualizationPreset,
} from "@honua/sdk";
import {
  type StoredValue,
  clampLayerOpacity,
  computeLayerFeaturesBBox,
  exportFeaturesCsv,
  groupCategoriesWithOverflow,
  inferFields,
  isUnknownGroup,
  reorderLayerList,
  resolvePalette,
  summarizeGroups,
  unusedColors,
} from "@honua/sdk/cartography";
import { bboxesIntersect, computeGeometryBBox } from "@honua/sdk/geometry";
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
  combineFilterExprs,
  filterFeaturesByExtent,
  getFeatureId,
  normalizeLayerEntry,
  readingStatus,
  runTablePageQuery,
  runWidgetAggregation,
  storedIdOf,
  tableSlot,
  upsertBy,
  widgetSlot,
  withId,
  withSelectedId,
} from "./context-aggregation.js";
import { type ContextUiState, type ExplorationContextOptions, initialState } from "./context-state.js";
import { combineClauses, selectFeatures } from "./filter-clauses.js";
import { FollowedSource } from "./followed-source.js";
import { compileInteractions, filterOfRule, resolveEventExpression } from "./interactions.js";
import type { FedLayer } from "./layer-feed.js";
import { BoundedPropertyCache, DEFAULT_CAPTURE_CACHE_CAPACITY } from "./lru.js";
import { withPrimaryLayer, withoutPrimaryLayer } from "./primary-layer.js";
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
  type MapView,
  type MetricResult,
  type MetricStat,
  type MutationOptions,
  type ReadingStatus,
  type StoryState,
  type SwipeState,
  type ViewportState,
  type VisibleFeaturesOptions,
} from "./types.js";
import { UNKNOWN_METRIC, describeGroups, metricOfAnswer, metricOfRows } from "./widget-metrics.js";

const MAX_ALERTS = 20;

export { bboxesIntersect, combineFilterExprs, getFeatureId };

export type { ExplorationContextOptions } from "./context-state.js";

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

type CategoricalLook = Partial<Extract<VisualizationPreset, { kind: "categorical" }>>;

/** What a preset says about the colors of categories. */
const lookOf = ({ palette, categories, otherColor }: CategoricalLook): string =>
  JSON.stringify([palette, categories, otherColor]);

const nowIso = () => new Date().toISOString();

const PROVIDER_ALERT = "agg";

export class ExplorationContext implements Disposable {
  readonly #subscribers = new Set<SubscriberEntry>();
  readonly #propertyCache: BoundedPropertyCache;
  readonly #palette: readonly string[];
  readonly #aggregation: AggregationStore;

  #sourceId: string | null;
  /** Tells apart the data of sources with the same id: an address, or the data itself. Null when it is not known. */
  #data: unknown = null;
  #fields: SourceField[] = [];
  #areFieldsListed = false;
  #allFeatures: QueryFeature[] = [];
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
  /** The look of the preset for which the categories got their colors. */
  #look = lookOf({});
  #storedValues = new Map<string, StoredValue>();
  #rules: readonly InteractionRule[] = [];
  #version = 0;
  #disposed = false;
  #alertSeq = 0;
  #snapshot: ExplorationSnapshot;
  #notifyScheduled = false;
  #pendingActors = new Set<string | null>();
  #spatialGeometries: Geometry[] = [];
  #state: ContextUiState;
  #ownProvider: WidgetAggregationProvider | null;
  readonly #followed = new FollowedSource({
    readScope: () => this.#readScope(),
    showLoading: (options, source) => this.#showLoading(options, source),
    showRefreshing: () => {
      if (!this.#state.loading) this.#state.refreshing = true;
    },
    showLayer: (layer, label) => this.#showLayer(layer, label),
    showFailure: (message) => this.#showFailure(message),
    showUnopened: (message) => {
      this.#forgetRows();
      this.#showFailure(message);
    },
  });
  #hasData: boolean;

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
    this.#allFeatures = (options.features ?? []).map(withId);
    this.#setFields(options.fields);
    this.#capabilities = { ...DEFAULT_CAPABILITIES, ...options.capabilities };
    this.#layers = (options.layers ?? []).map(normalizeLayerEntry);
    this.#colorField = options.colorField ?? null;
    this.#viewportFilter = options.viewportFilter ?? false;
    this.#state = initialState(options);
    if (options.camera) this.#state.camera = { ...options.camera, seq: ++this.#cameraSeq };
    if (options.baseFilter) this.#setBaseFilter(options.baseFilter);
    this.#rules = options.rules ?? [];
    this.#resetCategoryColors();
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
    this.#rules = rules;
  }
  /** Add rules, and get a function that removes them again. */
  addRules(rules: readonly InteractionRule[]): () => void {
    this.#rules = [...this.#rules, ...rules];
    return () => this.setRules(this.#rules.filter((rule) => !rules.includes(rule)));
  }

  setColorField(field: string | null, options?: MutationOptions): void {
    if (this.#colorField === field) return;
    this.#colorField = field;
    this.#resetCategoryColors();
    this.#buildCategoryColors();
    this.#commitKeepingAggregation(options);
  }

  get #catField(): string | null {
    const v = this.#state.visualization;
    return this.#colorField ?? (v?.kind === "categorical" ? v.field : null);
  }

  get #categoricalLook(): CategoricalLook {
    const v = this.#state.visualization;
    return v?.kind === "categorical" && (!this.#colorField || v.field === this.#colorField) ? v : {};
  }

  #resetCategoryColors(): void {
    this.#categoryColors = { ...this.#categoricalLook.categories };
    this.#look = lookOf(this.#categoricalLook);
  }

  getCategoryColor(category: string): string {
    const known = this.#categoryColors;
    if (Object.hasOwn(known, category) && known[category]) return known[category];
    const { palette, otherColor, maxCategories } = this.#categoricalLook;
    const colors = palette ? resolvePalette(palette, "okabe-ito") : this.#palette;
    const color =
      (maxCategories !== undefined && Object.keys(known).length >= maxCategories
        ? undefined
        : unusedColors(colors, Object.values(known))[0]) ??
      otherColor ??
      FALLBACK_COLOR;
    this.#categoryColors = { ...known, [category]: color };
    return color;
  }

  #applyFeatures(features: readonly QueryFeature[], fields: readonly SourceField[] | undefined, label?: string): void {
    const rows = withSelectedId(features, this.#allFeatures, this.#selectedFeatureId);
    this.#allFeatures = rows.map(withId);
    this.#setFields(fields);
    this.#hasData = true;
    Object.assign(this.#state, { loading: false, refreshing: false, error: null });
    this.#buildCategoryColors();
    if (this.#sourceId) this.#syncPrimaryLayer(label ?? this.#sourceId);
  }

  #setFields(listed: readonly SourceField[] | undefined): void {
    this.#areFieldsListed = !!listed?.length;
    this.#fields = listed?.length ? [...listed] : inferFields(this.#allFeatures);
  }

  #useOwnProvider(): void {
    this.#aggregation[0] = this.#ownProvider;
    this.#resetAggregation("clear");
  }

  #forgetRows(): void {
    this.#allFeatures = [];
    this.#layers = withoutPrimaryLayer(this.#layers, this.#sourceId);
  }

  /** Another source can have features with the same ids, so nothing that is known of a feature stays. */
  #startSource(sourceId: string | null, data: unknown = null): void {
    this.#propertyCache.clear();
    // A selection, base filter, or pinned filter from a link can arrive before the first source.
    if (this.#sourceId !== null || this.#allFeatures.length) {
      this.#selectedFeature = this.#selectedFeatureId = this.#state.hoveredFeature = null;
      this.#drawerOpen = false;
      this.#searchText = "";
      for (const [id, clause] of this.#filterClauses) {
        if (id !== "base" && !clause.pinned) this.#filterClauses.delete(id);
      }
      this.#spatialGeometries = [];
      this.#storedValues.clear();
      this.#resetCategoryColors();
    }
    this.#sourceId = sourceId;
    this.#data = data;
  }

  #showLoading({ colorField, baseFilter }: AttachSourceOptions, source?: HonuaSource<any>): void {
    this.#useOwnProvider();
    this.#hasData = false;
    if (source) {
      const data = source.url ?? source;
      if (this.#sourceId !== source.id || (this.#data && this.#data !== data)) {
        this.#layers = withoutPrimaryLayer(this.#layers, this.#sourceId);
        this.#startSource(source.id, data);
        this.#allFeatures = [];
      }
      this.#data = data;
      if (colorField) this.#colorField = colorField;
      if (baseFilter) this.#setBaseFilter(baseFilter);
    }
    Object.assign(this.#state, { loading: true, refreshing: false, error: null });
    this.#commit();
  }

  #showLayer({ metadata, fields, features, isWaiting }: FedLayer, label?: string): void {
    if (metadata) this.#capabilities = { ...DEFAULT_CAPABILITIES, ...metadata.capabilities };
    const isFirst = this.#state.loading;
    this.#aggregation[0] = this.#followed.completeProvider(this.#ownProvider);
    this.#applyFeatures(features, fields, label);
    this.#state.refreshing = isWaiting;
    if (isFirst) this.#commit();
    else this.#commitKeepingAggregation();
  }

  #showFailure(error: string): void {
    Object.assign(this.#state, { loading: false, refreshing: false, error });
    this.#commit();
  }

  /** Attach a source that must be opened first. Until then the dashboard is loading, and a failure is its error. */
  async openSource(open: () => Promise<HonuaSource<any>>, options: AttachSourceOptions = {}): Promise<void> {
    if (!this.#disposed) await this.#followed.open(open, options);
  }

  async attachSource(source: HonuaSource<any>, options: AttachSourceOptions = {}): Promise<void> {
    if (!this.#disposed) await this.#followed.attach(source, options);
  }

  #readScope() {
    const { filter: expr, geometries } = combineClauses(this.#filterClauses);
    return { filter: expr, geometries, searchText: this.#searchText, visibleArea: this.#extent };
  }

  /** Show the change, and read the rows again when they are a window on the Layer. */
  #commitScope(options?: MutationOptions): void {
    this.#followed.refresh();
    this.#commit(options);
  }

  #commitExtent(options?: MutationOptions | string): void {
    this.#followed.followVisibleArea();
    this.#commitKeepingAggregation(options);
  }

  /**
   * A map calls this before it can say which area it shows, so that no rows are loaded for nothing. It calls the
   * result when it has no area to give.
   */
  expectVisibleArea(): () => void {
    return this.#followed.expectVisibleArea();
  }

  /** Continue with the provider and the data of a disposed context. A source is loaded again. */
  continueFrom(previous: ExplorationContext, { withData }: { readonly withData: boolean }): void {
    if (previous.#ownProvider) this.setAggregationProvider(previous.#ownProvider);
    if (!withData || this.#followed.restart(previous.#followed) || !previous.#hasData) return;
    this.setFeatures(previous.#allFeatures, {
      sourceId: previous.#sourceId ?? undefined,
      fields: previous.#areFieldsListed ? previous.#fields : undefined,
      capabilities: previous.#capabilities,
      colorField: previous.#colorField ?? undefined,
    });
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
    const sourceId = options?.sourceId;
    if (sourceId === undefined ? this.#followed.isActive : sourceId !== this.#sourceId)
      this.#startSource(sourceId ?? this.#sourceId, sourceId === undefined ? features : null);
    if (this.#followed.isActive) {
      this.#followed.leave();
      this.#useOwnProvider();
    }
    if (options?.capabilities) this.#capabilities = { ...this.#capabilities, ...options.capabilities };
    if (options?.colorField !== undefined && options.colorField !== this.#colorField) {
      this.#colorField = options.colorField;
      this.#resetCategoryColors();
    }
    this.#applyFeatures(features, options?.fields, options?.label);
    this.#commit(options);
  }

  upsertFeature(row: QueryFeature, options?: MutationOptions): void {
    if (this.#disposed) return;
    const feature = withId(row);
    const id = getFeatureId(feature);
    this.#allFeatures = upsertBy(this.#allFeatures, (item) => getFeatureId(item) === id, feature);
    if (id && this.#selectedFeatureId === id) this.#selectedFeature = feature;
    this.captureLayerProperties(feature);
    if (!this.#areFieldsListed) this.#fields = inferFields([feature], this.#fields);
    this.#hasData = true;
    this.#followed.forgetTotals();
    this.#buildCategoryColors();
    this.#commit(options);
  }

  deleteFeature(id: string | number, options?: MutationOptions): void {
    if (this.#disposed) return;
    const targetId = `${id}`;
    this.#allFeatures = this.#allFeatures.filter((feature) => getFeatureId(feature) !== targetId);
    if (this.#selectedFeatureId === targetId) this.#selectedFeature = this.#selectedFeatureId = null;
    this.#followed.forgetTotals();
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

  /** Tell which area is visible, and the view of the map that shows it. */
  setExtent(bbox: BBox | null, actorIdOrOptions?: string | MutationOptions, view: MapView | null = null): void {
    const isTurned = view !== null && view.bearing !== this.#state.viewport?.bearing;
    if (this.#disposed || (!isTurned && bboxesEqual(this.#extent, bbox))) return;
    this.#state.viewport = bbox && view && { ...view, bbox };
    this.#extent = bbox ? (bbox.slice(0, 4) as BBox) : null;
    this.#commitExtent(actorIdOrOptions);
  }

  setViewportFilter(enabled: boolean, options?: MutationOptions): void {
    if (this.#disposed || this.#viewportFilter === enabled) return;
    this.#viewportFilter = enabled;
    this.#commit(options);
  }

  #evaluateFilters(excludeOwnerId?: string) {
    const combined = combineClauses(this.#filterClauses, excludeOwnerId);
    // The server has already filtered the rows of a window.
    const features = this.readsStatistics
      ? this.#allFeatures
      : selectFeatures(this.#allFeatures, combined, { text: this.#searchText, fields: this.#fields });
    return [features, combined.filter, combined.clauses, combined.geometries] as const;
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
    if (camera) this.#state.viewport = null;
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
    const isCategorical = preset?.kind === "categorical" && preset.field;
    if (isCategorical && (this.#colorField !== preset.field || this.#look !== lookOf(preset))) {
      this.#colorField = preset.field;
      this.#resetCategoryColors();
      this.#buildCategoryColors();
    }
    this.#commitKeepingAggregation(options);
  }

  setBasemap(basemap: string, options?: MutationOptions): void {
    const next = basemap.trim() || "daylight";
    if (this.#disposed || (this.#state.hasChosenBasemap && this.#state.basemap === next)) return;
    Object.assign(this.#state, { basemap: next, hasChosenBasemap: true });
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
    this.#aggregation[0] = this.#followed.completeProvider(provider);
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
    if (this.readsStatistics) return this.#followed.loadedRows;
    return this.#hasData ? { rowsLoaded, rowsTotal: rowsLoaded, partialReason: null } : null;
  }

  /** Totals come from the server, because the rows here are only a part of the Layer. */
  get readsStatistics(): boolean {
    return this.#followed.isWindow;
  }

  aggregateWidget(req: WidgetAggregationQuery): WidgetAggregationResult | null {
    const isDistribution = req.kind === "histogram" || req.kind === "timeseries";
    if (this.#disposed || (isDistribution && this.readsStatistics && !this.#ownProvider)) return null;
    return runWidgetAggregation(this.#aggregation, req, () => this.#aggScope(req));
  }

  /** How far the provider has come with a question. Ready without an answer means that it has none to give. */
  aggregationStatus(query: WidgetAggregationQuery): ReadingStatus {
    return readingStatus(this.#aggregation, widgetSlot(query));
  }

  /** Whether a total is known. Without an answer the loaded rows give it, unless they are missing or only a part. */
  #statusOf(query: WidgetAggregationQuery, answer: unknown): ReadingStatus {
    const status = this.aggregationStatus(query);
    const fallback = status === "ready" && answer == null && this.readsStatistics ? "failed" : status;
    if (fallback === "ready" && answer == null && !this.#hasData) {
      if (this.#state.error) return "failed";
      if (this.#state.loading) return "loading";
    }
    return fallback;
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
    const wholeExtent = layer?.kind === "primary" ? this.#followed.layerExtent : null;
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
    this.#setAlerts([entry, ...this.#alerts.filter((item) => item.id !== id)].slice(0, MAX_ALERTS), options);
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
    if (!this.#disposed)
      for (const rule of compileInteractions(this.#rules).match(payload)) this.executeRule(rule, payload);
  }

  executeRule(rule: InteractionRule, payload: InteractionEventPayload): void {
    const o = { actorId: payload.from };
    const r = (v: unknown) => resolveEventExpression(v as string, payload);
    const a = rule.action;
    if (a === "setFilter" && rule.field) {
      const id = rule.ownerId ?? `${payload.from ?? "rule"}:${rule.field}`;
      this.setFilter(id, filterOfRule(rule, payload), {
        ...o,
        label: rule.label ?? `${rule.field} = ${r(rule.value) ?? ""}`,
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
    const answer = this.aggregateWidget(query);
    const isAnswered = answer?.value === null || Number.isFinite(answer?.value);
    const isUnusable = answer?.value !== undefined && !isAnswered;
    const status = isUnusable ? "failed" : this.#statusOf(query, isAnswered ? answer : null);
    if (answer && isAnswered) return { status, ...metricOfAnswer(stat, answer) };
    if (status !== "ready") return { status, ...UNKNOWN_METRIC };
    return { status, ...metricOfRows(query, this.getVisibleFeatures(options), this.#allFeatures) };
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
    const activeFilter = ownerId && !options?.ignoreFilters ? this.#filterClauses.get(ownerId)?.expr : null;
    const scope = { ...options, excludeOwnerId: ownerId };
    const query = { kind: "groupBy", field: groupBy, stat, valueField, ...scope } as const;
    const answered = this.aggregateWidget(query)?.groups;
    const status = this.#statusOf(query, answered);
    if (!answered && status !== "ready") return { status, groups: [] };
    const groups = answered ?? summarizeGroups(this.getVisibleFeatures(scope), { field: groupBy, stat, valueField });
    const activeField = this.#catField;
    const matchColor = !activeField || groupBy === activeField;
    const colorOf = (storedValue: string, index: number) =>
      matchColor ? this.getCategoryColor(storedValue) : (this.#palette[index] ?? FALLBACK_COLOR);
    return { status, groups: describeGroups(groups, { activeFilter, field: groupBy, colorOf }) };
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
    const features = this.getVisibleFeatures(options).map((row) => (storedIdOf(row) ? row : { ...row, id: undefined }));
    return JSON.stringify({ type: "FeatureCollection", features }, null, 2);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#followed.dispose();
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
    const legendItems = cats.length
      ? cats.map(([label, color]) => ({ label, color, value: this.#storedValues.get(label) }))
      : undefined;
    this.#layers = withPrimaryLayer(this.#layers, { id, label, color: this.#palette[0], legendItems });
  }

  #buildCategoryColors(): void {
    const field = this.#catField;
    if (!field) return;
    const { palette, categories, maxCategories, otherColor } = this.#categoricalLook;
    const groups = summarizeGroups(this.#allFeatures, { field, stat: "count" }).filter((g) => !isUnknownGroup(g));
    this.#storedValues = new Map(groups.map(({ category, storedValues }) => [category, storedValues[0]]));
    if (this.#state.visualization?.kind === "categorical" && this.#state.visualization.field === field) {
      const { colorMap } = groupCategoriesWithOverflow(this.#allFeatures, field, {
        tallies: { layer: groups, scope: groups },
        explicitCategories: categories,
        fallbackColors: this.#categoryColors,
        palette,
        maxCategories,
        otherColor,
      });
      this.#categoryColors = { ...this.#categoryColors, ...colorMap };
    } else for (const { category } of groups) this.getCategoryColor(category);
  }

  #buildSnapshot(): ExplorationSnapshot {
    const [filtered, combinedFilter, clauseRecord, geometries] = this.#evaluateFilters();
    this.#spatialGeometries = geometries;
    const extentFeatures = this.#extent ? filterFeaturesByExtent(filtered, this.#extent) : filtered;
    return {
      ...this.#state,
      loadedRows: this.#describeRows(),
      layerExtent: this.#followed.layerExtent,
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
