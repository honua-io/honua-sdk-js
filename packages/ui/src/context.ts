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
import type { BBox, Feature, Geometry } from "geojson";
import {
  type AggregationStore,
  type RasterBandStats,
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
  runWidgetAggregation,
} from "./context-aggregation.js";
import { formatLabel } from "./format.js";
import { buildFilterFromRule, compileInteractions, resolveEventExpression } from "./interactions.js";
import { BoundedPropertyCache, DEFAULT_CAPTURE_CACHE_CAPACITY } from "./lru.js";
import {
  type AlertMessage,
  type AttachSourceOptions,
  type CameraState,
  type ChartGroupDatum,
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
  type StoryState,
  type SwipeState,
  type ViewportState,
  type VisibleFeaturesOptions,
} from "./types.js";

export { bboxesIntersect, combineFilterExprs, getFeatureId };

export type {
  RasterBandStats,
  WidgetAggregationKind,
  WidgetAggregationProvider,
  WidgetAggregationRequest,
  WidgetAggregationResult,
} from "./context-aggregation.js";

interface SubscriberEntry {
  readonly listener: (snapshot: ExplorationSnapshot) => void;
  readonly actorId?: string;
}

export interface ExplorationContextOptions {
  readonly sourceId?: string;
  readonly features?: readonly Feature[];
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

export class ExplorationContext implements Disposable {
  readonly #subscribers = new Set<SubscriberEntry>();
  readonly #propertyCache: BoundedPropertyCache;
  readonly #palette: readonly string[];
  readonly #aggregation: AggregationStore;

  #sourceId: string | null;
  #fields: SourceField[];
  #allFeatures: Feature[];
  #filterClauses = new Map<string, FilterClause>();
  #searchText = "";
  #selectedFeature: Feature | null = null;
  #selectedFeatureId: string | null = null;
  #hoveredFeature: Feature | null = null;
  #drawerOpen = false;
  #viewport: ViewportState | null = null;
  #extent: BBox | null = null;
  #viewportFilter: boolean;
  #camera: CameraState | null;
  #cameraSeq = 0;
  #visualization: VisualizationPreset | null;
  #basemap: string;
  #swipe: SwipeState | null = null;
  #story: StoryState | null = null;
  #layers: LayerEntry[];
  #capabilities: SourceCapabilities;
  #alerts: AlertMessage[] = [];
  #loading = false;
  #error: string | null = null;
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
  #rasterStats: RasterBandStats | null;

  constructor(options: ExplorationContextOptions = {}) {
    this.#propertyCache = new BoundedPropertyCache(options.captureCacheCapacity ?? DEFAULT_CAPTURE_CACHE_CAPACITY);
    this.#palette = options.palette?.length ? options.palette : DEFAULT_CATEGORY_PALETTE;
    this.#aggregation = [
      options.aggregationProvider ?? null,
      0,
      new Map(),
      () => this.#commitKeepingAggregation(),
      (detail) => this.notify({ id: "agg", severity: "warning", title: "Aggregation provider error", detail }),
    ];
    this.#sourceId = options.sourceId ?? null;
    this.#allFeatures = options.features ? [...options.features] : [];
    this.#fields = options.fields ? [...options.fields] : inferFields(this.#allFeatures);
    this.#capabilities = { ...DEFAULT_CAPABILITIES, ...options.capabilities };
    this.#layers = options.layers ? options.layers.map(normalizeLayerEntry) : [];
    this.#colorField = options.colorField ?? null;
    this.#visualization = options.visualization ?? null;
    this.#basemap = options.basemap ?? "daylight";
    this.#viewportFilter = options.viewportFilter ?? false;
    this.#rasterStats = options.rasterStats ?? null;
    this.#camera = options.camera ? { ...options.camera, seq: ++this.#cameraSeq } : null;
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
    return createSubscription(() => {
      this.#subscribers.delete(entry);
    }, options?.signal);
  };

