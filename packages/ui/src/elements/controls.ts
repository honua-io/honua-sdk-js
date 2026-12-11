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
import { ICONS, formatLabel, formatMetricValue, parseCsvList, renderScopePill } from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

/**
 * `<honua-filter-builder>` — Composable multi-clause filter bar using keyed `ownerId`s (AND-composed).
 * Automatically adapts/disables when `capabilities.filter === false`.
 */
export class HonuaFilterBuilderElement extends HonuaBaseElement {
  static readonly observedAttributes = ["fields", "label", ...HONUA_COUPLING_ATTRIBUTES] as const;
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
        ? `<div class="honua-chip-list">${activeClauses
            .map(
              (clause) =>
                `<span class="honua-chip"><span>${escapeHtml(clause.label ?? clause.ownerId)}</span>${
                  clause.pinned
                    ? ""
                    : `<button type="button" data-remove-owner="${escapeHtml(clause.ownerId)}" aria-label="Remove filter">${ICONS.close}</button>`
                }</span>`,
            )
            .join("")}
            ${
              hasRemovable
                ? `<button type="button" class="honua-btn honua-btn-ghost" data-clear-all style="height:22px;padding:0 7px;font-size:11px">Reset all</button>`
                : ""
            }</div>`
        : "";

    this.innerHTML = `<div class="honua-filter-wrap"><div class="honua-filter-bar"><select class="honua-select" data-fb-field aria-label="Filter field" ${canFilter ? "" : "disabled"}>${fieldOptions || `<option value="">No fields</option>`}</select><select class="honua-select" data-fb-op aria-label="Filter operator" ${canFilter ? "" : "disabled"}><option value="eq">=</option><option value="neq">≠</option><option value="gte">≥</option><option value="lte">≤</option><option value="like">contains</option></select><input class="honua-input" type="text" data-fb-value placeholder="${canFilter ? "Value…" : "Filtering unsupported"}" style="width:120px" ${canFilter ? "" : "disabled"}/><button type="button" class="honua-btn" data-fb-apply ${canFilter ? "" : "disabled"}>${ICONS.filter}<span>Apply</span></button></div>${chipsHtml}</div>`;

