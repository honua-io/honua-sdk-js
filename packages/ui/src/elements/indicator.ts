import { escapeHtml } from "@honua/sdk";
import { parseDeclarativeFilter } from "../carto.js";
import { formatLabel, formatMetricValue, renderScopePill } from "../format.js";
import type { ExplorationSnapshot, MetricStat } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

/**
 * `<honua-indicator>` — KPI metric readout synced to `ExplorationContext` with formatted units,
 * numeric precision (`decimals`), delta vs baseline, and explicit `"in view"` scope badge when
 * `follow-extent` viewport coupling is active.
 */
export class HonuaIndicatorElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "stat",
    "field",
    "where",
    "label",
    "format",
    "decimals",
    "unit",
    "prefix",
    "suffix",
    "delta-label",
    "follow-extent",
    ...HONUA_COUPLING_ATTRIBUTES,
  ] as const;

  constructor() {
    super("indicator");
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const stat = (this.ga("stat") ?? "count") as MetricStat;
    const field = this.ga("field") ?? undefined;
    const label = this.ga("label") ?? (field ? formatLabel(field) : "Total Features");
    const fmt = this.ga("format");
    const decAttr = this.ga("decimals");
    const decimals = decAttr !== null && Number.isFinite(Number(decAttr)) ? Number(decAttr) : null;
    const prefix = this.ga("prefix");
    const unit = this.ga("unit");
    const suffix = this.ga("suffix") ?? (unit ? (unit === "%" ? "%" : ` ${unit}`) : null);
    const followExtent = this.followsSlice("extent");
    const ignoreFilters = !this.followsSlice("filters");

    if (snapshot.loading) {
      this.innerHTML = `<div class="honua-kpi" aria-busy="true"><div class="honua-kpi-label">${escapeHtml(label)}</div><div class="honua-skeleton" style="height:26px;width:65%"></div><div class="honua-skeleton" style="height:14px;width:45%"></div></div>`;
      return;
    }
    if (snapshot.error) {
      this.innerHTML = `<div class="honua-kpi"><div class="honua-kpi-label">${escapeHtml(label)}</div><div class="honua-error">${escapeHtml(snapshot.error)}</div></div>`;
      return;
    }

    const where = parseDeclarativeFilter(this.ga("where"));
    const metric = this.cx?.computeMetric(stat, field, { followExtent, ignoreFilters, where }) ?? {
      value: 0,
      baseline: 0,
      delta: 0,
      deltaPct: null,
      count: 0,
      totalCount: 0,
    };
    const formatted = formatMetricValue(metric.value, { format: fmt, prefix, suffix, decimals });
    const isFiltered = metric.count !== metric.totalCount;
    const deltaLabel = this.ga("delta-label");
    const extentActive = followExtent && snapshot.extent !== null;
    const scopeText = extentActive ? "in view" : "active";
    const scopePillHtml = renderScopePill(extentActive, metric.count, metric.totalCount);
    const subHtml =
      isFiltered && metric.deltaPct !== null
        ? `<span class="honua-kpi-badge">${metric.deltaPct > 0 ? "+" : ""}${metric.deltaPct.toFixed(0)}%</span><span>${metric.count} of ${metric.totalCount} ${scopeText}</span>`
        : isFiltered
          ? `<span>${metric.count} of ${metric.totalCount} ${scopeText}</span>`
          : deltaLabel
            ? `<span>${escapeHtml(deltaLabel)}</span>`
            : `<span>${metric.totalCount} ${extentActive ? "in view" : "total records"}</span>`;

    this.innerHTML = `<div class="honua-kpi"><div class="honua-kpi-head"><div class="honua-kpi-label">${escapeHtml(label)}</div>${scopePillHtml}</div><div class="honua-kpi-value">${escapeHtml(formatted)}</div><div class="honua-kpi-sub">${subHtml}</div></div>`;
  }
}
