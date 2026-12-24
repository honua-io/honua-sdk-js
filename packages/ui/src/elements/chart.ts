import { type FilterExpr, escapeHtml, filter } from "@honua/sdk";
import {
  type NumericBinsModel,
  type ScatterPointItem,
  buildNumericBinsModel,
  storedValueFilter,
} from "@honua/sdk/cartography";
import type { WidgetAggregationQuery, WidgetAggregationResult } from "../context-aggregation.js";
import {
  UNREADABLE,
  btnHtml,
  emptyHtml,
  errorHtml,
  formatLabel,
  formatMetricValue,
  formatTick,
  metaHtml,
  panelHtml,
  renderPartialPill,
  swatchHtml,
} from "../format.js";
import type { ChartGroupDatum, ExplorationSnapshot, MetricStat, ReadingStatus } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";
import type { PlotHost } from "./chart-plots.js";

/** Use a module now when it is there, or draw again once it is loaded. */
function onDemand<T>(load: () => Promise<T>) {
  let loaded: T | null = null;
  let loading: Promise<T> | null = null;
  return (use: (module: T) => void, redraw: () => void): void => {
    if (loaded) {
      use(loaded);
      return;
    }
    loading ??= load().catch((error) => {
      loading = null;
      throw error;
    });
    void loading.then((module) => {
      loaded = module;
      redraw();
    });
  };
}

const loadTimeseries = onDemand(() => import("./chart-timeseries.js"));
type PlotsModule = typeof import("./chart-plots.js");
const loadPlots = onDemand(() => import("./chart-plots.js"));

interface Cfg {
  readonly m: string;
  readonly g: string;
  readonly st: MetricStat;
  readonly vf?: string;
  readonly nf: string;
  readonly xf: string;
  readonly yf: string;
  readonly l: string;
  readonly f: string | undefined;
  readonly xo: boolean;
  readonly fe: boolean;
  readonly ig: boolean;
  readonly ow: string;
  readonly sp: string;
  readonly rm: boolean;
}

const ST_RE = /^(count|sum|avg|min|max)$/;

/** Tells the groups of a chart apart, also those that share a label. */
const groupKey = ({ storedValues }: ChartGroupDatum): string => `${typeof storedValues[0]} ${storedValues[0]}`;

/**
 * `<honua-chart>` — Interactive bar chart, histogram (`type="histogram"`),
 * SVG scatterplot (`type="scatter"`), lazy-loaded time-series trend (`type="timeseries"`),
 * raster histogram (`source-mode="raster"`), and dual-thumb numeric range brush (`type="range"`).
 */
