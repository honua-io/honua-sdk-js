import { escapeHtml } from "@honua/sdk";
import { UNREADABLE, errorHtml, formatLabel, formatMetricValue, readFilter, renderScopePill } from "../format.js";
import type { ExplorationSnapshot, MetricResult, MetricStat } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

interface MetricContext {
  readonly isInView: boolean;
  readonly deltaLabel: string | null;
  readonly hasCondition: boolean;
}

const SKELETON =
  '<div class="honua-skeleton" style="height:26px;width:65%"></div><div class="honua-skeleton" style="height:14px;width:45%"></div>';

const MIN_CONDITION_DELTA_PCT = 0.5;

/** How the value compares with the whole, and out of how many rows it comes when that is known. */
function describeMetric(metric: MetricResult, { isInView, deltaLabel, hasCondition }: MetricContext) {
  const { count, totalCount, deltaPct } = metric;
  const isCounted = Number.isFinite(count) && Number.isFinite(totalCount);
  const isSubset = isCounted && count !== totalCount;
  const scopePillHtml = isCounted ? renderScopePill(isInView, count, totalCount) : "";
  const subsetText = `${count} of ${totalCount} ${isInView ? "in view" : "active"}`;
  const totalText = isCounted ? `${totalCount} ${isInView ? "in view" : "total records"}` : "";
  const isNotable = hasCondition ? Math.abs(deltaPct ?? 0) >= MIN_CONDITION_DELTA_PCT : isSubset;
  if (deltaPct === null || !isCounted || !isNotable) {
    return { scopePillHtml, subHtml: `<span>${isSubset ? subsetText : escapeHtml(deltaLabel || totalText)}</span>` };
  }
  const badge = `<span class="honua-kpi-badge">${deltaPct > 0 ? "+" : ""}${deltaPct.toFixed(0)}%</span>`;
  return { scopePillHtml, subHtml: `${badge}<span>${subsetText}</span>` };
}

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
      format:
        a("format") ?? (rawStat === "count" ? "number" : snapshot.fields.find(({ name }) => name === field)?.format),
      prefix: a("prefix"),
      suffix: a("suffix") ?? (unit ? (unit === "%" ? "%" : ` ${unit}`) : null),
      decimals: this.gn("decimals"),
    };

    const showInstead = (body: string) => {
      const busy = body === SKELETON ? ' aria-busy="true"' : "";
      this.paint(`<div class="honua-kpi"${busy}><div class="honua-kpi-label">${escapeHtml(label)}</div>${body}</div>`);
    };
    const pending = snapshot.loading ? SKELETON : snapshot.error ? errorHtml(snapshot.error) : "";
    if (pending) {
      showInstead(pending);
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
      const rasterStats: Record<string, number | undefined> | null = rs
        ? { min: rs.min, max: rs.max, stddev: rs.stdDev, count: rs.count, mean: rs.mean }
        : null;
      const val = !rasterStats
        ? null
        : Object.hasOwn(rasterStats, k)
          ? (rasterStats[k] ?? null)
          : (rasterStats.mean ?? null);
      formatted = val === null ? "—" : formatMetricValue(val, fmtOpts);
      subHtml = `<span>${!rs ? "No raster stats" : deltaLabel ? escapeHtml(deltaLabel) : `${formatMetricValue(rs.count, { format: "compact" })} pixels`}</span>`;
    } else {
      const followExtent = this.followsSlice("extent");
      const [where, problem] = readFilter(a("where"), snapshot.fields);
      if (problem) {
        showInstead(problem);
        return;
      }
      const m = this.cx?.computeMetric(rawStat as MetricStat, field, {
        followExtent,
        ignoreFilters: !this.followsSlice("filters"),
        where,
      });
      if (!m) return;
      const missing =
        m.status === "failed" ? errorHtml(UNREADABLE) : m.status === "loading" && Number.isNaN(m.value) ? SKELETON : "";
      if (missing) {
        showInstead(missing);
        return;
      }
      if (m.status === "loading") busy = ' aria-busy="true"';
      formatted = formatMetricValue(m.value, fmtOpts);
      const isInView = followExtent && snapshot.extent !== null;
      ({ scopePillHtml, subHtml } = describeMetric(m, { isInView, deltaLabel, hasCondition: Boolean(where) }));
    }

    this.paint(
      `<div class="honua-kpi"${busy}><div class="honua-kpi-head"><div class="honua-kpi-label">${escapeHtml(label)}</div>${scopePillHtml}</div><div class="honua-kpi-value">${escapeHtml(formatted)}</div><div class="honua-kpi-sub">${subHtml}</div></div>`,
    );
  }
}
