import { escapeHtml, filter } from "@honua/sdk";
import type { FilterExpr, HonuaClient } from "@honua/sdk";
import {
  type LegendModelOptions,
  type SnapshotLegend,
  type SnapshotLegendItem,
  buildLegendModel,
  buildTocStructKey,
  captureMapSnapshot,
  clampLayerOpacity,
  filterFeaturesBySearch,
  legendCategoryField,
  renderTocBodyHtml,
} from "@honua/sdk/cartography";
import { isTruthyAttr, resolveBasemapStyleSpec } from "../cartography.js";
import { getFeatureId } from "../context.js";
import {
  ICONS,
  UNREADABLE,
  btnHtml,
  downloadBlob,
  downloadHref,
  emptyHtml,
  exportFileName,
  formatLabel,
  formatMetricValue,
  metaHtml,
  panelHtml,
  parseCsvList,
  partialText,
  renderPartialPill,
  swatchHtml,
} from "../format.js";
import type { ChartGroups, ExplorationSnapshot, LayerEntry, ReadingStatus } from "../types.js";
import { BaseHTMLElement, HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";
import type { HonuaGeocodeResult, HonuaGeocoder } from "./search-geocode.js";

export type { HonuaGeocodeResult, HonuaGeocoder };

export interface LayerAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly title?: string;
  readonly onClick?: (layer: LayerEntry) => void;
}

export type LayerActionsCallback = (layer: LayerEntry) => readonly LayerAction[] | string | null | undefined;

type NestedLayerEntry = LayerEntry & { readonly parentGroup?: string };

const layerPath = (l: NestedLayerEntry): string[] =>
  [l.parentGroup, l.group]
    .flatMap((r) =>
      r?.trim()
        ? r
            .trim()
            .split(/\s*\/\s*/)
            .flatMap((s) => (/\d\.\d/.test(s) ? [s] : s.split(/\s*\.\s*/)))
        : [],
    )
    .filter(Boolean);

const matchesGroup = (l: NestedLayerEntry, target: string): boolean => {
  if (l.group?.trim() === target) return true;
  const full = layerPath(l).join(" / ");
  return full === target || full.startsWith(`${target} / `);
};

function cloneGroupNode(proto: HTMLElement, path: string, col: ReadonlySet<string>): HTMLElement {
  const el = proto.cloneNode(true) as HTMLElement;
  el.dataset.layerGroup = path;
  const h = el.firstElementChild!;
  const cb = h.firstElementChild as HTMLElement;
  const tb = h.lastElementChild as HTMLElement;
  const b = el.lastElementChild as HTMLElement;
  cb.dataset.groupCollapse = tb.dataset.groupToggle = path;
  b.innerHTML = "";
  b.hidden = col.has(path);
  cb.setAttribute("aria-expanded", String(!b.hidden));
  return el;
}

function updateGroupCounters(gs: Map<string, HTMLElement>, layers: readonly NestedLayerEntry[]): void {
  for (const [path, el] of gs) {
    const ms = layers.filter((l) => matchesGroup(l, path));
    const vis = ms.filter((l) => l.visible).length;
    const h = el.firstElementChild!;
    h.firstElementChild!.children[2].textContent = `${vis}/${ms.length}`;
    const tb = h.lastElementChild as HTMLElement;
    tb.setAttribute("aria-pressed", String(vis > 0));
    tb.innerHTML = vis > 0 ? ICONS.eye : ICONS.eyeOff;
  }
}

function nestTocGroups(list: Element, layers: readonly NestedLayerEntry[], col: ReadonlySet<string>): void {
  const gs = new Map<string, HTMLElement>();
  for (const el of list.querySelectorAll<HTMLElement>("[data-layer-group]")) {
    if (el.dataset.layerGroup) gs.set(el.dataset.layerGroup, el);
  }
  const proto = gs.values().next().value;
  if (!proto) return;
  const mk = (path: string): HTMLElement => {
    let el = gs.get(path);
    const segs = path.split(" / ");
    if (!el) {
      el = cloneGroupNode(proto, path, col);
      gs.set(path, el);
    }
    el.dataset.groupDepth = String(segs.length - 1);
    el.firstElementChild!.firstElementChild!.children[1].textContent = segs.at(-1)!;
    if (segs.length > 1) {
      el.style.marginLeft = "10px";
      const p = mk(segs.slice(0, -1).join(" / "));
      if (!p.parentElement) list.insertBefore(p, el.parentElement === list ? el : null);
      if (el.parentElement !== p.lastElementChild) p.lastElementChild!.appendChild(el);
    }
    return el;
  };
  for (const path of [...gs.keys()]) mk(path);
  updateGroupCounters(gs, layers);
}

