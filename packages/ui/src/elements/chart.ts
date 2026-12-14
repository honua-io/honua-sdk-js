import { escapeHtml, filter } from "@honua/sdk";
import {
  type NumericBinModelItem,
  type NumericBinsModel,
  type ScatterPointItem,
  buildNumericBinsModel,
  buildScatterModel,
} from "@honua/sdk/cartography";
import type { Feature, Geometry } from "geojson";
import { getFeatureId } from "../context.js";
import { btnHtml, emptyHtml, formatLabel, formatMetricValue, metaHtml, panelHtml, swatchHtml } from "../format.js";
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

  #rm: { ow: string; f: string; lo: number; hi: number; fm: string } | null = null;
  #busy = false;

  constructor() {
    super("chart");
  }

  get #mode(): string {
    return (this.ga("type") ?? "bar").toLowerCase();
  }

  get #fOwner(): string {
    const m = this.#mode;
    const tag = ({ histogram: "hist:", range: "range:", timeseries: "ts:" } as Record<string, string>)[m] ?? "";
    const kf = tag
      ? (this.ga("field") ?? this.ga("value-field") ?? this.ga("group-by") ?? "value")
      : (this.ga("group-by") ?? "category");
    return this.id ? `chart:${this.id}` : `chart:${tag}${kf}`;
  }

  #cfg(snapshot: ExplorationSnapshot): Cfg {
    const a = (k: string) => this.ga(k);
    const m = this.#mode;
    const g = a("group-by") ?? "category";
    const ma = a("metric");
    const mStat = ma && ST_RE.test(ma) ? (ma as MetricStat) : null;
    const vf =
      a("value-field") ?? (m === "timeseries" ? (a("y-field") ?? (!mStat ? ma : null)) : a("field")) ?? undefined;
    const st = (mStat ?? a("stat") ?? (m === "timeseries" && vf ? "sum" : "count")) as MetricStat;
    const nf = a("field") ?? vf ?? g;
    const rm = a("source-mode") === "raster" || nf === "raster";
    const [xf, yf] = [a("x-field") ?? nf, a("y-field") ?? vf ?? g];
    const fl = formatLabel(nf);
    const l =
      a("label") ??
      (rm
        ? "Raster Histogram"
        : ((
            {
              scatter: `${formatLabel(yf)} vs ${formatLabel(xf)}`,
              timeseries: `${formatLabel(vf ?? nf)} Over Time`,
              range: `${fl} Range`,
              histogram: `${fl} Distribution`,
            } as Record<string, string>
          )[m] ?? `By ${formatLabel(g)}`));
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
      ow: this.#fOwner,
      sp: this.scope(snapshot, this.vis(snapshot).length),
    };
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

  #paint(c: Cfg, body: string, act: string): void {
    this.innerHTML = panelHtml(
      escapeHtml(c.l),
      body,
      `<div class="honua-panel-actions">${c.sp}${act}</div>`,
      "honua-chart-body",
    );
    this.on("[data-chart-reset]", () => this.cx?.setFilter(c.ow, null, this.ao));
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
    const body = !sm
      ? emptyHtml(`No numeric pairs for ${escapeHtml(formatLabel(c.xf))} & ${escapeHtml(formatLabel(c.yf))}.`)
      : `<svg class="honua-scatter" viewBox="0 0 240 128" role="img" aria-label="${escapeHtml(c.l)}"><path class="honua-scatter-ax" d="M36 8V104H230" fill="none"/><text class="honua-scatter-tick" x="32" y="15" text-anchor="end">${escapeHtml(this.#fc(sm.maxY))}</text><text class="honua-scatter-tick" x="32" y="104" text-anchor="end">${escapeHtml(this.#fc(sm.minY))}</text><text class="honua-scatter-tick" x="36" y="117">${escapeHtml(this.#fc(sm.minX))}</text><text class="honua-scatter-tick" x="133" y="117" text-anchor="middle">${escapeHtml(this.#fc((sm.minX + sm.maxX) / 2))}</text><text class="honua-scatter-tick" x="230" y="117" text-anchor="end">${escapeHtml(this.#fc(sm.maxX))}</text>${pts
          .map((p, i) => {
            const sel = snap.selectedFeatureId === p.id;
            const tip = `${p.id}: ${this.#fm(p.x, c.f)}, ${this.#fm(p.y, c.f)}`;
            return `<circle class="honua-scatter-pt${sel ? " is-selected" : ""}" data-scatter-idx="${i}" data-feature-id="${escapeHtml(p.id)}" cx="${p.cx}" cy="${p.cy}" r="${sel ? 5 : 3.5}" fill="${escapeHtml(p.color)}" tabindex="0" role="button" aria-label="${escapeHtml(tip)}"><title>${escapeHtml(tip)}</title></circle>`;
          })
          .join("")}</svg>`;
    this.#paint(c, body, metaHtml(`${pts.length} pts`));
    if (!this.canPublish("selection")) return;
    const pick = (el: Element) => {
      const pt = pts[Number(el.getAttribute("data-scatter-idx"))];
      if (!pt || !this.cx) return;
      this.cx.selectFeature(pt.feature, { ...this.ao, openDrawer: true });
      this.cx.dispatchInteraction({
        type: "chart.selected",
        from: this.actorId,
        feature: pt.feature as Feature<Geometry, Record<string, unknown>>,
        featureId: pt.id,
      });
    };
    this.on("[data-scatter-idx]", pick);
    this.on(
      "[data-scatter-idx]",
      (el, ev) => {
        if ((ev as KeyboardEvent).key === "Enter" || (ev as KeyboardEvent).key === " ") {
          ev.preventDefault();
          pick(el);
        }
      },
      "keydown",
    );
  }

  #apRng(): void {
    const rm = this.#rm;
    const [loEl, hiEl] = [
      this.querySelector<HTMLInputElement>('input[data-range-thumb="min"]'),
      this.querySelector<HTMLInputElement>('input[data-range-thumb="max"]'),
    ];
    if (!rm || !loEl || !hiEl || !this.cx) return;
    const [a, b] = [Number(loEl.value), Number(hiEl.value)];
    const [lo, hi] = a <= b ? [a, b] : [b, a];
    this.#busy = true;
    try {
      this.cx.setFilter(
        rm.ow,
        lo <= rm.lo && hi >= rm.hi ? null : filter.and(filter.gte(rm.f, lo), filter.lte(rm.f, hi)),
        { ...this.ao, label: `${formatLabel(rm.f)}: ${this.#fm(lo, rm.fm)}–${this.#fm(hi, rm.fm)}` },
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
    for (const [k, val] of [
      ["min", bm.curLo],
      ["max", bm.curHi],
    ] as const) {
      const el = q<HTMLInputElement>(`[data-range-thumb="${k}"]`);
      if (el) {
        Object.assign(el, { min: String(bm.min), max: String(bm.max), step: String(bm.sliderStep), disabled: !c.xo });
        if (!this.#busy) el.value = String(val);
      }
    }
    const lt = q("[data-range-lo]");
    const ht = q("[data-range-hi]");
    if (lt) lt.textContent = this.#fm(bm.curLo, c.f);
    if (ht) ht.textContent = this.#fm(bm.curHi, c.f);
    const pa = this.querySelector<HTMLElement>(".honua-panel-actions");
    if (pa) {
      const wc = pa.querySelector(".honua-wc-bar");
      pa.innerHTML = `${c.sp}${act}`;
      if (wc) pa.appendChild(wc);
      this.on("[data-chart-reset]", () => this.cx?.setFilter(c.ow, null, this.ao));
    }
    return true;
  }

  #rRng(bm: NumericBinsModel, c: Cfg, act: string): void {
    this.#rm = { ow: c.ow, f: c.nf, lo: bm.min, hi: bm.max, fm: c.f };
    if (this.#pRng(bm, c, act)) return;
    const [dis, fl] = [c.xo ? "" : " disabled", escapeHtml(formatLabel(c.nf))];
    const bars = bm.items
      .map(
        (b) =>
          `<span class="honua-range-bar${b.mid >= bm.curLo && b.mid <= bm.curHi ? " is-in" : ""}" style="height:${b.pct}%"></span>`,
      )
      .join("");
    this.#paint(
      c,
      `<div class="honua-range-wrap" data-rf="${escapeHtml(c.nf)}" data-rb="${bm.items.length}"><div class="honua-range-hist" aria-hidden="true">${bars}</div><div class="honua-range-sliders"><span class="honua-range-track"><span class="honua-range-fill" style="left:${bm.loPct.toFixed(1)}%;width:${Math.max(0, bm.hiPct - bm.loPct).toFixed(1)}%"></span></span><input type="range" class="honua-range-in" data-range-thumb="min" min="${bm.min}" max="${bm.max}" step="${bm.sliderStep}" value="${bm.curLo}" aria-label="Minimum ${fl}"${dis}/><input type="range" class="honua-range-in" data-range-thumb="max" min="${bm.min}" max="${bm.max}" step="${bm.sliderStep}" value="${bm.curHi}" aria-label="Maximum ${fl}"${dis}/></div><div class="honua-range-readout"><span data-range-lo>${escapeHtml(this.#fm(bm.curLo, c.f))}</span><span>–</span><span data-range-hi>${escapeHtml(this.#fm(bm.curHi, c.f))}</span></div></div>`,
      act,
    );
    for (const ev of ["input", "change"] as const) this.on("input[data-range-thumb]", () => this.#apRng(), ev);
  }

  #rBins(
    c: Cfg,
    items: readonly {
      readonly lbl: string;
      readonly count: number;
      readonly pct: number;
      readonly active: boolean;
      readonly expr?: ReturnType<typeof filter.and>;
      readonly filterLabel?: string;
    }[],
    interactive: boolean,
  ): void {
    const hasA = items.some((b) => b.active);
    this.#paint(
      c,
      `<div class="honua-hist-grid" role="group" aria-label="${escapeHtml(c.l)}">${items
        .map(
          (b, i) =>
            `<button type="button" class="honua-hist-col${hasA && !b.active ? " is-dimmed" : ""}${b.active ? " is-active" : ""}" data-hist-bin="${i}" aria-pressed="${b.active}" title="${escapeHtml(b.lbl)} (${b.count})"${interactive ? "" : " disabled"}><span class="honua-hist-count">${b.count}</span><span class="honua-hist-track"><span class="honua-hist-bar" style="height:${b.pct}%"></span></span><span class="honua-hist-label">${escapeHtml(b.lbl)}</span></button>`,
        )
        .join("")}</div>`,
      hasA ? this.#rst : metaHtml(`${items.length} bins`),
    );
    if (interactive)
      this.on<HTMLButtonElement>("button[data-hist-bin]", (btn) => {
        const b = items[Number(btn.dataset.histBin)];
        if (b?.expr)
          this.cx?.setFilter(c.ow, b.active ? null : b.expr, {
            ...this.ao,
            label: b.filterLabel ?? `${formatLabel(c.nf)}: ${b.lbl}`,
          });
      });
  }

  #rExtBins(
    c: Cfg,
    raw: readonly { readonly min: number; readonly max: number; readonly count: number }[],
    ac: ExplorationSnapshot["filterClauses"][string] | undefined,
    interactive: boolean,
  ): void {
    const mx = Math.max(1, ...raw.map((b) => b.count));
    this.#rBins(
      c,
      raw.map((b, i) => {
        const expr = filter.and(
          filter.gte(c.nf, b.min),
          i === raw.length - 1 ? filter.lte(c.nf, b.max) : filter.lt(c.nf, b.max),
        );
        return {
          lbl: `${this.#fc(b.min)}–${this.#fc(b.max)}`,
          count: b.count,
          pct: Math.max(4, Math.round((b.count / mx) * 100)),
          active: interactive && !!ac && JSON.stringify(ac.expr) === JSON.stringify(expr),
          expr,
        };
      }),
      interactive,
    );
  }

  #rTs(snap: ExplorationSnapshot, c: Cfg): void {
    const run = (mod: TsModule) =>
      mod.renderTimeseriesChart({
        el: this,
        cx: this.cx,
        snap,
        field: this.ga("field") ?? this.ga("x-field") ?? "timestamp",
        valueField: c.vf,
        stat: c.st,
        bins: Math.min(24, Math.max(2, Math.floor(this.gn("bins") ?? 12))),
        label: c.l,
        format: c.f,
        owner: c.ow,
        actorId: this.actorId,
        crossFilter: c.xo,
        followExtent: c.fe,
        ignoreFilters: c.ig,
        vis: this.vis(snap, c.ow),
        paint: (body, act) => this.#paint(c, body, act),
      });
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

  #rNum(snap: ExplorationSnapshot, c: Cfg): void {
    const isR = c.m === "range";
    const ba = this.gn("bins");
    const bc = ba && ba >= 2 ? Math.min(24, Math.floor(ba)) : isR ? 12 : 6;
    const ac = c.ig ? undefined : snap.filterClauses[c.ow];
    if (!isR) {
      const agg = this.cx?.aggregateWidget({
        kind: "histogram",
        field: c.nf,
        bins: bc,
        followExtent: c.fe,
        ignoreFilters: c.ig,
        excludeOwnerId: c.ow,
      });
      if (agg?.bins?.length) {
        this.#rExtBins(c, agg.bins, ac, c.xo);
        return;
      }
    }
    const bm = buildNumericBinsModel(this.vis(snap, c.ow), c.nf, {
      binCount: bc,
      activeClause: ac,
      fieldLabel: formatLabel(c.nf),
      formatCompact: (n) => this.#fc(n),
    });
    if (!bm) {
      this.#paint(
        c,
        emptyHtml(`No numeric values for ${escapeHtml(formatLabel(c.nf))}.`),
        metaHtml(isR ? "0 vals" : "0 bins"),
      );
      return;
    }
    if (isR) {
      this.#rRng(bm, c, ac ? this.#rst : metaHtml(`${bm.count} vals`));
      return;
    }
    const bins: readonly NumericBinModelItem[] = bm.items;
    this.#rBins(c, bins, c.xo);
  }

  #rBar(c: Cfg): void {
    const groups = this.cx?.computeGroups(c.g, c.st, c.vf, c.ow, { followExtent: c.fe, ignoreFilters: c.ig }) ?? [];
    const mx = groups.reduce((a, g) => Math.max(a, g.value), 0);
    const hasA = groups.some((g) => g.active);
    const body = !groups.length
      ? emptyHtml("No matching records.")
      : groups
          .map(
            (g) =>
              `<button type="button" class="honua-chart-row${hasA && !g.active ? " is-dimmed" : ""}" data-category="${escapeHtml(g.category)}" aria-pressed="${g.active}"${c.xo ? "" : " disabled"}><span class="honua-chart-row-head"><span class="honua-chart-cat">${swatchHtml(g.color)}<span>${escapeHtml(g.category)}</span></span><span class="honua-chart-val">${escapeHtml(this.#fm(g.value, c.f))}</span></span><span class="honua-chart-track"><span class="honua-chart-bar" style="width:${mx > 0 ? Math.max(4, Math.round((g.value / mx) * 100)) : 0}%;background:${escapeHtml(g.color)}"></span></span></button>`,
          )
          .join("");
    this.#paint(c, body, hasA ? this.#rst : metaHtml(`${groups.length} groups`));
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
    if (snapshot.loading) {
      this.innerHTML = panelHtml(
        escapeHtml(c.l),
        `<div class="honua-skeleton" style="height:26px"></div>`.repeat(3),
        "",
        "honua-chart-body",
      );
      return;
    }
    if (c.rm) {
      const h = this.cx?.rasterStats?.histogram;
      if (!h?.length) this.#paint(c, emptyHtml("No raster histogram stats."), metaHtml("0 bins"));
      else this.#rExtBins(c, h, undefined, false);
    } else if (c.m === "timeseries") this.#rTs(snapshot, c);
    else if (c.m === "scatter") this.#rScat(snapshot, c);
    else if (c.m === "histogram" || c.m === "range") this.#rNum(snapshot, c);
    else this.#rBar(c);
  }
}
