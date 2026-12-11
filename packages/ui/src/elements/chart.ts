import { escapeHtml, filter } from "@honua/sdk";
import { formatLabel, formatMetricValue } from "../format.js";
import type { ExplorationSnapshot, MetricStat } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

/**
 * `<honua-chart>` — Interactive summary bar chart with non-destructive keyed cross-filtering
 * and optional `follow-extent` viewport coupling.
 */
export class HonuaChartElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "source",
    "group-by",
    "stat",
    "value-field",
    "label",
    "cross-filter",
    "follow-extent",
    ...HONUA_COUPLING_ATTRIBUTES,
    "format",
    "on-select",
    "for",
    "exploration",
    "map",
  ] as const;

  constructor() {
    super("chart");
  }

  private get filterOwnerId(): string {
    const groupBy = this.getAttribute("group-by") ?? "category";
    return this.id ? `chart:${this.id}` : `chart:${groupBy}`;
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const groupBy = this.getAttribute("group-by") ?? "category";
    const stat = (this.getAttribute("stat") ?? "count") as MetricStat;
    const valueField = this.getAttribute("value-field") ?? undefined;
    const label = this.getAttribute("label") ?? `By ${formatLabel(groupBy)}`;
    const fmt = this.getAttribute("format") ?? (stat === "count" ? "number" : "compact");
    const crossFilterEnabled =
      this.getAttribute("cross-filter") !== "false" && this.canPublish("filters") && snapshot.capabilities.filter;
    const followExtent = this.followsSlice("extent");
    const ignoreFilters = !this.followsSlice("filters");

    if (snapshot.loading) {
      this.innerHTML = `
        <section class="honua-panel" aria-busy="true">
          <div class="honua-panel-header"><h3 class="honua-panel-title">${escapeHtml(label)}</h3></div>
          <div class="honua-chart-body">
            <div class="honua-skeleton" style="height:26px"></div>
            <div class="honua-skeleton" style="height:26px"></div>
            <div class="honua-skeleton" style="height:26px"></div>
          </div>
        </section>
      `;
      return;
    }

    const ownerId = this.filterOwnerId;
    const groups =
      this.explorationContext?.computeGroups(groupBy, stat, valueField, ownerId, { followExtent, ignoreFilters }) ?? [];
    const maxVal = groups.reduce((m, g) => Math.max(m, g.value), 0);
    const hasActive = groups.some((g) => g.active);
    const extentActive = followExtent && snapshot.extent !== null;
    const scopedFeatures =
      this.explorationContext?.getVisibleFeatures({ followExtent, ignoreFilters }) ?? snapshot.features;
    const totalCount = snapshot.allFeatures.length;
    const scopePillHtml = extentActive
      ? `<span class="honua-scope-pill" data-scope-badge="in-view">${scopedFeatures.length !== totalCount ? `${scopedFeatures.length} of ${totalCount} in view` : "In view"}</span>`
      : "";

    const rowsHtml =
      groups.length === 0
        ? `<div class="honua-empty">No matching records to chart. Clear active filters or pan map to inspect distribution.</div>`
        : groups
            .map((g) => {
              const pct = maxVal > 0 ? Math.max(4, Math.round((g.value / maxVal) * 100)) : 0;
              const formatted = formatMetricValue(g.value, { format: fmt });
              const dimmed = hasActive && !g.active ? " is-dimmed" : "";
              return `
                <button
                  type="button"
                  class="honua-chart-row${dimmed}"
                  data-category="${escapeHtml(g.category)}"
                  aria-pressed="${g.active ? "true" : "false"}"
                  ${crossFilterEnabled ? "" : "disabled"}
                >
                  <span class="honua-chart-row-head">
                    <span class="honua-chart-cat">
                      <span class="honua-swatch" style="background:${escapeHtml(g.color)}"></span>
                      <span>${escapeHtml(g.category)}</span>
                    </span>
                    <span class="honua-chart-val">${escapeHtml(formatted)}</span>
                  </span>
                  <span class="honua-chart-track">
                    <span class="honua-chart-bar" style="width:${pct}%;background:${escapeHtml(g.color)}"></span>
                  </span>
                </button>
              `;
            })
            .join("");

    this.innerHTML = `
      <section class="honua-panel">
        <div class="honua-panel-header">
          <h3 class="honua-panel-title">${escapeHtml(label)}</h3>
          <div class="honua-panel-actions">
            ${scopePillHtml}
            ${
              hasActive
                ? `<button type="button" class="honua-btn honua-btn-ghost" data-chart-reset style="height:22px;padding:0 6px;font-size:11px">Clear</button>`
                : `<span class="honua-panel-meta">${groups.length} groups</span>`
            }
          </div>
        </div>
        <div class="honua-chart-body">${rowsHtml}</div>
      </section>
    `;

    this.querySelector("[data-chart-reset]")?.addEventListener("click", () => {
      this.explorationContext?.setFilter(ownerId, null, { actorId: this.actorId });
    });

    if (crossFilterEnabled) {
      this.querySelectorAll<HTMLButtonElement>("button[data-category]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const category = btn.dataset.category;
          if (!category || !this.explorationContext) return;
          const isCurrentlyActive = btn.getAttribute("aria-pressed") === "true";
          if (isCurrentlyActive) {
            this.explorationContext.setFilter(ownerId, null, { actorId: this.actorId });
          } else {
            this.explorationContext.setFilter(ownerId, filter.eq(groupBy, category), {
              actorId: this.actorId,
              label: `${formatLabel(groupBy)}: ${category}`,
            });
          }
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
