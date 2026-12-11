import { evaluateFilter, filter } from "@honua/sdk";
import type { FilterExpr, HonuaSource, HonuaSubscription, SourceCapabilities, SourceField } from "@honua/sdk";
import { createSubscription } from "@honua/sdk";
import type { Feature, Geometry } from "geojson";
import { buildFilterFromRule, compileInteractions, resolveEventExpression } from "./interactions.js";
import { BoundedPropertyCache, DEFAULT_CAPTURE_CACHE_CAPACITY } from "./lru.js";
import {
  type AlertMessage,
  type AttachSourceOptions,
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
  type ViewportState,
} from "./types.js";

export function getFeatureId(feature: Feature | null | undefined, fallbackIndex?: number): string {
  if (!feature) return "";
  if (feature.id !== undefined && feature.id !== null) return String(feature.id);
  const props = feature.properties as Record<string, unknown> | null | undefined;
  const candidate = props?.id ?? props?.tmk ?? props?.unitId ?? props?.assetId ?? props?.code ?? props?.name;
  if (candidate !== undefined && candidate !== null && String(candidate).length > 0) {
    return String(candidate);
  }
  return fallbackIndex !== undefined ? `feature-${fallbackIndex}` : "";
}

function inferFieldsFromFeatures(features: readonly Feature[]): SourceField[] {
  const map = new Map<string, SourceField["type"]>();
  for (const f of features.slice(0, 64)) {
    const props = f.properties;
    if (!props) continue;
    for (const [key, val] of Object.entries(props)) {
      if (map.has(key) || val === null || val === undefined) continue;
      if (typeof val === "number") map.set(key, "number");
      else if (typeof val === "boolean") map.set(key, "boolean");
      else if (typeof val === "string") map.set(key, "string");
      else map.set(key, "json");
    }
  }
  return [...map.entries()].map(([name, type]) => ({ name, type }));
}

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

interface SubscriberEntry {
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
}

/**
 * THE ONE reactive state store powering both @honua/ui Web Components and React hooks.
 *
 * Guarantees:
 * - Microtask-coalesced notifications (burst writes deliver one coalesced frame)
 * - Self-echo suppression via optional `actorId`
 * - Non-destructive keyed filter clauses composed via `AND` (clearing one widget never clobbers another)
 * - Bounded 256-entry LRU cache for `captureLayerProperties`
 */
export class ExplorationContext implements Disposable {
  private readonly subscribers = new Set<SubscriberEntry>();
  private readonly propertyCache: BoundedPropertyCache;
  private readonly palette: readonly string[];

  private sourceId: string | null;
  private fields: SourceField[];
  private allFeatures: Feature[];
  private filterClauses = new Map<string, FilterClause>();
  private searchText = "";
  private selectedFeature: Feature | null = null;
  private selectedFeatureId: string | null = null;
  private hoveredFeature: Feature | null = null;
  private drawerOpen = false;
  private viewport: ViewportState | null = null;
  private layers: LayerEntry[];
  private capabilities: SourceCapabilities;
  private alerts: AlertMessage[] = [];
  private loading = false;
  private error: string | null = null;
  private colorField: string | null;
  private categoryColors: Record<string, string> = {};
  private compiledRules = compileInteractions([]);
  private version = 0;
  private disposed = false;
  private alertSeq = 0;

  private snapshot: ExplorationSnapshot;

  // Microtask notification coalescing state
  private notifyScheduled = false;
  private pendingActors = new Set<string | null>();