    const apply = () => {
      if (!canFilter || !this.explorationContext) return;
      const field = this.querySelector<HTMLSelectElement>("[data-fb-field]")?.value;
      const op = this.querySelector<HTMLSelectElement>("[data-fb-op]")?.value ?? "eq";
      const raw = this.querySelector<HTMLInputElement>("[data-fb-value]")?.value.trim() ?? "";
      if (!field || !raw) return;
      const isNum = snapshot.fields.find((f) => f.name === field)?.type === "number";
      const v: string | number = isNum && Number.isFinite(Number(raw)) ? Number(raw) : raw;
      const expr: FilterExpr =
        op === "neq"
          ? filter.neq(field, v)
          : op === "gte"
            ? filter.gte(field, v)
            : op === "lte"
              ? filter.lte(field, v)
              : op === "like"
                ? filter.like(field, `%${raw}%`)
                : filter.eq(field, v);
      this.clauseCounter += 1;
      this.explorationContext.setFilter(`${this.actorId}:${field}:${this.clauseCounter}`, expr, {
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
  static readonly observedAttributes = ["label", ...HONUA_COUPLING_ATTRIBUTES] as const;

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
              (layer) =>
                `<div class="honua-layer-row"><label class="honua-layer-label"><input type="checkbox" data-layer-id="${escapeHtml(layer.id)}" ${layer.visible ? "checked" : ""}/><span class="honua-swatch" style="background:${escapeHtml(layer.color ?? "#0b7285")}"></span><span>${escapeHtml(layer.label)}</span></label><span class="honua-panel-meta">${layer.kind === "primary" ? snapshot.features.length : (layer.features?.length ?? "")}</span></div>`,
            )
            .join("");

    this.innerHTML = `<section class="honua-panel"><div class="honua-panel-header"><h3 class="honua-panel-title">${ICONS.layers}<span>${escapeHtml(label)}</span></h3><span class="honua-panel-meta">${snapshot.layers.filter((l) => l.visible).length}/${snapshot.layers.length}</span></div><div class="honua-layer-items">${rows}</div></section>`;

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
    "title",
    "field",
    "unit",
    "interactive",
    "follow-extent",
    ...HONUA_COUPLING_ATTRIBUTES,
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
    const fmtFieldSubtitle = (f: string): string => {
      const lbl = formatLabel(f);
      if (!unit) return lbl;
      return (unit === "%" && lbl.includes("%")) || lbl.toLowerCase().endsWith(unit.toLowerCase())
        ? lbl
        : `${lbl} (${unit})`;
    };
    const rampHtml = (stops: readonly string[], lo: string, mid: string, hi: string) =>
      `<div class="honua-legend-heat"><div class="honua-heat-ramp" style="background:linear-gradient(90deg,${stops.map((c) => escapeHtml(c)).join(",")})"></div><div class="honua-heat-labels"><span>${escapeHtml(lo)}</span><span>${escapeHtml(mid)}</span><span>${escapeHtml(hi)}</span></div></div>`;
    const propStopsHtml = (dots: readonly { d: number; c: string; lbl: string }[], tail: string) =>
      `<div class="honua-legend-prop">${dots.map((x) => `<span class="honua-legend-prop-stop"><span class="honua-prop-dot" style="width:${x.d}px;height:${x.d}px;background:${escapeHtml(x.c)}"></span><span>${escapeHtml(x.lbl)}</span></span>`).join("")}${tail}</div>`;

    if (viz?.kind === "choropleth") {
      const field = viz.field;
      const methodLabel =
        viz.classification && viz.classification !== "manual" ? ` · ${formatLabel(viz.classification)}` : "";
      subtitle = `${fmtFieldSubtitle(field)}${methodLabel}`;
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
        for (let i = 0; i < breaks.length; i += 1) if (num >= breaks[i]) bin = i + 1;
        binCounts[Math.min(bin, binCount - 1)] += 1;
      }

      const fl = formatLabel(field);
      for (let i = 0; i < binCount; i += 1) {
        const minB = i === 0 ? null : breaks[i - 1];
        const maxB = i < breaks.length ? breaks[i] : null;
        const labelText =
          minB === null && maxB !== null
            ? `< ${fmtBreak(maxB)}`
            : minB !== null && maxB !== null
              ? `${formatMetricValue(minB, { format: "compact" })} – ${fmtBreak(maxB)}`
              : `≥ ${fmtBreak(minB ?? 0)}`;
        const expr =
          minB === null && maxB !== null
            ? filter.lt(field, maxB)
            : minB !== null && maxB !== null
              ? filter.and(filter.gte(field, minB), filter.lt(field, maxB))
              : filter.gte(field, minB ?? 0);
        const filterLabel = `${fl}: ${labelText}`;
        interactiveItems.push({
          key: `bin:${i}`,
          label: labelText,
          color: sampledPalette[Math.min(i, sampledPalette.length - 1)],
          count: binCounts[i],
          active: activeClause?.label === filterLabel,
          expr,
          filterLabel,
        });
      }

      if (nullCount > 0) {
        const filterLabel = `${fl}: No data`;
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
      subtitle = `${fmtFieldSubtitle(field)} · Area-scaled`;
      const [autoMin, autoMax] = computeNumericMinMax(snapshot.allFeatures, field, viz.normalizeBy);
      const minV = viz.minValue ?? autoMin;
      const maxV = viz.maxValue ?? autoMax;
      const midV = (minV + maxV) / 2;
      const color = viz.color ?? "#0072b2";
      const nullColor = resolveNullColor(viz.nullColor, basemapDark);
      const nullCount = scopeFeatures.filter((f) => extractNumericValue(f, field, viz.normalizeBy) === null).length;
      const noDataBadge =
        nullCount > 0
          ? `<span class="honua-legend-entry" data-legend-nodata="true"><span class="honua-swatch honua-swatch-nodata" style="background:${escapeHtml(nullColor)}"></span><span>No data</span><span class="honua-legend-count">${nullCount}</span></span>`
          : "";
      staticSummaryHtml = propStopsHtml(
        [minV, midV, maxV].map((v) => ({
          d: Number((resolveProportionalRadius(v, minV, maxV, 4, 11) * 2).toFixed(1)),
          c: color,
          lbl: fmtBreak(v),
        })),
        `${noDataBadge}<span class="honua-panel-meta">${scopeFeatures.length} features</span>`,
      );
    } else if (viz?.kind === "heatmap") {
      const wf = viz.weightField ?? viz.field;
      subtitle = wf ? `${fmtFieldSubtitle(wf)} · Heatmap` : "Density · Heatmap";
      const rh = viz.palette ? resolveUiPalette(viz.palette, "viridis") : DEFAULT_HEATMAP_PALETTE;
      staticSummaryHtml = rampHtml(
        [
          rh[0] ?? DEFAULT_HEATMAP_PALETTE[0],
          rh[Math.floor(rh.length / 2)] ?? DEFAULT_HEATMAP_PALETTE[1],
          rh[rh.length - 1] ?? DEFAULT_HEATMAP_PALETTE[2],
        ],
        "Low",
        `${scopeFeatures.length} pts`,
        "High",
      );
    } else if (viz?.kind === "extrusion") {
      subtitle = `${fmtFieldSubtitle(viz.heightField)} · 3D Extrusion`;
      const palette = resolveUiPalette(viz.palette, "blues");
      const [minH, maxH] = computeNumericMinMax(snapshot.allFeatures, viz.colorField ?? viz.heightField);
      staticSummaryHtml = rampHtml(palette, fmtBreak(minH), `${scopeFeatures.length} shapes`, fmtBreak(maxH));
    } else if (viz?.kind === "cluster") {
      subtitle = "Spatial Clusters";
      const r = viz.palette ? resolveUiPalette(viz.palette, "blues") : [viz.color ?? "#0072b2", "#125c96", "#083661"];
      staticSummaryHtml = propStopsHtml(
        [
          { d: 12, c: r[0] ?? "#0072b2", lbl: "< 25" },
          { d: 16, c: r[Math.floor(r.length / 2)] ?? "#125c96", lbl: "25 – 99" },
          { d: 20, c: r[r.length - 1] ?? "#083661", lbl: "100+" },
        ],
        `<span class="honua-panel-meta">${scopeFeatures.length} pts</span>`,
      );
    } else {
      const field =
        (viz?.kind === "categorical" ? viz.field : null) ?? this.getAttribute("field") ?? snapshot.colorField;
      if (field) {
        subtitle = fmtFieldSubtitle(field);
        const catViz = viz?.kind === "categorical" ? viz : undefined;
        const grouped = groupCategoriesWithOverflow(snapshot.allFeatures, scopeFeatures, field, {
          explicitCategories: catViz?.categories,
          fallbackColors: snapshot.categoryColors,
          palette: catViz?.palette,
          maxCategories: catViz?.maxCategories,
          otherLabel: catViz?.otherLabel,
          otherColor: catViz?.otherColor,
        });
        const nullColor = resolveNullColor(catViz?.nullColor, basemapDark);
        const activeVal =
          activeClause?.expr.op === "eq" && activeClause.expr.field === field && activeClause.expr.value !== null
            ? String(activeClause.expr.value)
            : null;
        const fl = formatLabel(field);

        for (const entry of grouped.primaryEntries) {
          interactiveItems.push({
            key: `cat:${entry.category}`,
            label: entry.category,
            color: entry.color,
            count: entry.count,
            active: activeVal === entry.category,
            expr: filter.eq(field, entry.category),
            filterLabel: `${fl}: ${entry.category}`,
          });
        }
        if (grouped.otherCategories.length > 0) {
          const flOther = `${fl}: ${grouped.otherLabel}`;
          interactiveItems.push({
            key: "cat:__other__",
            label: `${grouped.otherLabel} (+${grouped.otherCategories.length})`,
            color: grouped.otherColor,
            count: grouped.otherCount,
            active: activeClause?.label === flOther,
            expr: filter.in(field, grouped.otherCategories),
            filterLabel: flOther,
            kind: "other",
            title: grouped.otherCategories.join(", "),
          });
        }
        if (grouped.nullCount > 0) {
          const flNull = `${fl}: No data`;
          interactiveItems.push({
            key: "nodata",
            label: "No data",
            color: nullColor,
            count: grouped.nullCount,
            active: activeClause?.label === flNull,
            expr: filter.isNull(field),
            filterLabel: flNull,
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
                return `<button type="button" class="honua-legend-btn${dimmed}" data-legend-key="${escapeHtml(item.key)}"${kindAttr}${titleAttr} aria-pressed="${item.active ? "true" : "false"}" ><span class="${swatchCls}" style="background:${escapeHtml(item.color)}"></span><span class="honua-legend-label">${escapeHtml(item.label)}</span><span class="honua-legend-count">${item.count}</span></button>`;
              }
              return `<span class="honua-legend-entry"${kindAttr}${titleAttr}><span class="${swatchCls}" style="background:${escapeHtml(item.color)}"></span><span>${escapeHtml(item.label)}</span><span class="honua-legend-count">${item.count}</span></span>`;
            })
            .join("")}</div>`
        : "";

    const overlayHtml =
      overlayEntries.length > 0
        ? `<div class="honua-legend-grid" style="${interactiveHtml || staticSummaryHtml ? "margin-top:8px;padding-top:8px;border-top:1px solid var(--honua-border)" : ""}">${overlayEntries
            .map(
              (item) =>
                `<span class="honua-legend-entry"><span class="honua-swatch" style="background:${escapeHtml(item.color)}"></span><span>${escapeHtml(item.label)}</span>${item.count > 0 ? `<span class="honua-legend-count">${item.count}</span>` : ""}</span>`,
            )
            .join("")}</div>`
        : "";

    const body =
      interactiveHtml || staticSummaryHtml || overlayHtml
        ? `${staticSummaryHtml}${interactiveHtml}${overlayHtml}`
        : `<div class="honua-empty">No legend items.</div>`;

    const scopePillHtml = renderScopePill(
      followExtent && snapshot.extent !== null,
      visibleFeatures.length,
      snapshot.allFeatures.length,
    );

    this.innerHTML = `<section class="honua-panel"><div class="honua-panel-header honua-legend-header"><h3 class="honua-panel-title">${escapeHtml(title)}${subtitle ? `<span class="honua-panel-meta" style="font-weight:400">· ${escapeHtml(subtitle)}</span>` : ""}</h3><div class="honua-panel-actions">${scopePillHtml}
            ${
              hasActive && interactive
                ? `<button type="button" class="honua-btn honua-btn-ghost" data-legend-reset style="height:22px;padding:0 6px;font-size:11px">Clear</button>`
                : ""
            }</div></div><div class="honua-legend-items">${body}</div></section>`;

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
  static readonly observedAttributes = ["fields", "placeholder", ...HONUA_COUPLING_ATTRIBUTES] as const;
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
      this.innerHTML = `<div class="honua-search-box"><span class="honua-search-icon">${ICONS.search}</span><input type="search" class="honua-input" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(placeholder)}"/><span class="honua-search-meta"></span></div>`;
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
    "format",
    "fields",
    "label",
    "filename",
    "follow-extent",
    ...HONUA_COUPLING_ATTRIBUTES,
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

    this.innerHTML = `<button type="button" class="honua-btn" data-export-btn ${disabled ? "disabled" : ""}>${ICONS.download}<span>${escapeHtml(label)}</span><span class="honua-panel-meta">(${count})</span></button>`;

    this.querySelector("[data-export-btn]")?.addEventListener("click", () => {
      if (!this.explorationContext || disabled) return;
      const fields = parseCsvList(this.getAttribute("fields"));
      const isGeo = fmt === "geojson";
      const payload = isGeo
        ? this.explorationContext.exportGeoJson({ followExtent, ignoreFilters })
        : this.explorationContext.exportCsv(fields.length > 0 ? fields : undefined, { followExtent, ignoreFilters });
      const filename =
        this.getAttribute("filename") ?? `${snapshot.sourceId ?? "honua-export"}.${isGeo ? "geojson" : "csv"}`;
      this.dispatchEvent(
        new CustomEvent("honua:export", {
          bubbles: true,
          composed: true,
          detail: { format: fmt, filename, count, content: payload },
        }),
      );
      if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) return;
      if (typeof Blob !== "undefined" && typeof URL?.createObjectURL === "function") {
        try {
          const url = URL.createObjectURL(
            new Blob([payload], { type: isGeo ? "application/geo+json" : "text/csv;charset=utf-8" }),
          );
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch {}
      }
    });
  }
}

/**
 * `<honua-alert-banner>` — High-visibility operational alert banner for live geofence & stream notifications.
 */
export class HonuaAlertBannerElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "max-items",
    "show-nominal",
    "nominal-label",
    "allow-acknowledge",
    ...HONUA_COUPLING_ATTRIBUTES,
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
        this.innerHTML = `<div class="honua-alert-nominal" role="status"><span class="honua-alert-main"><span class="honua-pulse-dot"></span><span>${escapeHtml(nominal)}</span></span><span class="honua-panel-meta">${snapshot.features.length} tracked</span></div>`;
      } else {
        this.innerHTML = "";
      }
      return;
    }

    const itemsHtml = alerts
      .map((alert) => {
        const timeText = alert.timestamp.slice(11, 19);
        const ackClass = alert.acknowledged ? " honua-alert-acknowledged" : "";
        return `<div class="honua-alert honua-alert-${escapeHtml(alert.severity)}${ackClass}" role="alert"><div class="honua-alert-main">${ICONS.alert}<div class="honua-alert-copy"><span class="honua-alert-title">${escapeHtml(alert.title)}</span>${alert.detail ? `<span class="honua-alert-detail">${escapeHtml(alert.detail)}</span>` : ""}<span class="honua-alert-time">${escapeHtml(timeText)} UTC${alert.acknowledged ? " · Ack" : ""}</span></div></div><div class="honua-alert-actions">${
          allowAck && !alert.acknowledged
            ? `<button type="button" class="honua-btn honua-btn-ghost" data-ack-alert="${escapeHtml(alert.id)}" aria-label="Acknowledge alert" style="height:24px;padding:0 8px;font-size:11px;color:inherit">Ack</button>`
            : ""
        }
              ${
                alert.dismissible
                  ? `<button type="button" class="honua-btn honua-btn-ghost" data-dismiss-alert="${escapeHtml(alert.id)}" aria-label="Dismiss alert" style="width:26px;height:26px;padding:0;color:inherit">${ICONS.close}</button>`
                  : ""
              }</div></div>`;
      })
      .join("");

    this.innerHTML = `<div class="honua-alert-stack">${itemsHtml}</div>`;

    this.firstElementChild?.addEventListener("click", (ev) => {
      const el = (ev.target as Element | null)?.closest<HTMLButtonElement>("[data-ack-alert],[data-dismiss-alert]");
      if (!el) return;
      if (el.dataset.ackAlert)
        this.explorationContext?.acknowledgeAlert(el.dataset.ackAlert, { actorId: this.actorId });
      else if (el.dataset.dismissAlert)
        this.explorationContext?.dismissAlert(el.dataset.dismissAlert, { actorId: this.actorId });
    });
  }
}
