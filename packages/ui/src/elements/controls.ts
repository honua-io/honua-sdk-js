import { escapeHtml, filter } from "@honua/sdk";
import type { FilterExpr } from "@honua/sdk";
import {
  type SnapshotLegend,
  type SnapshotLegendItem,
  buildLegendModel,
  drawCartoucheText,
  drawSnapshotLegend,
} from "@honua/sdk/carto";
import { isTruthyAttr, resolveBasemapPalette, resolveBasemapStyleSpec } from "../carto.js";
import {
  ICONS,
  btnHtml,
  downloadBlob,
  downloadHref,
  emptyHtml,
  formatLabel,
  formatMetricValue,
  metaHtml,
  panelHtml,
  parseCsvList,
  swatchHtml,
} from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { BaseHTMLElement, HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

const GHOST_SM = "honua-btn-ghost honua-btn-sm";

export class HonuaFilterBuilderElement extends HonuaBaseElement {
  static readonly observedAttributes = ["fields", "label", ...HONUA_COUPLING_ATTRIBUTES] as const;
  #seq = 0;

  constructor() {
    super("filter-builder");
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const can = snapshot.capabilities.filter && this.canPublish("filters");
    const ef = parseCsvList(this.ga("fields"));
    const fields = ef.length ? ef : snapshot.fields.map((f) => f.name);
    const clauses = Object.values(snapshot.filterClauses).filter((c) => c.ownerId !== "base");
    const opts = fields.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(formatLabel(f))}</option>`).join("");
    const chips = clauses.length
      ? `<div class="honua-chip-list">${clauses
          .map(
            (c) =>
              `<span class="honua-chip"><span>${escapeHtml(c.label ?? c.ownerId)}</span>${c.pinned ? "" : `<button type="button" data-remove-owner="${escapeHtml(c.ownerId)}" aria-label="Remove filter">${ICONS.close}</button>`}</span>`,
          )
          .join("")}${clauses.some((c) => !c.pinned) ? btnHtml(GHOST_SM, "data-clear-all", "Reset all") : ""}</div>`
      : "";
    const dis = can ? "" : "disabled";
    this.innerHTML = `<div class="honua-filter-wrap"><div class="honua-filter-bar"><select class="honua-select" data-fb-field aria-label="Filter field" ${dis}>${opts || `<option value="">No fields</option>`}</select><select class="honua-select" data-fb-op aria-label="Filter operator" ${dis}><option value="eq">=</option><option value="neq">≠</option><option value="gte">≥</option><option value="lte">≤</option><option value="like">contains</option></select><input class="honua-input" type="text" data-fb-value placeholder="${can ? "Value…" : "Filtering unsupported"}" style="width:120px" ${dis}/>${btnHtml("", `data-fb-apply ${dis}`, `${ICONS.filter}<span>Apply</span>`)}</div>${chips}</div>`;

    const apply = () => {
      if (!can || !this.cx) return;
      const f = this.querySelector<HTMLSelectElement>("[data-fb-field]")?.value;
      const op = this.querySelector<HTMLSelectElement>("[data-fb-op]")?.value ?? "eq";
      const raw = this.querySelector<HTMLInputElement>("[data-fb-value]")?.value.trim() ?? "";
      if (!f || !raw) return;
      const v: string | number =
        snapshot.fields.find((x) => x.name === f)?.type === "number" && Number.isFinite(Number(raw))
          ? Number(raw)
          : raw;
      const expr: FilterExpr =
        op === "like" ? filter.like(f, `%${raw}%`) : filter[op as "eq" | "neq" | "gte" | "lte"](f, v as never);
      this.cx.setFilter(`${this.actorId}:${f}:${++this.#seq}`, expr, {
        ...this.ao,
        label: `${formatLabel(f)} ${op === "eq" ? "=" : op} ${raw}`,
      });
    };
    this.on("[data-fb-apply]", apply);
    this.on("[data-fb-value]", (_e, ev) => (ev as KeyboardEvent).key === "Enter" && apply(), "keydown");
    this.on<HTMLButtonElement>(
      "[data-remove-owner]",
      (b) => b.dataset.removeOwner && this.cx?.setFilter(b.dataset.removeOwner, null, this.ao),
    );
    this.on("[data-clear-all]", () => this.cx?.clearFilters({ keepBase: true, keepPinned: true, ...this.ao }));
  }
}

export class HonuaLayerListElement extends HonuaBaseElement {
  static readonly observedAttributes = ["label", ...HONUA_COUPLING_ATTRIBUTES] as const;

