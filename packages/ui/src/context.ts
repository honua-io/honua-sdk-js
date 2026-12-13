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

export function getFeatureId(feature: Feature | null | undefined, fallbackIndex?: number): string {
  if (!feature) return "";
  if (feature.id !== undefined && feature.id !== null) return String(feature.id);
  const props = feature.properties as Record<string, unknown> | null | undefined;
  const candidate = props?.id ?? props?.tmk ?? props?.unitId ?? props?.assetId ?? props?.code ?? props?.name;
  if (candidate !== undefined && candidate !== null && String(candidate).length > 0) return String(candidate);
  return fallbackIndex !== undefined ? `feature-${fallbackIndex}` : "";
}

export function bboxesIntersect(a: BBox, b: BBox): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

function bboxesEqual(a: BBox | null, b: BBox | null, eps = 1e-6): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a[0] - b[0]) <= eps &&
    Math.abs(a[1] - b[1]) <= eps &&
    Math.abs(a[2] - b[2]) <= eps &&
    Math.abs(a[3] - b[3]) <= eps
  );
}

function normalizeGroupName(group: string | undefined): string | undefined {
  const trimmed = group?.trim();
  return trimmed ? trimmed : undefined;
}

function normalizeLayerEntry(entry: LayerEntry): LayerEntry {
  const group = normalizeGroupName(entry.group);
  return group === entry.group ? entry : { ...entry, group };
}

function filterByExtent(features: readonly Feature[], extent: BBox | null): Feature[] {
  if (!extent) return [...features];
  const out: Feature[] = [];
  for (const feature of features) {
    const bbox = computeGeometryBBox(feature.geometry);
    if (bbox && bboxesIntersect(bbox, extent)) out.push(feature);
  }
  return out;
}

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
}

export class ExplorationContext implements Disposable {
  readonly #subscribers = new Set<SubscriberEntry>();
  readonly #propertyCache: BoundedPropertyCache;
  readonly #palette: readonly string[];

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

  constructor(options: ExplorationContextOptions = {}) {
    this.#propertyCache = new BoundedPropertyCache(options.captureCacheCapacity ?? DEFAULT_CAPTURE_CACHE_CAPACITY);
    this.#palette = options.palette?.length ? options.palette : DEFAULT_CATEGORY_PALETTE;
    this.#sourceId = options.sourceId ?? null;
    this.#allFeatures = options.features ? [...options.features] : [];
    this.#fields = options.fields ? [...options.fields] : inferFields(this.#allFeatures);
    this.#capabilities = { ...DEFAULT_CAPABILITIES, ...options.capabilities };
    this.#layers = options.layers ? options.layers.map(normalizeLayerEntry) : [];
    this.#colorField = options.colorField ?? null;
    this.#visualization = options.visualization ?? null;
    this.#basemap = options.basemap ?? "daylight";
    this.#viewportFilter = options.viewportFilter ?? false;
    this.#camera = options.camera ? { ...options.camera, seq: ++this.#cameraSeq } : null;
    if (options.baseFilter) {
      this.#filterClauses.set("base", { ownerId: "base", expr: options.baseFilter, label: "Base filter" });
    }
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
    if (!id) return feature.properties ? { ...feature.properties } : {};
    return this.#propertyCache.capture(id, feature.properties as Record<string, unknown> | undefined);
  }

  getCapturedProperties(featureId: string): Readonly<Record<string, unknown>> | undefined {
    return this.#propertyCache.get(featureId);
  }

  setRules(rules: readonly InteractionRule[]): void {
    this.#compiledRules = compileInteractions(rules);
  }

  addRules(rules: readonly InteractionRule[]): void {
    this.#compiledRules = compileInteractions([...this.#compiledRules.rules, ...rules]);
  }

