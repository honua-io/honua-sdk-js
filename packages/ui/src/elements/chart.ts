import { escapeHtml, filter } from "@honua/sdk";
import {
  type NumericBinsModel,
  type ScatterPointItem,
  buildNumericBinsModel,
  buildScatterModel,
} from "@honua/sdk/cartography";
import type { WidgetAggregationQuery, WidgetAggregationResult } from "../context-aggregation.js";
import { getFeatureId } from "../context.js";
import {
  UNREADABLE,
  btnHtml,
  emptyHtml,
  errorHtml,
  formatLabel,
  formatMetricValue,
  metaHtml,
  panelHtml,
  renderPartialPill,
  swatchHtml,
} from "../format.js";
import type { ExplorationSnapshot, MetricStat } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

type TsModule = typeof import("./chart-timeseries.js");
let tsMod: TsModule | null = null;
let tsLoad: Promise<TsModule> | null = null;

interface Cfg {
  readonly m: string;
  readonly g: string;
  readonly st: MetricStat;
  readonly vf?: string;
  readonly nf: string;
  readonly xf: string;
  readonly yf: string;
  readonly l: string;
  readonly f: string;
  readonly xo: boolean;
  readonly fe: boolean;
  readonly ig: boolean;
  readonly ow: string;
  readonly sp: string;
  readonly rm: boolean;
}