  constructor() {
    super("layer-list");
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const rows = snapshot.layers.length
      ? snapshot.layers
          .map(
            (l) =>
              `<div class="honua-layer-row"><label class="honua-layer-label"><input type="checkbox" data-layer-id="${escapeHtml(l.id)}" ${l.visible ? "checked" : ""}/>${swatchHtml(l.color ?? "#0b7285")}<span>${escapeHtml(l.label)}</span></label>${metaHtml(String(l.kind === "primary" ? snapshot.features.length : (l.features?.length ?? "")))}</div>`,
          )
          .join("")
      : emptyHtml("No layers registered.");
    this.innerHTML = panelHtml(
      `${ICONS.layers}<span>${escapeHtml(this.ga("label") ?? "Layers")}</span>`,
      rows,
      metaHtml(`${snapshot.layers.filter((l) => l.visible).length}/${snapshot.layers.length}`),
      "honua-layer-items",
    );
    this.on<HTMLInputElement>(
      "input[data-layer-id]",
      (i) => i.dataset.layerId && this.cx?.toggleLayer(i.dataset.layerId, i.checked, this.ao),
      "change",
    );
  }
}

export type { SnapshotLegend, SnapshotLegendItem };

const fmtCompact = (v: number) => formatMetricValue(v, { format: "compact" });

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
    const model = buildLegendModel(snapshot, this.vis(snapshot, "legend"), {
      field: this.ga("field"),
      unit: this.ga("unit"),
      activeClause: this.followsSlice("filters") ? snapshot.filterClauses.legend : undefined,
      formatLabel,
      formatCompact: fmtCompact,
    });
    const { subtitle, items, overlays } = model;
    const statHtml = model.ramp
      ? `<div class="honua-legend-heat"><div class="honua-heat-ramp" style="background:linear-gradient(90deg,${model.ramp.stops.map(escapeHtml).join(",")})"></div><div class="honua-heat-labels">${model.ramp.labels.map((s) => `<span>${escapeHtml(s)}</span>`).join("")}</div></div>`
      : model.dots
        ? `<div class="honua-legend-prop">${model.dots.map((x) => `<span class="honua-legend-prop-stop"><span class="honua-prop-dot" style="width:${x.d}px;height:${x.d}px;background:${escapeHtml(x.c)}"></span><span>${escapeHtml(x.lbl)}</span></span>`).join("")}${model.dotsNoData ? `<span class="honua-legend-entry" data-legend-nodata="true">${swatchHtml(model.dotsNoData.color, true)}<span>No data</span><span class="honua-legend-count">${model.dotsNoData.count}</span></span>` : ""}${metaHtml(escapeHtml(model.dotsMeta ?? ""))}</div>`
        : "";
    const hasAct = items.some((i) => i.active);
    const intHtml = items.length
      ? `<div class="honua-legend-grid">${items
          .map((i) => {
            const ka =
              i.kind === "nodata"
                ? ' data-legend-nodata="true"'
                : i.kind === "other"
                  ? ' data-legend-other="true"'
                  : "";
            const ta = i.title ? ` title="${escapeHtml(i.title)}"` : "";
            const inner = `${swatchHtml(i.color, i.kind === "nodata")}<span${interactive ? ' class="honua-legend-label"' : ""}>${escapeHtml(i.label)}</span><span class="honua-legend-count">${i.count}</span>`;
            return interactive
              ? `<button type="button" class="honua-legend-btn${hasAct && !i.active ? " is-dimmed" : ""}" data-legend-key="${escapeHtml(i.key)}"${ka}${ta} aria-pressed="${i.active}">${inner}</button>`
              : `<span class="honua-legend-entry"${ka}${ta}>${inner}</span>`;
          })
          .join("")}</div>`
      : "";
    const ovHtml = overlays.length
      ? `<div class="honua-legend-grid" style="${intHtml || statHtml ? "margin-top:8px;padding-top:8px;border-top:1px solid var(--honua-border)" : ""}">${overlays.map((o) => `<span class="honua-legend-entry">${swatchHtml(o.color)}<span>${escapeHtml(o.label)}</span>${o.count > 0 ? `<span class="honua-legend-count">${o.count}</span>` : ""}</span>`).join("")}</div>`
      : "";

    this.innerHTML = panelHtml(
      `${escapeHtml(title)}${subtitle ? `<span class="honua-panel-meta" style="font-weight:400">· ${escapeHtml(subtitle)}</span>` : ""}`,
      intHtml || statHtml || ovHtml ? `${statHtml}${intHtml}${ovHtml}` : emptyHtml("No legend items."),
      `<div class="honua-panel-actions">${this.scope(snapshot, this.vis(snapshot).length)}${hasAct && interactive ? btnHtml(GHOST_SM, "data-legend-reset", "Clear") : ""}</div>`,
      "honua-legend-items",
      "honua-legend-header",
    );

    if (interactive) {
      this.on("[data-legend-reset]", () => this.cx?.setFilter("legend", null, this.ao));
      const byKey = new Map(items.map((i) => [i.key, i]));
      this.on<HTMLButtonElement>("button[data-legend-key]", (b) => {
        const it = byKey.get(b.dataset.legendKey ?? "");
        if (it)
          this.cx?.setFilter(
            "legend",
            it.active ? null : it.expr,
            it.active ? this.ao : { ...this.ao, label: it.filterLabel },
          );
      });
    }
  }
}

