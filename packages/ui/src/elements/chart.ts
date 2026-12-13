import { escapeHtml, filter } from "@honua/sdk";
import {
  type NumericBinModelItem,
  type ScatterPointItem,
  buildNumericBinsModel,
  buildScatterModel,
} from "@honua/sdk/carto";
import type { Feature, Geometry } from "geojson";
import { getFeatureId } from "../context.js";
import { btnHtml, emptyHtml, formatLabel, formatMetricValue, metaHtml, panelHtml, swatchHtml } from "../format.js";
import type { ExplorationSnapshot, MetricStat } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

/**
 * `<honua-chart>` — Interactive bar chart, histogram (`type="histogram"`),
 * SVG scatterplot (`type="scatter"`), and dual-thumb numeric range brush (`type="range"`).
 */
export class HonuaChartElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "type",
    "bins",
    "x-field",
    "y-field",
    "group-by",
    "stat",
    "value-field",
    "field",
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

  get #mode(): string {
    return (this.ga("type") ?? "bar").toLowerCase();
  }

  get #fOwner(): string {
    const m = this.#mode;
    const kf =
      m === "histogram" || m === "range"
        ? (this.ga("field") ?? this.ga("value-field") ?? this.ga("group-by") ?? "value")
        : (this.ga("group-by") ?? "category");
    const tag = m === "histogram" ? "hist:" : m === "range" ? "range:" : "";
    return this.id ? `chart:${this.id}` : `chart:${tag}${kf}`;
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const m = this.#mode;
    const [isH, isS, isR] = [m === "histogram", m === "scatter", m === "range"];
    const groupBy = this.ga("group-by") ?? "category";
    const stat = (this.ga("stat") ?? "count") as MetricStat;
    const valueField = this.ga("value-field") ?? this.ga("field") ?? undefined;
    const nf = valueField ?? groupBy;
    const [xf, yf] = [this.ga("x-field") ?? nf, this.ga("y-field") ?? valueField ?? groupBy];
    const label =
      this.ga("label") ??
      (isS
        ? `${formatLabel(yf)} vs ${formatLabel(xf)}`
        : isR
          ? `${formatLabel(nf)} Range`
          : isH
            ? `${formatLabel(nf)} Distribution`
            : `By ${formatLabel(groupBy)}`);
    const fmt = this.ga("format") ?? (stat === "count" || isH ? "number" : "compact");
    const xfOn = this.ga("cross-filter") !== "false" && this.canPublish("filters") && snapshot.capabilities.filter;
    const followExtent = this.followsSlice("extent");
    const ignoreFilters = !this.followsSlice("filters");

    if (snapshot.loading) {
      this.innerHTML = panelHtml(
        escapeHtml(label),
        `<div class="honua-skeleton" style="height:26px"></div>`.repeat(3),
        "",
        "honua-chart-body",
      );
      return;
    }

    const ownerId = this.#fOwner;
    const scopePill = this.scope(snapshot, this.vis(snapshot).length);
    const fm = (n: number, f = fmt) => formatMetricValue(n, { format: f });
    const fc = (n: number) => fm(n, "compact");

    let bodyHtml = "";
    let metaText = "";
    let hasActive = false;
    let histBins: readonly NumericBinModelItem[] = [];
    let scatterPts: readonly ScatterPointItem[] = [];
    let rangeDom: readonly [number, number] | null = null;

    if (isS) {
      const cf =
        snapshot.colorField ??
        (snapshot.visualization && "field" in snapshot.visualization ? snapshot.visualization.field : null);
      const sm = buildScatterModel(this.vis(snapshot), xf, yf, {
        colorField: cf,
        categoryColors: snapshot.categoryColors,
        getId: getFeatureId,
      });
      scatterPts = sm?.points ?? [];
      metaText = `${scatterPts.length} pts`;
      if (!sm) {
        bodyHtml = emptyHtml(`No numeric pairs for ${escapeHtml(formatLabel(xf))} & ${escapeHtml(formatLabel(yf))}.`);
      } else {
        const circles = sm.points
          .map((p, i) => {
            const sel = snapshot.selectedFeatureId === p.id;
            const tip = `${p.id}: ${fm(p.x)}, ${fm(p.y)}`;
            return `<circle class="honua-scatter-pt${sel ? " is-selected" : ""}" data-scatter-idx="${i}" data-feature-id="${escapeHtml(p.id)}" cx="${p.cx}" cy="${p.cy}" r="${sel ? 5 : 3.5}" fill="${escapeHtml(p.color)}" tabindex="0" role="button" aria-label="${escapeHtml(tip)}"><title>${escapeHtml(tip)}</title></circle>`;
          })
          .join("");
        bodyHtml = `<svg class="honua-scatter" viewBox="0 0 240 128" role="img" aria-label="${escapeHtml(label)}"><path class="honua-scatter-ax" d="M36 8V104H230" fill="none"/><text class="honua-scatter-tick" x="32" y="15" text-anchor="end">${escapeHtml(fc(sm.maxY))}</text><text class="honua-scatter-tick" x="32" y="104" text-anchor="end">${escapeHtml(fc(sm.minY))}</text><text class="honua-scatter-tick" x="36" y="117">${escapeHtml(fc(sm.minX))}</text><text class="honua-scatter-tick" x="133" y="117" text-anchor="middle">${escapeHtml(fc((sm.minX + sm.maxX) / 2))}</text><text class="honua-scatter-tick" x="230" y="117" text-anchor="end">${escapeHtml(fc(sm.maxX))}</text>${circles}</svg>`;
      }
    } else if (isH || isR) {
      const ba = this.gn("bins");
      const bc = ba && ba >= 2 ? Math.min(24, Math.floor(ba)) : isR ? 12 : 6;
      const ac = ignoreFilters ? undefined : snapshot.filterClauses[ownerId];
      const bm = buildNumericBinsModel(this.vis(snapshot, ownerId), nf, bc, {
        activeClause: ac,
        fieldLabel: formatLabel(nf),
        formatCompact: fc,
      });
      if (!bm) {
        bodyHtml = emptyHtml(`No numeric values for ${escapeHtml(formatLabel(nf))}.`);
        metaText = isR ? "0 vals" : "0 bins";
      } else if (isR) {
        rangeDom = [bm.min, bm.max];
        hasActive = Boolean(ac);
        const dis = xfOn ? "" : " disabled";
        const fl = escapeHtml(formatLabel(nf));
        const bars = bm.items
          .map(
            (b) =>
              `<span class="honua-range-bar${b.mid >= bm.curLo && b.mid <= bm.curHi ? " is-in" : ""}" style="height:${b.pct}%"></span>`,
          )
          .join("");
        bodyHtml = `<div class="honua-range-wrap"><div class="honua-range-hist" aria-hidden="true">${bars}</div><div class="honua-range-sliders"><span class="honua-range-track"><span class="honua-range-fill" style="left:${bm.loPct.toFixed(1)}%;width:${Math.max(0, bm.hiPct - bm.loPct).toFixed(1)}%"></span></span><input type="range" class="honua-range-in" data-range-thumb="min" min="${bm.min}" max="${bm.max}" step="${bm.sliderStep}" value="${bm.curLo}" aria-label="Minimum ${fl}"${dis}/><input type="range" class="honua-range-in" data-range-thumb="max" min="${bm.min}" max="${bm.max}" step="${bm.sliderStep}" value="${bm.curHi}" aria-label="Maximum ${fl}"${dis}/></div><div class="honua-range-readout"><span data-range-lo>${escapeHtml(fm(bm.curLo))}</span><span>–</span><span data-range-hi>${escapeHtml(fm(bm.curHi))}</span></div></div>`;
        metaText = `${bm.count} vals`;
      } else {
        histBins = bm.items;
        hasActive = histBins.some((b) => b.active);
        bodyHtml = `<div class="honua-hist-grid" role="group" aria-label="${escapeHtml(label)}">${histBins
          .map(
            (b, i) =>
              `<button type="button" class="honua-hist-col${hasActive && !b.active ? " is-dimmed" : ""}${b.active ? " is-active" : ""}" data-hist-bin="${i}" aria-pressed="${b.active}" title="${escapeHtml(b.lbl)} (${b.count})"${xfOn ? "" : " disabled"}><span class="honua-hist-count">${b.count}</span><span class="honua-hist-track"><span class="honua-hist-bar" style="height:${b.pct}%"></span></span><span class="honua-hist-label">${escapeHtml(b.lbl)}</span></button>`,
          )
          .join("")}</div>`;
        metaText = `${histBins.length} bins`;
      }
    } else {
      const groups = this.cx?.computeGroups(groupBy, stat, valueField, ownerId, { followExtent, ignoreFilters }) ?? [];
      const maxVal = groups.reduce((mx, g) => Math.max(mx, g.value), 0);
      hasActive = groups.some((g) => g.active);
      metaText = `${groups.length} groups`;
      bodyHtml =
        groups.length === 0
          ? emptyHtml("No matching records.")
          : groups
              .map((g) => {
                const pct = maxVal > 0 ? Math.max(4, Math.round((g.value / maxVal) * 100)) : 0;
                return `<button type="button" class="honua-chart-row${hasActive && !g.active ? " is-dimmed" : ""}" data-category="${escapeHtml(g.category)}" aria-pressed="${g.active}"${xfOn ? "" : " disabled"}><span class="honua-chart-row-head"><span class="honua-chart-cat">${swatchHtml(g.color)}<span>${escapeHtml(g.category)}</span></span><span class="honua-chart-val">${escapeHtml(fm(g.value))}</span></span><span class="honua-chart-track"><span class="honua-chart-bar" style="width:${pct}%;background:${escapeHtml(g.color)}"></span></span></button>`;
              })
              .join("");
    }

    this.innerHTML = panelHtml(
      escapeHtml(label),
      bodyHtml,
      `<div class="honua-panel-actions">${scopePill}${hasActive ? btnHtml("honua-btn-ghost honua-btn-sm", "data-chart-reset", "Clear") : metaHtml(metaText)}</div>`,
      "honua-chart-body",
    );

    this.on("[data-chart-reset]", () => this.cx?.setFilter(ownerId, null, this.ao));

    if (isS) {
      if (!this.canPublish("selection")) return;
      const pick = (el: Element) => {
        const pt = scatterPts[Number(el.getAttribute("data-scatter-idx"))];
        if (!pt || !this.cx) return;
        this.cx.selectFeature(pt.feature, { ...this.ao, openDrawer: true });
        this.cx.dispatchInteraction({
          type: "chart.selected",
          from: this.actorId,
          feature: pt.feature as Feature<Geometry, Record<string, unknown>>,
          featureId: pt.id,
        });
      };
      this.on("[data-scatter-idx]", (el) => pick(el));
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
      return;
    }

    if (!xfOn) return;
    if (isR && rangeDom) {
      const [dMin, dMax] = rangeDom;
      const apply = () => {
        const loEl = this.querySelector<HTMLInputElement>('input[data-range-thumb="min"]');
        const hiEl = this.querySelector<HTMLInputElement>('input[data-range-thumb="max"]');
        if (!loEl || !hiEl || !this.cx) return;
        const [a, b] = [Number(loEl.value), Number(hiEl.value)];
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        this.cx.setFilter(
          ownerId,
          lo <= dMin && hi >= dMax ? null : filter.and(filter.gte(nf, lo), filter.lte(nf, hi)),
          { ...this.ao, label: `${formatLabel(nf)}: ${fm(lo)}–${fm(hi)}` },
        );
      };
      this.on<HTMLInputElement>("input[data-range-thumb]", apply, "input");
      this.on<HTMLInputElement>("input[data-range-thumb]", apply, "change");
    } else if (isH) {
      this.on<HTMLButtonElement>("button[data-hist-bin]", (btn) => {
        const bin = histBins[Number(btn.dataset.histBin)];
        if (bin) this.cx?.setFilter(ownerId, bin.active ? null : bin.expr, { ...this.ao, label: bin.filterLabel });
      });
    } else {
      this.on<HTMLButtonElement>("button[data-category]", (btn) => {
        const category = btn.dataset.category;
        if (!category || !this.cx) return;
        const active = btn.getAttribute("aria-pressed") === "true";
        this.cx.setFilter(ownerId, active ? null : filter.eq(groupBy, category), {
          ...this.ao,
          label: `${formatLabel(groupBy)}: ${category}`,
        });
        this.cx.dispatchInteraction({ type: "chart.selected", from: this.actorId, category, value: category });
      });
    }
  }
}