  captureLayerProperties(feature: Feature | null | undefined): Readonly<Record<string, unknown>> | null {
    if (!feature) return null;
    const id = getFeatureId(feature);
    return id
      ? this.#propertyCache.capture(id, feature.properties as Record<string, unknown> | undefined)
      : feature.properties
        ? { ...feature.properties }
        : {};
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
    if (Object.hasOwn(this.#categoryColors, category)) return this.#categoryColors[category];
    const color = this.#palette[Object.keys(this.#categoryColors).length] ?? "#94a3b8";
    this.#categoryColors = { ...this.#categoryColors, [category]: color };
    return color;
  }

  #applyFeatures(
    features: readonly Feature[],
    fields: readonly SourceField[] | undefined,
    options?: MutationOptions & { readonly label?: string },
  ): void {
    this.#allFeatures = [...features];
    this.#fields = fields?.length ? [...fields] : inferFields(this.#allFeatures);
    this.#loading = false;
    this.#error = null;
    this.#buildCategoryColors();
    if (this.#sourceId) this.#syncPrimaryLayer(options?.label ?? this.#sourceId);
    this.#commit(options);
  }

  async attachSource(source: HonuaSource<any>, options: AttachSourceOptions = {}): Promise<void> {
    if (this.#disposed) return;
    this.#sourceId = source.id;
    this.#loading = true;
    this.#error = null;
    if (options.colorField) this.#colorField = options.colorField;
    if (options.baseFilter) this.#setBaseFilter(options.baseFilter);
    this.#commit();
    try {
      const reqOpts = { signal: options.signal };
      const [meta, result] = await Promise.all([source.inspect(reqOpts).catch(() => null), source.query({}, reqOpts)]);
      if (this.#disposed) return;
      if (meta) this.#capabilities = { ...DEFAULT_CAPABILITIES, ...meta.capabilities };
      this.#applyFeatures(result.features, meta?.fields, { label: options.label ?? meta?.name ?? source.id });
    } catch (err) {
      if (this.#disposed) return;
      this.#loading = false;
      this.#error = errMsg(err);
      this.#commit();
    }
  }

  setFeatures(
    features: readonly Feature[],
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
    if (options?.sourceId !== undefined) this.#sourceId = options.sourceId;
    if (options?.capabilities) this.#capabilities = { ...this.#capabilities, ...options.capabilities };
    if (options?.colorField !== undefined && options.colorField !== this.#colorField) {
      this.#colorField = options.colorField;
      this.#categoryColors = {};
    }
    this.#applyFeatures(features, options?.fields, options);
  }

  upsertFeature(feature: Feature, options?: MutationOptions): void {
    if (this.#disposed) return;
    const id = getFeatureId(feature);
    const i = this.#allFeatures.findIndex((item) => getFeatureId(item) === id);
    this.#allFeatures =
      i >= 0 ? this.#allFeatures.map((item, idx) => (idx === i ? feature : item)) : [...this.#allFeatures, feature];
    if (this.#selectedFeatureId && this.#selectedFeatureId === id) this.#selectedFeature = feature;
    this.captureLayerProperties(feature);
    if (!this.#fields.length) this.#fields = inferFields(this.#allFeatures);
    this.#buildCategoryColors();
    this.#commit(options);
  }

  deleteFeature(id: string | number, options?: MutationOptions): void {
    if (this.#disposed) return;
    const targetId = String(id);
    this.#allFeatures = this.#allFeatures.filter((feature) => getFeatureId(feature) !== targetId);
    if (this.#selectedFeatureId === targetId) this.#selectedFeature = this.#selectedFeatureId = null;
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
    } else this.#filterClauses.set(ownerId, { ...clause, ...(options?.pinned ? { pinned: true } : {}) });
    this.#commit(options);
  }

  setFilter(ownerId: string, expr: FilterExpr | null, options?: MutationOptions): void {
    if (this.#disposed || (!this.#capabilities.filter && ownerId !== "base")) return;
    this.#setClause(ownerId, expr ? { ownerId, expr, label: options?.label } : null, options);
  }

  setSpatialFilter(ownerId: string, geometry: Geometry | null, options?: MutationOptions): void {
    if (this.#disposed || (!this.#capabilities.spatialFilter && !this.#capabilities.filter && ownerId !== "base"))
      return;
    this.#setClause(
      ownerId,
      geometry
        ? { ownerId, expr: filter.and(), geometry, label: options?.label ?? `Spatial filter (${ownerId})` }
        : null,
      options,
    );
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
    const keepBase = options?.keepBase ?? true;
    const keepPinned = options?.keepPinned ?? true;
    for (const [ownerId, clause] of this.#filterClauses) {
      if (!(keepBase && ownerId === "base") && !(keepPinned && clause.pinned)) this.#filterClauses.delete(ownerId);
    }
    this.#searchText = "";
    this.#commit(options);
  }

  setSearch(text: string, options?: MutationOptions): void {
    if (this.#disposed || this.#searchText === text) return;
    this.#searchText = text;
    this.#commit(options);
  }

  #normalizeSelection(feature: Feature) {
    const featureId = getFeatureId(feature);
    const mergedProps: Record<string, unknown> = {
      ...(featureId ? (this.#propertyCache.get(featureId) ?? {}) : {}),
      ...((feature.properties as Record<string, unknown> | null) ?? {}),
    };
    const normalized: Feature<Geometry, Record<string, unknown>> = {
      ...feature,
      id: feature.id ?? featureId,
      properties: mergedProps,
    };
    this.captureLayerProperties(normalized);
    this.#selectedFeature = normalized;
    this.#selectedFeatureId = featureId;
    return [featureId, normalized, mergedProps] as const;
  }

  selectFeature(feature: Feature | null, options?: MutationOptions & { readonly openDrawer?: boolean }): void {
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

  hoverFeature(feature: Feature | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    if (feature) this.captureLayerProperties(feature);
    if ((this.#hoveredFeature ? getFeatureId(this.#hoveredFeature) : null) === (feature ? getFeatureId(feature) : null))
      return;
    this.#hoveredFeature = feature;
    this.#commitKeepingAggregation(options);
  }

  openDrawer(feature?: Feature | null, options?: MutationOptions): void {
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
    this.#viewport = viewport;
    this.#extent = viewport.bbox;
    this.#commit(options);
  }

  setExtent(bbox: BBox | null, actorIdOrOptions?: string | MutationOptions): void {
    if (this.#disposed || bboxesEqual(this.#extent, bbox)) return;
    this.#extent = bbox ? ([...bbox.slice(0, 4)] as BBox) : null;
    this.#commit(actorIdOrOptions);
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
    for (const [ownerId, clause] of this.#filterClauses.entries()) {
      clauseRecord[ownerId] = clause;
      if (ownerId === excludeOwnerId) continue;
      if (clause.geometry) geometries.push(clause.geometry);
      if (!(clause.expr.op === "and" && clause.expr.exprs.length === 0)) exprs.push(clause.expr);
    }
    const combinedFilter = combineFilterExprs(exprs);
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

  getVisibleFeatures(options?: VisibleFeaturesOptions): readonly Feature[] {
    const ext = (options?.followExtent ?? this.#viewportFilter) ? this.#extent : null;
    if (options?.ignoreFilters) return ext ? filterFeaturesByExtent(this.#allFeatures, ext) : this.#allFeatures;
    if (!options?.excludeOwnerId) return ext ? this.#snapshot.extentFeatures : this.#snapshot.features;
    const base = this.#evaluateFilters(options.excludeOwnerId)[0];
    return ext ? filterFeaturesByExtent(base, ext) : base;
  }

  setCamera(camera: CameraState | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#camera = camera ? { ...camera, seq: ++this.#cameraSeq } : null;
    this.#commitKeepingAggregation(options);
  }

  flyToFeature(
    feature: Feature | null | undefined,
    options?: MutationOptions & { readonly zoom?: number; readonly duration?: number },
  ): void {
    const bbox = !this.#disposed && feature?.geometry ? computeGeometryBBox(feature.geometry) : null;
    if (!bbox) return;
    const isPoint = Math.abs(bbox[2] - bbox[0]) < 1e-6 && Math.abs(bbox[3] - bbox[1]) < 1e-6;
    this.setCamera(
      {
        ...(isPoint ? {} : { bounds: bbox }),
        center: [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2],
        zoom: isPoint ? (options?.zoom ?? 14) : options?.zoom,
        duration: options?.duration ?? 450,
      },
      options,
    );
  }

  setVisualization(preset: VisualizationPreset | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#visualization = preset;
    if (preset?.kind === "categorical" && preset.field && this.#colorField !== preset.field) {
      this.#colorField = preset.field;
      this.#categoryColors = preset.categories ? { ...preset.categories } : {};
      this.#buildCategoryColors();
    }
    this.#commitKeepingAggregation(options);
  }

  setBasemap(basemap: string, options?: MutationOptions): void {
    const next = basemap.trim() || "daylight";
    if (this.#disposed || this.#basemap === next) return;
    this.#basemap = next;
    this.#commitKeepingAggregation(options);
  }

  setSwipe(swipe: SwipeState | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#swipe = swipe ? { ...swipe, position: Math.max(0, Math.min(100, swipe.position)) } : null;
    this.#commitKeepingAggregation(options);
  }

  setStoryStep(story: StoryState | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#story = story;
    this.#commitKeepingAggregation(options);
  }

  registerLayer(entry: LayerEntry, options?: MutationOptions): void {
    if (this.#disposed) return;
    const normalized = normalizeLayerEntry(entry);
    const index = this.#layers.findIndex((layer) => layer.id === normalized.id);
    this.#layers =
      index >= 0
        ? this.#layers.map((layer, idx) => (idx === index ? normalized : layer))
        : [...this.#layers, normalized];
    this.#commitKeepingAggregation(options);
  }

  get rasterStats(): RasterBandStats | null {
    return this.#rasterStats;
  }
  setRasterStats(stats: RasterBandStats | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#rasterStats = stats;
    this.#commit(options);
  }
  get aggregationProvider(): WidgetAggregationProvider | null {
    return this.#aggregation[0];
  }
  setAggregationProvider(provider: WidgetAggregationProvider | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#aggregation[0] = provider;
    this.#aggregation[2].clear();
    this.#commit(options);
  }

  aggregateWidget(req: WidgetAggregationQuery): WidgetAggregationResult | null {
    if (this.#disposed || !this.#aggregation[0]?.aggregate) return null;
    const excluded = !req.ignoreFilters && req.excludeOwnerId ? this.#evaluateFilters(req.excludeOwnerId) : null;
    return runWidgetAggregation(this.#aggregation, req, {
      filter: req.ignoreFilters ? null : excluded ? excluded[1] : this.#snapshot.combinedFilter,
      spatialFilters: req.ignoreFilters ? [] : excluded ? excluded[3] : this.#spatialGeometries,
      extent: (req.followExtent ?? this.#viewportFilter) ? this.#extent : null,
      searchText: req.ignoreFilters ? "" : this.#searchText,
    });
  }

  toggleLayer(layerId: string, visible?: boolean, options?: MutationOptions): void {
    if (this.#disposed) return;
    let changed = false;
    this.#layers = this.#layers.map((layer) => {
      if (layer.id !== layerId) return layer;
      const nextVisible = visible ?? !layer.visible;
      if (nextVisible !== layer.visible) changed = true;
      return { ...layer, visible: nextVisible };
    });
    if (changed) this.#commitKeepingAggregation(options);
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

  #setLayerGroupVisibility(group: string, visibility: "visible" | "hidden", options?: MutationOptions): void {
    const target = group.trim();
    const nextVisible = visibility === "visible";
    if (target)
      this.#updateLayers(
        (l) => (l.group?.trim() === target && l.visible !== nextVisible ? { ...l, visible: nextVisible } : null),
        options,
      );
  }

  showLayerGroup(group: string, options?: MutationOptions): void {
    this.#setLayerGroupVisibility(group, "visible", options);
  }
  hideLayerGroup(group: string, options?: MutationOptions): void {
    this.#setLayerGroupVisibility(group, "hidden", options);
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
    const bounds = layer ? computeLayerFeaturesBBox(layer, this.#allFeatures) : null;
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
      timestamp: alert.timestamp ?? new Date().toISOString(),
      dismissible: alert.dismissible ?? true,
    };
    this.#setAlerts([entry, ...this.#alerts.filter((item) => item.id !== id)].slice(0, 20), options);
    return id;
  }

  acknowledgeAlert(id: string, options?: MutationOptions): void {
    if (this.#disposed || !this.#alerts.some((alert) => alert.id === id && !alert.acknowledged)) return;
    const now = new Date().toISOString();
    this.#setAlerts(
      this.#alerts.map((alert) => (alert.id === id ? { ...alert, acknowledged: true, acknowledgedAt: now } : alert)),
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
    switch (rule.action) {
      case "setFilter": {
        if (!rule.field) return;
        const v = r(rule.value);
        const owner = rule.ownerId ?? `${payload.from ?? "rule"}:${rule.field}`;
        const label = rule.label ?? `${rule.field} = ${String(v ?? "")}`;
        this.setFilter(owner, buildFilterFromRule(rule.field, rule.op, v), { ...o, label });
        break;
      }
      case "clearFilter":
        if (rule.ownerId) this.setFilter(rule.ownerId, null, o);
        else this.clearFilters(o);
        break;
      case "selectFeature":
        if (payload.feature) this.selectFeature(payload.feature, o);
        break;
      case "openDrawer":
        this.openDrawer(payload.feature, o);
        break;
      case "closeDrawer":
        this.closeDrawer(o);
        break;
      case "notify": {
        const title = String(r(rule.title ?? "Alert"));
        const detail = rule.detail ? String(r(rule.detail)) : undefined;
        this.notify({ severity: rule.severity ?? "info", title, detail }, o);
        break;
      }
      case "setViewport":
        if (payload.viewport) this.setViewport(payload.viewport, o);
        break;
    }
  }

  computeMetric(
    stat: MetricStat,
    field?: string,
    options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean; readonly where?: FilterExpr | null },
  ): MetricResult {
    const agg = this.aggregateWidget({ kind: stat, field, stat, ...options });
    if (agg && typeof agg.value === "number") {
      return makeMetric(agg.value, agg.baseline ?? agg.value, [agg.count ?? 0, agg.totalCount ?? agg.count ?? 0]);
    }
    const visible = this.getVisibleFeatures(options);
    const where = options?.where ?? null;
    const pick = (list: readonly Feature[]) => (where ? list.filter((f) => evaluateFilter(f, where)) : list);
    const [active, base] = [pick(visible), pick(this.#snapshot.allFeatures)];
    return makeMetric(aggregateMetric(active, stat, field), aggregateMetric(base, stat, field), [
      active.length,
      where ? visible.length : this.#snapshot.allFeatures.length,
    ]);
  }

  computeGroups(
    groupBy: string,
    stat: MetricStat = "count",
    valueField?: string,
    ownerId?: string,
    options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean },
  ): readonly ChartGroupDatum[] {
    const ownClause = ownerId && !options?.ignoreFilters ? this.#filterClauses.get(ownerId) : null;
    const activeCat =
      ownClause?.expr.op === "eq" && ownClause.expr.field === groupBy && ownClause.expr.value !== null
        ? String(ownClause.expr.value)
        : null;
    const agg = this.aggregateWidget({
      kind: "groupBy",
      field: groupBy,
      stat,
      valueField,
      ...options,
      excludeOwnerId: ownerId,
    });
    let entries: { category: string; count: number; value: number }[];
    if (agg?.groups) entries = [...agg.groups];
    else {
      const groups = new Map<string, Feature[]>();
      for (const f of this.getVisibleFeatures({ ...options, excludeOwnerId: ownerId })) {
        const raw = (f.properties as Record<string, unknown> | null)?.[groupBy];
        const k = raw == null || raw === "" ? "Unknown" : String(raw);
        (groups.get(k) ?? groups.set(k, []).get(k)!).push(f);
      }
      entries = [...groups.entries()].map(([category, items]) => ({
        category,
        count: items.length,
        value: aggregateMetric(items, stat, valueField),
      }));
    }
    entries.sort((a, b) => b.value - a.value || a.category.localeCompare(b.category));
    const total = entries.reduce((s, e) => s + Math.max(0, e.value), 0);
    const matchColor = !this.#colorField || groupBy === this.#colorField;
    return entries.map((e, i) => ({
      ...e,
      share: total > 0 ? e.value / total : 0,
      color:
        e.category === "Unknown"
          ? "#cbd5e1"
          : matchColor
            ? this.getCategoryColor(e.category)
            : (this.#palette[i] ?? "#94a3b8"),
      active: activeCat === e.category,
    }));
  }

  exportCsv(
    fields?: readonly string[],
    options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean },
  ): string {
    const rows = this.getVisibleFeatures(options);
    const columns = fields?.length
      ? fields
      : this.#fields.length
        ? this.#fields.map((field) => field.name)
        : Object.keys(rows[0]?.properties ?? {});
    return exportFeaturesCsv(rows, columns);
  }

  exportGeoJson(options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean }): string {
    return JSON.stringify({ type: "FeatureCollection", features: this.getVisibleFeatures(options) }, null, 2);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#aggregation[1] += 1;
    const stores = [
      this.#subscribers,
      this.#propertyCache,
      this.#filterClauses,
      this.#pendingActors,
      this.#aggregation[2],
    ];
    for (const s of stores) s.clear();
  }
  [Symbol.dispose](): void {
    this.dispose();
  }

  #syncPrimaryLayer(label: string): void {
    if (!this.#sourceId) return;
    const legendItems =
      this.#colorField && Object.keys(this.#categoryColors).length
        ? Object.entries(this.#categoryColors).map(([l, color]) => ({ label: l, color }))
        : undefined;
    if (!this.#layers.some((l) => l.id === this.#sourceId)) {
      this.#layers = [
        {
          id: this.#sourceId,
          label: label === this.#sourceId && /[-_]/.test(label) && !/\s/.test(label) ? formatLabel(label) : label,
          visible: true,
          kind: "primary",
          color: this.#palette[0],
          legendItems,
          interactive: true,
        },
        ...this.#layers,
      ];
    } else if (legendItems) {
      this.#layers = this.#layers.map((l) => (l.id === this.#sourceId ? { ...l, legendItems } : l));
    }
  }

  #buildCategoryColors(): void {
    if (!this.#colorField) return;
    const next: Record<string, string> = { ...this.#categoryColors };
    const counts = new Map<string, number>();
    for (const f of this.#allFeatures) {
      const r = (f.properties as Record<string, unknown> | null)?.[this.#colorField];
      if (r != null && r !== "") counts.set(String(r), (counts.get(String(r)) ?? 0) + 1);
    }
    let idx = Object.keys(next).length;
    for (const [k] of [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
      if (!Object.hasOwn(next, k)) next[k] = this.#palette[idx++] ?? "#94a3b8";
    }
    this.#categoryColors = next;
  }

  #buildSnapshot(): ExplorationSnapshot {
    const [filtered, combinedFilter, clauseRecord, geometries] = this.#evaluateFilters();
    this.#spatialGeometries = geometries;
    const extentFeatures = this.#extent ? filterFeaturesByExtent(filtered, this.#extent) : filtered;
    return {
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
      hoveredFeature: this.#hoveredFeature,
      drawerOpen: this.#drawerOpen,
      viewport: this.#viewport,
      extent: this.#extent,
      viewportFilter: this.#viewportFilter,
      camera: this.#camera,
      visualization: this.#visualization,
      basemap: this.#basemap,
      swipe: this.#swipe,
      story: this.#story,
      layers: this.#layers,
      capabilities: this.#capabilities,
      alerts: this.#alerts,
      loading: this.#loading,
      error: this.#error,
      colorField: this.#colorField,
      categoryColors: this.#categoryColors,
      rasterStats: this.#rasterStats,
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
        const actors = new Set(this.#pendingActors);
        this.#pendingActors.clear();
        const current = this.#snapshot;
        const singleActor = actors.size === 1 ? [...actors][0] : null;
        for (const entry of [...this.#subscribers]) {
          if (singleActor && entry.actorId && entry.actorId === singleActor) continue;
          entry.listener(current);
        }
      });
    }
  }

  #commit(optionsOrActor?: MutationOptions | string): void {
    this.#aggregation[1] += 1;
    this.#commitKeepingAggregation(optionsOrActor);
  }
}

export function createExplorationContext(options?: ExplorationContextOptions): ExplorationContext {
  return new ExplorationContext(options);
}