export class HonuaSearchElement extends HonuaBaseElement {
  static readonly observedAttributes = ["fields", "placeholder", ...HONUA_COUPLING_ATTRIBUTES] as const;
  #in: HTMLInputElement | null = null;
  #meta: HTMLSpanElement | null = null;

  constructor() {
    super("search");
  }

  protected override subscribeSelfEcho(): boolean {
    return true;
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const ok = (snapshot.capabilities.query || snapshot.capabilities.filter) && this.canPublish("filters");
    const ph = this.ga("placeholder") ?? "Search parcels, zones, IDs…";
    if (!this.#in) {
      this.innerHTML = `<div class="honua-search-box"><span class="honua-search-icon">${ICONS.search}</span><input type="search" class="honua-input" placeholder="${escapeHtml(ph)}" aria-label="${escapeHtml(ph)}"/><span class="honua-search-meta"></span></div>`;
      this.#in = this.querySelector("input");
      this.#meta = this.querySelector(".honua-search-meta");
      this.on<HTMLInputElement>("input", (el) => this.cx?.setSearch(el.value, this.ao), "input");
    }
    if (this.#in) {
      this.#in.disabled = !ok;
      if (this.#in.value !== snapshot.searchText) this.#in.value = snapshot.searchText;
    }
    if (this.#meta) this.#meta.textContent = `${snapshot.features.length}/${snapshot.allFeatures.length}`;
  }
}

export function captureMapSnapshot(
  mapEl: Element | null,
  options?: {
    readonly title?: string;
    readonly scaleText?: string;
    readonly attribution?: string;
    readonly legend?: SnapshotLegend | false;
    readonly legendPosition?: "top-right" | "bottom-right" | "bottom-left" | "top-left";
    readonly snapshot?: ExplorationSnapshot;
    readonly scopeFeatures?: readonly ExplorationSnapshot["features"][number][];
    readonly dark?: boolean;
  },
): { readonly dataUrl: string; readonly width: number; readonly height: number } | null {
  if (typeof document === "undefined") return null;
  const mapObj = (mapEl as { map?: { getCanvas?: () => HTMLCanvasElement; triggerRepaint?: () => void } } | null)?.map;
  mapObj?.triggerRepaint?.();
  const src = mapObj?.getCanvas?.() ?? mapEl?.querySelector<HTMLCanvasElement>("canvas") ?? null;
  const [w, h] = [src?.width || 800, src?.height || 520];
  const out = Object.assign(document.createElement("canvas"), { width: w, height: h });
  const c = out.getContext?.("2d");
  if (!c) {
    const raw = src?.toDataURL?.("image/png");
    return raw ? { dataUrl: raw, width: w, height: h } : null;
  }
  const snap =
    options?.snapshot ??
    (mapEl as { cx?: { getSnapshot?: () => ExplorationSnapshot } } | null)?.cx?.getSnapshot?.() ??
    (
      mapEl?.closest("honua-exploration") as { context?: { getSnapshot?: () => ExplorationSnapshot } } | null
    )?.context?.getSnapshot?.();
  const dark =
    options?.dark ?? resolveBasemapPalette((snap?.basemap ?? mapEl?.getAttribute("basemap") ?? "").toLowerCase()).dark;
  c.fillStyle = dark ? "#0f1b26" : "#f3efe6";
  c.fillRect(0, 0, w, h);
  if (src?.width && src.height) {
    try {
      c.drawImage(src, 0, 0, w, h);
    } catch {}
  }
  const cw = (mapEl as HTMLElement | null)?.clientWidth ?? 0;
  const dpr = cw > 0 && w > cw ? Math.min(3, w / cw) : 1;
  const [lw, lh] = [w / dpr, h / dpr];
  c.save?.();
  if (dpr !== 1) c.scale?.(dpr, dpr);

  const qt = (sel: string) => mapEl?.querySelector(sel)?.textContent?.trim() || "";
  const title = options?.title?.trim() ?? "";
  const right = [
    options?.scaleText?.trim() || qt(".maplibregl-ctrl-scale"),
    options?.attribution?.trim() || qt(".maplibregl-ctrl-attrib") || "Honua",
  ]
    .filter(Boolean)
    .join("  ·  ");
  const barH = title || right ? 32 : 0;

  if (options?.legend !== false) {
    const lEl = (mapEl?.closest("honua-exploration") ?? document).querySelector("honua-legend");
    let legend = options?.legend ?? null;
    if (!legend && snap) {
      const m = buildLegendModel(snap, options?.scopeFeatures ?? snap.features, {
        field: lEl?.getAttribute("field"),
        unit: lEl?.getAttribute("unit"),
        formatLabel,
        formatCompact: fmtCompact,
      });
      const items: SnapshotLegendItem[] = [
        ...m.items.map((i) => ({
          label: i.label,
          color: i.color,
          count: String(i.count),
          nodata: i.kind === "nodata",
        })),
        ...(m.dots ?? []).map((d) => ({ label: d.lbl, color: d.c, radius: Math.max(3, Math.min(9, d.d / 2)) })),
        ...(m.dotsNoData
          ? [{ label: "No data", color: m.dotsNoData.color, count: String(m.dotsNoData.count), nodata: true }]
          : []),
        ...m.overlays.map((o) => ({
          label: o.label,
          color: o.color,
          count: o.count > 0 ? String(o.count) : undefined,
        })),
      ];
      if (items.length || m.ramp)
        legend = {
          title: [lEl?.getAttribute("title"), m.subtitle].filter(Boolean).join(" · ") || undefined,
          items,
          ramp: m.ramp,
        };
    }
    if (legend) {
      let pos: string | undefined = options?.legendPosition;
      if (!pos && lEl && mapEl) {
        const [lr, mr] = [lEl.getBoundingClientRect(), mapEl.getBoundingClientRect()];
        if (lr.width > 0 && mr.width > 0)
          pos = `${lr.top + lr.height / 2 < mr.top + mr.height / 2 ? "top" : "bottom"}-${lr.left + lr.width / 2 < mr.left + mr.width / 2 ? "left" : "right"}`;
      }
      drawSnapshotLegend(c, legend, lw, lh, barH, dark, pos ?? "bottom-right");
    }
  }
  if (barH) {
    c.fillStyle = "rgba(15,27,38,0.82)";
    c.fillRect(0, lh - barH, lw, barH);
    if (title) drawCartoucheText(c, title, 14, lh - 16, 12, "#f8fafc", "left", "600 ");
    if (right) drawCartoucheText(c, right, lw - 14, lh - 16, 11, "#f8fafc", "right");
  }
  c.restore?.();
  try {
    return { dataUrl: out.toDataURL("image/png"), width: w, height: h };
  } catch {
    return null;
  }
}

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
    const list = formats.length ? formats : [(this.ga("format") ?? "csv").toLowerCase()];
    const scopeF = this.vis(snapshot);
    const count = scopeF.length;
    const isMap = (f: string) => f === "png" || f === "style";
    const isDis = (f: string) => !isMap(f) && (!snapshot.capabilities.query || !count);
    const lblF = (f: string) => (f === "geojson" ? "GeoJSON" : f === "style" ? "Style" : f.toUpperCase());

    this.innerHTML =
      list.length === 1
        ? btnHtml(
            "",
            `data-export-btn data-export-format="${escapeHtml(list[0])}" ${isDis(list[0]) ? "disabled" : ""}`,
            `${ICONS.download}<span>${escapeHtml(this.ga("label") ?? `Export ${lblF(list[0])}`)}</span>${isMap(list[0]) ? "" : metaHtml(`(${count})`)}`,
          )
        : `<div class="honua-basemap-bar">${list.map((f) => btnHtml("honua-btn-sm", `data-export-btn data-export-format="${escapeHtml(f)}" ${isDis(f) ? "disabled" : ""}`, `${ICONS.download}<span>${escapeHtml(lblF(f))}</span>`)).join("")}</div>`;

    this.on<HTMLButtonElement>("[data-export-btn]", (btn) => {
      const f = btn.dataset.exportFormat ?? list[0];
      if (!this.cx || isDis(f)) return;
      const base = this.ga("filename") ?? snapshot.sourceId ?? "honua-export";
      const mapEl =
        this.closest("honua-exploration")?.querySelector("honua-map") ?? document.querySelector("honua-map");
      if (f === "png") {
        const snap = captureMapSnapshot(mapEl, {
          title: this.ga("title") ?? this.ga("label") ?? undefined,
          snapshot,
          scopeFeatures: scopeF,
        });
        const fn = base.endsWith(".png") ? base : `${base}.png`;
        this.emit("honua:export", {
          format: "png",
          filename: fn,
          count,
          content: snap?.dataUrl ?? "",
          dataUrl: snap?.dataUrl ?? "",
        });
        if (snap?.dataUrl) downloadHref(snap.dataUrl, fn);
        return;
      }
      const scOpts = { followExtent: this.followsSlice("extent"), ignoreFilters: !this.followsSlice("filters") };
      const ef = parseCsvList(this.ga("fields"));
      const [payload, ext, mime] =
        f === "style"
          ? [
              JSON.stringify(
                (mapEl as { map?: { getStyle?: () => unknown } } | null)?.map?.getStyle?.() ??
                  resolveBasemapStyleSpec(snapshot.basemap),
                null,
                2,
              ),
              "style.json",
              "application/json",
            ]
          : f === "geojson"
            ? [this.cx.exportGeoJson(scOpts), "geojson", "application/geo+json"]
            : [this.cx.exportCsv(ef.length ? ef : undefined, scOpts), "csv", "text/csv;charset=utf-8"];
      const fn = this.ga("filename") ?? `${base}.${ext}`;
      this.emit("honua:export", { format: f, filename: fn, count, content: payload });
      downloadBlob(payload, mime, fn);
    });
  }
}

