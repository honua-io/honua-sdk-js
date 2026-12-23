import { escapeHtml } from "@honua/sdk";
import { parseDeclarativeFilter } from "../cartography.js";
import { UNREADABLE, errorHtml, formatLabel, formatMetricValue, renderScopePill } from "../format.js";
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
    "source-mode",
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
    const a = (k: string) => this.ga(k);
    const isRaster = a("source-mode") === "raster";
    const rawStat = a("stat") ?? (isRaster ? "mean" : "count");
    const field = a("field") ?? undefined;
    const label = a("label") ?? (isRaster ? formatLabel(rawStat) : field ? formatLabel(field) : "Total Features");
    const unit = a("unit");
    const fmtOpts = {
      format: a("format"),
      prefix: a("prefix"),
      suffix: a("suffix") ?? (unit ? (unit === "%" ? "%" : ` ${unit}`) : null),
      decimals: this.gn("decimals"),
    };

    const showInstead = (body: string, busy = "") => {
      this.innerHTML = `<div class="honua-kpi"${busy}><div class="honua-kpi-label">${escapeHtml(label)}</div>${body}</div>`;
    };
    const showSkeleton = () =>
      showInstead(
        '<div class="honua-skeleton" style="height:26px;width:65%"></div><div class="honua-skeleton" style="height:14px;width:45%"></div>',
        ' aria-busy="true"',
      );
    if (snapshot.loading || snapshot.error) {
      if (snapshot.loading) showSkeleton();
      else showInstead(errorHtml(snapshot.error ?? UNREADABLE));
      return;
    }

    const deltaLabel = a("delta-label");
    let formatted: string;
    let subHtml: string;
    let scopePillHtml = "";
    let busy = "";
    if (isRaster) {
      const rs = this.cx?.rasterStats;
      const k = rawStat.toLowerCase();
      const val = !rs ? null : ({ min: rs.min, max: rs.max, stddev: rs.stdDev ?? 0, count: rs.count }[k] ?? rs.mean);
      formatted = val === null ? "—" : formatMetricValue(val, fmtOpts);
      subHtml = `<span>${!rs ? "No raster stats" : deltaLabel ? escapeHtml(deltaLabel) : `${formatMetricValue(rs.count, { format: "compact" })} pixels`}</span>`;
    } else {
      const followExtent = this.followsSlice("extent");
      const where = parseDeclarativeFilter(a("where"));
      const m = this.cx?.computeMetric(rawStat as MetricStat, field, {
        followExtent,
        ignoreFilters: !this.followsSlice("filters"),
        where,
      });
      if (!m) return;
      if (m.status === "failed" || Number.isNaN(m.value)) {
        if (m.status === "failed") showInstead(errorHtml(UNREADABLE));
        else showSkeleton();
        return;
      }
      if (m.status === "loading") busy = ' aria-busy="true"';
      formatted = formatMetricValue(m.value, fmtOpts);
      const isCounted = !Number.isNaN(m.totalCount);
      const isSubset = isCounted && m.count !== m.totalCount;
      const extentActive = followExtent && snapshot.extent !== null;
      const scopeText = extentActive ? "in view" : "active";
      if (isCounted) scopePillHtml = renderScopePill(extentActive, m.count, m.totalCount);
      const totalText = isCounted ? `${m.totalCount} ${extentActive ? "in view" : "total records"}` : "";
      const showDelta = m.deltaPct !== null && (where ? Math.abs(m.deltaPct) >= 0.5 : isSubset);
      subHtml = showDelta
        ? `<span class="honua-kpi-badge">${m.deltaPct! > 0 ? "+" : ""}${m.deltaPct!.toFixed(0)}%</span><span>${m.count} of ${m.totalCount} ${scopeText}</span>`
        : `<span>${isSubset ? `${m.count} of ${m.totalCount} ${scopeText}` : escapeHtml(deltaLabel || totalText)}</span>`;
    }

    this.innerHTML = `<div class="honua-kpi"${busy}><div class="honua-kpi-head"><div class="honua-kpi-label">${escapeHtml(label)}</div>${scopePillHtml}</div><div class="honua-kpi-value">${escapeHtml(formatted)}</div><div class="honua-kpi-sub">${subHtml}</div></div>`;
  }
}