interface LayerActionsOpts {
  readonly list: Element;
  readonly layers: readonly LayerEntry[];
  readonly cb: LayerActionsCallback | null;
  readonly sl: string;
}

function mountLayerActions({ list, layers, cb, sl }: LayerActionsOpts): Map<string, LayerAction> {
  const actions = new Map<string, LayerAction>();
  if (!cb && !sl) return actions;
  for (const row of list.querySelectorAll<HTMLElement>("[data-toc-layer]")) {
    const l = layers.find((x) => x.id === row.dataset.tocLayer);
    const bar = row.querySelector(".honua-toc-actions");
    if (!l || !bar) continue;
    const res = cb?.(l);
    const wrap = (h: string) => `<span class="honua-toc-custom-actions">${h}</span>`;
    const html =
      (sl ? wrap(sl) : "") +
      (typeof res === "string" && res
        ? wrap(res)
        : Array.isArray(res)
          ? res
              .map((a) => {
                actions.set(`${l.id}::${a.id}`, a);
                return `<button type="button" class="honua-toc-btn" data-layer-action="${escapeHtml(a.id)}" data-layer-action-for="${escapeHtml(l.id)}" title="${escapeHtml(a.title ?? a.label)}" aria-label="${escapeHtml(a.label)}">${a.icon ?? escapeHtml(a.label)}</button>`;
              })
              .join("")
          : "");
    if (html) bar.insertAdjacentHTML("beforeend", html);
  }
  return actions;
}

/** Rows of the Layer that match the filters, also when not all of them are loaded. */
const matchingRows = ({ loadedRows, features }: ExplorationSnapshot): number =>
  (loadedRows?.partialReason ? loadedRows.rowsTotal : null) ?? features.length;

