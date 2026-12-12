import { escapeHtml, filter } from "@honua/sdk";
import type { FilterExpr } from "@honua/sdk";
import {
  DEFAULT_HEATMAP_PALETTE,
  computeNumericMinMax,
  extractNumericValue,
  groupCategoriesWithOverflow,
  isExtrusionCategorical,
  isTruthyAttr,
  resolveBasemapPalette,
  resolveBasemapStyleSpec,
  resolveChoroplethBreaks,
  resolveNullColor,
  resolveProportionalRadius,
  resolveThreeStops,
  resolveUiPalette,
  sampleUiPalette,
} from "../carto.js";
import { ICONS, btnHtml, formatLabel, formatMetricValue, panelHtml, parseCsvList, renderScopePill } from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { BaseHTMLElement, HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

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
    const explicitFields = parseCsvList(this.ga("fields"));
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
                `<span class="honua-chip"><span>${escapeHtml(clause.label ?? clause.ownerId)}</span>${clause.pinned ? "" : `<button type="button" data-remove-owner="${escapeHtml(clause.ownerId)}" aria-label="Remove filter">${ICONS.close}</button>`}</span>`,
            )
            .join(
              "",
            )}${hasRemovable ? btnHtml("honua-btn-ghost honua-btn-sm", "data-clear-all", "Reset all") : ""}</div>`
        : "";

    const dis = canFilter ? "" : "disabled";
    this.innerHTML = `<div class="honua-filter-wrap"><div class="honua-filter-bar"><select class="honua-select" data-fb-field aria-label="Filter field" ${dis}>${fieldOptions || `<option value="">No fields</option>`}</select><select class="honua-select" data-fb-op aria-label="Filter operator" ${dis}><option value="eq">=</option><option value="neq">≠</option><option value="gte">≥</option><option value="lte">≤</option><option value="like">contains</option></select><input class="honua-input" type="text" data-fb-value placeholder="${canFilter ? "Value…" : "Filtering unsupported"}" style="width:120px" ${dis}/>${btnHtml("", `data-fb-apply ${dis}`, `${ICONS.filter}<span>Apply</span>`)}</div>${chipsHtml}</div>`;

    const apply = () => {
      if (!canFilter || !this.cx) return;
      const field = this.querySelector<HTMLSelectElement>("[data-fb-field]")?.value;
      const op = this.querySelector<HTMLSelectElement>("[data-fb-op]")?.value ?? "eq";
      const raw = this.querySelector<HTMLInputElement>("[data-fb-value]")?.value.trim() ?? "";
      if (!field || !raw) return;
      const isNum = snapshot.fields.find((f) => f.name === field)?.type === "number";
      const v: string | number = isNum && Number.isFinite(Number(raw)) ? Number(raw) : raw;
      const expr: FilterExpr =
        op === "like" ? filter.like(field, `%${raw}%`) : filter[op as "eq" | "neq" | "gte" | "lte"](field, v as never);
      this.clauseCounter += 1;
      this.cx.setFilter(`${this.actorId}:${field}:${this.clauseCounter}`, expr, {
        ...this.ao,
        label: `${formatLabel(field)} ${op === "eq" ? "=" : op} ${raw}`,
      });
    };

    this.on("[data-fb-apply]", apply);
    this.on<HTMLInputElement>(
      "[data-fb-value]",
      (_el, ev) => {
        if ((ev as KeyboardEvent).key === "Enter") apply();
      },
      "keydown",
    );
    this.on<HTMLButtonElement>("[data-remove-owner]", (btn) => {
      if (btn.dataset.removeOwner) this.cx?.setFilter(btn.dataset.removeOwner, null, this.ao);
    });
    this.on("[data-clear-all]", () => this.cx?.clearFilters({ keepBase: true, keepPinned: true, ...this.ao }));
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
    const label = this.ga("label") ?? "Layers";
    const rows =
      snapshot.layers.length === 0
        ? `<div class="honua-empty">No layers registered.</div>`
        : snapshot.layers
            .map(
              (layer) =>
                `<div class="honua-layer-row"><label class="honua-layer-label"><input type="checkbox" data-layer-id="${escapeHtml(layer.id)}" ${layer.visible ? "checked" : ""}/><span class="honua-swatch" style="background:${escapeHtml(layer.color ?? "#0b7285")}"></span><span>${escapeHtml(layer.label)}</span></label><span class="honua-panel-meta">${layer.kind === "primary" ? snapshot.features.length : (layer.features?.length ?? "")}</span></div>`,
            )
            .join("");

    this.innerHTML = panelHtml(
      `${ICONS.layers}<span>${escapeHtml(label)}</span>`,
      rows,
      `<span class="honua-panel-meta">${snapshot.layers.filter((l) => l.visible).length}/${snapshot.layers.length}</span>`,
      "honua-layer-items",
    );

    this.on<HTMLInputElement>(
      "input[data-layer-id]",
      (input) => {
        if (input.dataset.layerId) this.cx?.toggleLayer(input.dataset.layerId, input.checked, this.ao);
      },
      "change",
    );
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
    const title = this.ga("title") ?? "Legend";
    const interactive = isTruthyAttr(this, "interactive") && this.canPublish("filters") && snapshot.capabilities.filter;
    const followExtent = this.followsSlice("extent");
    const ignoreFilters = !this.followsSlice("filters");
    const legendOwnerId = "legend";
    const activeClause = ignoreFilters ? undefined : snapshot.filterClauses[legendOwnerId];

    // Sibling counts exclude the legend's own filter clause so users can switch between classes cleanly
    const scopeFeatures =
      this.cx?.getVisibleFeatures({ followExtent, ignoreFilters, excludeOwnerId: legendOwnerId }) ?? snapshot.features;
    const visibleFeatures = this.cx?.getVisibleFeatures({ followExtent, ignoreFilters }) ?? snapshot.features;

    const viz = snapshot.visualization;
    const basemapDark = resolveBasemapPalette(snapshot.basemap).dark;
    const unit = (viz && "unit" in viz ? viz.unit : undefined) ?? this.ga("unit") ?? undefined;
    const unitSuffix = unit ? (unit === "%" ? "%" : ` ${unit}`) : "";
    const interactiveItems: LegendInteractiveItem[] = [];
    let staticSummaryHtml = "";
    let subtitle = "";

    const fmtBreak = (v: number): string => `${formatMetricValue(v, { format: "compact" })}${unitSuffix}`;
    const fmtFieldSubtitle = (f: string): string => {
      const lbl = formatLabel(f);
      return !unit || (unit === "%" && lbl.includes("%")) || lbl.toLowerCase().endsWith(unit.toLowerCase())
        ? lbl
        : `${lbl} (${unit})`;
    };
    const rampHtml = (stops: readonly string[], lo: string, mid: string, hi: string) =>
      `<div class="honua-legend-heat"><div class="honua-heat-ramp" style="background:linear-gradient(90deg,${stops.map((c) => escapeHtml(c)).join(",")})"></div><div class="honua-heat-labels"><span>${escapeHtml(lo)}</span><span>${escapeHtml(mid)}</span><span>${escapeHtml(hi)}</span></div></div>`;
    const propStopsHtml = (dots: readonly { d: number; c: string; lbl: string }[], tail: string) =>
      `<div class="honua-legend-prop">${dots.map((x) => `<span class="honua-legend-prop-stop"><span class="honua-prop-dot" style="width:${x.d}px;height:${x.d}px;background:${escapeHtml(x.c)}"></span><span>${escapeHtml(x.lbl)}</span></span>`).join("")}${tail}</div>`;
    const addItem = (
      key: string,
      label: string,
      color: string,
      count: number,
      active: boolean,
      expr: FilterExpr,
      filterLabel: string,
      kind?: "normal" | "other" | "nodata",
      title?: string,
    ) => interactiveItems.push({ key, label, color, count, active, expr, filterLabel, kind, title });
    const addNull = (fl: string, color: string, count: number, field: string) => {
      if (count > 0) {
        const l = `${fl}: No data`;
        addItem("nodata", "No data", color, count, activeClause?.label === l, filter.isNull(field), l, "nodata");
      }
    };

    if (viz?.kind === "choropleth") {
      const field = viz.field;
      subtitle = `${fmtFieldSubtitle(field)}${viz.classification && viz.classification !== "manual" ? ` · ${formatLabel(viz.classification)}` : ""}`;
      const palette = resolveUiPalette(viz.palette, "blues");
      const nullColor = resolveNullColor(viz.nullColor, basemapDark);
      const breaks = resolveChoroplethBreaks(viz, snapshot.allFeatures, palette.length);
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
      const fmtRng = (minB: number | null, maxB: number | null) =>
        minB === null && maxB !== null
          ? ([`< ${fmtBreak(maxB)}`, filter.lt(field, maxB)] as const)
          : minB !== null && maxB !== null
            ? ([
                `${formatMetricValue(minB, { format: "compact" })} – ${fmtBreak(maxB)}`,
                filter.and(filter.gte(field, minB), filter.lt(field, maxB)),
              ] as const)
            : ([`≥ ${fmtBreak(minB ?? 0)}`, filter.gte(field, minB ?? 0)] as const);
      for (let i = 0; i < binCount; i += 1) {
        const [labelText, expr] = fmtRng(i === 0 ? null : breaks[i - 1], i < breaks.length ? breaks[i] : null);
        const filterLabel = `${fl}: ${labelText}`;
        addItem(
          `bin:${i}`,
          labelText,
          sampledPalette[Math.min(i, sampledPalette.length - 1)],
          binCounts[i],
          activeClause?.label === filterLabel,
          expr,
          filterLabel,
        );
      }
      addNull(fl, nullColor, nullCount, field);
    } else if (viz?.kind === "proportional-symbol") {
      const field = viz.field;
      subtitle = `${fmtFieldSubtitle(field)} · Area-scaled`;
      const [autoMin, autoMax] = computeNumericMinMax(snapshot.allFeatures, field, viz.normalizeBy);
      const [minV, maxV] = [viz.minValue ?? autoMin, viz.maxValue ?? autoMax];
      const color = viz.color ?? "#0072b2";
      const pal = viz.palette ? resolveThreeStops(viz.palette, [color]) : null;
      const nullColor = resolveNullColor(viz.nullColor, basemapDark);
      const nullCount = scopeFeatures.filter((f) => extractNumericValue(f, field, viz.normalizeBy) === null).length;
      const noDataBadge =
        nullCount > 0
          ? `<span class="honua-legend-entry" data-legend-nodata="true"><span class="honua-swatch honua-swatch-nodata" style="background:${escapeHtml(nullColor)}"></span><span>No data</span><span class="honua-legend-count">${nullCount}</span></span>`
          : "";
      staticSummaryHtml = propStopsHtml(
        [minV, (minV + maxV) / 2, maxV].map((v, i) => ({
          d: Number((resolveProportionalRadius(v, minV, maxV, 4, 11) * 2).toFixed(1)),
          c: pal ? pal[i] : color,
          lbl: fmtBreak(v),
        })),
        `${noDataBadge}<span class="honua-panel-meta">${scopeFeatures.length} features</span>`,
      );
    } else if (viz?.kind === "heatmap") {
      const wf = viz.weightField ?? viz.field;
      subtitle = wf ? `${fmtFieldSubtitle(wf)} · Heatmap` : "Density · Heatmap";
      staticSummaryHtml = rampHtml(
        resolveThreeStops(viz.palette, DEFAULT_HEATMAP_PALETTE, "viridis"),
        "Low",
        `${scopeFeatures.length} pts`,
        "High",
      );
    } else if (viz?.kind === "extrusion" && !isExtrusionCategorical(viz, snapshot.allFeatures)) {
      subtitle = `${fmtFieldSubtitle(viz.heightField)} · 3D Extrusion`;
      const palette = resolveUiPalette(viz.palette, "blues");
      const [minH, maxH] = computeNumericMinMax(snapshot.allFeatures, viz.colorField ?? viz.heightField);
      staticSummaryHtml = rampHtml(palette, fmtBreak(minH), `${scopeFeatures.length} shapes`, fmtBreak(maxH));
    } else if (viz?.kind === "cluster") {
      subtitle = "Spatial Clusters";
      const [c0, c1, c2] = resolveThreeStops(viz.palette, [viz.color ?? "#0072b2", "#125c96", "#083661"]);
      staticSummaryHtml = propStopsHtml(
        [
          { d: 12, c: c0, lbl: "< 25" },
          { d: 16, c: c1, lbl: "25 – 99" },
          { d: 20, c: c2, lbl: "100+" },
        ],
        `<span class="honua-panel-meta">${scopeFeatures.length} pts</span>`,
      );
    } else {
      const extCat = viz?.kind === "extrusion" ? viz : undefined;
      const catViz = viz?.kind === "categorical" ? viz : undefined;
      const field = catViz?.field ?? extCat?.colorField ?? this.ga("field") ?? snapshot.colorField;
      if (field) {
        subtitle = extCat ? `${fmtFieldSubtitle(field)} · 3D Extrusion` : fmtFieldSubtitle(field);
        const grouped = groupCategoriesWithOverflow(snapshot.allFeatures, scopeFeatures, field, {
          explicitCategories: catViz?.categories ?? extCat?.categories,
          fallbackColors: snapshot.categoryColors,
          palette: catViz?.palette ?? extCat?.palette,
          maxCategories: catViz?.maxCategories,
          otherLabel: catViz?.otherLabel,
          otherColor: catViz?.otherColor,
        });
        const nullColor = resolveNullColor(catViz?.nullColor ?? extCat?.nullColor, basemapDark);
        const activeVal =
          activeClause?.expr.op === "eq" && activeClause.expr.field === field && activeClause.expr.value !== null
            ? String(activeClause.expr.value)
            : null;
        const fl = formatLabel(field);
        for (const e of grouped.primaryEntries)
          addItem(
            `cat:${e.category}`,
            e.category,
            e.color,
            e.count,
            activeVal === e.category,
            filter.eq(field, e.category),
            `${fl}: ${e.category}`,
          );
        if (grouped.otherCategories.length > 0) {
          const flOther = `${fl}: ${grouped.otherLabel}`;
          addItem(
            "cat:__other__",
            `${grouped.otherLabel} (+${grouped.otherCategories.length})`,
            grouped.otherColor,
            grouped.otherCount,
            activeClause?.label === flOther,
            filter.in(field, grouped.otherCategories),
            flOther,
            "other",
            grouped.otherCategories.join(", "),
          );
        }
        addNull(fl, nullColor, grouped.nullCount, field);
      }
    }

    const overlayEntries = snapshot.layers
      .filter((l) => l.showInLegend !== false && (l.kind === "zone" || (l.kind === "overlay" && l.color)))
      .map((l) => ({ label: l.label, color: l.color ?? "#f2555a", count: l.features?.length ?? 0 }));

    const hasActive = interactiveItems.some((item) => item.active);

    const interactiveHtml = interactiveItems.length
      ? `<div class="honua-legend-grid">${interactiveItems
          .map((item) => {
            const kindAttr =
              item.kind === "nodata"
                ? ' data-legend-nodata="true"'
                : item.kind === "other"
                  ? ' data-legend-other="true"'
                  : "";
            const titleAttr = item.title ? ` title="${escapeHtml(item.title)}"` : "";
            const inner = `<span class="honua-swatch${item.kind === "nodata" ? " honua-swatch-nodata" : ""}" style="background:${escapeHtml(item.color)}"></span><span${interactive ? ' class="honua-legend-label"' : ""}>${escapeHtml(item.label)}</span><span class="honua-legend-count">${item.count}</span>`;
            return interactive
              ? `<button type="button" class="honua-legend-btn${hasActive && !item.active ? " is-dimmed" : ""}" data-legend-key="${escapeHtml(item.key)}"${kindAttr}${titleAttr} aria-pressed="${item.active}">${inner}</button>`
              : `<span class="honua-legend-entry"${kindAttr}${titleAttr}>${inner}</span>`;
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

    this.innerHTML = panelHtml(
      `${escapeHtml(title)}${subtitle ? `<span class="honua-panel-meta" style="font-weight:400">· ${escapeHtml(subtitle)}</span>` : ""}`,
      body,
      `<div class="honua-panel-actions">${scopePillHtml}${hasActive && interactive ? btnHtml("honua-btn-ghost honua-btn-sm", "data-legend-reset", "Clear") : ""}</div>`,
      "honua-legend-items",
      "honua-legend-header",
    );

    if (interactive) {
      this.on("[data-legend-reset]", () => this.cx?.setFilter(legendOwnerId, null, this.ao));
      const byKey = new Map(interactiveItems.map((i) => [i.key, i]));
      this.on<HTMLButtonElement>("button[data-legend-key]", (btn) => {
        const item = byKey.get(btn.dataset.legendKey ?? "");
        if (!item || !this.cx) return;
        this.cx.setFilter(
          legendOwnerId,
          item.active ? null : item.expr,
          item.active ? this.ao : { ...this.ao, label: item.filterLabel },
        );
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
    const placeholder = this.ga("placeholder") ?? "Search parcels, zones, IDs…";

    if (!this.inputEl) {
      this.innerHTML = `<div class="honua-search-box"><span class="honua-search-icon">${ICONS.search}</span><input type="search" class="honua-input" placeholder="${escapeHtml(placeholder)}" aria-label="${escapeHtml(placeholder)}"/><span class="honua-search-meta"></span></div>`;
      this.inputEl = this.querySelector("input");
      this.metaEl = this.querySelector(".honua-search-meta");
      this.on<HTMLInputElement>("input", (el) => this.cx?.setSearch(el.value, this.ao), "input");
    }
    if (this.inputEl) {
      this.inputEl.disabled = !enabled;
      if (this.inputEl.value !== snapshot.searchText) this.inputEl.value = snapshot.searchText;
    }
    if (this.metaEl) this.metaEl.textContent = `${snapshot.features.length}/${snapshot.allFeatures.length}`;
  }
}

/**
 * Captures a PNG map snapshot from `<honua-map>` onto an offscreen 2D canvas with a clean
 * cartouche bar (title, scale readout, and attribution).
 */
export function captureMapSnapshot(
  mapEl: Element | null,
  options?: { readonly title?: string; readonly scaleText?: string; readonly attribution?: string },
): { readonly dataUrl: string; readonly width: number; readonly height: number } | null {
  if (typeof document === "undefined") return null;
  const mapObj = (mapEl as { map?: { getCanvas?: () => HTMLCanvasElement; triggerRepaint?: () => void } } | null)?.map;
  mapObj?.triggerRepaint?.();
  const src = mapObj?.getCanvas?.() ?? mapEl?.querySelector<HTMLCanvasElement>("canvas") ?? null;
  const w = src?.width || 800;
  const h = src?.height || 520;
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  const ctx2d = out.getContext?.("2d");
  if (!ctx2d) {
    const raw = src?.toDataURL?.("image/png");
    return raw ? { dataUrl: raw, width: w, height: h } : null;
  }
  ctx2d.fillStyle = "#f3efe6";
  ctx2d.fillRect(0, 0, w, h);
  if (src && src.width > 0 && src.height > 0) {
    try {
      ctx2d.drawImage(src, 0, 0, w, h);
    } catch {}
  }
  const title = options?.title?.trim() ?? "";
  const scale = options?.scaleText?.trim() || mapEl?.querySelector(".maplibregl-ctrl-scale")?.textContent?.trim() || "";
  const attr =
    options?.attribution?.trim() || mapEl?.querySelector(".maplibregl-ctrl-attrib")?.textContent?.trim() || "Honua";
  const right = [scale, attr].filter(Boolean).join("  ·  ");
  if (title || right) {
    const barH = 30;
    ctx2d.fillStyle = "rgba(15,27,38,0.78)";
    ctx2d.fillRect(0, h - barH, w, barH);
    ctx2d.fillStyle = "#f8fafc";
    ctx2d.font = "600 12px system-ui,sans-serif";
    ctx2d.textBaseline = "middle";
    if (title) ctx2d.fillText(title, 12, h - barH / 2);
    if (right) {
      ctx2d.font = "11px system-ui,sans-serif";
      ctx2d.textAlign = "right";
      ctx2d.fillText(right, w - 12, h - barH / 2);
    }
  }
  try {
    return { dataUrl: out.toDataURL("image/png"), width: w, height: h };
  } catch {
    return null;
  }
}

/**
 * `<honua-export>` — Exports filtered (and optionally viewport-scoped via `follow-extent`)
 * features as CSV/GeoJSON, live map snapshots as PNG, or MapLibre style JSON (`formats="csv,geojson,png"`).
 */
export class HonuaExportElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "format",
    "formats",
    "fields",
    "label",
    "title",
    "filename",
    "follow-extent",
    ...HONUA_COUPLING_ATTRIBUTES,
  ] as const;

  constructor() {
    super("export");
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const formats = parseCsvList(this.ga("formats")).map((f) => f.toLowerCase());
    const list = formats.length > 0 ? formats : [(this.ga("format") ?? "csv").toLowerCase()];
    const followExtent = this.followsSlice("extent");
    const ignoreFilters = !this.followsSlice("filters");
    const count = (this.cx?.getVisibleFeatures({ followExtent, ignoreFilters }) ?? snapshot.features).length;
    const isMapFmt = (f: string) => f === "png" || f === "style";
    const isDis = (f: string) => !isMapFmt(f) && (!snapshot.capabilities.query || count === 0);
    const labelFor = (f: string) => (f === "geojson" ? "GeoJSON" : f === "style" ? "Style" : f.toUpperCase());

    if (list.length === 1) {
      const f = list[0];
      const lbl = this.ga("label") ?? `Export ${labelFor(f)}`;
      const dis = isDis(f);
      this.innerHTML = btnHtml(
        "",
        `data-export-btn data-export-format="${escapeHtml(f)}" ${dis ? "disabled" : ""}`,
        `${ICONS.download}<span>${escapeHtml(lbl)}</span>${isMapFmt(f) ? "" : `<span class="honua-panel-meta">(${count})</span>`}`,
      );
    } else {
      const btns = list
        .map((f) =>
          btnHtml(
            "honua-btn-sm",
            `data-export-btn data-export-format="${escapeHtml(f)}" ${isDis(f) ? "disabled" : ""}`,
            `${ICONS.download}<span>${escapeHtml(labelFor(f))}</span>`,
          ),
        )
        .join("");
      this.innerHTML = `<div class="honua-basemap-bar">${btns}</div>`;
    }

    this.on<HTMLButtonElement>("[data-export-btn]", (btn) => {
      const f = btn.dataset.exportFormat ?? list[0];
      if (!this.cx || isDis(f)) return;
      const base = this.ga("filename") ?? snapshot.sourceId ?? "honua-export";
      const mapEl =
        this.closest("honua-exploration")?.querySelector("honua-map") ?? document.querySelector("honua-map");
      const dl = (href: string, name: string, revoke = false) => {
        if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) return;
        try {
          Object.assign(document.createElement("a"), { href, download: name }).click();
          if (revoke) setTimeout(() => URL.revokeObjectURL(href), 1000);
        } catch {}
      };
      if (f === "png") {
        const snap = captureMapSnapshot(mapEl, { title: this.ga("title") ?? this.ga("label") ?? undefined });
        const fn = base.endsWith(".png") ? base : `${base}.png`;
        this.emit("honua:export", {
          format: "png",
          filename: fn,
          count,
          content: snap?.dataUrl ?? "",
          dataUrl: snap?.dataUrl ?? "",
        });
        if (snap?.dataUrl) dl(snap.dataUrl, fn);
        return;
      }
      let payload = "";
      let ext = "csv";
      let mime = "text/csv;charset=utf-8";
      if (f === "style") {
        const mlStyle = (mapEl as { map?: { getStyle?: () => unknown } } | null)?.map?.getStyle?.();
        payload = JSON.stringify(mlStyle ?? resolveBasemapStyleSpec(snapshot.basemap), null, 2);
        ext = "style.json";
        mime = "application/json";
      } else if (f === "geojson") {
        payload = this.cx.exportGeoJson({ followExtent, ignoreFilters });
        ext = "geojson";
        mime = "application/geo+json";
      } else {
        const fields = parseCsvList(this.ga("fields"));
        payload = this.cx.exportCsv(fields.length > 0 ? fields : undefined, { followExtent, ignoreFilters });
      }
      const fn = this.ga("filename") ?? `${base}.${ext}`;
      this.emit("honua:export", { format: f, filename: fn, count, content: payload });
      if (typeof Blob !== "undefined" && typeof URL?.createObjectURL === "function")
        dl(URL.createObjectURL(new Blob([payload], { type: mime })), fn, true);
    });
  }
}

/**
 * `<honua-scale-bar>` — Lightweight declarative companion that syncs `scale-unit` (`metric|imperial|nautical`)
 * onto the nearest `<honua-map>`.
 */
export class HonuaScaleBarElement extends BaseHTMLElement {
  static readonly observedAttributes = ["unit", "position", "max-width"] as const;

  connectedCallback(): void {
    this.sync();
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.sync();
  }

  private sync(): void {
    const raw = (this.getAttribute("unit") ?? "metric").trim().toLowerCase();
    const unit = raw === "imperial" || raw === "nautical" ? raw : "metric";
    const map =
      this.closest("honua-map") ??
      this.closest("honua-exploration")?.querySelector("honua-map") ??
      document.querySelector("honua-map");
    if (map && map.getAttribute("scale-unit") !== unit) map.setAttribute("scale-unit", unit);
    this.setAttribute("data-scale-unit", unit);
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
    const maxItemsAttr = this.gn("max-items");
    const maxItems = maxItemsAttr && maxItemsAttr > 0 ? Math.floor(maxItemsAttr) : 3;
    const allowAck = this.hasAttribute("allow-acknowledge");
    const alerts = snapshot.alerts.slice(0, maxItems);

    if (alerts.length === 0) {
      if (this.hasAttribute("show-nominal")) {
        const nominal = this.ga("nominal-label") ?? "All monitored geofences clear · Live stream active";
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
        return `<div class="honua-alert honua-alert-${escapeHtml(alert.severity)}${ackClass}" role="alert"><div class="honua-alert-main">${ICONS.alert}<div class="honua-alert-copy"><span class="honua-alert-title">${escapeHtml(alert.title)}</span>${alert.detail ? `<span class="honua-alert-detail">${escapeHtml(alert.detail)}</span>` : ""}<span class="honua-alert-time">${escapeHtml(timeText)} UTC${alert.acknowledged ? " · Ack" : ""}</span></div></div><div class="honua-alert-actions">${allowAck && !alert.acknowledged ? btnHtml("honua-btn-ghost honua-btn-sm", `data-ack-alert="${escapeHtml(alert.id)}" aria-label="Acknowledge alert" style="color:inherit"`, "Ack") : ""}${alert.dismissible ? btnHtml("honua-btn-ghost honua-btn-sm", `data-dismiss-alert="${escapeHtml(alert.id)}" aria-label="Dismiss alert" style="color:inherit"`, ICONS.close) : ""}</div></div>`;
      })
      .join("");

    this.innerHTML = `<div class="honua-alert-stack">${itemsHtml}</div>`;

    this.firstElementChild?.addEventListener("click", (ev) => {
      const el = (ev.target as Element | null)?.closest<HTMLButtonElement>("[data-ack-alert],[data-dismiss-alert]");
      if (!el) return;
      if (el.dataset.ackAlert) this.cx?.acknowledgeAlert(el.dataset.ackAlert, this.ao);
      else if (el.dataset.dismissAlert) this.cx?.dismissAlert(el.dataset.dismissAlert, this.ao);
    });
  }
}
