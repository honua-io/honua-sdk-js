import { escapeHtml } from "@honua/sdk";
import { formatLabel, formatMetricValue } from "../format.js";
import type { ExplorationSnapshot, MetricStat } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

/**
 * `<honua-indicator>` — KPI metric readout synced to `ExplorationContext` with formatted units,
 * delta vs baseline, and optional `follow-extent` viewport coupling.
 */
export class HonuaIndicatorElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "source",
    "stat",
    "field",
    "label",
    "format",
    "unit",
    "prefix",
    "suffix",
    "delta-label",
    "follow-extent",
    ...HONUA_COUPLING_ATTRIBUTES,
    "for",
    "exploration",
    "map",
  ] as const;

  constructor() {
    super("indicator");
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const stat = (this.getAttribute("stat") ?? "count") as MetricStat;
    const field = this.getAttribute("field") ?? undefined;
    const label = this.getAttribute("label") ?? (field ? formatLabel(field) : "Total Features");
    const fmt = this.getAttribute("format");
    const prefix = this.getAttribute("prefix");
    const unit = this.getAttribute("unit");
    const suffix = this.getAttribute("suffix") ?? (unit ? ` ${unit}` : null);
    const followExtent = this.followsSlice("extent");
    const ignoreFilters = !this.followsSlice("filters");

    if (snapshot.loading) {
      this.innerHTML = `
        <div class="honua-kpi" aria-busy="true">
          <div class="honua-kpi-label">${escapeHtml(label)}</div>
          <div class="honua-skeleton" style="height:26px;width:65%"></div>
          <div class="honua-skeleton" style="height:14px;width:45%"></div>
        </div>
      `;
      return;
    }

    if (snapshot.error) {
      this.innerHTML = `
        <div class="honua-kpi">
          <div class="honua-kpi-label">${escapeHtml(label)}</div>
          <div class="honua-error">${escapeHtml(snapshot.error)}</div>
        </div>
      `;
      return;
    }

    const metric = this.explorationContext?.computeMetric(stat, field, { followExtent, ignoreFilters }) ?? {
      value: 0,
      baseline: 0,
      delta: 0,
      deltaPct: null,
      count: 0,
      totalCount: 0,
    };

    const formatted = formatMetricValue(metric.value, { format: fmt, prefix, suffix });
    const isFiltered = metric.count !== metric.totalCount;
    const deltaLabel = this.getAttribute("delta-label");
    const scopeText = followExtent && snapshot.extent ? "in view" : "active";

    let subHtml: string;
    if (isFiltered && metric.deltaPct !== null) {
      const sign = metric.deltaPct > 0 ? "+" : "";
      subHtml = `<span class="honua-kpi-badge">${sign}${metric.deltaPct.toFixed(0)}%</span><span>${metric.count} of ${metric.totalCount} ${scopeText}</span>`;
    } else if (deltaLabel) {
      subHtml = `<span>${escapeHtml(deltaLabel)}</span>`;
    } else {
      subHtml = `<span>${metric.totalCount} ${followExtent && snapshot.extent ? "in view" : "total records"}</span>`;
    }

    this.innerHTML = `
      <div class="honua-kpi">
        <div class="honua-kpi-label">${escapeHtml(label)}</div>
        <div class="honua-kpi-value">${escapeHtml(formatted)}</div>
        <div class="honua-kpi-sub">${subHtml}</div>
      </div>
    `;
  }
}