const GHOST_SM = "honua-btn-ghost honua-btn-sm";
const findMapEl = (el: Element) =>
  el.closest("honua-map") ??
  el.closest("honua-exploration")?.querySelector("honua-map") ??
  document.querySelector("honua-map");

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
      const val = (k: string) => this.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-fb-${k}]`)?.value;
      const f = val("field");
      const op = val("op") ?? "eq";
      const raw = val("value")?.trim() ?? "";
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
    this.on("[data-clear-all]", () => this.cx?.clearFilters(this.ao));
  }
}

export class HonuaLayerListElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "label",
    "allow-reorder",
    "show-opacity",
    "searchable",
    ...HONUA_COUPLING_ATTRIBUTES,
  ] as const;

  #c = new Set<string>();
  #e = new Set<string>();
  #q = "";
  #d: string | null = null;
  #k = "";
  #s: ExplorationSnapshot | null = null;
  #b = false;
  #ac: LayerActionsCallback | null = null;
  #av = 0;
  #sl = "";
  #am = new Map<string, LayerAction>();

  constructor() {
    super("layer-list");
  }

  get layerActions(): LayerActionsCallback | null {
    return this.#ac;
  }

  set layerActions(fn: LayerActionsCallback | null) {
    this.#ac = fn;
    this.#av += 1;
    this.#k = "";
    if (this.isConnected && this.#s) this.render(this.#s);
  }

  #bn(): void {
    if (this.#b) return;
    this.#b = true;
    this.addEventListener("click", (ev) => this.#ck(ev));
    this.addEventListener("change", (ev) => {
      const el = ev.target as HTMLInputElement | null;
      if (el?.dataset?.layerId) this.cx?.toggleLayer(el.dataset.layerId, el.checked, this.ao);
    });
    this.addEventListener("input", (ev) => this.#ip(ev));
    for (const t of ["dragstart", "dragover", "dragleave", "drop", "dragend"] as const)
      this.addEventListener(t, (ev) => this.#dg(ev as DragEvent));
  }

  #sh(title: string): void {
    const search = isTruthyAttr(this, "searchable");
    if (!this.querySelector(".honua-toc-list") || Boolean(this.querySelector(".honua-toc-search")) !== search) {
      this.#sl ||=
        this.querySelector<HTMLTemplateElement>("template[data-layer-actions]")?.innerHTML ??
        this.querySelector<HTMLElement>('[slot="layer-actions"]')?.outerHTML ??
        "";
      this.innerHTML = panelHtml(
        `${ICONS.layers}<span data-toc-title>${escapeHtml(title)}</span>`,
        `${search ? `<div class="honua-toc-search"><span class="honua-search-icon">${ICONS.search}</span><input type="search" class="honua-input" data-toc-search placeholder="Filter layers…" aria-label="Filter layers" value="${escapeHtml(this.#q)}"/></div>` : ""}<div class="honua-toc-list"></div>`,
        `<span class="honua-panel-meta" data-toc-count></span>`,
        "honua-layer-items",
      );
      this.#k = "";
      return;
    }
    const te = this.querySelector("[data-toc-title]");
    if (te && te.textContent !== title) te.textContent = title;
  }

  #tg(snap: ExplorationSnapshot, gTog: string): void {
    const ms = snap.layers.filter((l) => matchesGroup(l as NestedLayerEntry, gTog));
    const anyV = ms.some((l) => l.visible);
    if (ms.length && ms.every((l) => l.group?.trim() === gTog))
      this.cx?.[anyV ? "hideLayerGroup" : "showLayerGroup"](gTog, this.ao);
    else for (const l of ms) this.cx?.toggleLayer(l.id, !anyV, this.ao);
  }

  #la(snap: ExplorationSnapshot, ab: DOMStringMap, fb?: string): void {
    const id = ab.layerAction;
    if (!id) return;
    const lid = ab.layerActionFor ?? fb ?? "";
    const layer = snap.layers.find((x) => x.id === lid);
    if (!layer) return;
    this.#am.get(`${lid}::${id}`)?.onClick?.(layer);
    this.emit("honua:layer-action", { actionId: id, layerId: lid, layer });
  }

  #ck(ev: Event): void {
    const snap = this.#s;
    const t = ev.target as Element | null;
    if (!snap || !t) return;
    const d = (a: string) => t.closest<HTMLElement>(`[data-${a}]`)?.dataset;
    const gTog = d("group-toggle")?.groupToggle?.trim();
    const ab = d("layer-action");
    const gCol = d("group-collapse")?.groupCollapse;
    const tog = d("layer-toggle")?.layerToggle;
    const exp = d("layer-expand")?.layerExpand;
    const zm = d("layer-zoom")?.layerZoom;
    const mv = d("layer-move");
    if (gTog) this.#tg(snap, gTog);
    else if (ab?.layerAction) this.#la(snap, ab, d("toc-layer")?.tocLayer);
    else if (gCol) {
      if (!this.#c.delete(gCol)) this.#c.add(gCol);
      this.render(snap);
    } else if (tog) this.cx?.toggleLayer(tog, undefined, this.ao);
    else if (exp) {
      if (!this.#e.delete(exp)) this.#e.add(exp);
      this.render(snap);
    } else if (zm) {
      if (this.canPublish("camera")) this.cx?.zoomToLayer(zm, this.ao);
    } else if (mv?.layerTarget) {
      const i = snap.layers.findIndex((x) => x.id === mv.layerTarget);
      if (i >= 0) this.cx?.reorderLayer(mv.layerTarget, i + (mv.layerMove === "up" ? -1 : 1), this.ao);
    }
  }

  #ip(ev: Event): void {
    const el = ev.target as HTMLInputElement | null;
    if (!el) return;
    if (el.matches("[data-toc-search]")) {
      this.#q = el.value;
      if (this.#s) this.render(this.#s);
    } else if (el.dataset.layerOpacity) {
      const pct = Math.max(0, Math.min(100, Number(el.value)));
      if (el.nextElementSibling?.hasAttribute("data-opacity-readout"))
        el.nextElementSibling.textContent = `${Math.round(pct)}%`;
      this.cx?.setLayerOpacity(el.dataset.layerOpacity, pct / 100, this.ao);
    }
  }

  #dg(ev: DragEvent): void {
    const item = (ev.target as Element | null)?.closest<HTMLElement>("[data-toc-layer]");
    const id = item?.dataset.tocLayer;
    const cl = item?.classList;
    const dt = ev.dataTransfer;
    if (ev.type === "dragstart" && id) {
      this.#d = id;
      dt?.setData("text/plain", id);
      if (dt) dt.effectAllowed = "move";
      cl?.add("is-dragging");
    } else if (ev.type === "dragover" && this.#d && cl) {
      ev.preventDefault();
      if (dt) dt.dropEffect = "move";
      cl.add("is-drag-over");
    } else if (ev.type === "dragleave") cl?.remove("is-drag-over");
    else if (ev.type === "drop" && cl && id) {
      ev.preventDefault();
      cl.remove("is-drag-over");
      const from = this.#d || dt?.getData("text/plain");
      const to = this.#s?.layers.findIndex((l) => l.id === id) ?? -1;
      this.#d = null;
      if (from && to >= 0) this.cx?.reorderLayer(from, to, this.ao);
    } else if (ev.type === "dragend") {
      this.#d = null;
      this.querySelectorAll(".is-dragging,.is-drag-over").forEach((el) =>
        el.classList.remove("is-dragging", "is-drag-over"),
      );
    }
  }

  #op(snapshot: ExplorationSnapshot): void {
    for (const el of this.querySelectorAll<HTMLInputElement>("input[data-layer-opacity]")) {
      const l = snapshot.layers.find((x) => x.id === el.dataset.layerOpacity);
      if (!l) continue;
      const pct = Math.round(clampLayerOpacity(l.opacity ?? 1) * 100);
      if (document.activeElement !== el) el.value = String(pct);
      if (el.nextElementSibling?.hasAttribute("data-opacity-readout")) el.nextElementSibling.textContent = `${pct}%`;
    }
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    this.#s = snapshot;
    const boolAttr = (name: string) => this.ga(name) !== "false" && this.ga(name) !== "0";
    const allowReorder = boolAttr("allow-reorder");
    const allowZoom = this.canPublish("camera");
    const showOpacity = boolAttr("show-opacity");
    this.#bn();
    this.#sh(this.ga("label") ?? "Layers");
    const ce = this.querySelector("[data-toc-count]");
    const hasLayers = snapshot.layers.length > 0;
    const loadBody = hasLayers && !snapshot.error ? "" : this.loadBody(snapshot);
    const partialPill = renderPartialPill(snapshot.loadedRows);
    const visibleCount = snapshot.layers.filter((l) => l.visible).length;
    if (ce) ce.textContent = loadBody && !hasLayers ? "" : `${visibleCount}/${snapshot.layers.length}`;
    const opts = {
      primaryCount: matchingRows(snapshot),
      query: this.#q,
      collapsedGroups: this.#c,
      expandedLayers: this.#e,
      allowReorder,
      allowZoom,
      showOpacity,
    };
    const key = `${buildTocStructKey(snapshot.layers, opts)}\u001d${snapshot.layers.map((l) => (l as NestedLayerEntry).parentGroup ?? "").join("|")}\u001d${this.#av}\u001d${loadBody}\u001d${partialPill}`;
    if (key === this.#k) {
      this.#op(snapshot);
      return;
    }
    this.#k = key;
    const list = this.querySelector(".honua-toc-list");
    if (!list) return;
    if (!hasLayers && loadBody) {
      list.innerHTML = loadBody;
      return;
    }
    const hasN = snapshot.layers.some((l) => layerPath(l as NestedLayerEntry).length > 1);
    const norm = hasN
      ? snapshot.layers.map((l) => {
          const p = layerPath(l as NestedLayerEntry).join(" / ");
          return p ? { ...l, group: p } : l;
        })
      : snapshot.layers;
    list.innerHTML = renderTocBodyHtml(norm, { ...opts, icons: ICONS });
    if (hasN) nestTocGroups(list, snapshot.layers as readonly NestedLayerEntry[], this.#c);
    this.#am = mountLayerActions({ list, layers: snapshot.layers, cb: this.#ac, sl: this.#sl });
    list.insertAdjacentHTML("afterbegin", loadBody || partialPill);
  }
}