  constructor(options: ExplorationContextOptions = {}) {
    this.propertyCache = new BoundedPropertyCache(options.captureCacheCapacity ?? DEFAULT_CAPTURE_CACHE_CAPACITY);
    this.palette = options.palette && options.palette.length > 0 ? options.palette : DEFAULT_CATEGORY_PALETTE;
    this.sourceId = options.sourceId ?? null;
    this.allFeatures = options.features ? [...options.features] : [];
    this.fields = options.fields ? [...options.fields] : inferFieldsFromFeatures(this.allFeatures);
    this.capabilities = { ...DEFAULT_CAPABILITIES, ...options.capabilities };
    this.layers = options.layers ? [...options.layers] : [];
    this.colorField = options.colorField ?? null;
    if (options.baseFilter) {
      this.filterClauses.set("base", { ownerId: "base", expr: options.baseFilter, label: "Base filter" });
    }
    if (options.rules && options.rules.length > 0) {
      this.compiledRules = compileInteractions(options.rules);
    }
    this.rebuildCategoryColors();
    this.snapshot = this.buildSnapshot();
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get subscriberCount(): number {
    return this.subscribers.size;
  }

  get capturedPropertyCacheSize(): number {
    return this.propertyCache.size;
  }

  getSnapshot = (): ExplorationSnapshot => {
    return this.snapshot;
  };

  subscribe = (
    listener: (snapshot: ExplorationSnapshot) => void,
    options?: ExplorationListenerOptions,
  ): HonuaSubscription => {
    if (this.disposed) {
      return createSubscription(() => {});
    }
    const entry: SubscriberEntry = { fn: listener, actorId: options?.actorId };
    this.subscribers.add(entry);
    return createSubscription(() => {
      this.subscribers.delete(entry);
    }, options?.signal);
  };

  /**
   * Capture properties for a feature into the bounded 256-entry LRU cache.
   */
  captureLayerProperties(feature: Feature | null | undefined): Readonly<Record<string, unknown>> | null {
    if (!feature) return null;
    const id = getFeatureId(feature);
    if (!id) return feature.properties ? { ...feature.properties } : {};
    return this.propertyCache.capture(id, feature.properties as Record<string, unknown> | undefined);
  }

  getCapturedProperties(featureId: string): Readonly<Record<string, unknown>> | undefined {
    return this.propertyCache.get(featureId);
  }

  setRules(rules: readonly InteractionRule[]): void {
    this.compiledRules = compileInteractions(rules);
  }

  addRules(rules: readonly InteractionRule[]): void {
    this.compiledRules = compileInteractions([...this.compiledRules.rules, ...rules]);
  }

  setColorField(field: string | null, options?: MutationOptions): void {
    if (this.colorField === field) return;
    this.colorField = field;
    this.rebuildCategoryColors();
    this.commit(options?.actorId);
  }

  getCategoryColor(category: string): string {
    if (Object.hasOwn(this.categoryColors, category)) {
      return this.categoryColors[category];
    }
    const keys = Object.keys(this.categoryColors);
    const color = this.palette[keys.length % this.palette.length];
    this.categoryColors = { ...this.categoryColors, [category]: color };
    return color;
  }

  async attachSource(source: HonuaSource<any>, options: AttachSourceOptions = {}): Promise<void> {
    if (this.disposed) return;
    this.sourceId = source.id;
    this.loading = true;
    this.error = null;
    if (options.colorField) this.colorField = options.colorField;
    if (options.baseFilter) {
      this.filterClauses.set("base", { ownerId: "base", expr: options.baseFilter, label: "Base filter" });
    }
    this.commit();

    try {
      const [meta, result] = await Promise.all([
        source.inspect({ signal: options.signal }).catch(() => null),
        source.query({}, { signal: options.signal }),
      ]);
      if (this.disposed) return;

      if (meta) {
        this.capabilities = { ...DEFAULT_CAPABILITIES, ...meta.capabilities };
        this.fields = meta.fields.length > 0 ? [...meta.fields] : inferFieldsFromFeatures(result.features);
      } else {
        this.fields = inferFieldsFromFeatures(result.features);
      }

      this.allFeatures = [...result.features];
      this.loading = false;
      this.error = null;
      this.rebuildCategoryColors();
      this.ensurePrimaryLayer(options.label ?? meta?.name ?? source.id);
      this.commit();
    } catch (err) {
      if (this.disposed) return;
      this.loading = false;
      this.error = err instanceof Error ? err.message : String(err);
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
    if (this.disposed) return;
    if (options?.sourceId !== undefined) this.sourceId = options.sourceId;
    if (options?.capabilities) {
      this.capabilities = { ...this.capabilities, ...options.capabilities };
    }
    if (options?.colorField !== undefined) this.colorField = options.colorField;
    this.allFeatures = [...features];
    this.fields = options?.fields ? [...options.fields] : inferFieldsFromFeatures(this.allFeatures);
    this.loading = false;
    this.error = null;
    this.rebuildCategoryColors();
    if (this.sourceId) {
      this.ensurePrimaryLayer(options?.label ?? this.sourceId);
    }
    this.commit(options?.actorId);
  }

  upsertFeature(feature: Feature, options?: MutationOptions): void {
    if (this.disposed) return;
    const id = getFeatureId(feature);
    const next = [...this.allFeatures];
    const index = next.findIndex((f) => getFeatureId(f) === id);
    if (index >= 0) {
      next[index] = feature;
    } else {
      next.push(feature);
    }
    this.allFeatures = next;
    if (this.selectedFeatureId && this.selectedFeatureId === id) {
      this.selectedFeature = feature;
    }
    this.captureLayerProperties(feature);
    if (this.fields.length === 0) {
      this.fields = inferFieldsFromFeatures(this.allFeatures);
    }
    this.rebuildCategoryColors();
    this.commit(options?.actorId);
  }

  deleteFeature(id: string | number, options?: MutationOptions): void {
    if (this.disposed) return;
    const targetId = String(id);
    this.allFeatures = this.allFeatures.filter((f) => getFeatureId(f) !== targetId);
    if (this.selectedFeatureId === targetId) {
      this.selectedFeature = null;
      this.selectedFeatureId = null;
    }
    this.commit(options?.actorId);
  }

  setCapabilities(capabilities: Partial<SourceCapabilities>, options?: MutationOptions): void {
    if (this.disposed) return;
    this.capabilities = { ...this.capabilities, ...capabilities };
    this.commit(options?.actorId);
  }

  /**
   * Keyed non-destructive filter composition: each widget owns its own `ownerId` clause.
   * All active clauses are composed via logical `AND`. Passing `null` clears only `ownerId`.
   */
  setFilter(ownerId: string, expr: FilterExpr | null, options?: MutationOptions): void {
    if (this.disposed) return;
    if (!this.capabilities.filter && ownerId !== "base") {
      return;
    }
    if (expr === null) {
      if (!this.filterClauses.has(ownerId)) return;
      this.filterClauses.delete(ownerId);
    } else {
      this.filterClauses.set(ownerId, {
        ownerId,
        expr,
        label: options?.label,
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
    if (this.disposed) return;
    const keepBase = options?.keepBase ?? true;
    const keepPinned = options?.keepPinned ?? true;
    const preserved: FilterClause[] = [];
    for (const [key, clause] of this.filterClauses.entries()) {
      if ((keepBase && key === "base") || (keepPinned && clause.pinned)) {
        preserved.push(clause);
      }
    }
    this.filterClauses.clear();
    for (const clause of preserved) {
      this.filterClauses.set(clause.ownerId, clause);
    }
    this.searchText = "";
    this.commit(options?.actorId);
  }

  setSearch(text: string, options?: MutationOptions): void {
    if (this.disposed) return;
    if (this.searchText === text) return;
    this.searchText = text;
    this.commit(options?.actorId);
  }

  selectFeature(feature: Feature | null, options?: MutationOptions & { readonly openDrawer?: boolean }): void {
    if (this.disposed) return;
    if (!feature) {
      this.selectedFeature = null;
      this.selectedFeatureId = null;
      if (options?.openDrawer === false) this.drawerOpen = false;
      this.commit(options?.actorId);
      return;
    }

    const fid = getFeatureId(feature);
    const cached = fid ? this.propertyCache.get(fid) : undefined;
    const mergedProps: Record<string, unknown> = {
      ...(cached ?? {}),
      ...((feature.properties as Record<string, unknown> | null) ?? {}),
    };
    const normalized: Feature<Geometry, Record<string, unknown>> = {
      ...feature,
      id: feature.id ?? fid,
      properties: mergedProps,
    };
    this.captureLayerProperties(normalized);
    this.selectedFeature = normalized;
    this.selectedFeatureId = fid;
    if (options?.openDrawer) {
      this.drawerOpen = true;
    }
    this.commit(options?.actorId);

    this.dispatchInteraction({
      type: "feature.selected",
      sourceId: this.sourceId ?? undefined,
      from: options?.actorId,
      feature: normalized,
      featureId: fid,
      properties: mergedProps,
    });
  }

  hoverFeature(feature: Feature | null, options?: MutationOptions): void {
    if (this.disposed) return;
    if (feature) {
      this.captureLayerProperties(feature);
    }
    const prevId = this.hoveredFeature ? getFeatureId(this.hoveredFeature) : null;
    const nextId = feature ? getFeatureId(feature) : null;
    if (prevId === nextId) return;
    this.hoveredFeature = feature;
    this.commit(options?.actorId);
  }

  openDrawer(feature?: Feature | null, options?: MutationOptions): void {
    if (this.disposed) return;
    if (feature) {
      const fid = getFeatureId(feature);
      const mergedProps = {
        ...(fid ? (this.propertyCache.get(fid) ?? {}) : {}),
        ...((feature.properties as Record<string, unknown> | null) ?? {}),
      };
      this.selectedFeature = { ...feature, id: feature.id ?? fid, properties: mergedProps };
      this.selectedFeatureId = fid;
      this.captureLayerProperties(this.selectedFeature);
    }
    this.drawerOpen = true;
    this.commit(options?.actorId);
  }

  closeDrawer(options?: MutationOptions): void {
    if (this.disposed) return;
    if (!this.drawerOpen) return;
    this.drawerOpen = false;
    this.commit(options?.actorId);
  }

  setViewport(viewport: ViewportState, options?: MutationOptions): void {
    if (this.disposed) return;
    this.viewport = viewport;
    this.commit(options?.actorId);
  }

  registerLayer(entry: LayerEntry, options?: MutationOptions): void {
    if (this.disposed) return;
    const idx = this.layers.findIndex((l) => l.id === entry.id);
    if (idx >= 0) {
      const next = [...this.layers];
      next[idx] = entry;
      this.layers = next;
    } else {
      this.layers = [...this.layers, entry];
    }
    this.commit(options?.actorId);
  }

  toggleLayer(layerId: string, visible?: boolean, options?: MutationOptions): void {
    if (this.disposed) return;
    let changed = false;
    this.layers = this.layers.map((layer) => {
      if (layer.id !== layerId) return layer;
      const nextVisible = visible ?? !layer.visible;
      if (nextVisible !== layer.visible) changed = true;
      return { ...layer, visible: nextVisible };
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
    if (this.disposed) return "";
    this.alertSeq += 1;
    const id = alert.id ?? `alert-${this.alertSeq}`;
    const entry: AlertMessage = {
      id,
      severity: alert.severity,
      title: alert.title,
      detail: alert.detail,
      timestamp: alert.timestamp ?? new Date().toISOString(),
      dismissible: alert.dismissible ?? true,
    };
    const deduped = this.alerts.filter((a) => a.id !== id);
    this.alerts = [entry, ...deduped].slice(0, 20);
    this.commit(options?.actorId);
    return id;
  }

  acknowledgeAlert(id: string, options?: MutationOptions): void {
    if (this.disposed) return;
    let changed = false;
    const now = new Date().toISOString();
    this.alerts = this.alerts.map((alert) => {
      if (alert.id !== id || alert.acknowledged) return alert;
      changed = true;
      return { ...alert, acknowledged: true, acknowledgedAt: now };
    });
    if (changed) this.commit(options?.actorId);
  }

  dismissAlert(id: string, options?: MutationOptions): void {
    if (this.disposed) return;
    const next = this.alerts.filter((a) => a.id !== id);
    if (next.length === this.alerts.length) return;
    this.alerts = next;
    this.commit(options?.actorId);
  }

  clearAlerts(options?: MutationOptions): void {
    if (this.disposed) return;
    if (this.alerts.length === 0) return;
    this.alerts = [];
    this.commit(options?.actorId);
  }

  dispatchInteraction(payload: InteractionEventPayload): void {
    if (this.disposed) return;
    const matched = this.compiledRules.match(payload);
    for (const rule of matched) {
      this.executeRule(rule, payload);
    }
  }

  executeRule(rule: InteractionRule, payload: InteractionEventPayload): void {
    const actorId = payload.from;
    switch (rule.action) {
      case "setFilter": {
        if (!rule.field) return;
        const resolved = resolveEventExpression(rule.value, payload);
        const expr = buildFilterFromRule(rule.field, rule.op, resolved);
        const ownerId = rule.ownerId ?? `${payload.from ?? "rule"}:${rule.field}`;
        const label = rule.label ?? `${rule.field} = ${String(resolved ?? "")}`;
        this.setFilter(ownerId, expr, { actorId, label });
        break;
      }
      case "clearFilter": {
        if (rule.ownerId) {
          this.setFilter(rule.ownerId, null, { actorId });
        } else {
          this.clearFilters({ keepBase: true, actorId });
        }
        break;
      }
      case "selectFeature": {
        if (payload.feature) {
          this.selectFeature(payload.feature, { actorId });
        }
        break;
      }
      case "openDrawer": {
        this.openDrawer(payload.feature ?? undefined, { actorId });
        break;
      }
      case "closeDrawer": {
        this.closeDrawer({ actorId });
        break;
      }
      case "notify": {
        const title = String(resolveEventExpression(rule.title ?? "Alert", payload));
        const detail = rule.detail ? String(resolveEventExpression(rule.detail, payload)) : undefined;
        this.notify({ severity: rule.severity ?? "info", title, detail }, { actorId });
        break;
      }
      case "setViewport": {
        if (payload.viewport) {
          this.setViewport(payload.viewport, { actorId });
        }
        break;
      }
    }
  }

  computeMetric(stat: MetricStat, field?: string): MetricResult {
    const current = aggregateMetric(this.snapshot.features, stat, field);
    const baseline = aggregateMetric(this.snapshot.allFeatures, stat, field);
    const delta = current - baseline;
    const deltaPct = baseline !== 0 ? (delta / Math.abs(baseline)) * 100 : null;
    return {
      value: current,
      baseline,
      delta,
      deltaPct,
      count: this.snapshot.features.length,
      totalCount: this.snapshot.allFeatures.length,
    };
  }

  computeGroups(
    groupBy: string,
    stat: MetricStat = "count",
    valueField?: string,
    ownerId?: string,
  ): readonly ChartGroupDatum[] {
    // Evaluate groups against features filtered by ALL OTHER clauses (excluding this chart's own ownerId)
    // so users can see sibling categories and switch selection cleanly!
    const otherClauses: FilterExpr[] = [];
    let activeCategory: string | null = null;
    for (const [key, clause] of this.filterClauses.entries()) {
      if (ownerId && key === ownerId) {
        if (clause.expr.op === "eq" && clause.expr.field === groupBy && clause.expr.value !== null) {
          activeCategory = String(clause.expr.value);
        }
        continue;
      }
      otherClauses.push(clause.expr);
    }

    const baseSet = this.applySearch(
      otherClauses.length === 0
        ? this.allFeatures
        : this.allFeatures.filter((f) => evaluateFilter(f, combineFilterExprs(otherClauses)!)),
    );

    const grouped = new Map<string, Feature[]>();
    for (const feature of baseSet) {
      const raw = (feature.properties as Record<string, unknown> | null)?.[groupBy];
      const key = raw === undefined || raw === null || raw === "" ? "Unknown" : String(raw);
      const bucket = grouped.get(key);
      if (bucket) bucket.push(feature);
      else grouped.set(key, [feature]);
    }

    const entries = [...grouped.entries()].map(([category, items]) => ({
      category,
      count: items.length,
      value: aggregateMetric(items, stat, valueField),
    }));

    entries.sort((a, b) => b.value - a.value || a.category.localeCompare(b.category));
    const totalValue = entries.reduce((sum, item) => sum + Math.max(0, item.value), 0);

    return entries.map((item) => ({
      category: item.category,
      value: item.value,
      count: item.count,
      share: totalValue > 0 ? item.value / totalValue : 0,
      color: this.getCategoryColor(item.category),
      active: activeCategory === item.category,
    }));
  }

  exportCsv(fields?: readonly string[]): string {
    const rows = this.snapshot.features;
    const cols =
      fields && fields.length > 0
        ? [...fields]
        : this.fields.length > 0
          ? this.fields.map((f) => f.name)
          : rows[0]?.properties
            ? Object.keys(rows[0].properties)
            : [];
    const lines = [cols.map(escapeCsvCell).join(",")];
    for (const feature of rows) {
      const props = (feature.properties ?? {}) as Record<string, unknown>;
      lines.push(cols.map((col) => escapeCsvCell(props[col])).join(","));
    }
    return lines.join("\n");
  }

  exportGeoJson(): string {
    return JSON.stringify(
      {
        type: "FeatureCollection",
        features: this.snapshot.features,
      },
      null,
      2,
    );
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.subscribers.clear();
    this.propertyCache.clear();
    this.filterClauses.clear();
    this.pendingActors.clear();
  }

  [Symbol.dispose](): void {
    this.dispose();
  }

  private ensurePrimaryLayer(label: string): void {
    if (!this.sourceId) return;
    const exists = this.layers.some((l) => l.id === this.sourceId);
    const legendItems =
      this.colorField && Object.keys(this.categoryColors).length > 0
        ? Object.entries(this.categoryColors).map(([cat, color]) => ({ label: cat, color }))
        : undefined;
    if (!exists) {
      this.layers = [
        {
          id: this.sourceId,
          label,
          visible: true,
          kind: "primary",
          color: this.palette[0],
          legendItems,
          interactive: true,
        },
        ...this.layers,
      ];
    } else if (legendItems) {
      this.layers = this.layers.map((l) => (l.id === this.sourceId ? { ...l, legendItems } : l));
    }
  }

  private rebuildCategoryColors(): void {
    if (!this.colorField) return;
    const next: Record<string, string> = { ...this.categoryColors };
    let idx = Object.keys(next).length;
    for (const f of this.allFeatures) {
      const props = f.properties as Record<string, unknown> | null;
      const raw: unknown = props ? props[this.colorField] : undefined;
      if (raw === undefined || raw === null || raw === "") continue;
      const key = String(raw);
      if (!Object.hasOwn(next, key)) {
        next[key] = this.palette[idx % this.palette.length];
        idx += 1;
      }
    }
    this.categoryColors = next;
  }

  private applySearch(features: readonly Feature[]): Feature[] {
    const q = this.searchText.trim().toLowerCase();
    if (!q) return [...features];
    return features.filter((feature) => {
      const id = getFeatureId(feature).toLowerCase();
      if (id.includes(q)) return true;
      const props = feature.properties;
      if (!props) return false;
      for (const val of Object.values(props)) {
        if (val !== null && val !== undefined && String(val).toLowerCase().includes(q)) {
          return true;
        }
      }
      return false;
    });
  }

  private buildSnapshot(): ExplorationSnapshot {
    const clauseRecord: Record<string, FilterClause> = {};
    const exprs: FilterExpr[] = [];
    for (const [key, clause] of this.filterClauses.entries()) {
      clauseRecord[key] = clause;
      exprs.push(clause.expr);
    }
    const combinedFilter = combineFilterExprs(exprs);
    const filteredByExpr = combinedFilter
      ? this.allFeatures.filter((feature) => evaluateFilter(feature, combinedFilter))
      : this.allFeatures;
    const features = this.applySearch(filteredByExpr);

    return {
      sourceId: this.sourceId,
      fields: this.fields,
      allFeatures: this.allFeatures,
      features,
      filterClauses: clauseRecord,
      combinedFilter,
      searchText: this.searchText,
      selectedFeature: this.selectedFeature,
      selectedFeatureId: this.selectedFeatureId,
      hoveredFeature: this.hoveredFeature,
      drawerOpen: this.drawerOpen,
      viewport: this.viewport,
      layers: this.layers,
      capabilities: this.capabilities,
      alerts: this.alerts,
      loading: this.loading,
      error: this.error,
      colorField: this.colorField,
      categoryColors: this.categoryColors,
      version: this.version,
    };
  }

  private commit(actorId?: string): void {
    this.version += 1;
    this.snapshot = this.buildSnapshot();
    this.pendingActors.add(actorId ?? null);

    if (!this.notifyScheduled) {
      this.notifyScheduled = true;
      queueMicrotask(() => {
        this.notifyScheduled = false;
        if (this.disposed) return;
        const actors = new Set(this.pendingActors);
        this.pendingActors.clear();
        const current = this.snapshot;
        const singleActor = actors.size === 1 ? [...actors][0] : null;

        for (const sub of [...this.subscribers]) {
          // Suppress self-echo when this coalesced batch came solely from the subscriber's own actorId
          if (singleActor && sub.actorId && sub.actorId === singleActor) {
            continue;
          }
          sub.fn(current);
        }
      });
    }
  }
}

export function combineFilterExprs(exprs: readonly FilterExpr[]): FilterExpr | null {
  if (exprs.length === 0) return null;
  if (exprs.length === 1) return exprs[0];
  return filter.and(...exprs);
}

function aggregateMetric(features: readonly Feature[], stat: MetricStat, field?: string): number {
  if (stat === "count") return features.length;
  if (!field || features.length === 0) return 0;

  let sum = 0;
  let count = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;

  for (const f of features) {
    const raw = (f.properties as Record<string, unknown> | null)?.[field];
    const num = typeof raw === "number" ? raw : Number(raw);
    if (!Number.isFinite(num)) continue;
    sum += num;
    count += 1;
    if (num < min) min = num;
    if (num > max) max = num;
  }

  if (count === 0) return 0;
  if (stat === "sum") return sum;
  if (stat === "avg") return sum / count;
  if (stat === "min") return min;
  return max;
}

export function createExplorationContext(options?: ExplorationContextOptions): ExplorationContext {
  return new ExplorationContext(options);
}
