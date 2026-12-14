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
  const p = feature.properties as Record<string, unknown> | null | undefined;
  const c = feature.id ?? p?.id ?? p?.tmk ?? p?.unitId ?? p?.assetId ?? p?.code ?? p?.name;
  return c != null && String(c) !== "" ? String(c) : fallbackIndex !== undefined ? `feature-${fallbackIndex}` : "";
}

export function bboxesIntersect(a: BBox, b: BBox): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

function bboxesEqual(a: BBox | null, b: BBox | null): boolean {
  return a === b || (!!a && !!b && a.every((v, i) => Math.abs(v - b[i]) <= 1e-6));
}

function normalizeLayerEntry(entry: LayerEntry): LayerEntry {
  const group = entry.group?.trim() || undefined;
  return group === entry.group ? entry : { ...entry, group };
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function filterByExtent(features: readonly Feature[], extent: BBox | null): Feature[] {
  return extent
    ? features.filter((f) => {
        const b = computeGeometryBBox(f.geometry);
        return !!b && bboxesIntersect(b, extent);
      })
    : [...features];
}

interface SubscriberEntry {
  readonly listener: (snapshot: ExplorationSnapshot) => void;
  readonly actorId?: string;
}

export interface RasterBandStats {
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  readonly stdDev?: number;
  readonly count: number;
  readonly histogram?: readonly { readonly min: number; readonly max: number; readonly count: number }[];
}

export type WidgetAggregationKind = MetricStat | "groupBy" | "histogram" | "timeseries";

export interface WidgetAggregationRequest {
  readonly kind: WidgetAggregationKind;
  readonly field?: string;
  readonly valueField?: string;
  readonly stat?: MetricStat;
  readonly bins?: number;
  readonly filter?: FilterExpr | null;
  readonly spatialFilters?: readonly Geometry[];
  readonly extent?: BBox | null;
  readonly searchText?: string;
  readonly where?: FilterExpr | null;
  readonly ignoreFilters?: boolean;
  readonly excludeOwnerId?: string;
  readonly signal?: AbortSignal;
}

export interface WidgetAggregationResult {
  readonly value?: number;
  readonly baseline?: number;
  readonly count?: number;
  readonly totalCount?: number;
  readonly groups?: readonly { readonly category: string; readonly value: number; readonly count: number }[];
  readonly bins?: readonly { readonly min: number; readonly max: number; readonly count: number }[];
  readonly points?: readonly {
    readonly time: number;
    readonly label?: string;
    readonly value: number;
    readonly count: number;
  }[];
}

export interface WidgetAggregationProvider {
  aggregate?(req: WidgetAggregationRequest): WidgetAggregationResult | Promise<WidgetAggregationResult | null> | null;
}

declare module "./types.js" {
  interface ExplorationSnapshot {
    readonly rasterStats?: RasterBandStats | null;
  }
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
  readonly #sb = new Set<SubscriberEntry>();
  readonly #pc: BoundedPropertyCache;
  readonly #palette: readonly string[];

  #sourceId: string | null;
  #fields: SourceField[];
  #af: Feature[];
  #fc = new Map<string, FilterClause>();
  #searchText = "";
  #selectedFeature: Feature | null = null;
  #si: string | null = null;
  #hf: Feature | null = null;
  #drawerOpen = false;
  #viewport: ViewportState | null = null;
  #extent: BBox | null = null;
  #vf: boolean;
  #camera: CameraState | null;
  #cameraSeq = 0;
  #visualization: VisualizationPreset | null;
  #basemap: string;
  #swipe: SwipeState | null = null;
  #story: StoryState | null = null;
  #layers: LayerEntry[];
  #cp: SourceCapabilities;
  #alerts: AlertMessage[] = [];
  #loading = false;
  #error: string | null = null;
  #colorField: string | null;
  #cc: Record<string, string> = {};
  #cr = compileInteractions([]);
  #version = 0;
  #di = false;
  #alertSeq = 0;
  #sn: ExplorationSnapshot;
  #ns = false;
  #pa = new Set<string | null>();
  #agg: WidgetAggregationProvider | null;
  #av = 0;
  #ac = new Map<string, { readonly v: number; readonly r: WidgetAggregationResult | null }>();
  #sg: Geometry[] = [];
  #raster: RasterBandStats | null;

  constructor(options: ExplorationContextOptions = {}) {
    this.#pc = new BoundedPropertyCache(options.captureCacheCapacity ?? DEFAULT_CAPTURE_CACHE_CAPACITY);
    this.#palette = options.palette?.length ? options.palette : DEFAULT_CATEGORY_PALETTE;
    this.#sourceId = options.sourceId ?? null;
    this.#af = options.features ? [...options.features] : [];
    this.#fields = options.fields ? [...options.fields] : inferFields(this.#af);
    this.#cp = { ...DEFAULT_CAPABILITIES, ...options.capabilities };
    this.#layers = options.layers ? options.layers.map(normalizeLayerEntry) : [];
    this.#colorField = options.colorField ?? null;
    this.#visualization = options.visualization ?? null;
    this.#basemap = options.basemap ?? "daylight";
    this.#vf = options.viewportFilter ?? false;
    this.#agg = options.aggregationProvider ?? null;
    this.#raster = options.rasterStats ?? null;
    this.#camera = options.camera ? { ...options.camera, seq: ++this.#cameraSeq } : null;
    if (options.baseFilter) {
      this.#fc.set("base", { ownerId: "base", expr: options.baseFilter, label: "Base filter" });
    }
    if (options.rules?.length) this.#cr = compileInteractions(options.rules);
    this.#bc();
    this.#sn = this.#buildSnapshot();
  }

  get isDisposed(): boolean {
    return this.#di;
  }

  get subscriberCount(): number {
    return this.#sb.size;
  }

  get capturedPropertyCacheSize(): number {
    return this.#pc.size;
  }

  getSnapshot = (): ExplorationSnapshot => this.#sn;

  subscribe = (
    listener: (snapshot: ExplorationSnapshot) => void,
    options?: ExplorationListenerOptions,
  ): HonuaSubscription => {
    if (this.#di) return createSubscription(() => {});
    const entry: SubscriberEntry = { listener, actorId: options?.actorId };
    this.#sb.add(entry);
    return createSubscription(() => {
      this.#sb.delete(entry);
    }, options?.signal);
  };

  captureLayerProperties(feature: Feature | null | undefined): Readonly<Record<string, unknown>> | null {
    if (!feature) return null;
    const id = getFeatureId(feature);
    return id
      ? this.#pc.capture(id, feature.properties as Record<string, unknown> | undefined)
      : feature.properties
        ? { ...feature.properties }
        : {};
  }

  getCapturedProperties(featureId: string): Readonly<Record<string, unknown>> | undefined {
    return this.#pc.get(featureId);
  }

  setRules(rules: readonly InteractionRule[]): void {
    this.#cr = compileInteractions(rules);
  }

  addRules(rules: readonly InteractionRule[]): void {
    this.setRules([...this.#cr.rules, ...rules]);
  }

  setColorField(field: string | null, options?: MutationOptions): void {
    if (this.#colorField === field) return;
    this.#colorField = field;
    this.#cc = {};
    this.#bc();
    this.#cm(options);
  }

  getCategoryColor(category: string): string {
    if (Object.hasOwn(this.#cc, category)) return this.#cc[category];
    const color = this.#palette[Object.keys(this.#cc).length] ?? "#94a3b8";
    this.#cc = { ...this.#cc, [category]: color };
    return color;
  }

  #applyFeatures(
    features: readonly Feature[],
    fields: readonly SourceField[] | undefined,
    meta?: { readonly label?: string; readonly opts?: MutationOptions },
  ): void {
    this.#af = [...features];
    this.#fields = fields?.length ? [...fields] : inferFields(this.#af);
    this.#loading = false;
    this.#error = null;
    this.#bc();
    if (this.#sourceId) this.#syncPrimaryLayer(meta?.label ?? this.#sourceId);
    this.#cm(meta?.opts);
  }

  async attachSource(source: HonuaSource<any>, options: AttachSourceOptions = {}): Promise<void> {
    if (this.#di) return;
    this.#sourceId = source.id;
    this.#loading = true;
    this.#error = null;
    if (options.colorField) this.#colorField = options.colorField;
    if (options.baseFilter) this.#fc.set("base", { ownerId: "base", expr: options.baseFilter, label: "Base filter" });
    this.#cm();
    try {
      const [meta, result] = await Promise.all([
        source.inspect({ signal: options.signal }).catch(() => null),
        source.query({}, { signal: options.signal }),
      ]);
      if (this.#di) return;
      if (meta) this.#cp = { ...DEFAULT_CAPABILITIES, ...meta.capabilities };
      this.#applyFeatures(result.features, meta?.fields, { label: options.label ?? meta?.name ?? source.id });
    } catch (err) {
      if (this.#di) return;
      this.#loading = false;
      this.#error = errMsg(err);
      this.#cm();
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
    if (this.#di) return;
    if (options?.sourceId !== undefined) this.#sourceId = options.sourceId;
    if (options?.capabilities) this.#cp = { ...this.#cp, ...options.capabilities };
    if (options?.colorField !== undefined && options.colorField !== this.#colorField) {
      this.#colorField = options.colorField;
      this.#cc = {};
    }
    this.#applyFeatures(features, options?.fields, { label: options?.label, opts: options });
  }

  upsertFeature(feature: Feature, options?: MutationOptions): void {
    if (this.#di) return;
    const id = getFeatureId(feature);
    const next = [...this.#af];
    const i = next.findIndex((f) => getFeatureId(f) === id);
    if (i >= 0) next[i] = feature;
    else next.push(feature);
    this.#af = next;
    if (this.#si && this.#si === id) this.#selectedFeature = feature;
    this.captureLayerProperties(feature);
    if (!this.#fields.length) this.#fields = inferFields(next);
    this.#bc();
    this.#cm(options);
  }

  deleteFeature(id: string | number, options?: MutationOptions): void {
    if (this.#di) return;
    const tid = String(id);
    this.#af = this.#af.filter((f) => getFeatureId(f) !== tid);
    if (this.#si === tid) this.#selectedFeature = this.#si = null;
    this.#cm(options);
  }

  setCapabilities(capabilities: Partial<SourceCapabilities>, options?: MutationOptions): void {
    if (this.#di) return;
    this.#cp = { ...this.#cp, ...capabilities };
    this.#cm(options);
  }

  #setClause(ownerId: string, clause: FilterClause | null, options?: MutationOptions): void {
    if (clause === null) {
      if (!this.#fc.delete(ownerId)) return;
    } else this.#fc.set(ownerId, { ...clause, ...(options?.pinned ? { pinned: true } : {}) });
    this.#cm(options);
  }

  setFilter(ownerId: string, expr: FilterExpr | null, options?: MutationOptions): void {
    if (this.#di || (!this.#cp.filter && ownerId !== "base")) return;
    this.#setClause(ownerId, expr ? { ownerId, expr, label: options?.label } : null, options);
  }

  setSpatialFilter(ownerId: string, geometry: Geometry | null, options?: MutationOptions): void {
    if (this.#di || (!this.#cp.spatialFilter && !this.#cp.filter && ownerId !== "base")) return;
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
    if (this.#di) return;
    const [kb, kp] = [options?.keepBase ?? true, options?.keepPinned ?? true];
    for (const [k, c] of this.#fc) if (!(kb && k === "base") && !(kp && c.pinned)) this.#fc.delete(k);
    this.#searchText = "";
    this.#cm(options);
  }

  setSearch(text: string, options?: MutationOptions): void {
    if (this.#di || this.#searchText === text) return;
    this.#searchText = text;
    this.#cm(options);
  }

  #normalizeSelection(feature: Feature) {
    const featureId = getFeatureId(feature);
    const mergedProps: Record<string, unknown> = {
      ...(featureId ? (this.#pc.get(featureId) ?? {}) : {}),
      ...((feature.properties as Record<string, unknown> | null) ?? {}),
    };
    const normalized: Feature<Geometry, Record<string, unknown>> = {
      ...feature,
      id: feature.id ?? featureId,
      properties: mergedProps,
    };
    this.captureLayerProperties(normalized);
    this.#selectedFeature = normalized;
    this.#si = featureId;
    return { featureId, normalized, mergedProps };
  }

  selectFeature(feature: Feature | null, options?: MutationOptions & { readonly openDrawer?: boolean }): void {
    if (this.#di) return;
    if (!feature) {
      this.#selectedFeature = this.#si = null;
      if (options?.openDrawer === false) this.#drawerOpen = false;
      this.#cm(options);
      return;
    }
    const { featureId, normalized, mergedProps } = this.#normalizeSelection(feature);
    if (options?.openDrawer) this.#drawerOpen = true;
    this.#cm(options);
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
    if (this.#di) return;
    if (feature) this.captureLayerProperties(feature);
    if ((this.#hf ? getFeatureId(this.#hf) : null) === (feature ? getFeatureId(feature) : null)) return;
    this.#hf = feature;
    this.#cm(options);
  }

  openDrawer(feature?: Feature | null, options?: MutationOptions): void {
    if (this.#di) return;
    if (feature) this.#normalizeSelection(feature);
    this.#drawerOpen = true;
    this.#cm(options);
  }

  closeDrawer(options?: MutationOptions): void {
    if (this.#di || !this.#drawerOpen) return;
    this.#drawerOpen = false;
    this.#cm(options);
  }

  setViewport(viewport: ViewportState, options?: MutationOptions): void {
    if (this.#di) return;
    this.#viewport = viewport;
    this.#extent = viewport.bbox;
    this.#cm(options);
  }

  setExtent(bbox: BBox | null, actorIdOrOptions?: string | MutationOptions): void {
    if (this.#di || bboxesEqual(this.#extent, bbox)) return;
    this.#extent = bbox ? ([...bbox.slice(0, 4)] as BBox) : null;
    this.#cm(actorIdOrOptions);
  }

  setViewportFilter(enabled: boolean, options?: MutationOptions): void {
    if (this.#di || this.#vf === enabled) return;
    this.#vf = enabled;
    this.#cm(options);
  }

  #ef(excludeOwnerId?: string) {
    const clauseRecord: Record<string, FilterClause> = {};
    const exprs: FilterExpr[] = [];
    const geometries: Geometry[] = [];
    for (const [ownerId, clause] of this.#fc.entries()) {
      clauseRecord[ownerId] = clause;
      if (ownerId === excludeOwnerId) continue;
      if (clause.geometry) geometries.push(clause.geometry);
      if (!(clause.expr.op === "and" && clause.expr.exprs.length === 0)) exprs.push(clause.expr);
    }
    const combinedFilter = combineFilterExprs(exprs);
    let filtered = combinedFilter ? this.#af.filter((feature) => evaluateFilter(feature, combinedFilter)) : this.#af;
    if (geometries.length) {
      filtered = filtered.filter(
        (feature) => feature.geometry && geometries.every((geom) => geometryIntersects(feature.geometry, geom)),
      );
    }
    return {
      filtered: filterFeaturesBySearch(filtered, this.#searchText, getFeatureId),
      combinedFilter,
      clauseRecord,
      geometries,
    };
  }

  getVisibleFeatures(options?: VisibleFeaturesOptions): readonly Feature[] {
    const ext = (options?.followExtent ?? this.#vf) ? this.#extent : null;
    if (options?.ignoreFilters) return ext ? filterByExtent(this.#af, ext) : this.#af;
    if (!options?.excludeOwnerId) return ext ? this.#sn.extentFeatures : this.#sn.features;
    const base = this.#ef(options.excludeOwnerId).filtered;
    return ext ? filterByExtent(base, ext) : base;
  }

  setCamera(camera: CameraState | null, options?: MutationOptions): void {
    if (this.#di) return;
    this.#camera = camera ? { ...camera, seq: ++this.#cameraSeq } : null;
    this.#cm(options);
  }

  flyToFeature(
    feature: Feature | null | undefined,
    options?: MutationOptions & { readonly zoom?: number; readonly duration?: number },
  ): void {
    const bbox = !this.#di && feature?.geometry ? computeGeometryBBox(feature.geometry) : null;
    if (!bbox) return;
    const isPt = Math.abs(bbox[2] - bbox[0]) < 1e-6 && Math.abs(bbox[3] - bbox[1]) < 1e-6;
    this.setCamera(
      {
        ...(isPt ? {} : { bounds: bbox }),
        center: [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2],
        zoom: isPt ? (options?.zoom ?? 14) : options?.zoom,
        duration: options?.duration ?? 450,
      },
      options,
    );
  }

  setVisualization(preset: VisualizationPreset | null, options?: MutationOptions): void {
    if (this.#di) return;
    this.#visualization = preset;
    if (preset?.kind === "categorical" && preset.field && this.#colorField !== preset.field) {
      this.#colorField = preset.field;
      this.#cc = preset.categories ? { ...preset.categories } : {};
      this.#bc();
    }
    this.#cm(options);
  }

  setBasemap(basemap: string, options?: MutationOptions): void {
    if (this.#di) return;
    const next = basemap.trim() || "daylight";
    if (this.#basemap === next) return;
    this.#basemap = next;
    this.#cm(options);
  }

  setSwipe(swipe: SwipeState | null, options?: MutationOptions): void {
    if (this.#di) return;
    this.#swipe = swipe ? { ...swipe, position: Math.max(0, Math.min(100, swipe.position)) } : null;
    this.#cm(options);
  }

  setStoryStep(story: StoryState | null, options?: MutationOptions): void {
    if (this.#di) return;
    this.#story = story;
    this.#cm(options);
  }

  registerLayer(entry: LayerEntry, options?: MutationOptions): void {
    if (this.#di) return;
    const n = normalizeLayerEntry(entry);
    const i = this.#layers.findIndex((l) => l.id === n.id);
    this.#layers = i >= 0 ? this.#layers.map((l, idx) => (idx === i ? n : l)) : [...this.#layers, n];
    this.#cm(options);
  }

  get rasterStats(): RasterBandStats | null {
    return this.#raster;
  }

  setRasterStats(stats: RasterBandStats | null, options?: MutationOptions): void {
    if (this.#di) return;
    this.#raster = stats;
    this.#cm(options);
  }

  get aggregationProvider(): WidgetAggregationProvider | null {
    return this.#agg;
  }

  setAggregationProvider(provider: WidgetAggregationProvider | null, options?: MutationOptions): void {
    if (this.#di) return;
    this.#agg = provider;
    this.#ac.clear();
    this.#cm(options);
  }

  aggregateWidget(
    req: Omit<WidgetAggregationRequest, "filter" | "spatialFilters" | "extent" | "searchText"> & {
      readonly followExtent?: boolean;
    },
  ): WidgetAggregationResult | null {
    if (!this.#agg?.aggregate || this.#di) return null;
    const slot = JSON.stringify(req);
    const cur = this.#ac.get(slot);
    if (cur?.v === this.#av) return cur.r;
    const prev = cur?.r ?? null;
    const ver = this.#av;
    const ev = !req.ignoreFilters && req.excludeOwnerId ? this.#ef(req.excludeOwnerId) : null;
    const fail = (err: unknown) => {
      this.#ac.set(slot, { v: ver, r: prev });
      this.notify({ id: "agg", severity: "warning", title: "Aggregation provider error", detail: errMsg(err) });
    };
    try {
      const out = this.#agg.aggregate({
        ...req,
        filter: req.ignoreFilters ? null : ev ? ev.combinedFilter : this.#sn.combinedFilter,
        spatialFilters: req.ignoreFilters ? [] : ev ? ev.geometries : this.#sg,
        extent: (req.followExtent ?? this.#vf) ? this.#extent : null,
        searchText: req.ignoreFilters ? "" : this.#searchText,
      });
      if (out && "then" in out) {
        this.#ac.set(slot, { v: ver, r: prev });
        out.then(
          (r) => {
            if (!this.#di && this.#av === ver) {
              this.#ac.set(slot, { v: ver, r: r ?? null });
              this.#nt(null);
            }
          },
          (err) => {
            if (!this.#di && this.#av === ver) fail(err);
          },
        );
        return prev;
      }
      const r = out ?? null;
      this.#ac.set(slot, { v: ver, r });
      return r;
    } catch (err) {
      fail(err);
      return prev;
    }
  }

  #mapLayers(fn: (layer: LayerEntry) => LayerEntry | null, options?: MutationOptions): void {
    if (this.#di) return;
    let changed = false;
    this.#layers = this.#layers.map((l) => {
      const n = fn(l);
      if (n) changed = true;
      return n ?? l;
    });
    if (changed) this.#cm(options);
  }

  toggleLayer(layerId: string, visible?: boolean, options?: MutationOptions): void {
    this.#mapLayers((l) => {
      const v = visible ?? !l.visible;
      return l.id === layerId && v !== l.visible ? { ...l, visible: v } : null;
    }, options);
  }

  setLayerOpacity(layerId: string, opacity: number, options?: MutationOptions): void {
    const o = clampLayerOpacity(opacity);
    this.#mapLayers((l) => (l.id === layerId && (l.opacity ?? 1) !== o ? { ...l, opacity: o } : null), options);
  }

  #setGroupVis(group: string, v: boolean, options?: MutationOptions): void {
    const t = group.trim();
    if (t) this.#mapLayers((l) => (l.group?.trim() === t && l.visible !== v ? { ...l, visible: v } : null), options);
  }

  showLayerGroup(group: string, options?: MutationOptions): void {
    this.#setGroupVis(group, true, options);
  }

  hideLayerGroup(group: string, options?: MutationOptions): void {
    this.#setGroupVis(group, false, options);
  }

  reorderLayer(layerId: string, toIndex: number, options?: MutationOptions): void {
    const next = !this.#di ? reorderLayerList(this.#layers, layerId, toIndex) : null;
    if (next) {
      this.#layers = next;
      this.#cm(options);
    }
  }

  zoomToLayer(layerId: string, options?: MutationOptions): void {
    const layer = !this.#di ? this.#layers.find((e) => e.id === layerId) : null;
    const bounds = layer ? computeLayerFeaturesBBox(layer, this.#af) : null;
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
    if (this.#di) return "";
    const id = alert.id ?? `alert-${++this.#alertSeq}`;
    const entry: AlertMessage = {
      ...alert,
      id,
      timestamp: alert.timestamp ?? new Date().toISOString(),
      dismissible: alert.dismissible ?? true,
    };
    this.#alerts = [entry, ...this.#alerts.filter((a) => a.id !== id)].slice(0, 20);
    this.#cm(options, true);
    return id;
  }

  acknowledgeAlert(id: string, options?: MutationOptions): void {
    if (this.#di || !this.#alerts.some((a) => a.id === id && !a.acknowledged)) return;
    const now = new Date().toISOString();
    this.#alerts = this.#alerts.map((a) => (a.id === id ? { ...a, acknowledged: true, acknowledgedAt: now } : a));
    this.#cm(options, true);
  }

  dismissAlert(id: string, options?: MutationOptions): void {
    if (this.#di) return;
    const next = this.#alerts.filter((a) => a.id !== id);
    if (next.length !== this.#alerts.length) {
      this.#alerts = next;
      this.#cm(options, true);
    }
  }

  clearAlerts(options?: MutationOptions): void {
    if (this.#di || !this.#alerts.length) return;
    this.#alerts = [];
    this.#cm(options, true);
  }

  dispatchInteraction(payload: InteractionEventPayload): void {
    if (!this.#di) for (const rule of this.#cr.match(payload)) this.executeRule(rule, payload);
  }

  executeRule(rule: InteractionRule, payload: InteractionEventPayload): void {
    const o = { actorId: payload.from };
    const r = (v: unknown) => resolveEventExpression(v as string, payload);
    switch (rule.action) {
      case "setFilter": {
        if (!rule.field) return;
        const v = r(rule.value);
        this.setFilter(
          rule.ownerId ?? `${payload.from ?? "rule"}:${rule.field}`,
          buildFilterFromRule(rule.field, rule.op, v),
          { ...o, label: rule.label ?? `${rule.field} = ${String(v ?? "")}` },
        );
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
      case "notify":
        this.notify(
          {
            severity: rule.severity ?? "info",
            title: String(r(rule.title ?? "Alert")),
            detail: rule.detail ? String(r(rule.detail)) : undefined,
          },
          o,
        );
        break;
      case "setViewport":
        if (payload.viewport) this.setViewport(payload.viewport, o);
        break;
    }
  }

  #rM(value: number, baseline: number, count: number, totalCount: number): MetricResult {
    const delta = value - baseline;
    return {
      value,
      baseline,
      delta,
      deltaPct: baseline !== 0 ? (delta / Math.abs(baseline)) * 100 : null,
      count,
      totalCount,
    };
  }

  computeMetric(
    stat: MetricStat,
    field?: string,
    options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean; readonly where?: FilterExpr | null },
  ): MetricResult {
    const agg = this.aggregateWidget({ kind: stat, field, stat, ...options });
    if (agg && typeof agg.value === "number") {
      return this.#rM(agg.value, agg.baseline ?? agg.value, agg.count ?? 0, agg.totalCount ?? agg.count ?? 0);
    }
    const visible = this.getVisibleFeatures(options);
    const w = options?.where ?? null;
    const active = w ? visible.filter((f) => evaluateFilter(f, w)) : visible;
    const base = w ? this.#sn.allFeatures.filter((f) => evaluateFilter(f, w)) : this.#sn.allFeatures;
    return this.#rM(
      aggregateMetric(active, stat, field),
      aggregateMetric(base, stat, field),
      active.length,
      w ? visible.length : this.#sn.allFeatures.length,
    );
  }

  computeGroups(
    groupBy: string,
    stat: MetricStat = "count",
    valueField?: string,
    ownerId?: string,
    options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean },
  ): readonly ChartGroupDatum[] {
    const oc = ownerId && !options?.ignoreFilters ? this.#fc.get(ownerId) : null;
    const activeCat =
      oc?.expr.op === "eq" && oc.expr.field === groupBy && oc.expr.value !== null ? String(oc.expr.value) : null;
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
    if (this.#di) return;
    this.#di = true;
    for (const s of [this.#sb, this.#pc, this.#fc, this.#pa, this.#ac]) s.clear();
  }

  [Symbol.dispose](): void {
    this.dispose();
  }

  #syncPrimaryLayer(label: string): void {
    if (!this.#sourceId) return;
    const legendItems =
      this.#colorField && Object.keys(this.#cc).length
        ? Object.entries(this.#cc).map(([l, color]) => ({ label: l, color }))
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

  #bc(): void {
    if (!this.#colorField) return;
    const next: Record<string, string> = { ...this.#cc };
    const counts = new Map<string, number>();
    for (const f of this.#af) {
      const r = (f.properties as Record<string, unknown> | null)?.[this.#colorField];
      if (r != null && r !== "") counts.set(String(r), (counts.get(String(r)) ?? 0) + 1);
    }
    let idx = Object.keys(next).length;
    for (const [k] of [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
      if (!Object.hasOwn(next, k)) next[k] = this.#palette[idx++] ?? "#94a3b8";
    }
    this.#cc = next;
  }

  #buildSnapshot(): ExplorationSnapshot {
    const { filtered, combinedFilter, clauseRecord, geometries } = this.#ef();
    this.#sg = geometries;
    const extentFeatures = this.#extent ? filterByExtent(filtered, this.#extent) : filtered;
    return {
      sourceId: this.#sourceId,
      fields: this.#fields,
      allFeatures: this.#af,
      features: this.#vf && this.#extent ? extentFeatures : filtered,
      extentFeatures,
      filterClauses: clauseRecord,
      combinedFilter,
      searchText: this.#searchText,
      selectedFeature: this.#selectedFeature,
      selectedFeatureId: this.#si,
      hoveredFeature: this.#hf,
      drawerOpen: this.#drawerOpen,
      viewport: this.#viewport,
      extent: this.#extent,
      viewportFilter: this.#vf,
      camera: this.#camera,
      visualization: this.#visualization,
      basemap: this.#basemap,
      swipe: this.#swipe,
      story: this.#story,
      layers: this.#layers,
      capabilities: this.#cp,
      alerts: this.#alerts,
      loading: this.#loading,
      error: this.#error,
      colorField: this.#colorField,
      categoryColors: this.#cc,
      rasterStats: this.#raster,
      version: this.#version,
    };
  }

  #nt(actorId: string | null): void {
    this.#pa.add(actorId);
    if (!this.#ns) {
      this.#ns = true;
      queueMicrotask(() => {
        this.#ns = false;
        if (this.#di) return;
        const actors = new Set(this.#pa);
        this.#pa.clear();
        const current = this.#sn;
        const singleActor = actors.size === 1 ? [...actors][0] : null;
        for (const entry of [...this.#sb]) {
          if (singleActor && entry.actorId && entry.actorId === singleActor) continue;
          entry.listener(current);
        }
      });
    }
  }

  #cm(optionsOrActor?: MutationOptions | string, keepAgg?: boolean): void {
    const actorId = typeof optionsOrActor === "string" ? optionsOrActor : optionsOrActor?.actorId;
    this.#version += 1;
    if (!keepAgg) this.#av += 1;
    this.#sn = this.#buildSnapshot();
    this.#nt(actorId ?? null);
  }
}

export function combineFilterExprs(exprs: readonly FilterExpr[]): FilterExpr | null {
  return exprs.length === 0 ? null : exprs.length === 1 ? exprs[0] : filter.and(...exprs);
}

export function createExplorationContext(options?: ExplorationContextOptions): ExplorationContext {
  return new ExplorationContext(options);
}
