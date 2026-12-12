import { createSubscription, evaluateFilter, filter } from "@honua/sdk";
import type {
  FilterExpr,
  HonuaSource,
  HonuaSubscription,
  SourceCapabilities,
  SourceField,
  VisualizationPreset,
} from "@honua/sdk";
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
  const p = feature.properties as Record<string, unknown> | null | undefined;
  const c = p?.id ?? p?.tmk ?? p?.unitId ?? p?.assetId ?? p?.code ?? p?.name;
  if (c !== undefined && c !== null && String(c).length > 0) return String(c);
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

function filterByExtent(features: readonly Feature[], extent: BBox | null): Feature[] {
  if (!extent) return [...features];
  const out: Feature[] = [];
  for (const f of features) {
    const fb = computeGeometryBBox(f.geometry);
    if (fb && bboxesIntersect(fb, extent)) out.push(f);
  }
  return out;
}

function inferFields(features: readonly Feature[]): SourceField[] {
  const m = new Map<string, SourceField["type"]>();
  for (const f of features.slice(0, 64)) {
    const p = f.properties;
    if (!p) continue;
    for (const [k, v] of Object.entries(p)) {
      if (m.has(k) || v === null || v === undefined) continue;
      m.set(
        k,
        typeof v === "number"
          ? "number"
          : typeof v === "boolean"
            ? "boolean"
            : typeof v === "string"
              ? "string"
              : "json",
      );
    }
  }
  return [...m.entries()].map(([name, type]) => ({ name, type }));
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

interface Sub {
  readonly fn: (snapshot: ExplorationSnapshot) => void;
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
  private readonly subs = new Set<Sub>();
  private readonly pc: BoundedPropertyCache;
  private readonly pal: readonly string[];

  private sid: string | null;
  private flds: SourceField[];
  private allF: Feature[];
  private fc = new Map<string, FilterClause>();
  private sq = "";
  private sf: Feature | null = null;
  private sfId: string | null = null;
  private hf: Feature | null = null;
  private dr = false;
  private vp: ViewportState | null = null;
  private ext: BBox | null = null;
  private vf: boolean;
  private cam: CameraState | null;
  private cSeq = 0;
  private viz: VisualizationPreset | null;
  private bm: string;
  private sw: SwipeState | null = null;
  private st: StoryState | null = null;
  private ly: LayerEntry[];
  private cap: SourceCapabilities;
  private al: AlertMessage[] = [];
  private ld = false;
  private err: string | null = null;
  private cf: string | null;
  private cc: Record<string, string> = {};
  private cr = compileInteractions([]);
  private ver = 0;
  private dis = false;
  private aSeq = 0;
  private sn: ExplorationSnapshot;
  private ns = false;
  private pa = new Set<string | null>();

  constructor(options: ExplorationContextOptions = {}) {
    this.pc = new BoundedPropertyCache(options.captureCacheCapacity ?? DEFAULT_CAPTURE_CACHE_CAPACITY);
    this.pal = options.palette?.length ? options.palette : DEFAULT_CATEGORY_PALETTE;
    this.sid = options.sourceId ?? null;
    this.allF = options.features ? [...options.features] : [];
    this.flds = options.fields ? [...options.fields] : inferFields(this.allF);
    this.cap = { ...DEFAULT_CAPABILITIES, ...options.capabilities };
    this.ly = options.layers ? [...options.layers] : [];
    this.cf = options.colorField ?? null;
    this.viz = options.visualization ?? null;
    this.bm = options.basemap ?? "daylight";
    this.vf = options.viewportFilter ?? false;
    this.cam = options.camera ? { ...options.camera, seq: ++this.cSeq } : null;
    if (options.baseFilter) {
      this.fc.set("base", { ownerId: "base", expr: options.baseFilter, label: "Base filter" });
    }
    if (options.rules?.length) this.cr = compileInteractions(options.rules);
    this.buildCat();
    this.sn = this.mkSnap();
  }

  get isDisposed(): boolean {
    return this.dis;
  }

  get subscriberCount(): number {
    return this.subs.size;
  }

  get capturedPropertyCacheSize(): number {
    return this.pc.size;
  }

  getSnapshot = (): ExplorationSnapshot => this.sn;

  subscribe = (
    listener: (snapshot: ExplorationSnapshot) => void,
    options?: ExplorationListenerOptions,
  ): HonuaSubscription => {
    if (this.dis) return createSubscription(() => {});
    const e: Sub = { fn: listener, actorId: options?.actorId };
    this.subs.add(e);
    return createSubscription(() => {
      this.subs.delete(e);
    }, options?.signal);
  };

  captureLayerProperties(feature: Feature | null | undefined): Readonly<Record<string, unknown>> | null {
    if (!feature) return null;
    const id = getFeatureId(feature);
    if (!id) return feature.properties ? { ...feature.properties } : {};
    return this.pc.capture(id, feature.properties as Record<string, unknown> | undefined);
  }

  getCapturedProperties(featureId: string): Readonly<Record<string, unknown>> | undefined {
    return this.pc.get(featureId);
  }

  setRules(rules: readonly InteractionRule[]): void {
    this.cr = compileInteractions(rules);
  }

  addRules(rules: readonly InteractionRule[]): void {
    this.cr = compileInteractions([...this.cr.rules, ...rules]);
  }

  setColorField(field: string | null, options?: MutationOptions): void {
    if (this.cf === field) return;
    this.cf = field;
    this.cc = {};
    this.buildCat();
    this.commit(options?.actorId);
  }

  getCategoryColor(category: string): string {
    if (Object.hasOwn(this.cc, category)) return this.cc[category];
    const k = Object.keys(this.cc).length;
    const c = k < this.pal.length ? this.pal[k] : "#94a3b8";
    this.cc = { ...this.cc, [category]: c };
    return c;
  }

  async attachSource(source: HonuaSource<any>, options: AttachSourceOptions = {}): Promise<void> {
    if (this.dis) return;
    this.sid = source.id;
    this.ld = true;
    this.err = null;
    if (options.colorField) this.cf = options.colorField;
    if (options.baseFilter) this.fc.set("base", { ownerId: "base", expr: options.baseFilter, label: "Base filter" });
    this.commit();
    try {
      const [meta, result] = await Promise.all([
        source.inspect({ signal: options.signal }).catch(() => null),
        source.query({}, { signal: options.signal }),
      ]);
      if (this.dis) return;
      if (meta) {
        this.cap = { ...DEFAULT_CAPABILITIES, ...meta.capabilities };
        this.flds = meta.fields.length ? [...meta.fields] : inferFields(result.features);
      } else {
        this.flds = inferFields(result.features);
      }
      this.allF = [...result.features];
      this.ld = false;
      this.err = null;
      this.buildCat();
      this.syncPrim(options.label ?? meta?.name ?? source.id);
      this.commit();
    } catch (e) {
      if (this.dis) return;
      this.ld = false;
      this.err = e instanceof Error ? e.message : String(e);
      this.commit();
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
    if (this.dis) return;
    if (options?.sourceId !== undefined) this.sid = options.sourceId;
    if (options?.capabilities) this.cap = { ...this.cap, ...options.capabilities };
    if (options?.colorField !== undefined && options.colorField !== this.cf) {
      this.cf = options.colorField;
      this.cc = {};
    }
    this.allF = [...features];
    this.flds = options?.fields ? [...options.fields] : inferFields(this.allF);
    this.ld = false;
    this.err = null;
    this.buildCat();
    if (this.sid) this.syncPrim(options?.label ?? this.sid);
    this.commit(options?.actorId);
  }

  upsertFeature(feature: Feature, options?: MutationOptions): void {
    if (this.dis) return;
    const id = getFeatureId(feature);
    const next = [...this.allF];
    const i = next.findIndex((f) => getFeatureId(f) === id);
    if (i >= 0) next[i] = feature;
    else next.push(feature);
    this.allF = next;
    if (this.sfId && this.sfId === id) this.sf = feature;
    this.captureLayerProperties(feature);
    if (!this.flds.length) this.flds = inferFields(this.allF);
    this.buildCat();
    this.commit(options?.actorId);
  }

  deleteFeature(id: string | number, options?: MutationOptions): void {
    if (this.dis) return;
    const t = String(id);
    this.allF = this.allF.filter((f) => getFeatureId(f) !== t);
    if (this.sfId === t) {
      this.sf = null;
      this.sfId = null;
    }
    this.commit(options?.actorId);
  }

  setCapabilities(capabilities: Partial<SourceCapabilities>, options?: MutationOptions): void {
    if (this.dis) return;
    this.cap = { ...this.cap, ...capabilities };
    this.commit(options?.actorId);
  }

  setFilter(ownerId: string, expr: FilterExpr | null, options?: MutationOptions): void {
    if (this.dis || (!this.cap.filter && ownerId !== "base")) return;
    if (expr === null) {
      if (!this.fc.has(ownerId)) return;
      this.fc.delete(ownerId);
    } else {
      this.fc.set(ownerId, { ownerId, expr, label: options?.label, ...(options?.pinned ? { pinned: true } : {}) });
    }
    this.commit(options?.actorId);
  }

  setSpatialFilter(ownerId: string, geometry: Geometry | null, options?: MutationOptions): void {
    if (this.dis || (!this.cap.spatialFilter && !this.cap.filter && ownerId !== "base")) return;
    if (geometry === null) {
      if (!this.fc.has(ownerId)) return;
      this.fc.delete(ownerId);
    } else {
      this.fc.set(ownerId, {
        ownerId,
        expr: filter.and(),
        geometry,
        label: options?.label ?? `Spatial filter (${ownerId})`,
        ...(options?.pinned ? { pinned: true } : {}),
      });
    }
    this.commit(options?.actorId);
  }

  clearFilters(options?: {
    readonly keepBase?: boolean;
    readonly keepPinned?: boolean;
    readonly actorId?: string;
  }): void {
    if (this.dis) return;
    const kb = options?.keepBase ?? true;
    const kp = options?.keepPinned ?? true;
    const keep = [...this.fc.entries()].filter(([k, c]) => (kb && k === "base") || (kp && c.pinned));
    this.fc.clear();
    for (const [k, c] of keep) this.fc.set(k, c);
    this.sq = "";
    this.commit(options?.actorId);
  }

  setSearch(text: string, options?: MutationOptions): void {
    if (this.dis || this.sq === text) return;
    this.sq = text;
    this.commit(options?.actorId);
  }

  private normSel(feature: Feature) {
    const fid = getFeatureId(feature);
    const mergedProps: Record<string, unknown> = {
      ...(fid ? (this.pc.get(fid) ?? {}) : {}),
      ...((feature.properties as Record<string, unknown> | null) ?? {}),
    };
    const normalized: Feature<Geometry, Record<string, unknown>> = {
      ...feature,
      id: feature.id ?? fid,
      properties: mergedProps,
    };
    this.captureLayerProperties(normalized);
    this.sf = normalized;
    this.sfId = fid;
    return { fid, normalized, mergedProps };
  }

  selectFeature(feature: Feature | null, options?: MutationOptions & { readonly openDrawer?: boolean }): void {
    if (this.dis) return;
    if (!feature) {
      this.sf = null;
      this.sfId = null;
      if (options?.openDrawer === false) this.dr = false;
      this.commit(options?.actorId);
      return;
    }
    const { fid, normalized, mergedProps } = this.normSel(feature);
    if (options?.openDrawer) this.dr = true;
    this.commit(options?.actorId);
    this.dispatchInteraction({
      type: "feature.selected",
      sourceId: this.sid ?? undefined,
      from: options?.actorId,
      feature: normalized,
      featureId: fid,
      properties: mergedProps,
    });
  }

  hoverFeature(feature: Feature | null, options?: MutationOptions): void {
    if (this.dis) return;
    if (feature) this.captureLayerProperties(feature);
    if ((this.hf ? getFeatureId(this.hf) : null) === (feature ? getFeatureId(feature) : null)) return;
    this.hf = feature;
    this.commit(options?.actorId);
  }

  openDrawer(feature?: Feature | null, options?: MutationOptions): void {
    if (this.dis) return;
    if (feature) this.normSel(feature);
    this.dr = true;
    this.commit(options?.actorId);
  }

  closeDrawer(options?: MutationOptions): void {
    if (this.dis || !this.dr) return;
    this.dr = false;
    this.commit(options?.actorId);
  }

  setViewport(viewport: ViewportState, options?: MutationOptions): void {
    if (this.dis) return;
    this.vp = viewport;
    this.ext = viewport.bbox;
    this.commit(options?.actorId);
  }

  setExtent(bbox: BBox | null, actorIdOrOptions?: string | MutationOptions): void {
    if (this.dis || bboxesEqual(this.ext, bbox)) return;
    this.ext = bbox ? ([bbox[0], bbox[1], bbox[2], bbox[3]] as BBox) : null;
    this.commit(typeof actorIdOrOptions === "string" ? actorIdOrOptions : actorIdOrOptions?.actorId);
  }

  setViewportFilter(enabled: boolean, options?: MutationOptions): void {
    if (this.dis || this.vf === enabled) return;
    this.vf = enabled;
    this.commit(options?.actorId);
  }

  private evalFlt(excludeOwnerId?: string) {
    const clauseRecord: Record<string, FilterClause> = {};
    const exprs: FilterExpr[] = [];
    const geoms: Geometry[] = [];
    for (const [k, c] of this.fc.entries()) {
      clauseRecord[k] = c;
      if (k === excludeOwnerId) continue;
      if (c.geometry) geoms.push(c.geometry);
      if (!(c.expr.op === "and" && c.expr.exprs.length === 0)) exprs.push(c.expr);
    }
    const combinedFilter = combineFilterExprs(exprs);
    let out = combinedFilter ? this.allF.filter((f) => evaluateFilter(f, combinedFilter)) : this.allF;
    if (geoms.length) out = out.filter((f) => f.geometry && geoms.every((g) => geometryIntersects(f.geometry, g)));
    return { filtered: this.doSearch(out), combinedFilter, clauseRecord };
  }

  getVisibleFeatures(options?: VisibleFeaturesOptions): readonly Feature[] {
    const follow = options?.followExtent ?? this.vf;
    if (options?.ignoreFilters) return follow && this.ext ? filterByExtent(this.allF, this.ext) : this.allF;
    if (!options?.excludeOwnerId) return follow && this.ext ? this.sn.extentFeatures : this.sn.features;
    const base = this.evalFlt(options.excludeOwnerId).filtered;
    return follow && this.ext ? filterByExtent(base, this.ext) : base;
  }

  setCamera(camera: CameraState | null, options?: MutationOptions): void {
    if (this.dis) return;
    this.cSeq += 1;
    this.cam = camera ? { ...camera, seq: this.cSeq } : null;
    this.commit(options?.actorId);
  }

  flyToFeature(
    feature: Feature | null | undefined,
    options?: MutationOptions & { readonly zoom?: number; readonly duration?: number },
  ): void {
    if (this.dis || !feature?.geometry) return;
    const b = computeGeometryBBox(feature.geometry);
    if (!b) return;
    const pt = Math.abs(b[2] - b[0]) < 1e-6 && Math.abs(b[3] - b[1]) < 1e-6;
    this.setCamera(
      pt
        ? { center: [b[0], b[1]], zoom: options?.zoom ?? 14, duration: options?.duration ?? 450 }
        : {
            bounds: b,
            center: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2],
            zoom: options?.zoom,
            duration: options?.duration ?? 450,
          },
      options,
    );
  }

  setVisualization(preset: VisualizationPreset | null, options?: MutationOptions): void {
    if (this.dis) return;
    this.viz = preset;
    if (preset?.kind === "categorical" && preset.field && this.cf !== preset.field) {
      this.cf = preset.field;
      this.cc = preset.categories ? { ...preset.categories } : {};
      this.buildCat();
    }
    this.commit(options?.actorId);
  }

  setBasemap(basemap: string, options?: MutationOptions): void {
    if (this.dis) return;
    const n = basemap.trim() || "daylight";
    if (this.bm === n) return;
    this.bm = n;
    this.commit(options?.actorId);
  }

  setSwipe(swipe: SwipeState | null, options?: MutationOptions): void {
    if (this.dis) return;
    this.sw = swipe ? { ...swipe, position: Math.max(0, Math.min(100, swipe.position)) } : null;
    this.commit(options?.actorId);
  }

  setStoryStep(story: StoryState | null, options?: MutationOptions): void {
    if (this.dis) return;
    this.st = story;
    this.commit(options?.actorId);
  }

  registerLayer(entry: LayerEntry, options?: MutationOptions): void {
    if (this.dis) return;
    const i = this.ly.findIndex((l) => l.id === entry.id);
    this.ly = i >= 0 ? this.ly.map((l, j) => (j === i ? entry : l)) : [...this.ly, entry];
    this.commit(options?.actorId);
  }

  toggleLayer(layerId: string, visible?: boolean, options?: MutationOptions): void {
    if (this.dis) return;
    let changed = false;
    this.ly = this.ly.map((l) => {
      if (l.id !== layerId) return l;
      const nv = visible ?? !l.visible;
      if (nv !== l.visible) changed = true;
      return { ...l, visible: nv };
    });
    if (changed) this.commit(options?.actorId);
  }

  notify(
    alert: Omit<AlertMessage, "id" | "timestamp" | "dismissible"> & {
      readonly id?: string;
      readonly timestamp?: string;
      readonly dismissible?: boolean;
    },
    options?: MutationOptions,
  ): string {
    if (this.dis) return "";
    this.aSeq += 1;
    const id = alert.id ?? `alert-${this.aSeq}`;
    const entry: AlertMessage = {
      id,
      severity: alert.severity,
      title: alert.title,
      detail: alert.detail,
      timestamp: alert.timestamp ?? new Date().toISOString(),
      dismissible: alert.dismissible ?? true,
    };
    this.al = [entry, ...this.al.filter((a) => a.id !== id)].slice(0, 20);
    this.commit(options?.actorId);
    return id;
  }

  acknowledgeAlert(id: string, options?: MutationOptions): void {
    if (this.dis) return;
    let changed = false;
    const now = new Date().toISOString();
    this.al = this.al.map((a) => {
      if (a.id !== id || a.acknowledged) return a;
      changed = true;
      return { ...a, acknowledged: true, acknowledgedAt: now };
    });
    if (changed) this.commit(options?.actorId);
  }

  dismissAlert(id: string, options?: MutationOptions): void {
    if (this.dis) return;
    const next = this.al.filter((a) => a.id !== id);
    if (next.length === this.al.length) return;
    this.al = next;
    this.commit(options?.actorId);
  }

  clearAlerts(options?: MutationOptions): void {
    if (this.dis || !this.al.length) return;
    this.al = [];
    this.commit(options?.actorId);
  }

  dispatchInteraction(payload: InteractionEventPayload): void {
    if (this.dis) return;
    for (const r of this.cr.match(payload)) this.executeRule(r, payload);
  }

  executeRule(rule: InteractionRule, payload: InteractionEventPayload): void {
    const o = { actorId: payload.from };
    switch (rule.action) {
      case "setFilter": {
        if (!rule.field) return;
        const v = resolveEventExpression(rule.value, payload);
        this.setFilter(
          rule.ownerId ?? `${payload.from ?? "rule"}:${rule.field}`,
          buildFilterFromRule(rule.field, rule.op, v),
          {
            ...o,
            label: rule.label ?? `${rule.field} = ${String(v ?? "")}`,
          },
        );
        break;
      }
      case "clearFilter":
        if (rule.ownerId) this.setFilter(rule.ownerId, null, o);
        else this.clearFilters({ keepBase: true, ...o });
        break;
      case "selectFeature":
        if (payload.feature) this.selectFeature(payload.feature, o);
        break;
      case "openDrawer":
        this.openDrawer(payload.feature ?? undefined, o);
        break;
      case "closeDrawer":
        this.closeDrawer(o);
        break;
      case "notify":
        this.notify(
          {
            severity: rule.severity ?? "info",
            title: String(resolveEventExpression(rule.title ?? "Alert", payload)),
            detail: rule.detail ? String(resolveEventExpression(rule.detail, payload)) : undefined,
          },
          o,
        );
        break;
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
    const visible = this.getVisibleFeatures(options);
    const w = options?.where ?? null;
    const active = w ? visible.filter((f) => evaluateFilter(f, w)) : visible;
    const baseSet = w ? this.sn.allFeatures.filter((f) => evaluateFilter(f, w)) : this.sn.allFeatures;
    const value = aggregateMetric(active, stat, field);
    const baseline = aggregateMetric(baseSet, stat, field);
    const delta = value - baseline;
    return {
      value,
      baseline,
      delta,
      deltaPct: baseline !== 0 ? (delta / Math.abs(baseline)) * 100 : null,
      count: active.length,
      totalCount: w ? visible.length : this.sn.allFeatures.length,
    };
  }

  computeGroups(
    groupBy: string,
    stat: MetricStat = "count",
    valueField?: string,
    ownerId?: string,
    options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean },
  ): readonly ChartGroupDatum[] {
    let actCat: string | null = null;
    if (ownerId && !options?.ignoreFilters) {
      const own = this.fc.get(ownerId);
      if (own?.expr.op === "eq" && own.expr.field === groupBy && own.expr.value !== null) {
        actCat = String(own.expr.value);
      }
    }
    const baseSet = this.getVisibleFeatures({
      followExtent: options?.followExtent,
      excludeOwnerId: ownerId,
      ignoreFilters: options?.ignoreFilters,
    });
    const grp = new Map<string, Feature[]>();
    for (const f of baseSet) {
      const raw = (f.properties as Record<string, unknown> | null)?.[groupBy];
      const k = raw === undefined || raw === null || raw === "" ? "Unknown" : String(raw);
      const b = grp.get(k);
      if (b) b.push(f);
      else grp.set(k, [f]);
    }
    const entries = [...grp.entries()]
      .map(([category, items]) => ({ category, count: items.length, value: aggregateMetric(items, stat, valueField) }))
      .sort((a, b) => b.value - a.value || a.category.localeCompare(b.category));
    const tot = entries.reduce((s, x) => s + Math.max(0, x.value), 0);
    const matchCf = !this.cf || groupBy === this.cf;
    return entries.map((x, i) => ({
      ...x,
      share: tot > 0 ? x.value / tot : 0,
      color:
        x.category === "Unknown"
          ? "#cbd5e1"
          : matchCf
            ? this.getCategoryColor(x.category)
            : i < this.pal.length
              ? this.pal[i]
              : "#94a3b8",
      active: actCat === x.category,
    }));
  }

  exportCsv(
    fields?: readonly string[],
    options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean },
  ): string {
    const rows = this.getVisibleFeatures(options);
    const cols = fields?.length
      ? [...fields]
      : this.flds.length
        ? this.flds.map((f) => f.name)
        : rows[0]?.properties
          ? Object.keys(rows[0].properties)
          : [];
    return [
      cols.map(csvCell).join(","),
      ...rows.map((f) => cols.map((c) => csvCell((f.properties as Record<string, unknown> | null)?.[c])).join(",")),
    ].join("\n");
  }

  exportGeoJson(options?: { readonly followExtent?: boolean; readonly ignoreFilters?: boolean }): string {
    return JSON.stringify({ type: "FeatureCollection", features: this.getVisibleFeatures(options) }, null, 2);
  }

  dispose(): void {
    if (this.dis) return;
    this.dis = true;
    this.subs.clear();
    this.pc.clear();
    this.fc.clear();
    this.pa.clear();
  }

  [Symbol.dispose](): void {
    this.dispose();
  }

  private syncPrim(label: string): void {
    if (!this.sid) return;
    const exists = this.ly.some((l) => l.id === this.sid);
    const displayLabel = label === this.sid && /[-_]/.test(label) && !/\s/.test(label) ? formatLabel(label) : label;
    const legendItems =
      this.cf && Object.keys(this.cc).length
        ? Object.entries(this.cc).map(([l, color]) => ({ label: l, color }))
        : undefined;
    if (!exists) {
      this.ly = [
        {
          id: this.sid,
          label: displayLabel,
          visible: true,
          kind: "primary",
          color: this.pal[0],
          legendItems,
          interactive: true,
        },
        ...this.ly,
      ];
    } else if (legendItems) {
      this.ly = this.ly.map((l) => (l.id === this.sid ? { ...l, legendItems } : l));
    }
  }

  private buildCat(): void {
    if (!this.cf) return;
    const next: Record<string, string> = { ...this.cc };
    const counts = new Map<string, number>();
    for (const f of this.allF) {
      const raw = (f.properties as Record<string, unknown> | null)?.[this.cf];
      if (raw === undefined || raw === null || raw === "") continue;
      const k = String(raw);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    let i = Object.keys(next).length;
    for (const [k] of [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) {
      if (!Object.hasOwn(next, k)) {
        next[k] = i < this.pal.length ? this.pal[i] : "#94a3b8";
        i += 1;
      }
    }
    this.cc = next;
  }

  private doSearch(features: readonly Feature[]): Feature[] {
    const q = this.sq.trim().toLowerCase();
    if (!q) return [...features];
    return features.filter((f) => {
      if (getFeatureId(f).toLowerCase().includes(q)) return true;
      const p = f.properties;
      return p
        ? Object.values(p).some((v) => v !== null && v !== undefined && String(v).toLowerCase().includes(q))
        : false;
    });
  }

  private mkSnap(): ExplorationSnapshot {
    const { filtered: af, combinedFilter, clauseRecord } = this.evalFlt();
    const extentFeatures = this.ext ? filterByExtent(af, this.ext) : af;
    return {
      sourceId: this.sid,
      fields: this.flds,
      allFeatures: this.allF,
      features: this.vf && this.ext ? extentFeatures : af,
      extentFeatures,
      filterClauses: clauseRecord,
      combinedFilter,
      searchText: this.sq,
      selectedFeature: this.sf,
      selectedFeatureId: this.sfId,
      hoveredFeature: this.hf,
      drawerOpen: this.dr,
      viewport: this.vp,
      extent: this.ext,
      viewportFilter: this.vf,
      camera: this.cam,
      visualization: this.viz,
      basemap: this.bm,
      swipe: this.sw,
      story: this.st,
      layers: this.ly,
      capabilities: this.cap,
      alerts: this.al,
      loading: this.ld,
      error: this.err,
      colorField: this.cf,
      categoryColors: this.cc,
      version: this.ver,
    };
  }

  private commit(actorId?: string): void {
    this.ver += 1;
    this.sn = this.mkSnap();
    this.pa.add(actorId ?? null);
    if (!this.ns) {
      this.ns = true;
      queueMicrotask(() => {
        this.ns = false;
        if (this.dis) return;
        const actors = new Set(this.pa);
        this.pa.clear();
        const cur = this.sn;
        const single = actors.size === 1 ? [...actors][0] : null;
        for (const s of [...this.subs]) {
          if (single && s.actorId && s.actorId === single) continue;
          s.fn(cur);
        }
      });
    }
  }
}

export function combineFilterExprs(exprs: readonly FilterExpr[]): FilterExpr | null {
  return exprs.length === 0 ? null : exprs.length === 1 ? exprs[0] : filter.and(...exprs);
}

function aggregateMetric(features: readonly Feature[], stat: MetricStat, field?: string): number {
  if (stat === "count") return features.length;
  if (!field || !features.length) return 0;
  let sum = 0;
  let count = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const f of features) {
    const raw = (f.properties as Record<string, unknown> | null)?.[field];
    if (raw === null || raw === undefined || raw === "") continue;
    const n = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(n)) continue;
    sum += n;
    count += 1;
    if (n < min) min = n;
    if (n > max) max = n;
  }
  if (!count) return 0;
  return stat === "sum" ? sum : stat === "avg" ? sum / count : stat === "min" ? min : max;
}

export function createExplorationContext(options?: ExplorationContextOptions): ExplorationContext {
  return new ExplorationContext(options);
}