export type { SnapshotLegend, SnapshotLegendItem };

const fmtCompact = (v: number) => formatMetricValue(v, { format: "compact" });

interface LegendCounts {
  readonly status: ReadingStatus;
  readonly tallies: NonNullable<LegendModelOptions["tallies"]>;
}

const NO_CATEGORY = "Unknown";

const tallyOf = ({ groups }: ChartGroups) => ({
  counts: new Map(groups.flatMap((group) => (group.category === NO_CATEGORY ? [] : [[group.category, group.count]]))),
  nulls: groups.find((group) => group.category === NO_CATEGORY)?.count ?? 0,
});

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

  /** The counts of a category legend from server statistics, or null when the loaded rows give the legend. */
  #readCounts(snapshot: ExplorationSnapshot): LegendCounts | null {
    const field = legendCategoryField(snapshot, this.ga("field"));
    if (!field || !this.cx?.readsStatistics || snapshot.loading || snapshot.error) return null;
    const options = { followExtent: this.followsSlice("extent"), ignoreFilters: !this.followsSlice("filters") };
    const layer = this.cx.readGroups(field, "count", undefined, undefined, {
      followExtent: false,
      ignoreFilters: true,
    });
    const scope = this.cx.readGroups(field, "count", undefined, "legend", options);
    const isIn = (status: ReadingStatus) => layer.status === status || scope.status === status;
    const hasBoth = layer.groups.length > 0 && scope.status === "ready";
    return {
      status: isIn("failed") ? "failed" : hasBoth ? "ready" : isIn("loading") ? "loading" : "ready",
      tallies: { layer: tallyOf(layer), scope: tallyOf(scope) },
    };
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const title = this.ga("title") ?? "Legend";
    const counts = this.#readCounts(snapshot);
    const loadBody = counts
      ? this.loadBody(
          { ...snapshot, loading: counts.status === "loading" },
          counts.status === "failed" ? UNREADABLE : "",
        )
      : this.rowsBody(snapshot);
    if (loadBody) {
      this.innerHTML = panelHtml(escapeHtml(title), loadBody, "", "honua-legend-items", "honua-legend-header");
      return;
    }
    const interactive = isTruthyAttr(this, "interactive") && this.canPublish("filters") && snapshot.capabilities.filter;
    const model = buildLegendModel(snapshot, this.vis(snapshot, "legend"), {
      field: this.ga("field"),
      unit: this.ga("unit"),
      tallies: counts?.tallies,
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
            const ka = i.kind === "nodata" || i.kind === "other" ? ` data-legend-${i.kind}="true"` : "";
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
      `<div class="honua-panel-actions">${this.scope(snapshot, this.vis(snapshot).length)}${counts ? "" : renderPartialPill(snapshot.loadedRows)}${hasAct && interactive ? btnHtml(GHOST_SM, "data-legend-reset", "Clear") : ""}</div>`,
      "honua-legend-items",
      "honua-legend-header",
    );

    if (interactive) {
      this.on("[data-legend-reset]", () => this.cx?.setFilter("legend", null, this.ao));
      this.on<HTMLButtonElement>("button[data-legend-key]", (b) => {
        const it = items.find((x) => x.key === b.dataset.legendKey);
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
  #mt: HTMLSpanElement | null = null;
  #re: HTMLDivElement | null = null;
  #g: HonuaGeocoder | null = null;
  #gr: readonly HonuaGeocodeResult[] = [];
  #cl: HonuaClient | null = null;
  #ac: AbortController | null = null;

  constructor() {
    super("search");
  }

  get geocoder(): HonuaGeocoder | null {
    return this.#g;
  }

  set geocoder(value: HonuaGeocoder | null) {
    this.#g = value;
    if (this.#in) this.#in.disabled = false;
  }

  /** Client whose server looks up places; a `geocoder` takes precedence. */
  get client(): HonuaClient | null {
    return this.#cl;
  }

  set client(value: HonuaClient | null) {
    this.#cl = value;
    if (this.#in) this.#in.disabled = false;
  }

  protected override subscribeSelfEcho(): boolean {
    return true;
  }

  protected override onDisconnected(): void {
    this.#ac?.abort();
  }

  protected override renderDisconnected(): void {
    this.#dom();
  }

  #si(v: string): void {
    const g = this.#g ?? this.#cl;
    const q = v.trim();
    if (this.cx && this.canPublish("filters")) {
      this.cx.setSearch(
        !g || !q || filterFeaturesBySearch(this.cx.getSnapshot().allFeatures, v, getFeatureId).length ? v : "",
        this.ao,
      );
    }
    this.#ac?.abort();
    if (!g || q.length < 2) {
      this.#sr([]);
      return;
    }
    this.#ac = new AbortController();
    void this.#go(g, q, this.#ac.signal);
  }

  #dom(): void {
    if (this.#in) return;
    const ph = this.ga("placeholder") ?? "Search parcels, zones, IDs…";
    this.innerHTML = `<div class="honua-search-box"><span class="honua-search-icon">${ICONS.search}</span><input type="search" class="honua-input" placeholder="${escapeHtml(ph)}" aria-label="${escapeHtml(ph)}"/><span class="honua-search-meta"></span></div><div class="honua-search-results" role="listbox" hidden></div>`;
    this.#in = this.querySelector("input");
    this.#mt = this.querySelector(".honua-search-meta");
    this.#re = this.querySelector(".honua-search-results");
    this.on<HTMLInputElement>("input", (el) => this.#si(el.value), "input");
    this.on<HTMLInputElement>(
      "input",
      (_el, ev) => {
        if ((ev as KeyboardEvent).key === "Enter" && this.#gr.length) {
          ev.preventDefault();
          this.#pk(this.#gr[0]);
        }
      },
      "keydown",
    );
    this.#re?.addEventListener("click", (ev) => {
      const i = Number((ev.target as Element | null)?.closest<HTMLButtonElement>("[data-geo-idx]")?.dataset.geoIdx);
      if (this.#gr[i]) this.#pk(this.#gr[i]);
    });
  }

  async #go(via: HonuaGeocoder | HonuaClient, q: string, signal: AbortSignal): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 120));
    if (signal.aborted) return;
    try {
      const res = await (await import("./search-geocode.js")).runGeocode(via, q, signal);
      if (!signal.aborted) this.#sr(res);
    } catch (error) {
      if (signal.aborted) return;
      this.#sr([]);
      this.#re?.replaceChildren(error instanceof Error ? error.message : String(error));
      if (this.#re) this.#re.hidden = false;
      this.emit("honua:geocode-error", { error });
    }
  }

  #sr(items: readonly HonuaGeocodeResult[]): void {
    this.#gr = items;
    if (!this.#re) return;
    this.#re.hidden = !items.length;
    this.#re.innerHTML = items
      .map(
        (r, i) =>
          `<button type="button" class="honua-search-result" role="option" data-geo-idx="${i}">${escapeHtml(r.label)}</button>`,
      )
      .join("");
  }

  #describeMatches(snapshot: ExplorationSnapshot): string {
    const { error, loadedRows, features, allFeatures } = snapshot;
    if (error || this.rowsBody(snapshot)) return error ? "Unavailable" : "…";
    return partialText(loadedRows) || `${features.length}/${allFeatures.length}`;
  }

  #pk(r: HonuaGeocodeResult): void {
    if (this.#in) this.#in.value = r.label;
    this.#sr([]);
    if (this.cx) {
      if (this.cx.getSnapshot().searchText) this.cx.setSearch("", this.ao);
      if (this.canPublish("camera")) {
        this.cx.setCamera(
          r.bbox?.length === 4
            ? { bounds: [...r.bbox], duration: 550 }
            : { center: [r.lng, r.lat], zoom: 14, duration: 550 },
          this.ao,
        );
      }
    }
    this.emit("honua:geocode-select", r);
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const g = this.#g ?? this.#cl;
    const ok =
      ((snapshot.capabilities.query || snapshot.capabilities.filter) && this.canPublish("filters")) || Boolean(g);
    this.#dom();
    if (this.#in) {
      this.#in.disabled = !ok;
      if (this.#in.value !== snapshot.searchText && !g) this.#in.value = snapshot.searchText;
    }
    if (this.#mt) this.#mt.textContent = this.#describeMatches(snapshot);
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
    const { loadedRows } = snapshot;
    const partial = partialText(loadedRows);
    const cannotExport = !snapshot.capabilities.query || !count || snapshot.loading || snapshot.error !== null;
    const isDis = (f: string) => !isMap(f) && cannotExport;
    const lblF = (f: string) => (f === "geojson" ? "GeoJSON" : f === "style" ? "Style" : f.toUpperCase());

    const ea = (f: string) => `data-export-btn data-export-format="${escapeHtml(f)}" ${isDis(f) ? "disabled" : ""}`;
    this.innerHTML =
      list.length === 1
        ? btnHtml(
            "",
            ea(list[0]),
            `${ICONS.download}<span>${escapeHtml(this.ga("label") ?? `Export ${lblF(list[0])}`)}</span>${isMap(list[0]) || snapshot.error || this.rowsBody(snapshot) ? "" : metaHtml(`(${partial || count})`)}`,
          )
        : `<div class="honua-basemap-bar">${list.map((f) => btnHtml("honua-btn-sm", ea(f), `${ICONS.download}<span>${escapeHtml(lblF(f))}</span>`)).join("")}${renderPartialPill(loadedRows)}</div>`;

    this.on<HTMLButtonElement>("[data-export-btn]", (btn) => {
      const f = btn.dataset.exportFormat ?? list[0];
      if (!this.cx || isDis(f)) return;
      const fnAttr = this.ga("filename");
      const base = fnAttr ?? snapshot.sourceId ?? "honua-export";
      const mapEl = findMapEl(this);
      const emitExp = (filename: string, content: string, extra?: Record<string, unknown>) =>
        this.emit("honua:export", { format: f, filename, count, content, loadedRows, ...extra });
      if (f === "png") {
        const snap = captureMapSnapshot(mapEl, {
          title: [this.ga("title") ?? this.ga("label"), partial].filter(Boolean).join(" · "),
          snapshot,
          scopeFeatures: scopeF,
        });
        const fn = exportFileName(base.endsWith(".png") ? base : `${base}.png`, loadedRows);
        const dataUrl = snap?.dataUrl ?? "";
        emitExp(fn, dataUrl, { dataUrl });
        if (dataUrl) downloadHref(dataUrl, fn);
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
      const fn = exportFileName(fnAttr ?? `${base}.${ext}`, f === "style" ? null : loadedRows);
      emitExp(fn, payload);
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
    const raw = (this.getAttribute("unit") ?? "").trim().toLowerCase();
    const unit = raw === "imperial" || raw === "nautical" ? raw : "metric";
    const map = findMapEl(this);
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

  /** "All clear" is only true when the rules have seen every row. */
  #nominalHtml({ loading, refreshing, error, loadedRows, features }: ExplorationSnapshot): string {
    if (error) return `<div class="honua-error" role="status">Alerts could not be checked: ${escapeHtml(error)}</div>`;
    const unchecked =
      loading || refreshing
        ? "Checking for alerts…"
        : loadedRows
          ? loadedRows.partialReason && `No alerts in the loaded rows. ${partialText(loadedRows)}`
          : "No data to check for alerts";
    if (unchecked) return `<div class="honua-alert-unchecked" role="status">${metaHtml(unchecked)}</div>`;
    const label = this.ga("nominal-label") ?? "All monitored geofences clear · Live stream active";
    return `<div class="honua-alert-nominal" role="status"><span class="honua-alert-main"><span class="honua-pulse-dot"></span><span>${escapeHtml(label)}</span></span>${metaHtml(`${features.length} tracked`)}</div>`;
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const maxI = this.gn("max-items");
    const allowAck = this.hasAttribute("allow-acknowledge");
    const alerts = snapshot.alerts.slice(0, maxI && maxI > 0 ? Math.floor(maxI) : 3);
    if (!alerts.length) {
      this.innerHTML = this.hasAttribute("show-nominal") ? this.#nominalHtml(snapshot) : "";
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