const ST_RE = /^(count|sum|avg|min|max)$/;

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

  #rm: readonly [string, string, number, number, string] | null = null;
  #busy = false;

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
      f: a("format") ?? (st === "count" || m === "histogram" ? "number" : "compact"),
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
    const body =
      status === "failed" ? errorHtml(UNREADABLE) : this.#rowsOrProviderBody(snap, status === "loading", answer);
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

  #rowsOrProviderBody(snap: ExplorationSnapshot, isAsked: boolean, answer: WidgetAggregationResult | null): string {
    if (answer) return "";
    return isAsked ? this.loadBody({ ...snap, loading: true }) : this.rowsBody(snap);
  }

  #fm(n: number, f: string): string {
    return formatMetricValue(n, { format: f });
  }

  #fc(n: number): string {
    return this.#fm(n, "compact");
  }

  get #rst(): string {
    return btnHtml("honua-btn-ghost honua-btn-sm", "data-chart-reset", "Clear");
  }

  #bindReset(ow: string): void {
    this.on("[data-chart-reset]", () => this.cx?.setFilter(ow, null, this.ao));
  }

  #paint(c: Cfg, body: string, act: string): void {
    this.innerHTML = panelHtml(
      escapeHtml(c.l),
      body,
      `<div class="honua-panel-actions">${c.sp}${act}</div>`,
      "honua-chart-body",
    );
    this.#bindReset(c.ow);
  }

  #bindScatterEvents(pts: readonly ScatterPointItem[]): void {
    for (const type of ["click", "keydown"] as const) {
      this.on(
        "[data-scatter-idx]",
        (el, ev) => {
          if (type === "keydown") {
            const k = (ev as KeyboardEvent).key;
            if (k !== "Enter" && k !== " ") return;
            ev.preventDefault();
          }
          const pt = pts[Number(el.getAttribute("data-scatter-idx"))];
          if (!pt || !this.cx) return;
          this.cx.selectFeature(pt.feature, { ...this.ao, openDrawer: true });
          this.cx.dispatchInteraction({
            type: "chart.selected",
            from: this.actorId,
            feature: { ...pt.feature, properties: pt.feature.properties ?? {} },
            featureId: pt.id,
          });
        },
        type,
      );
    }
  }

  #rScat(snap: ExplorationSnapshot, c: Cfg): void {
    const cf =
      snap.colorField ?? (snap.visualization && "field" in snap.visualization ? snap.visualization.field : null);
    const sm = buildScatterModel(this.vis(snap), [c.xf, c.yf], {
      colorField: cf,
      categoryColors: snap.categoryColors,
      getId: getFeatureId,
    });
    const pts: readonly ScatterPointItem[] = sm?.points ?? [];
    const tk = (n: number) => escapeHtml(this.#fc(n));
    const body = !sm
      ? emptyHtml(`No numeric pairs for ${escapeHtml(formatLabel(c.xf))} & ${escapeHtml(formatLabel(c.yf))}.`)
      : `<svg class="honua-scatter" viewBox="0 0 240 128" role="img" aria-label="${escapeHtml(c.l)}"><path class="honua-scatter-ax" d="M36 8V104H230" fill="none"/><text class="honua-scatter-tick" x="32" y="15" text-anchor="end">${tk(sm.maxY)}</text><text class="honua-scatter-tick" x="32" y="104" text-anchor="end">${tk(sm.minY)}</text><text class="honua-scatter-tick" x="36" y="117">${tk(sm.minX)}</text><text class="honua-scatter-tick" x="133" y="117" text-anchor="middle">${tk((sm.minX + sm.maxX) / 2)}</text><text class="honua-scatter-tick" x="230" y="117" text-anchor="end">${tk(sm.maxX)}</text>${pts
          .map((p, i) => {
            const sel = snap.selectedFeatureId === p.id;
            const tip = escapeHtml(`${p.id}: ${this.#fm(p.x, c.f)}, ${this.#fm(p.y, c.f)}`);
            return `<circle class="honua-scatter-pt${sel ? " is-selected" : ""}" data-scatter-idx="${i}" data-feature-id="${escapeHtml(p.id)}" cx="${p.cx}" cy="${p.cy}" r="${sel ? 5 : 3.5}" fill="${escapeHtml(p.color)}" tabindex="0" role="button" aria-label="${tip}"><title>${tip}</title></circle>`;
          })
          .join("")}</svg>`;
    this.#paint(c, body, metaHtml(`${pts.length} pts`));
    if (this.canPublish("selection")) this.#bindScatterEvents(pts);
  }

  #apRng(): void {
    const rm = this.#rm;
    const [loEl, hiEl] = [
      this.querySelector<HTMLInputElement>('[data-range-thumb="min"]'),
      this.querySelector<HTMLInputElement>('[data-range-thumb="max"]'),
    ];
    if (!rm || !loEl || !hiEl || !this.cx) return;
    const [ow, field, minVal, maxVal, fmt] = rm;
    const [a, b] = [Number(loEl.value), Number(hiEl.value)];
    const [lo, hi] = a <= b ? [a, b] : [b, a];
    this.#busy = true;
    try {
      this.cx.setFilter(
        ow,
        lo <= minVal && hi >= maxVal ? null : filter.and(filter.gte(field, lo), filter.lte(field, hi)),
        { ...this.ao, label: `${formatLabel(field)}: ${this.#fm(lo, fmt)}–${this.#fm(hi, fmt)}` },
      );
    } finally {
      this.#busy = false;
    }
  }

  #pRng(bm: NumericBinsModel, c: Cfg, act: string): boolean {
    const w = this.querySelector<HTMLElement>(".honua-range-wrap");
    if (!w || w.dataset.rf !== c.nf || Number(w.dataset.rb) !== bm.items.length) return false;
    const q = <T extends Element>(s: string) => w.querySelector<T>(s);
    const bars = w.querySelectorAll<HTMLElement>(".honua-range-bar");
    bm.items.forEach((b, i) => {
      if (bars[i]) {
        bars[i].style.height = `${b.pct}%`;
        bars[i].classList.toggle("is-in", b.mid >= bm.curLo && b.mid <= bm.curHi);
      }
    });
    const fill = q<HTMLElement>(".honua-range-fill");
    if (fill)
      Object.assign(fill.style, {
        left: `${bm.loPct.toFixed(1)}%`,
        width: `${Math.max(0, bm.hiPct - bm.loPct).toFixed(1)}%`,
      });
    for (const [k, rk, val] of [
      ["min", "lo", bm.curLo],
      ["max", "hi", bm.curHi],
    ] as const) {
      const el = q<HTMLInputElement>(`[data-range-thumb="${k}"]`);
      if (el) {
        Object.assign(el, { min: String(bm.min), max: String(bm.max), step: String(bm.sliderStep), disabled: !c.xo });
        if (!this.#busy) el.value = String(val);
      }
      const ro = q(`[data-range-${rk}]`);
      if (ro) ro.textContent = this.#fm(val, c.f);
    }
    const pa = this.querySelector<HTMLElement>(".honua-panel-actions");
    if (pa) {
      const wc = pa.querySelector(".honua-wc-bar");
      pa.innerHTML = `${c.sp}${act}`;
      if (wc) pa.appendChild(wc);
      this.#bindReset(c.ow);
    }
    return true;
  }

  #rRng(bm: NumericBinsModel, c: Cfg, act: string): void {
    this.#rm = [c.ow, c.nf, bm.min, bm.max, c.f];
    if (this.#pRng(bm, c, act)) return;
    const fl = escapeHtml(formatLabel(c.nf));
    this.#paint(
      c,
      `<div class="honua-range-wrap" data-rf="${escapeHtml(c.nf)}" data-rb="${bm.items.length}"><div class="honua-range-hist" aria-hidden="true">${'<span class="honua-range-bar"></span>'.repeat(bm.items.length)}</div><div class="honua-range-sliders"><span class="honua-range-track"><span class="honua-range-fill"></span></span><input type="range" class="honua-range-in" data-range-thumb="min" aria-label="Minimum ${fl}"/><input type="range" class="honua-range-in" data-range-thumb="max" aria-label="Maximum ${fl}"/></div><div class="honua-range-readout"><span data-range-lo></span><span>–</span><span data-range-hi></span></div></div>`,
      act,
    );
    this.#pRng(bm, c, act);
    for (const ev of ["input", "change"] as const) this.on("input[data-range-thumb]", () => this.#apRng(), ev);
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
        lbl: `${this.#fc(b.min)}–${this.#fc(b.max)}`,
        count: b.count,
        pct: Math.max(4, Math.round((b.count / mx) * 100)),
        active: !!ac && JSON.stringify(ac.expr) === JSON.stringify(expr),
        expr,
      };
    });
  }

  #rTs(snap: ExplorationSnapshot, c: Cfg, answer: WidgetAggregationResult | null): void {
    const run = (mod: TsModule) =>
      mod.renderTimeseriesChart(c, [
        this,
        this.cx,
        snap,
        this.#timeField(),
        this.#bins(12),
        this.actorId,
        this.vis(snap, c.ow),
        (body, act) => this.#paint(c, body, act),
        answer,
      ]);
    if (tsMod) {
      run(tsMod);
      return;
    }
    tsLoad ??= import("./chart-timeseries.js");
    void tsLoad.then((mod) => {
      tsMod = mod;
      if (this.isConnected && this.cx) this.render(this.cx.getSnapshot());
    });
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
      formatCompact: (n) => this.#fc(n),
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
    const mx = Math.max(0, ...groups.map((g) => g.value));
    const hasA = groups.some((g) => g.active);
    const body = !groups.length
      ? emptyHtml("No matching records.")
      : groups
          .map((g) => {
            const col = escapeHtml(g.color);
            const cat = escapeHtml(g.category);
            return `<button type="button" class="honua-chart-row${hasA && !g.active ? " is-dimmed" : ""}" data-category="${cat}" aria-pressed="${g.active}"${c.xo ? "" : " disabled"}><span class="honua-chart-row-head"><span class="honua-chart-cat">${swatchHtml(g.color)}<span>${cat}</span></span><span class="honua-chart-val">${escapeHtml(this.#fm(g.value, c.f))}</span></span><span class="honua-chart-track"><span class="honua-chart-bar" style="width:${mx > 0 ? Math.max(4, Math.round((g.value / mx) * 100)) : 0}%;background:${col}"></span></span></button>`;
          })
          .join("");
    this.#paint(c, body, hasA ? this.#rst : metaHtml(status === "loading" ? "Updating…" : `${groups.length} groups`));
    if (!c.xo) return;
    this.on<HTMLButtonElement>("button[data-category]", (btn) => {
      const cat = btn.dataset.category;
      if (!cat || !this.cx) return;
      this.cx.setFilter(c.ow, btn.getAttribute("aria-pressed") === "true" ? null : filter.eq(c.g, cat), {
        ...this.ao,
        label: `${formatLabel(c.g)}: ${cat}`,
      });
      this.cx.dispatchInteraction({ type: "chart.selected", from: this.actorId, category: cat, value: cat });
    });
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const c = this.#cfg(snapshot);
    const loadBody = this.loadBody(snapshot);
    if (loadBody) {
      this.innerHTML = panelHtml(escapeHtml(c.l), loadBody, "", "honua-chart-body");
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
