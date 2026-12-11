import { escapeHtml, filter } from "@honua/sdk";
import type { FilterExpr } from "@honua/sdk";
import { extractNumericValue } from "../carto.js";
import { formatLabel, formatMetricValue, renderScopePill } from "../format.js";
import type { ExplorationSnapshot, MetricStat } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

/**
 * `<honua-chart>` — Interactive summary bar chart & numeric histogram (`type="histogram"`)
 * with non-destructive keyed cross-filtering and optional `follow-extent` viewport coupling.
 */
export class HonuaChartElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "type",
    "bins",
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

  private get filterOwnerId(): string {
    const isHist = (this.getAttribute("type") ?? "").toLowerCase() === "histogram";
    const keyField = isHist
      ? (this.getAttribute("field") ?? this.getAttribute("value-field") ?? this.getAttribute("group-by") ?? "value")
      : (this.getAttribute("group-by") ?? "category");
    return this.id ? `chart:${this.id}` : `chart:${isHist ? "hist:" : ""}${keyField}`;
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const isHistogram = (this.getAttribute("type") ?? "bar").toLowerCase() === "histogram";
    const groupBy = this.getAttribute("group-by") ?? "category";
    const stat = (this.getAttribute("stat") ?? "count") as MetricStat;
    const valueField = this.getAttribute("value-field") ?? this.getAttribute("field") ?? undefined;
    const histField = valueField ?? groupBy;
    const label =
      this.getAttribute("label") ??
      (isHistogram ? `${formatLabel(histField)} Distribution` : `By ${formatLabel(groupBy)}`);
    const fmt = this.getAttribute("format") ?? (stat === "count" || isHistogram ? "number" : "compact");
    const crossFilter =
      this.getAttribute("cross-filter") !== "false" && this.canPublish("filters") && snapshot.capabilities.filter;
    const followExtent = this.followsSlice("extent");
    const ignoreFilters = !this.followsSlice("filters");

    if (snapshot.loading) {
      this.innerHTML = `<section class="honua-panel" aria-busy="true"><div class="honua-panel-header"><h3 class="honua-panel-title">${escapeHtml(label)}</h3></div><div class="honua-chart-body"><div class="honua-skeleton" style="height:26px"></div><div class="honua-skeleton" style="height:26px"></div><div class="honua-skeleton" style="height:26px"></div></div></section>`;
      return;
    }

    const ownerId = this.filterOwnerId;
    const scoped = this.explorationContext?.getVisibleFeatures({ followExtent, ignoreFilters }) ?? snapshot.features;
    const scopePill = renderScopePill(
      followExtent && snapshot.extent !== null,
      scoped.length,
      snapshot.allFeatures.length,
    );

    let bodyHtml = "";
    let metaText = "";
    let hasActive = false;
    let histBins: Array<{ expr: FilterExpr; filterLabel: string; active: boolean }> = [];

    if (isHistogram) {
      const binsAttr = Number(this.getAttribute("bins"));
      const binCount = Number.isFinite(binsAttr) && binsAttr >= 2 ? Math.min(20, Math.floor(binsAttr)) : 6;
      const base =
        this.explorationContext?.getVisibleFeatures({ followExtent, ignoreFilters, excludeOwnerId: ownerId }) ??
        snapshot.features;
      const vals = base.map((f) => extractNumericValue(f, histField)).filter((n): n is number => n !== null);
      const activeClause = ignoreFilters ? undefined : snapshot.filterClauses[ownerId];
      if (vals.length === 0) {
        bodyHtml = `<div class="honua-empty">No numeric values for ${escapeHtml(formatLabel(histField))}.</div>`;
      } else {
        const min = Math.min(...vals);
        const max = Math.max(...vals);
        const step = (max > min ? max - min : 1) / binCount;
        const counts = new Array<number>(binCount).fill(0);
        for (const v of vals) counts[Math.min(binCount - 1, Math.max(0, Math.floor((v - min) / step)))] += 1;
        const maxC = Math.max(...counts);
        const items = counts.map((count, i) => {
          const lo = min + step * i;
          const hi = i === binCount - 1 ? max : min + step * (i + 1);
          const lbl = `${formatMetricValue(lo, { format: "compact" })}–${formatMetricValue(hi, { format: "compact" })}`;
          const filterLabel = `${formatLabel(histField)}: ${lbl}`;
          const expr =
            i === binCount - 1
              ? filter.and(filter.gte(histField, lo), filter.lte(histField, hi))
              : filter.and(filter.gte(histField, lo), filter.lt(histField, hi));
          return { count, lbl, filterLabel, expr, active: activeClause?.label === filterLabel };
        });
        histBins = items;
        hasActive = items.some((b) => b.active);
        bodyHtml = `<div class="honua-hist-grid" role="group" aria-label="${escapeHtml(label)}">${items
          .map((b, i) => {
            const hPct = maxC > 0 ? Math.max(b.count > 0 ? 10 : 0, Math.round((b.count / maxC) * 100)) : 0;
            return `<button type="button" class="honua-hist-col${hasActive && !b.active ? " is-dimmed" : ""}${b.active ? " is-active" : ""}" data-hist-bin="${i}" aria-pressed="${b.active ? "true" : "false"}" title="${escapeHtml(b.lbl)} (${b.count})"${crossFilter ? "" : " disabled"}><span class="honua-hist-count">${b.count}</span><span class="honua-hist-track"><span class="honua-hist-bar" style="height:${hPct}%"></span></span><span class="honua-hist-label">${escapeHtml(b.lbl)}</span></button>`;
          })
          .join("")}</div>`;
      }
      metaText = `${histBins.length} bins`;
    } else {
      const groups =
        this.explorationContext?.computeGroups(groupBy, stat, valueField, ownerId, { followExtent, ignoreFilters }) ??
        [];
      const maxVal = groups.reduce((m, g) => Math.max(m, g.value), 0);
      hasActive = groups.some((g) => g.active);
      metaText = `${groups.length} groups`;
      bodyHtml =
        groups.length === 0
          ? `<div class="honua-empty">No matching records to chart. Clear active filters or pan map to inspect distribution.</div>`
          : groups
              .map((g) => {
                const pct = maxVal > 0 ? Math.max(4, Math.round((g.value / maxVal) * 100)) : 0;
                return `<button type="button" class="honua-chart-row${hasActive && !g.active ? " is-dimmed" : ""}" data-category="${escapeHtml(g.category)}" aria-pressed="${g.active ? "true" : "false"}"${crossFilter ? "" : " disabled"}><span class="honua-chart-row-head"><span class="honua-chart-cat"><span class="honua-swatch" style="background:${escapeHtml(g.color)}"></span><span>${escapeHtml(g.category)}</span></span><span class="honua-chart-val">${escapeHtml(formatMetricValue(g.value, { format: fmt }))}</span></span><span class="honua-chart-track"><span class="honua-chart-bar" style="width:${pct}%;background:${escapeHtml(g.color)}"></span></span></button>`;
              })
              .join("");
    }

    this.innerHTML = `<section class="honua-panel"><div class="honua-panel-header"><h3 class="honua-panel-title">${escapeHtml(label)}</h3><div class="honua-panel-actions">${scopePill}${hasActive ? `<button type="button" class="honua-btn honua-btn-ghost" data-chart-reset style="height:22px;padding:0 6px;font-size:11px">Clear</button>` : `<span class="honua-panel-meta">${metaText}</span>`}</div></div><div class="honua-chart-body">${bodyHtml}</div></section>`;

    this.querySelector("[data-chart-reset]")?.addEventListener("click", () => {
      this.explorationContext?.setFilter(ownerId, null, { actorId: this.actorId });
    });

    if (!crossFilter) return;
    if (isHistogram) {
      this.querySelectorAll<HTMLButtonElement>("button[data-hist-bin]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const bin = histBins[Number(btn.dataset.histBin)];
          if (!bin || !this.explorationContext) return;
          this.explorationContext.setFilter(ownerId, bin.active ? null : bin.expr, {
            actorId: this.actorId,
            label: bin.filterLabel,
          });
        });
      });
    } else {
      this.querySelectorAll<HTMLButtonElement>("button[data-category]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const category = btn.dataset.category;
          if (!category || !this.explorationContext) return;
          const active = btn.getAttribute("aria-pressed") === "true";
          this.explorationContext.setFilter(ownerId, active ? null : filter.eq(groupBy, category), {
            actorId: this.actorId,
            label: `${formatLabel(groupBy)}: ${category}`,
          });
          this.explorationContext.dispatchInteraction({
            type: "chart.selected",
            from: this.actorId,
            category,
            value: category,
          });
        });
      });
    }
  }
}