export class HonuaScaleBarElement extends BaseHTMLElement {
  static readonly observedAttributes = ["unit", "position", "max-width"] as const;

  connectedCallback(): void {
    this.#sync();
  }

  attributeChangedCallback(): void {
    if (this.isConnected) this.#sync();
  }

  #sync(): void {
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
    const maxI = this.gn("max-items");
    const allowAck = this.hasAttribute("allow-acknowledge");
    const alerts = snapshot.alerts.slice(0, maxI && maxI > 0 ? Math.floor(maxI) : 3);
    if (!alerts.length) {
      this.innerHTML = this.hasAttribute("show-nominal")
        ? `<div class="honua-alert-nominal" role="status"><span class="honua-alert-main"><span class="honua-pulse-dot"></span><span>${escapeHtml(this.ga("nominal-label") ?? "All monitored geofences clear · Live stream active")}</span></span>${metaHtml(`${snapshot.features.length} tracked`)}</div>`
        : "";
      return;
    }
    this.innerHTML = `<div class="honua-alert-stack">${alerts
      .map(
        (a) =>
          `<div class="honua-alert honua-alert-${escapeHtml(a.severity)}${a.acknowledged ? " honua-alert-acknowledged" : ""}" role="alert"><div class="honua-alert-main">${ICONS.alert}<div class="honua-alert-copy"><span class="honua-alert-title">${escapeHtml(a.title)}</span>${a.detail ? `<span class="honua-alert-detail">${escapeHtml(a.detail)}</span>` : ""}<span class="honua-alert-time">${escapeHtml(a.timestamp.slice(11, 19))} UTC${a.acknowledged ? " · Ack" : ""}</span></div></div><div class="honua-alert-actions">${allowAck && !a.acknowledged ? btnHtml(GHOST_SM, `data-ack-alert="${escapeHtml(a.id)}" aria-label="Acknowledge alert" style="color:inherit"`, "Ack") : ""}${a.dismissible ? btnHtml(GHOST_SM, `data-dismiss-alert="${escapeHtml(a.id)}" aria-label="Dismiss alert" style="color:inherit"`, ICONS.close) : ""}</div></div>`,
      )
      .join("")}</div>`;
    this.firstElementChild?.addEventListener("click", (ev) => {
      const el = (ev.target as Element | null)?.closest<HTMLButtonElement>("[data-ack-alert],[data-dismiss-alert]");
      if (el?.dataset.ackAlert) this.cx?.acknowledgeAlert(el.dataset.ackAlert, this.ao);
      else if (el?.dataset.dismissAlert) this.cx?.dismissAlert(el.dataset.dismissAlert, this.ao);
    });
  }
}
