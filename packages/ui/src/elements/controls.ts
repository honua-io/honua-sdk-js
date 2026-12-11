import { escapeHtml, filter } from "@honua/sdk";
import type { FilterExpr } from "@honua/sdk";
import {
  DEFAULT_HEATMAP_PALETTE,
  computeAutoBreaks,
  computeNumericMinMax,
  extractNumericValue,
  groupCategoriesWithOverflow,
  isTruthyAttr,
  resolveBasemapPalette,
  resolveNullColor,
  resolveProportionalRadius,
  resolveUiPalette,
  sampleUiPalette,
} from "../carto.js";
import { ICONS, formatLabel, formatMetricValue, parseCsvList } from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

/**
 * `<honua-filter-builder>` — Composable multi-clause filter bar using keyed `ownerId`s (AND-composed).
 * Automatically adapts/disables when `capabilities.filter === false`.
 */
export class HonuaFilterBuilderElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "source",
    "fields",
    "label",
    ...HONUA_COUPLING_ATTRIBUTES,
    "for",
    "exploration",
    "map",
  ] as const;
  private clauseCounter = 0;

  constructor() {
    super("filter-builder");
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const canFilter = snapshot.capabilities.filter && this.canPublish("filters");
    const explicitFields = parseCsvList(this.getAttribute("fields"));
    const fields =
      explicitFields.length > 0 ? explicitFields : snapshot.fields.length > 0 ? snapshot.fields.map((f) => f.name) : [];

    const activeClauses = Object.values(snapshot.filterClauses).filter((c) => c.ownerId !== "base");
    const hasRemovable = activeClauses.some((c) => !c.pinned);

    const fieldOptions = fields
      .map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(formatLabel(f))}</option>`)
      .join("");

    const chipsHtml =
      activeClauses.length > 0
        ? `<div class="honua-chip-list">
            ${activeClauses
              .map(
                (clause) => `
                  <span class="honua-chip">
                    <span>${escapeHtml(clause.label ?? clause.ownerId)}</span>
                    ${
                      clause.pinned
                        ? ""
                        : `<button type="button" data-remove-owner="${escapeHtml(clause.ownerId)}" aria-label="Remove filter">${ICONS.close}</button>`
                    }
                  </span>
                `,
              )
              .join("")}
            ${
              hasRemovable
                ? `<button type="button" class="honua-btn honua-btn-ghost" data-clear-all style="height:22px;padding:0 7px;font-size:11px">Reset all</button>`
                : ""
            }
          </div>`
        : "";

    this.innerHTML = `
      <div class="honua-filter-wrap">
        <div class="honua-filter-bar">
          <select class="honua-select" data-fb-field aria-label="Filter field" ${canFilter ? "" : "disabled"}>
            ${fieldOptions || `<option value="">No fields</option>`}
          </select>
          <select class="honua-select" data-fb-op aria-label="Filter operator" ${canFilter ? "" : "disabled"}>
            <option value="eq">=</option>
            <option value="neq">≠</option>
            <option value="gte">≥</option>
            <option value="lte">≤</option>
            <option value="like">contains</option>
          </select>
          <input class="honua-input" type="text" data-fb-value placeholder="${canFilter ? "Value…" : "Filtering unsupported"}" style="width:120px" ${canFilter ? "" : "disabled"}/>
          <button type="button" class="honua-btn" data-fb-apply ${canFilter ? "" : "disabled"}>
            ${ICONS.filter}<span>Apply</span>
          </button>
        </div>
        ${chipsHtml}
      </div>
    `;

    const apply = () => {
      if (!canFilter || !this.explorationContext) return;
      const fieldEl = this.querySelector<HTMLSelectElement>("[data-fb-field]");
      const opEl = this.querySelector<HTMLSelectElement>("[data-fb-op]");
      const valEl = this.querySelector<HTMLInputElement>("[data-fb-value]");
      const field = fieldEl?.value;
      const op = opEl?.value ?? "eq";
      const raw = valEl?.value.trim() ?? "";
      if (!field || !raw) return;

      const fieldMeta = snapshot.fields.find((f) => f.name === field);
      const parsedVal: string | number =
        fieldMeta?.type === "number" && Number.isFinite(Number(raw)) ? Number(raw) : raw;

      let expr: FilterExpr;
      if (op === "neq") expr = filter.neq(field, parsedVal);
      else if (op === "gte") expr = filter.gte(field, parsedVal);
      else if (op === "lte") expr = filter.lte(field, parsedVal);
      else if (op === "like") expr = filter.like(field, `%${raw}%`);
      else expr = filter.eq(field, parsedVal);

      this.clauseCounter += 1;
      const ownerId = `${this.actorId}:${field}:${this.clauseCounter}`;
      this.explorationContext.setFilter(ownerId, expr, {
        actorId: this.actorId,
        label: `${formatLabel(field)} ${op === "eq" ? "=" : op} ${raw}`,
      });
    };

    this.querySelector("[data-fb-apply]")?.addEventListener("click", apply);
    this.querySelector<HTMLInputElement>("[data-fb-value]")?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") apply();
    });

    this.querySelectorAll<HTMLButtonElement>("[data-remove-owner]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const owner = btn.dataset.removeOwner;
        if (owner) this.explorationContext?.setFilter(owner, null, { actorId: this.actorId });
      });
    });

    this.querySelector("[data-clear-all]")?.addEventListener("click", () => {
      this.explorationContext?.clearFilters({ keepBase: true, keepPinned: true, actorId: this.actorId });
    });
  }
}

/**
 * `<honua-layer-list>` — Layer visibility toggle list synced to `ExplorationContext.layers`.
 */
export class HonuaLayerListElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "source",
    "label",
    ...HONUA_COUPLING_ATTRIBUTES,
    "for",
    "exploration",
    "map",
  ] as const;

  constructor() {
    super("layer-list");
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const label = this.getAttribute("label") ?? "Layers";
    const rows =
      snapshot.layers.length === 0
        ? `<div class="honua-empty">No layers registered.</div>`
        : snapshot.layers
            .map(
              (layer) => `
                <div class="honua-layer-row">
                  <label class="honua-layer-label">
                    <input type="checkbox" data-layer-id="${escapeHtml(layer.id)}" ${layer.visible ? "checked" : ""}/>
                    <span class="honua-swatch" style="background:${escapeHtml(layer.color ?? "#0b7285")}"></span>
                    <span>${escapeHtml(layer.label)}</span>
                  </label>
                  <span class="honua-panel-meta">${layer.kind === "primary" ? snapshot.features.length : (layer.features?.length ?? "")}</span>
                </div>
              `,
            )
            .join("");

    this.innerHTML = `
      <section class="honua-panel">
        <div class="honua-panel-header">
          <h3 class="honua-panel-title">${ICONS.layers}<span>${escapeHtml(label)}</span></h3>
          <span class="honua-panel-meta">${snapshot.layers.filter((l) => l.visible).length}/${snapshot.layers.length}</span>
        </div>
        <div class="honua-layer-items">${rows}</div>
      </section>
    `;

    this.querySelectorAll<HTMLInputElement>("input[data-layer-id]").forEach((input) => {
      input.addEventListener("change", () => {
        const lid = input.dataset.layerId;
        if (lid) this.explorationContext?.toggleLayer(lid, input.checked, { actorId: this.actorId });
      });
    });
  }
}

interface LegendInteractiveItem {
  readonly key: string;
  readonly label: string;
  readonly color: string;
  readonly count: number;
  readonly active: boolean;
  readonly expr: FilterExpr;
  readonly filterLabel: string;
  readonly kind?: "normal" | "other" | "nodata";
  readonly title?: string;
}

/**
 * `<honua-legend>` — Reactive cartographic legend displaying active category, choropleth class-breaks,
 * proportional-symbol, heatmap, cluster, and overlay swatches with live per-class counts,
 * explicit `"No data"` swatch when missing values exist, automatic `"Other"` overflow for > 7 categories,
 * and explicit `"In view"` viewport scope badge when `follow-extent` is active.
 */
export class HonuaLegendElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "source",
    "title",
    "field",
    "unit",
    "interactive",
    "follow-extent",
    ...HONUA_COUPLING_ATTRIBUTES,
    "for",
    "exploration",
    "map",
  ] as const;

  constructor() {
    super("legend");
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const title = this.getAttribute("title") ?? "Legend";
    const interactive = isTruthyAttr(this, "interactive") && this.canPublish("filters") && snapshot.capabilities.filter;
    const followExtent = this.followsSlice("extent");
    const ignoreFilters = !this.followsSlice("filters");
    const legendOwnerId = "legend";
    const activeClause = ignoreFilters ? undefined : snapshot.filterClauses[legendOwnerId];

    // Sibling counts exclude the legend's own filter clause so users can switch between classes cleanly
    const scopeFeatures =
      this.explorationContext?.getVisibleFeatures({ followExtent, ignoreFilters, excludeOwnerId: legendOwnerId }) ??
      snapshot.features;
    const visibleFeatures =
      this.explorationContext?.getVisibleFeatures({ followExtent, ignoreFilters }) ?? snapshot.features;

    const viz = snapshot.visualization;
    const basemapDark = resolveBasemapPalette(snapshot.basemap).dark;
    const unit = (viz && "unit" in viz ? viz.unit : undefined) ?? this.getAttribute("unit") ?? undefined;
    const unitSuffix = unit ? (unit === "%" ? "%" : ` ${unit}`) : "";
    const interactiveItems: LegendInteractiveItem[] = [];
    let staticSummaryHtml = "";
    let subtitle = "";

    const fmtBreak = (v: number): string => `${formatMetricValue(v, { format: "compact" })}${unitSuffix}`;

    if (viz?.kind === "choropleth") {
      const field = viz.field;
      const methodLabel =
        viz.classification && viz.classification !== "manual" ? ` · ${formatLabel(viz.classification)}` : "";
      subtitle = `${formatLabel(field)}${unit ? ` (${unit})` : ""}${methodLabel}`;
      const palette = resolveUiPalette(viz.palette, "blues");
      const nullColor = resolveNullColor(viz.nullColor, basemapDark);
      const breaks =
        viz.breaks && viz.breaks.length > 0
          ? viz.breaks
          : computeAutoBreaks(
              snapshot.allFeatures,
              field,
              viz.classes ?? palette.length,
              viz.classification ?? "quantile",
              viz.normalizeBy,
            );

      const binCount = breaks.length + 1;
      const sampledPalette = sampleUiPalette(palette, binCount);
      let nullCount = 0;
      const binCounts = new Array<number>(binCount).fill(0);
      for (const f of scopeFeatures) {
        const num = extractNumericValue(f, field, viz.normalizeBy);
        if (num === null) {
          nullCount += 1;
          continue;
        }
        let bin = 0;
        for (let i = 0; i < breaks.length; i += 1) {
          if (num >= breaks[i]) bin = i + 1;
        }
        binCounts[Math.min(bin, binCount - 1)] += 1;
      }

      for (let i = 0; i < binCount; i += 1) {
        const color = sampledPalette[Math.min(i, sampledPalette.length - 1)];
        const minBound = i === 0 ? null : breaks[i - 1];
        const maxBound = i < breaks.length ? breaks[i] : null;
        let labelText: string;
        let expr: FilterExpr;
        if (minBound === null && maxBound !== null) {
          labelText = `< ${fmtBreak(maxBound)}`;
          expr = filter.lt(field, maxBound);
        } else if (minBound !== null && maxBound !== null) {
          labelText = `${formatMetricValue(minBound, { format: "compact" })} – ${fmtBreak(maxBound)}`;
          expr = filter.and(filter.gte(field, minBound), filter.lt(field, maxBound));
        } else {
          labelText = `≥ ${fmtBreak(minBound ?? 0)}`;
          expr = filter.gte(field, minBound ?? 0);
        }

        const key = `bin:${i}`;
        const active = activeClause?.label === `${formatLabel(field)}: ${labelText}`;
        interactiveItems.push({
          key,
          label: labelText,
          color,
          count: binCounts[i],
          active,
          expr,
          filterLabel: `${formatLabel(field)}: ${labelText}`,
        });
      }

      if (nullCount > 0) {
        const filterLabel = `${formatLabel(field)}: No data`;
        interactiveItems.push({
          key: "nodata",
          label: "No data",
          color: nullColor,
          count: nullCount,
          active: activeClause?.label === filterLabel,
          expr: filter.isNull(field),
          filterLabel,
          kind: "nodata",
        });
      }
    } else if (viz?.kind === "proportional-symbol") {
      const field = viz.field;
      subtitle = `${formatLabel(field)}${unit ? ` (${unit})` : ""} · Area-scaled`;
      const [autoMin, autoMax] = computeNumericMinMax(snapshot.allFeatures, field, viz.normalizeBy);
      const minV = viz.minValue ?? autoMin;
      const maxV = viz.maxValue ?? autoMax;
      const midV = (minV + maxV) / 2;
      const color = viz.color ?? "#0072b2";
      const nullColor = resolveNullColor(viz.nullColor, basemapDark);
      const rMin = resolveProportionalRadius(minV, minV, maxV, 4, 11);
      const rMid = resolveProportionalRadius(midV, minV, maxV, 4, 11);
      const rMax = resolveProportionalRadius(maxV, minV, maxV, 4, 11);
      let nullCount = 0;
      for (const f of scopeFeatures) {
        if (extractNumericValue(f, field, viz.normalizeBy) === null) nullCount += 1;
      }
      const noDataBadge =
        nullCount > 0
          ? `<span class="honua-legend-entry" data-legend-nodata="true"><span class="honua-swatch honua-swatch-nodata" style="background:${escapeHtml(nullColor)}"></span><span>No data</span><span class="honua-legend-count">${nullCount}</span></span>`
          : "";
      staticSummaryHtml = `
        <div class="honua-legend-prop">
          <span class="honua-legend-prop-stop"><span class="honua-prop-dot" style="width:${(rMin * 2).toFixed(1)}px;height:${(rMin * 2).toFixed(1)}px;background:${escapeHtml(color)}"></span><span>${escapeHtml(fmtBreak(minV))}</span></span>
          <span class="honua-legend-prop-stop"><span class="honua-prop-dot" style="width:${(rMid * 2).toFixed(1)}px;height:${(rMid * 2).toFixed(1)}px;background:${escapeHtml(color)}"></span><span>${escapeHtml(fmtBreak(midV))}</span></span>
          <span class="honua-legend-prop-stop"><span class="honua-prop-dot" style="width:${(rMax * 2).toFixed(1)}px;height:${(rMax * 2).toFixed(1)}px;background:${escapeHtml(color)}"></span><span>${escapeHtml(fmtBreak(maxV))}</span></span>
          ${noDataBadge}
          <span class="honua-panel-meta">${scopeFeatures.length} features</span>
        </div>
      `;
    } else if (viz?.kind === "heatmap") {
      const weightField = viz.weightField ?? viz.field;
      subtitle = weightField ? `${formatLabel(weightField)}${unit ? ` (${unit})` : ""} · Heatmap` : "Density · Heatmap";
      const resolvedHeat = viz.palette ? resolveUiPalette(viz.palette, "viridis") : DEFAULT_HEATMAP_PALETTE;
      const h0 = resolvedHeat[0] ?? DEFAULT_HEATMAP_PALETTE[0];
      const h1 = resolvedHeat[Math.floor(resolvedHeat.length / 2)] ?? DEFAULT_HEATMAP_PALETTE[1];
      const h2 = resolvedHeat[resolvedHeat.length - 1] ?? DEFAULT_HEATMAP_PALETTE[2];
      staticSummaryHtml = `
        <div class="honua-legend-heat">
          <div class="honua-heat-ramp" style="background:linear-gradient(90deg, ${escapeHtml(h0)}, ${escapeHtml(h1)}, ${escapeHtml(h2)})"></div>
          <div class="honua-heat-labels"><span>Low</span><span>${scopeFeatures.length} pts</span><span>High</span></div>
        </div>
      `;
    } else if (viz?.kind === "cluster") {
      subtitle = "Spatial Clusters";
      const resolved = viz.palette
        ? resolveUiPalette(viz.palette, "blues")
        : [viz.color ?? "#0072b2", "#125c96", "#083661"];
      const c0 = resolved[0] ?? "#0072b2";
      const c1 = resolved[Math.floor(resolved.length / 2)] ?? "#125c96";
      const c2 = resolved[resolved.length - 1] ?? "#083661";
      staticSummaryHtml = `
        <div class="honua-legend-prop">
          <span class="honua-legend-prop-stop"><span class="honua-prop-dot" style="width:12px;height:12px;background:${escapeHtml(c0)}"></span><span>&lt; 25</span></span>
          <span class="honua-legend-prop-stop"><span class="honua-prop-dot" style="width:16px;height:16px;background:${escapeHtml(c1)}"></span><span>25 – 99</span></span>
          <span class="honua-legend-prop-stop"><span class="honua-prop-dot" style="width:20px;height:20px;background:${escapeHtml(c2)}"></span><span>100+</span></span>
          <span class="honua-panel-meta">${scopeFeatures.length} pts</span>
        </div>
      `;
    } else {
      const field =
        (viz?.kind === "categorical" ? viz.field : null) ?? this.getAttribute("field") ?? snapshot.colorField;
      if (field) {
        subtitle = `${formatLabel(field)}${unit ? ` (${unit})` : ""}`;
        const grouped = groupCategoriesWithOverflow(snapshot.allFeatures, scopeFeatures, field, {
          explicitCategories: viz?.kind === "categorical" ? viz.categories : undefined,
          fallbackColors: snapshot.categoryColors,
          palette: viz?.kind === "categorical" ? viz.palette : undefined,
          maxCategories: viz?.kind === "categorical" ? viz.maxCategories : undefined,
          otherLabel: viz?.kind === "categorical" ? viz.otherLabel : undefined,
          otherColor: viz?.kind === "categorical" ? viz.otherColor : undefined,
        });
        const nullColor = resolveNullColor(viz?.kind === "categorical" ? viz.nullColor : undefined, basemapDark);
        const activeVal =
          activeClause?.expr.op === "eq" && activeClause.expr.field === field && activeClause.expr.value !== null
            ? String(activeClause.expr.value)
            : null;

        for (const entry of grouped.primaryEntries) {
          interactiveItems.push({
            key: `cat:${entry.category}`,
            label: entry.category,
            color: entry.color,
            count: entry.count,
            active: activeVal === entry.category,
            expr: filter.eq(field, entry.category),
            filterLabel: `${formatLabel(field)}: ${entry.category}`,
          });
        }

        if (grouped.otherCategories.length > 0) {
          const otherFilterLabel = `${formatLabel(field)}: ${grouped.otherLabel}`;
          interactiveItems.push({
            key: "cat:__other__",
            label: `${grouped.otherLabel} (+${grouped.otherCategories.length})`,
            color: grouped.otherColor,
            count: grouped.otherCount,
            active: activeClause?.label === otherFilterLabel,
            expr: filter.in(field, grouped.otherCategories),
            filterLabel: otherFilterLabel,
            kind: "other",
            title: grouped.otherCategories.join(", "),
          });
        }

        if (grouped.nullCount > 0) {
          const noDataLabel = `${formatLabel(field)}: No data`;
          interactiveItems.push({
            key: "nodata",
            label: "No data",
            color: nullColor,
            count: grouped.nullCount,
            active: activeClause?.label === noDataLabel,
            expr: filter.isNull(field),
            filterLabel: noDataLabel,
            kind: "nodata",
          });
        }
      }
    }

    const overlayEntries = snapshot.layers
      .filter((l) => l.kind === "zone" || (l.kind === "overlay" && l.color))
      .map((l) => ({ label: l.label, color: l.color ?? "#f2555a", count: l.features?.length ?? 0 }));

    const hasActive = interactiveItems.some((item) => item.active);

    const interactiveHtml =
      interactiveItems.length > 0
        ? `<div class="honua-legend-grid">${interactiveItems
            .map((item) => {
              const dimmed = hasActive && !item.active ? " is-dimmed" : "";
              const kindAttr =
                item.kind === "nodata"
                  ? ' data-legend-nodata="true"'
                  : item.kind === "other"
                    ? ' data-legend-other="true"'
                    : "";
              const swatchCls = item.kind === "nodata" ? "honua-swatch honua-swatch-nodata" : "honua-swatch";
              const titleAttr = item.title ? ` title="${escapeHtml(item.title)}"` : "";
              if (interactive) {
                return `
                  <button
                    type="button"
                    class="honua-legend-btn${dimmed}"
                    data-legend-key="${escapeHtml(item.key)}"${kindAttr}${titleAttr}
                    aria-pressed="${item.active ? "true" : "false"}"
                  >
                    <span class="${swatchCls}" style="background:${escapeHtml(item.color)}"></span>
                    <span class="honua-legend-label">${escapeHtml(item.label)}</span>
                    <span class="honua-legend-count">${item.count}</span>
                  </button>
                `;
              }
              return `
                <span class="honua-legend-entry"${kindAttr}${titleAttr}>
                  <span class="${swatchCls}" style="background:${escapeHtml(item.color)}"></span>
                  <span>${escapeHtml(item.label)}</span>
                  <span class="honua-legend-count">${item.count}</span>
                </span>
              `;
            })
            .join("")}</div>`
        : "";

    const overlayHtml =
      overlayEntries.length > 0
        ? `<div class="honua-legend-grid" style="${interactiveHtml || staticSummaryHtml ? "margin-top:8px;padding-top:8px;border-top:1px solid var(--honua-border)" : ""}">${overlayEntries
            .map(
              (item) => `
                <span class="honua-legend-entry">
                  <span class="honua-swatch" style="background:${escapeHtml(item.color)}"></span>
                  <span>${escapeHtml(item.label)}</span>
                  ${item.count > 0 ? `<span class="honua-legend-count">${item.count}</span>` : ""}
                </span>
              `,
            )
            .join("")}</div>`
        : "";

    const body =
      interactiveHtml || staticSummaryHtml || overlayHtml
        ? `${staticSummaryHtml}${interactiveHtml}${overlayHtml}`
        : `<div class="honua-empty">No legend items.</div>`;

    const extentActive = followExtent && snapshot.extent !== null;
    const totalCount = snapshot.allFeatures.length;
    const scopePillHtml = extentActive
      ? `<span class="honua-scope-pill" data-scope-badge="in-view">${visibleFeatures.length !== totalCount ? `${visibleFeatures.length} of ${totalCount} in view` : "In view"}</span>`
      : "";

    this.innerHTML = `
      <section class="honua-panel">
        <div class="honua-panel-header honua-legend-header">
          <h3 class="honua-panel-title">${escapeHtml(title)}${subtitle ? `<span class="honua-panel-meta" style="font-weight:400">· ${escapeHtml(subtitle)}</span>` : ""}</h3>
          <div class="honua-panel-actions">
            ${scopePillHtml}
            ${
              hasActive && interactive
                ? `<button type="button" class="honua-btn honua-btn-ghost" data-legend-reset style="height:22px;padding:0 6px;font-size:11px">Clear</button>`
                : ""
            }
          </div>
        </div>
        <div class="honua-legend-items">${body}</div>
      </section>
    `;

    if (interactive) {
      this.querySelector("[data-legend-reset]")?.addEventListener("click", () => {
        this.explorationContext?.setFilter(legendOwnerId, null, { actorId: this.actorId });
      });

      const byKey = new Map(interactiveItems.map((i) => [i.key, i]));
      this.querySelectorAll<HTMLButtonElement>("button[data-legend-key]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const item = byKey.get(btn.dataset.legendKey ?? "");
          if (!item || !this.explorationContext) return;
          if (item.active) {
            this.explorationContext.setFilter(legendOwnerId, null, { actorId: this.actorId });
          } else {
            this.explorationContext.setFilter(legendOwnerId, item.expr, {
              actorId: this.actorId,
              label: item.filterLabel,
            });
          }
        });
      });
    }
  }
}

/**
 * `<honua-search>` — Fast non-destructive live search input synced with `ExplorationContext.setSearch`.
 */
export class HonuaSearchElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "source",
    "fields",
    "placeholder",
    ...HONUA_COUPLING_ATTRIBUTES,
    "for",
    "exploration",
    "map",
  ] as const;
  private inputEl: HTMLInputElement | null = null;
  private metaEl: HTMLSpanElement | null = null;

  constructor() {
    super("search");
  }

  protected override subscribeSelfEcho(): boolean {
    return true;
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const enabled = (snapshot.capabilities.query || snapshot.capabilities.filter) && this.canPublish("filters");
    const placeholder = this.getAttribute("placeholder") ?? "Search parcels, zones, IDs…";

    if (!this.inputEl) {
      this.innerHTML = `
        <div class="honua-search-box">
          <span class="honua-search-icon">${ICONS.search}</span>
          <input type="search" class="honua-input" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(placeholder)}"/>
          <span class="honua-search-meta"></span>
        </div>
      `;
      this.inputEl = this.querySelector("input");
      this.metaEl = this.querySelector(".honua-search-meta");
      this.inputEl?.addEventListener("input", () => {
        const val = this.inputEl?.value ?? "";
        this.explorationContext?.setSearch(val, { actorId: this.actorId });
      });
    }

    if (this.inputEl) {
      this.inputEl.disabled = !enabled;
      if (this.inputEl.value !== snapshot.searchText) {
        this.inputEl.value = snapshot.searchText;
      }
    }
    if (this.metaEl) {
      this.metaEl.textContent = `${snapshot.features.length}/${snapshot.allFeatures.length}`;
    }
  }
}

/**
 * `<honua-export>` — Exports filtered (and optionally viewport-scoped via `follow-extent`)
 * features as CSV or GeoJSON, adapting cleanly to source capabilities.
 */
export class HonuaExportElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "source",
    "format",
    "fields",
    "label",
    "filename",
    "follow-extent",
    ...HONUA_COUPLING_ATTRIBUTES,
    "for",
    "exploration",
    "map",
  ] as const;

  constructor() {
    super("export");
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const fmt = (this.getAttribute("format") ?? "csv").toLowerCase();
    const label = this.getAttribute("label") ?? `Export ${fmt.toUpperCase()}`;
    const followExtent = this.followsSlice("extent");
    const ignoreFilters = !this.followsSlice("filters");
    const active = this.explorationContext?.getVisibleFeatures({ followExtent, ignoreFilters }) ?? snapshot.features;
    const count = active.length;
    const disabled = !snapshot.capabilities.query || count === 0;

    this.innerHTML = `
      <button type="button" class="honua-btn" data-export-btn ${disabled ? "disabled" : ""}>
        ${ICONS.download}
        <span>${escapeHtml(label)}</span>
        <span class="honua-panel-meta">(${count})</span>
      </button>
    `;

    this.querySelector("[data-export-btn]")?.addEventListener("click", () => {
      if (!this.explorationContext || disabled) return;
      const fields = parseCsvList(this.getAttribute("fields"));
      const payload =
        fmt === "geojson"
          ? this.explorationContext.exportGeoJson({ followExtent, ignoreFilters })
          : this.explorationContext.exportCsv(fields.length > 0 ? fields : undefined, { followExtent, ignoreFilters });
      const mime = fmt === "geojson" ? "application/geo+json" : "text/csv;charset=utf-8";
      const ext = fmt === "geojson" ? "geojson" : "csv";
      const filename = this.getAttribute("filename") ?? `${snapshot.sourceId ?? "honua-export"}.${ext}`;

      this.dispatchEvent(
        new CustomEvent("honua:export", {
          bubbles: true,
          composed: true,
          detail: { format: fmt, filename, count, content: payload },
        }),
      );

      const isJsdom = typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);
      if (
        !isJsdom &&
        typeof Blob !== "undefined" &&
        typeof URL !== "undefined" &&
        typeof URL.createObjectURL === "function"
      ) {
        try {
          const blob = new Blob([payload], { type: mime });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch {
          // ignore download error in non-browser DOMs
        }
      }
    });
  }
}

/**
 * `<honua-alert-banner>` — High-visibility operational alert banner for live geofence & stream notifications.
 */
export class HonuaAlertBannerElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "source",
    "max-items",
    "show-nominal",
    "nominal-label",
    "allow-acknowledge",
    ...HONUA_COUPLING_ATTRIBUTES,
    "for",
    "exploration",
    "map",
  ] as const;

  constructor() {
    super("alert-banner");
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const maxItemsAttr = Number(this.getAttribute("max-items"));
    const maxItems = Number.isFinite(maxItemsAttr) && maxItemsAttr > 0 ? Math.floor(maxItemsAttr) : 3;
    const allowAck = this.hasAttribute("allow-acknowledge");
    const alerts = snapshot.alerts.slice(0, maxItems);

    if (alerts.length === 0) {
      if (this.hasAttribute("show-nominal")) {
        const nominal = this.getAttribute("nominal-label") ?? "All monitored geofences clear · Live stream active";
        this.innerHTML = `
          <div class="honua-alert-nominal" role="status">
            <span class="honua-alert-main"><span class="honua-pulse-dot"></span><span>${escapeHtml(nominal)}</span></span>
            <span class="honua-panel-meta">${snapshot.features.length} tracked</span>
          </div>
        `;
      } else {
        this.innerHTML = "";
      }
      return;
    }

    const itemsHtml = alerts
      .map((alert) => {
        const timeText = alert.timestamp.slice(11, 19);
        const ackClass = alert.acknowledged ? " honua-alert-acknowledged" : "";
        return `
          <div class="honua-alert honua-alert-${escapeHtml(alert.severity)}${ackClass}" role="alert">
            <div class="honua-alert-main">
              ${ICONS.alert}
              <div class="honua-alert-copy">
                <span class="honua-alert-title">${escapeHtml(alert.title)}</span>
                ${alert.detail ? `<span class="honua-alert-detail">${escapeHtml(alert.detail)}</span>` : ""}
                <span class="honua-alert-time">${escapeHtml(timeText)} UTC${alert.acknowledged ? " · Ack" : ""}</span>
              </div>
            </div>
            <div class="honua-alert-actions">
              ${
                allowAck && !alert.acknowledged
                  ? `<button type="button" class="honua-btn honua-btn-ghost" data-ack-alert="${escapeHtml(alert.id)}" aria-label="Acknowledge alert" style="height:24px;padding:0 8px;font-size:11px;color:inherit">Ack</button>`
                  : ""
              }
              ${
                alert.dismissible
                  ? `<button type="button" class="honua-btn honua-btn-ghost" data-dismiss-alert="${escapeHtml(alert.id)}" aria-label="Dismiss alert" style="width:26px;height:26px;padding:0;color:inherit">${ICONS.close}</button>`
                  : ""
              }
            </div>
          </div>
        `;
      })
      .join("");

    this.innerHTML = `<div class="honua-alert-stack">${itemsHtml}</div>`;

    this.querySelectorAll<HTMLButtonElement>("[data-ack-alert]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.ackAlert;
        if (id) this.explorationContext?.acknowledgeAlert(id, { actorId: this.actorId });
      });
    });

    this.querySelectorAll<HTMLButtonElement>("[data-dismiss-alert]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.dismissAlert;
        if (id) this.explorationContext?.dismissAlert(id, { actorId: this.actorId });
      });
    });
  }
}