export class HonuaChartElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "type",
    "bins",
    "x-field",
    "y-field",
    "group-by",
    "stat",
    "metric",
    "value-field",
    "field",
    "source-mode",
    "label",
    "cross-filter",
    "follow-extent",
    ...HONUA_COUPLING_ATTRIBUTES,
    "format",
    "on-select",
  ] as const;

  constructor() {
    super("chart");
  }

  #bins(fallback: number): number {
    const n = this.gn("bins");
    return n && n >= 2 ? Math.min(24, Math.floor(n)) : fallback;
  }

  #resolveLabel(mode: string, fields: readonly [string, string, string, string, string]): string {
    const custom = this.ga("label");
    if (custom) return custom;
    const [g, vf, nf, xf, yf] = fields;
    const fl = formatLabel;
    return mode === "raster"
      ? "Raster Histogram"
      : mode === "scatter"
        ? `${fl(yf)} vs ${fl(xf)}`
        : mode === "timeseries"
          ? `${fl(vf)} Over Time`
          : mode === "range"
            ? `${fl(nf)} Range`
            : mode === "histogram"
              ? `${fl(nf)} Distribution`
              : `By ${fl(g)}`;
  }

  #cfg(snapshot: ExplorationSnapshot): Cfg {
    const a = (k: string) => this.ga(k);
    const m = (a("type") ?? "bar").toLowerCase();
    const g = a("group-by") ?? "category";
    const ma = a("metric");
    const mStat = ma && ST_RE.test(ma) ? (ma as MetricStat) : null;
    const vf =
      a("value-field") ?? (m === "timeseries" ? (a("y-field") ?? (!mStat ? ma : null)) : a("field")) ?? undefined;
    const st = (mStat ?? a("stat") ?? (m === "timeseries" && vf ? "sum" : "count")) as MetricStat;
    const nf = a("field") ?? vf ?? g;
    const rm = a("source-mode") === "raster" || nf === "raster";
    const counts = st === "count" && (m === "bar" || m === "timeseries");
    const [xf, yf] = [a("x-field") ?? nf, a("y-field") ?? vf ?? g];
    const l = this.#resolveLabel(rm ? "raster" : m, [g, vf ?? nf, nf, xf, yf]);
    const tag = m === "histogram" ? "hist:" : m === "range" ? "range:" : m === "timeseries" ? "ts:" : "";
    const ow = this.id
      ? `chart:${this.id}`
      : `chart:${tag}${tag ? (a("field") ?? a("value-field") ?? a("group-by") ?? "value") : g}`;
    return {
      m,
      g,
      st,
      vf,
      nf,
      xf,
      yf,
      l,
      rm,
      f: counts ? (a("format") ?? "number") : this.#formatOf(snapshot, vf ?? nf),
      xo: a("cross-filter") !== "false" && this.canPublish("filters") && snapshot.capabilities.filter,
      fe: this.followsSlice("extent"),
      ig: !this.followsSlice("filters"),
      ow,
      sp: `${this.scope(snapshot, this.vis(snapshot).length)}`,
    };
  }

  /** What to ask a provider for a chart that can also be drawn from the loaded rows, or null when it always is. */
  #distributionQuery(c: Cfg): WidgetAggregationQuery | null {
    const scope = { ...this.#scopeOpts(c), excludeOwnerId: c.ow };
    if (c.m === "histogram") return { kind: "histogram", field: c.nf, bins: this.#bins(6), ...scope };
    if (c.m !== "timeseries") return null;
    return {
      kind: "timeseries",
      field: this.#timeField(),
      valueField: c.vf,
      stat: c.st,
      bins: this.#bins(12),
      ...scope,
    };
  }

  #timeField(): string {
    return this.ga("field") ?? this.ga("x-field") ?? "timestamp";
  }

  /** Draw a chart of single rows or their distribution, from the provider or from the loaded rows. */
  #rRows(snap: ExplorationSnapshot, c: Cfg): void {
    const query = this.#distributionQuery(c);
    const reply = query && this.cx ? this.cx.aggregateWidget(query) : null;
    const answer = reply?.bins || reply?.points ? reply : null;
    const status = query ? this.cx?.aggregationStatus(query) : "ready";
    const body = status === "failed" ? errorHtml(UNREADABLE) : answer ? "" : this.#pendingBody(snap, status);
    if (body) {
      this.#paint(c, body, "");
      return;
    }
    const mark = answer ? (status === "loading" ? metaHtml("Updating…") : "") : renderPartialPill(snap.loadedRows);
    const marked = { ...c, sp: c.sp + mark };
    if (c.m === "timeseries") this.#rTs(snap, marked, answer);
    else if (c.m === "scatter") this.#rScat(snap, marked);
    else this.#rNum(snap, marked, answer);
  }

  #pendingBody(snap: ExplorationSnapshot, status?: ReadingStatus): string {
    return status === "loading" ? this.loadBody({ ...snap, loading: true }) : this.rowsBody(snap);
  }

  #formatOf(snapshot: ExplorationSnapshot, field: string): string | undefined {
    return this.ga("format") ?? snapshot.fields.find(({ name }) => name === field)?.format;
  }

  #fm(n: number, f: string | undefined): string {
    return formatMetricValue(n, { format: f });
  }

  get #rst(): string {
    return btnHtml("honua-btn-ghost honua-btn-sm", "data-chart-reset", "Clear");
  }

  #bindReset(ow: string): void {
    this.on("[data-chart-reset]", () => this.cx?.setFilter(ow, null, this.ao));
  }

  #paint(c: Cfg, body: string, act: string): void {
    this.paint(
      panelHtml(escapeHtml(c.l), body, `<div class="honua-panel-actions">${c.sp}${act}</div>`, "honua-chart-body"),
    );
    this.#bindReset(c.ow);
  }

  /** Draw with a part of the chart that is loaded when a page first shows such a plot. */
  #withPlots(draw: (plots: PlotsModule, host: PlotHost) => void, c: Cfg, formatOf: PlotHost["formatOf"]): void {
    const host: PlotHost = {
      el: this,
      label: c.l,
      formatOf,
      paint: (body, action) => this.#paint(c, body, action),
      on: this.on.bind(this),
    };
    loadPlots((plots) => draw(plots, host), this.#redraw);
  }

  readonly #redraw = (): void => {
    if (this.isConnected && this.cx) this.render(this.cx.getSnapshot());
  };

  #rScat(snap: ExplorationSnapshot, c: Cfg): void {
    const pick = ({ feature, id }: ScatterPointItem) => {
      if (!this.cx || !this.canPublish("selection")) return;
      this.cx.selectFeature(feature, { ...this.ao, openDrawer: true });
      this.cx.dispatchInteraction({
        type: "chart.selected",
        from: this.actorId,
        feature: { ...feature, properties: feature.properties ?? {} },
        featureId: id,
      });
    };
    const plot = { snap, rows: this.vis(snap), fields: [c.xf, c.yf] as const, pick };
    this.#withPlots(
      ({ renderScatter }, host) => renderScatter(host, plot),
      c,
      (field) => this.#formatOf(snap, field),
    );
  }

  #rRng(model: NumericBinsModel, c: Cfg, action: string): void {
    const choose = (expr: FilterExpr | null, label: string) => this.cx?.setFilter(c.ow, expr, { ...this.ao, label });
    const plot = { model, field: c.nf, isEnabled: c.xo, action, choose };
    this.#withPlots(
      ({ renderRange }, host) => renderRange(host, plot),
      c,
      () => c.f,
    );
  }

  #showBins(
    c: Cfg,
    items: readonly {
      readonly lbl: string;
      readonly count: number;
      readonly pct: number;
      readonly active: boolean;
      readonly expr?: ReturnType<typeof filter.and>;
      readonly filterLabel?: string;
    }[],
  ): void {
    const hasA = items.some((b) => b.active);
    this.#paint(
      c,
      `<div class="honua-hist-grid" role="group" aria-label="${escapeHtml(c.l)}">${items
        .map(
          (b, i) =>
            `<button type="button" class="honua-hist-col${hasA && !b.active ? " is-dimmed" : ""}${b.active ? " is-active" : ""}" data-hist-bin="${i}" aria-pressed="${b.active}" title="${escapeHtml(b.lbl)} (${b.count})"${c.xo ? "" : " disabled"}><span class="honua-hist-count">${b.count}</span><span class="honua-hist-track"><span class="honua-hist-bar" style="height:${b.pct}%"></span></span><span class="honua-hist-label">${escapeHtml(b.lbl)}</span></button>`,
        )
        .join("")}</div>`,
      hasA ? this.#rst : metaHtml(`${items.length} bins`),
    );
    if (!c.xo) return;
    this.on<HTMLButtonElement>("button[data-hist-bin]", (btn) => {
      const b = items[Number(btn.dataset.histBin)];
      if (b?.expr) {
        this.cx?.setFilter(c.ow, b.active ? null : b.expr, {
          ...this.ao,
          label: b.filterLabel ?? `${formatLabel(c.nf)}: ${b.lbl}`,
        });
      }
    });
  }

  #buildExternalBins(
    c: Cfg,
    raw: readonly { readonly min: number; readonly max: number; readonly count: number }[],
    ac?: ExplorationSnapshot["filterClauses"][string],
  ) {
    const mx = Math.max(1, ...raw.map((b) => b.count));
    return raw.map((b, i) => {
      const expr = filter.and(filter.gte(c.nf, b.min), (i === raw.length - 1 ? filter.lte : filter.lt)(c.nf, b.max));
      return {
        lbl: `${formatTick(b.min)}–${formatTick(b.max)}`,
        count: b.count,
        pct: Math.max(4, Math.round((b.count / mx) * 100)),
        active: !!ac && JSON.stringify(ac.expr) === JSON.stringify(expr),
        expr,
      };
    });
  }

  #rTs(snap: ExplorationSnapshot, c: Cfg, answer: WidgetAggregationResult | null): void {
    loadTimeseries(({ renderTimeseriesChart }) => {
      renderTimeseriesChart(c, [
        this,
        this.cx,
        snap,
        this.#timeField(),
        this.#bins(12),
        this.actorId,
        this.vis(snap, c.ow),
        (body, act) => this.#paint(c, body, act),
        answer,
        (selector, handler, type) => this.on(selector, handler, type),
      ]);
    }, this.#redraw);
  }

  #scopeOpts(c: Cfg) {
    return { followExtent: c.fe, ignoreFilters: c.ig };
  }

  #rNum(snap: ExplorationSnapshot, c: Cfg, agg: WidgetAggregationResult | null): void {
    const isR = c.m === "range";
    const bc = this.#bins(isR ? 12 : 6);
    const ac = c.ig ? undefined : snap.filterClauses[c.ow];
    const fl = formatLabel(c.nf);
    if (Array.isArray(agg?.bins)) {
      if (agg.bins.length) this.#showBins(c, this.#buildExternalBins(c, agg.bins, c.xo ? ac : undefined));
      else this.#paint(c, emptyHtml(`No numeric values for ${escapeHtml(fl)}.`), metaHtml("0 bins"));
      return;
    }
    const bm = buildNumericBinsModel(this.vis(snap, c.ow), c.nf, {
      binCount: bc,
      activeClause: ac,
      fieldLabel: fl,
    });
    if (!bm) {
      this.#paint(c, emptyHtml(`No numeric values for ${escapeHtml(fl)}.`), metaHtml(isR ? "0 vals" : "0 bins"));
      return;
    }
    if (isR) {
      this.#rRng(bm, c, ac ? this.#rst : metaHtml(`${bm.count} vals`));
      return;
    }
    this.#showBins(c, bm.items);
  }

  #rBar(snap: ExplorationSnapshot, c: Cfg): void {
    if (!this.cx) return;
    const { status, groups } = this.cx.readGroups(c.g, c.st, c.vf, c.ow, this.#scopeOpts(c));
    if (status === "failed" || (status === "loading" && !groups.length)) {
      const body = status === "failed" ? errorHtml(UNREADABLE) : this.loadBody({ ...snap, loading: true });
      this.#paint(c, body, "");
      return;
    }
    const mx = Math.max(0, ...groups.map((g) => g.value ?? 0));
    const hasA = groups.some((g) => g.active);
    const body = !groups.length
      ? emptyHtml("No matching records.")
      : groups
          .map((g) => {
            const col = escapeHtml(g.color);
            const cat = escapeHtml(g.category);
            return `<button type="button" class="honua-chart-row${hasA && !g.active ? " is-dimmed" : ""}" data-category="${cat}" data-stored="${escapeHtml(groupKey(g))}" aria-pressed="${g.active}"${c.xo ? "" : " disabled"}><span class="honua-chart-row-head"><span class="honua-chart-cat">${swatchHtml(g.color)}<span>${cat}</span></span><span class="honua-chart-val">${escapeHtml(this.#fm(g.value ?? Number.NaN, c.f))}</span></span><span class="honua-chart-track"><span class="honua-chart-bar" style="width:${mx > 0 ? Math.max(4, Math.round(((g.value ?? 0) / mx) * 100)) : 0}%;background:${col}"></span></span></button>`;
          })
          .join("");
    this.#paint(c, body, hasA ? this.#rst : metaHtml(status === "loading" ? "Updating…" : `${groups.length} groups`));
    if (!c.xo) return;
    this.on("button[data-category]", ({ dataset }) => {
      const group = groups.find((group) => groupKey(group) === dataset.stored);
      if (group) this.#chooseGroup(group, c);
    });
  }

  #chooseGroup({ category, storedValues, active }: ChartGroupDatum, c: Cfg): void {
    this.cx?.setFilter(c.ow, active ? null : storedValueFilter(c.g, storedValues), {
      ...this.ao,
      label: `${formatLabel(c.g)}: ${category}`,
    });
    const [value] = storedValues;
    this.cx?.dispatchInteraction({ type: "chart.selected", from: this.actorId, category, storedValues, value });
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const c = this.#cfg(snapshot);
    const loadBody = this.loadBody(snapshot);
    if (loadBody) {
      this.paint(panelHtml(escapeHtml(c.l), loadBody, "", "honua-chart-body"));
      return;
    }
    if (c.rm) {
      const h = this.cx?.rasterStats?.histogram;
      if (!h?.length) this.#paint(c, emptyHtml("No raster histogram stats."), metaHtml("0 bins"));
      else this.#showBins({ ...c, xo: false }, this.#buildExternalBins(c, h));
    } else if (/^(?:timeseries|scatter|histogram|range)$/.test(c.m)) this.#rRows(snapshot, c);
    else this.#rBar(snapshot, c);
  }
}