  setColorField(field: string | null, options?: MutationOptions): void {
    if (this.#colorField === field) return;
    this.#colorField = field;
    this.#categoryColors = {};
    this.#buildCategoryColors();
    this.#commit(options);
  }

  getCategoryColor(category: string): string {
    if (Object.hasOwn(this.#categoryColors, category)) return this.#categoryColors[category];
    const index = Object.keys(this.#categoryColors).length;
    const color = index < this.#palette.length ? this.#palette[index] : "#94a3b8";
    this.#categoryColors = { ...this.#categoryColors, [category]: color };
    return color;
  }

  #applyFeatures(
    features: readonly Feature[],
    fields: readonly SourceField[] | undefined,
    meta?: { readonly label?: string; readonly opts?: MutationOptions },
  ): void {
    this.#allFeatures = [...features];
    this.#fields = fields?.length ? [...fields] : inferFields(this.#allFeatures);
    this.#loading = false;
    this.#error = null;
    this.#buildCategoryColors();
    if (this.#sourceId) this.#syncPrimaryLayer(meta?.label ?? this.#sourceId);
    this.#commit(meta?.opts);
  }

  async attachSource(source: HonuaSource<any>, options: AttachSourceOptions = {}): Promise<void> {
    if (this.#disposed) return;
    this.#sourceId = source.id;
    this.#loading = true;
    this.#error = null;
    if (options.colorField) this.#colorField = options.colorField;
    if (options.baseFilter)
      this.#filterClauses.set("base", { ownerId: "base", expr: options.baseFilter, label: "Base filter" });
    this.#commit();
    try {
      const [meta, result] = await Promise.all([
        source.inspect({ signal: options.signal }).catch(() => null),
        source.query({}, { signal: options.signal }),
      ]);
      if (this.#disposed) return;
      if (meta) this.#capabilities = { ...DEFAULT_CAPABILITIES, ...meta.capabilities };
      this.#applyFeatures(result.features, meta?.fields, { label: options.label ?? meta?.name ?? source.id });
    } catch (err) {
      if (this.#disposed) return;
      this.#loading = false;
      this.#error = err instanceof Error ? err.message : String(err);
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
    this.#applyFeatures(features, options?.fields, { label: options?.label, opts: options });
  }

  upsertFeature(feature: Feature, options?: MutationOptions): void {
    if (this.#disposed) return;
    const id = getFeatureId(feature);
    const next = [...this.#allFeatures];
    const index = next.findIndex((item) => getFeatureId(item) === id);
    if (index >= 0) next[index] = feature;
    else next.push(feature);
    this.#allFeatures = next;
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
    if (this.#selectedFeatureId === targetId) {
      this.#selectedFeature = null;
      this.#selectedFeatureId = null;
    }
    this.#commit(options);
  }

  setCapabilities(capabilities: Partial<SourceCapabilities>, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#capabilities = { ...this.#capabilities, ...capabilities };
    this.#commit(options);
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
    const retained = [...this.#filterClauses.entries()].filter(
      ([ownerId, clause]) => (keepBase && ownerId === "base") || (keepPinned && clause.pinned),
    );
    this.#filterClauses.clear();
    for (const [ownerId, clause] of retained) this.#filterClauses.set(ownerId, clause);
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
    return { featureId, normalized, mergedProps };
  }

  selectFeature(feature: Feature | null, options?: MutationOptions & { readonly openDrawer?: boolean }): void {
    if (this.#disposed) return;
    if (!feature) {
      this.#selectedFeature = null;
      this.#selectedFeatureId = null;
      if (options?.openDrawer === false) this.#drawerOpen = false;
      this.#commit(options);
      return;
    }
    const { featureId, normalized, mergedProps } = this.#normalizeSelection(feature);
    if (options?.openDrawer) this.#drawerOpen = true;
    this.#commit(options);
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
    const prevId = this.#hoveredFeature ? getFeatureId(this.#hoveredFeature) : null;
    const nextId = feature ? getFeatureId(feature) : null;
    if (prevId === nextId) return;
    this.#hoveredFeature = feature;
    this.#commit(options);
  }

  openDrawer(feature?: Feature | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    if (feature) this.#normalizeSelection(feature);
    this.#drawerOpen = true;
    this.#commit(options);
  }

  closeDrawer(options?: MutationOptions): void {
    if (this.#disposed || !this.#drawerOpen) return;
    this.#drawerOpen = false;
    this.#commit(options);
  }

  setViewport(viewport: ViewportState, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#viewport = viewport;
    this.#extent = viewport.bbox;
    this.#commit(options);
  }

  setExtent(bbox: BBox | null, actorIdOrOptions?: string | MutationOptions): void {
    if (this.#disposed || bboxesEqual(this.#extent, bbox)) return;
    this.#extent = bbox ? ([bbox[0], bbox[1], bbox[2], bbox[3]] as BBox) : null;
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
      ? this.#allFeatures.filter((feature) => evaluateFilter(feature, combinedFilter))
      : this.#allFeatures;
    if (geometries.length) {
      filtered = filtered.filter(
        (feature) => feature.geometry && geometries.every((geom) => geometryIntersects(feature.geometry, geom)),
      );
    }
    return { filtered: this.#filterBySearch(filtered), combinedFilter, clauseRecord };
  }

  getVisibleFeatures(options?: VisibleFeaturesOptions): readonly Feature[] {
    const followExtent = options?.followExtent ?? this.#viewportFilter;
    if (options?.ignoreFilters) {
      return followExtent && this.#extent ? filterByExtent(this.#allFeatures, this.#extent) : this.#allFeatures;
    }
    if (!options?.excludeOwnerId) {
      return followExtent && this.#extent ? this.#snapshot.extentFeatures : this.#snapshot.features;
    }
    const base = this.#evaluateFilters(options.excludeOwnerId).filtered;
    return followExtent && this.#extent ? filterByExtent(base, this.#extent) : base;
  }

  setCamera(camera: CameraState | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#cameraSeq += 1;
    this.#camera = camera ? { ...camera, seq: this.#cameraSeq } : null;
    this.#commit(options);
  }

  flyToFeature(
    feature: Feature | null | undefined,
    options?: MutationOptions & { readonly zoom?: number; readonly duration?: number },
  ): void {
    if (this.#disposed || !feature?.geometry) return;
    const bbox = computeGeometryBBox(feature.geometry);
    if (!bbox) return;
    const isPoint = Math.abs(bbox[2] - bbox[0]) < 1e-6 && Math.abs(bbox[3] - bbox[1]) < 1e-6;
    this.setCamera(
      isPoint
        ? { center: [bbox[0], bbox[1]], zoom: options?.zoom ?? 14, duration: options?.duration ?? 450 }
        : {
            bounds: bbox,
            center: [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2],
            zoom: options?.zoom,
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
    this.#commit(options);
  }

  setBasemap(basemap: string, options?: MutationOptions): void {
    if (this.#disposed) return;
    const next = basemap.trim() || "daylight";
    if (this.#basemap === next) return;
    this.#basemap = next;
    this.#commit(options);
  }

  setSwipe(swipe: SwipeState | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#swipe = swipe ? { ...swipe, position: Math.max(0, Math.min(100, swipe.position)) } : null;
    this.#commit(options);
  }

  setStoryStep(story: StoryState | null, options?: MutationOptions): void {
    if (this.#disposed) return;
    this.#story = story;
    this.#commit(options);
  }

  registerLayer(entry: LayerEntry, options?: MutationOptions): void {
    if (this.#disposed) return;
    const normalized = normalizeLayerEntry(entry);
    const index = this.#layers.findIndex((layer) => layer.id === normalized.id);
    this.#layers =
      index >= 0
        ? this.#layers.map((layer, idx) => (idx === index ? normalized : layer))
        : [...this.#layers, normalized];
    this.#commit(options);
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
    if (changed) this.#commit(options);
  }

  setLayerOpacity(layerId: string, opacity: number, options?: MutationOptions): void {
    if (this.#disposed) return;
    const nextOpacity = clampLayerOpacity(opacity);
    let changed = false;
    this.#layers = this.#layers.map((layer) => {
      if (layer.id !== layerId) return layer;
      if ((layer.opacity ?? 1) !== nextOpacity) changed = true;
      return { ...layer, opacity: nextOpacity };
    });
    if (changed) this.#commit(options);
  }

  #setLayerGroupVisibility(group: string, visibility: "visible" | "hidden", options?: MutationOptions): void {
    if (this.#disposed) return;
    const target = group.trim();
    if (!target) return;
    const nextVisible = visibility === "visible";
    let changed = false;
    this.#layers = this.#layers.map((layer) => {
      if (layer.group?.trim() !== target) return layer;
      if (layer.visible !== nextVisible) changed = true;
      return { ...layer, visible: nextVisible };
    });
    if (changed) this.#commit(options);
  }

  showLayerGroup(group: string, options?: MutationOptions): void {
    this.#setLayerGroupVisibility(group, "visible", options);
  }

  hideLayerGroup(group: string, options?: MutationOptions): void {
    this.#setLayerGroupVisibility(group, "hidden", options);
  }

  reorderLayer(layerId: string, toIndex: number, options?: MutationOptions): void {
    if (this.#disposed) return;
    const next = reorderLayerList(this.#layers, layerId, toIndex);
    if (!next) return;
    this.#layers = next;
    this.#commit(options);
  }

  zoomToLayer(layerId: string, options?: MutationOptions): void {
    if (this.#disposed) return;
    const layer = this.#layers.find((entry) => entry.id === layerId);
    if (!layer) return;
    const bounds = computeLayerFeaturesBBox(layer, this.#allFeatures);
    if (bounds) this.setCamera({ bounds, duration: 550 }, options);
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
    this.#alertSeq += 1;
    const id = alert.id ?? `alert-${this.#alertSeq}`;
    const entry: AlertMessage = {
      id,
      severity: alert.severity,
      title: alert.title,
      detail: alert.detail,
      timestamp: alert.timestamp ?? new Date().toISOString(),
      dismissible: alert.dismissible ?? true,
    };
    this.#alerts = [entry, ...this.#alerts.filter((item) => item.id !== id)].slice(0, 20);
    this.#commit(options);
    return id;
  }

  acknowledgeAlert(id: string, options?: MutationOptions): void {
    if (this.#disposed) return;
    let changed = false;
    const now = new Date().toISOString();
    this.#alerts = this.#alerts.map((alert) => {
      if (alert.id !== id || alert.acknowledged) return alert;
      changed = true;
      return { ...alert, acknowledged: true, acknowledgedAt: now };
    });
    if (changed) this.#commit(options);
  }

  dismissAlert(id: string, options?: MutationOptions): void {
    if (this.#disposed) return;
    const next = this.#alerts.filter((alert) => alert.id !== id);
    if (next.length === this.#alerts.length) return;
    this.#alerts = next;
    this.#commit(options);
  }

  clearAlerts(options?: MutationOptions): void {
    if (this.#disposed || !this.#alerts.length) return;
    this.#alerts = [];
    this.#commit(options);
  }

  dispatchInteraction(payload: InteractionEventPayload): void {
    if (this.#disposed) return;
    for (const rule of this.#compiledRules.match(payload)) this.executeRule(rule, payload);
  }

  executeRule(rule: InteractionRule, payload: InteractionEventPayload): void {
    const mutationOpts = { actorId: payload.from };
    const action = rule.action;
    if (action === "setFilter") {
      if (!rule.field) return;
      const value = resolveEventExpression(rule.value, payload);
      this.setFilter(
        rule.ownerId ?? `${payload.from ?? "rule"}:${rule.field}`,
        buildFilterFromRule(rule.field, rule.op, value),
        { ...mutationOpts, label: rule.label ?? `${rule.field} = ${String(value ?? "")}` },
      );
    } else if (action === "clearFilter") {
      if (rule.ownerId) this.setFilter(rule.ownerId, null, mutationOpts);
      else this.clearFilters({ keepBase: true, ...mutationOpts });
    } else if (action === "selectFeature") {
      if (payload.feature) this.selectFeature(payload.feature, mutationOpts);
    } else if (action === "openDrawer") {
      this.openDrawer(payload.feature ?? undefined, mutationOpts);
    } else if (action === "closeDrawer") {
      this.closeDrawer(mutationOpts);
    } else if (action === "notify") {
      this.notify(
        {
          severity: rule.severity ?? "info",
          title: String(resolveEventExpression(rule.title ?? "Alert", payload)),
          detail: rule.detail ? String(resolveEventExpression(rule.detail, payload)) : undefined,
        },
        mutationOpts,
      );
    } else if (action === "setViewport" && payload.viewport) {
      this.setViewport(payload.viewport, mutationOpts);
    }
  }

  computeMetric(
    stat: MetricStat,
    field?: string,
    options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean; readonly where?: FilterExpr | null },
  ): MetricResult {
    const visible = this.getVisibleFeatures(options);
    const whereExpr = options?.where ?? null;
    const active = whereExpr ? visible.filter((feature) => evaluateFilter(feature, whereExpr)) : visible;
    const baseSet = whereExpr
      ? this.#snapshot.allFeatures.filter((feature) => evaluateFilter(feature, whereExpr))
      : this.#snapshot.allFeatures;
    const value = aggregateMetric(active, stat, field);
    const baseline = aggregateMetric(baseSet, stat, field);
    const delta = value - baseline;
    return {
      value,
      baseline,
      delta,
      deltaPct: baseline !== 0 ? (delta / Math.abs(baseline)) * 100 : null,
      count: active.length,
      totalCount: whereExpr ? visible.length : this.#snapshot.allFeatures.length,
    };
  }

  computeGroups(
    groupBy: string,
    stat: MetricStat = "count",
    valueField?: string,
    ownerId?: string,
    options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean },
  ): readonly ChartGroupDatum[] {
    let activeCategory: string | null = null;
    if (ownerId && !options?.ignoreFilters) {
      const ownClause = this.#filterClauses.get(ownerId);
      if (ownClause?.expr.op === "eq" && ownClause.expr.field === groupBy && ownClause.expr.value !== null) {
        activeCategory = String(ownClause.expr.value);
      }
    }
    const baseSet = this.getVisibleFeatures({
      followExtent: options?.followExtent,
      excludeOwnerId: ownerId,
      ignoreFilters: options?.ignoreFilters,
    });
    const groups = new Map<string, Feature[]>();
    for (const feature of baseSet) {
      const raw = (feature.properties as Record<string, unknown> | null)?.[groupBy];
      const key = raw === undefined || raw === null || raw === "" ? "Unknown" : String(raw);
      const bucket = groups.get(key);
      if (bucket) bucket.push(feature);
      else groups.set(key, [feature]);
    }
    const entries = [...groups.entries()]
      .map(([category, items]) => ({ category, count: items.length, value: aggregateMetric(items, stat, valueField) }))
      .sort((a, b) => b.value - a.value || a.category.localeCompare(b.category));
    const total = entries.reduce((sum, entry) => sum + Math.max(0, entry.value), 0);
    const matchesColorField = !this.#colorField || groupBy === this.#colorField;
    return entries.map((entry, index) => ({
      ...entry,
      share: total > 0 ? entry.value / total : 0,
      color:
        entry.category === "Unknown"
          ? "#cbd5e1"
          : matchesColorField
            ? this.getCategoryColor(entry.category)
            : index < this.#palette.length
              ? this.#palette[index]
              : "#94a3b8",
      active: activeCategory === entry.category,
    }));
  }

  exportCsv(
    fields?: readonly string[],
    options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean },
  ): string {
    const rows = this.getVisibleFeatures(options);
    const columns = fields?.length
      ? [...fields]
      : this.#fields.length
        ? this.#fields.map((field) => field.name)
        : rows[0]?.properties
          ? Object.keys(rows[0].properties)
          : [];
    return exportFeaturesCsv(rows, columns);
  }

  exportGeoJson(options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean }): string {
    return JSON.stringify({ type: "FeatureCollection", features: this.getVisibleFeatures(options) }, null, 2);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#subscribers.clear();
    this.#propertyCache.clear();
    this.#filterClauses.clear();
    this.#pendingActors.clear();
  }

  [Symbol.dispose](): void {
    this.dispose();
  }

  #syncPrimaryLayer(label: string): void {
    if (!this.#sourceId) return;
    const legendItems =
      this.#colorField && Object.keys(this.#categoryColors).length
        ? Object.entries(this.#categoryColors).map(([itemLabel, color]) => ({ label: itemLabel, color }))
        : undefined;
    if (!this.#layers.some((layer) => layer.id === this.#sourceId)) {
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
      this.#layers = this.#layers.map((layer) => (layer.id === this.#sourceId ? { ...layer, legendItems } : layer));
    }
  }

  #buildCategoryColors(): void {
    if (!this.#colorField) return;
    const next: Record<string, string> = { ...this.#categoryColors };
    const counts = new Map<string, number>();
    for (const feature of this.#allFeatures) {
      const raw = (feature.properties as Record<string, unknown> | null)?.[this.#colorField];
      if (raw === undefined || raw === null || raw === "") continue;
      const key = String(raw);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    let colorIndex = Object.keys(next).length;
    for (const [key] of [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
      if (!Object.hasOwn(next, key)) {
        next[key] = colorIndex < this.#palette.length ? this.#palette[colorIndex] : "#94a3b8";
        colorIndex += 1;
      }
    }
    this.#categoryColors = next;
  }

  #filterBySearch(features: readonly Feature[]): Feature[] {
    return filterFeaturesBySearch(features, this.#searchText, getFeatureId);
  }

  #buildSnapshot(): ExplorationSnapshot {
    const { filtered, combinedFilter, clauseRecord } = this.#evaluateFilters();
    const extentFeatures = this.#extent ? filterByExtent(filtered, this.#extent) : filtered;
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
      version: this.#version,
    };
  }

  #commit(optionsOrActor?: MutationOptions | string): void {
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
}

export function combineFilterExprs(exprs: readonly FilterExpr[]): FilterExpr | null {
  return exprs.length === 0 ? null : exprs.length === 1 ? exprs[0] : filter.and(...exprs);
}

export function createExplorationContext(options?: ExplorationContextOptions): ExplorationContext {
  return new ExplorationContext(options);
}
