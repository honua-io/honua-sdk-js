import { escapeHtml, filter } from "@honua/sdk";
import type { FilterExpr } from "@honua/sdk";
import {
  type SnapshotLegend,
  type SnapshotLegendItem,
  buildLegendModel,
  buildTocStructKey,
  captureMapSnapshot,
  clampLayerOpacity,
  renderTocBodyHtml,
} from "@honua/sdk/cartography";
import { isTruthyAttr, resolveBasemapStyleSpec } from "../cartography.js";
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

function toggleSetKey(set: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(set);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

export class HonuaLayerListElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "label",
    "allow-reorder",
    "show-opacity",
    "searchable",
    ...HONUA_COUPLING_ATTRIBUTES,
  ] as const;

  #col = new Set<string>();
  #exp = new Set<string>();
  #q = "";
  #drag: string | null = null;
  #key = "";
  #snap: ExplorationSnapshot | null = null;
  #bound = false;

  constructor() {
    super("layer-list");
  }

  #bind(): void {
    if (this.#bound) return;
    this.#bound = true;
    this.addEventListener("click", (ev) => this.#onClick(ev));
    this.addEventListener("change", (ev) => {
      const el = ev.target as HTMLInputElement | null;
      if (el?.matches("input[data-layer-id]") && el.dataset.layerId) {
        this.cx?.toggleLayer(el.dataset.layerId, el.checked, this.ao);
      }
    });
    this.addEventListener("input", (ev) => this.#onInput(ev));
    for (const type of ["dragstart", "dragover", "dragleave", "drop", "dragend"] as const) {
      this.addEventListener(type, (ev) => this.#onDrag(ev as DragEvent));
    }
  }

  #syncShell(title: string, mode: "searchable" | "plain"): void {
    const wantSearch = mode === "searchable";
    const hasList = Boolean(this.querySelector(".honua-toc-list"));
    const hasSearch = Boolean(this.querySelector(".honua-toc-search"));
    if (!hasList || hasSearch !== wantSearch) {
      const searchHtml = wantSearch
        ? `<div class="honua-toc-search"><span class="honua-search-icon">${ICONS.search}</span><input type="search" class="honua-input" data-toc-search placeholder="Filter layers…" aria-label="Filter layers" value="${escapeHtml(this.#q)}"/></div>`
        : "";
      this.innerHTML = panelHtml(
        `${ICONS.layers}<span data-toc-title>${escapeHtml(title)}</span>`,
        `${searchHtml}<div class="honua-toc-list"></div>`,
        `<span class="honua-panel-meta" data-toc-count></span>`,
        "honua-layer-items",
      );
      this.#key = "";
      return;
    }
    const titleEl = this.querySelector("[data-toc-title]");
    if (titleEl && titleEl.textContent !== title) titleEl.textContent = title;
  }

  #onClick(ev: Event): void {
    const snap = this.#snap;
    const t = ev.target as Element | null;
    if (!snap || !t) return;
    const gTog = t.closest<HTMLElement>("[data-group-toggle]")?.dataset.groupToggle;
    if (gTog) {
      const target = gTog.trim();
      const anyVisible = snap.layers.some((l) => l.group?.trim() === target && l.visible);
      return void (anyVisible ? this.cx?.hideLayerGroup(target, this.ao) : this.cx?.showLayerGroup(target, this.ao));
    }
    const gCol = t.closest<HTMLElement>("[data-group-collapse]")?.dataset.groupCollapse;
    if (gCol) {
      this.#col = toggleSetKey(this.#col, gCol);
      return void this.render(snap);
    }
    const tog = t.closest<HTMLElement>("[data-layer-toggle]")?.dataset.layerToggle;
    if (tog) {
      const layer = snap.layers.find((x) => x.id === tog);
      if (layer) this.cx?.toggleLayer(layer.id, !layer.visible, this.ao);
      return;
    }
    const exp = t.closest<HTMLElement>("[data-layer-expand]")?.dataset.layerExpand;
    if (exp) {
      this.#exp = toggleSetKey(this.#exp, exp);
      return void this.render(snap);
    }
    const zm = t.closest<HTMLElement>("[data-layer-zoom]")?.dataset.layerZoom;
    if (zm) {
      if (this.canPublish("camera")) this.cx?.zoomToLayer(zm, this.ao);
      return;
    }
    const mv = t.closest<HTMLElement>("[data-layer-move]");
    if (mv?.dataset.layerTarget) {
      const idx = snap.layers.findIndex((x) => x.id === mv.dataset.layerTarget);
      if (idx >= 0)
        this.cx?.reorderLayer(mv.dataset.layerTarget, idx + (mv.dataset.layerMove === "up" ? -1 : 1), this.ao);
    }
  }

  #onInput(ev: Event): void {
    const el = ev.target as HTMLInputElement | null;
    if (!el) return;
    if (el.matches("[data-toc-search]")) {
      this.#q = el.value;
      if (this.#snap) this.render(this.#snap);
    } else if (el.dataset.layerOpacity) {
      const pct = Math.max(0, Math.min(100, Number(el.value)));
      if (el.nextElementSibling?.hasAttribute("data-opacity-readout")) {
        el.nextElementSibling.textContent = `${Math.round(pct)}%`;
      }
      this.cx?.setLayerOpacity(el.dataset.layerOpacity, pct / 100, this.ao);
    }
  }

  #onDrag(ev: DragEvent): void {
    const item = (ev.target as Element | null)?.closest<HTMLElement>("[data-toc-layer]");
    const id = item?.dataset.tocLayer;
    if (ev.type === "dragstart" && id) {
      this.#drag = id;
      ev.dataTransfer?.setData("text/plain", id);
      if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
      item.classList.add("is-dragging");
    } else if (ev.type === "dragover" && this.#drag && item) {
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
      item.classList.add("is-drag-over");
    } else if (ev.type === "dragleave" && item) {
      item.classList.remove("is-drag-over");
    } else if (ev.type === "drop" && item && id) {
      ev.preventDefault();
      item.classList.remove("is-drag-over");
      const from = this.#drag || ev.dataTransfer?.getData("text/plain");
      const to = this.#snap?.layers.findIndex((l) => l.id === id) ?? -1;
      this.#drag = null;
      if (from && to >= 0) this.cx?.reorderLayer(from, to, this.ao);
    } else if (ev.type === "dragend") {
      this.#drag = null;
      for (const el of this.querySelectorAll(".is-dragging,.is-drag-over")) {
        el.classList.remove("is-dragging", "is-drag-over");
      }
    }
  }

  #patchOpacity(snapshot: ExplorationSnapshot): void {
    const byId = new Map(snapshot.layers.map((l) => [l.id, Math.round(clampLayerOpacity(l.opacity ?? 1) * 100)]));
    for (const el of this.querySelectorAll<HTMLInputElement>("input[data-layer-opacity]")) {
      const pct = byId.get(el.dataset.layerOpacity ?? "");
      if (pct === undefined) continue;
      if (document.activeElement !== el) el.value = String(pct);
      if (el.nextElementSibling?.hasAttribute("data-opacity-readout")) el.nextElementSibling.textContent = `${pct}%`;
    }
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    this.#snap = snapshot;
    const allowReorder = this.ga("allow-reorder") !== "false" && this.ga("allow-reorder") !== "0";
    const allowZoom = this.canPublish("camera");
    const showOpacity = this.ga("show-opacity") !== "false" && this.ga("show-opacity") !== "0";
    this.#bind();
    this.#syncShell(this.ga("label") ?? "Layers", isTruthyAttr(this, "searchable") ? "searchable" : "plain");
    const countEl = this.querySelector("[data-toc-count]");
    if (countEl) countEl.textContent = `${snapshot.layers.filter((l) => l.visible).length}/${snapshot.layers.length}`;
    const key = buildTocStructKey(snapshot.layers, {
      primaryCount: snapshot.features.length,
      query: this.#q,
      collapsedGroups: this.#col,
      expandedLayers: this.#exp,
      allowReorder,
      allowZoom,
      showOpacity,
    });
    if (key === this.#key) {
      this.#patchOpacity(snapshot);
      return;
    }
    this.#key = key;
    const list = this.querySelector(".honua-toc-list");
    if (list) {
      list.innerHTML = renderTocBodyHtml(snapshot.layers, {
        primaryCount: snapshot.features.length,
        query: this.#q,
        allowReorder,
        allowZoom,
        showOpacity,
        collapsedGroups: this.#col,
        expandedLayers: this.#exp,
        icons: ICONS,
      });
    }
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
        ? `<div class="honua-legend-prop">${model.dots.map((x) => `<span class="honua-legend-prop-stop"><span class="honua-prop-dot" style="width:${x.d}px;height:${x.d}px;background:${escapeHtml(x.c)}"></span><span>${escapeHtml(x.lbl)}</span></span>`).join("")}${model.dotsNoData ? `<span class="honua-legend-entry" data-legend-nodata="true">${swatchHtml(model.dotsNoData.color, "honua-swatch-nodata")}<span>No data</span><span class="honua-legend-count">${model.dotsNoData.count}</span></span>` : ""}${metaHtml(escapeHtml(model.dotsMeta ?? ""))}</div>`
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
            const inner = `${swatchHtml(i.color, i.kind === "nodata" ? "honua-swatch-nodata" : "")}<span${interactive ? ' class="honua-legend-label"' : ""}>${escapeHtml(i.label)}</span><span class="honua-legend-count">${i.count}</span>`;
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

export { captureMapSnapshot };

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
