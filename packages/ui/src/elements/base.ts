import type { HonuaSubscription } from "@honua/sdk";
import { isTruthyAttr } from "../cartography.js";
import { requestExplorationContext } from "../context-protocol.js";
import { isReadingRows } from "../context-state.js";
import type { ExplorationContext } from "../context.js";
import { ICONS, btnHtml, downloadBlob, errorHtml, exportFileName, renderScopePill } from "../format.js";
import { type PartHandler, PartListeners, paintHtml } from "../paint.js";
import { ensureHonuaTheme } from "../theme.js";
import type { ExplorationSnapshot } from "../types.js";

export type CouplingSlice =
  | "filters"
  | "selection"
  | "extent"
  | "camera"
  | "visualization"
  | "basemap"
  | "layers"
  | "swipe"
  | "alerts";

export const HONUA_COUPLING_ATTRIBUTES = [
  "follow",
  "publish",
  "isolated",
  "source",
  "for",
  "exploration",
  "map",
  "visibility-toggle",
  "menu",
] as const;

let nextActorSeq = 0;

export const BaseHTMLElement: typeof HTMLElement =
  typeof HTMLElement !== "undefined" ? HTMLElement : (class {} as unknown as typeof HTMLElement);

/** The basemap where nothing has chosen one. */
export function themeBasemap(element: HTMLElement): "dark" | "daylight" {
  const themed = element.closest("[theme],[data-honua-theme]");
  return (themed?.getAttribute("theme") ?? themed?.getAttribute("data-honua-theme")) === "dark" ? "dark" : "daylight";
}

function parseSliceAttr(raw: string | null): Set<string> | null {
  if (raw === null) return null;
  return new Set(
    raw
      .split(/[\s,]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * Base class for all `@honua/ui` custom elements.
 * - Discovers enclosing `<honua-exploration>` via W3C `context-request` (zero MutationObserver).
 * - Supports opt-in / selective reactive coupling via `follow`, `publish`, `isolated`, and `follow-extent`.
 * - Supports strictly opt-in per-widget `visibility-toggle` and `menu` header controls.
 * - Automatically disposes subscriptions and local listeners in `disconnectedCallback()`.
 */
export abstract class HonuaBaseElement extends BaseHTMLElement {
  protected cx: ExplorationContext | null = null;
  protected readonly actorId: string;
  #ctxClean: (() => void) | null = null;
  #unsub: HonuaSubscription | null = null;
  #manualCtx = false;
  #wCol = false;
  #wMenu = false;
  #wBar: HTMLElement | null = null;
  readonly #parts = new PartListeners(this);

  protected get explorationContext(): ExplorationContext | null {
    return this.cx;
  }

  protected set explorationContext(ctx: ExplorationContext | null) {
    this.cx = ctx;
  }

  protected get ao(): { readonly actorId: string } {
    return { actorId: this.actorId };
  }

  protected ga(name: string): string | null {
    return this.getAttribute(name);
  }

  protected gn(name: string): number | null {
    const r = this.getAttribute(name);
    if (r === null || r.trim() === "") return null;
    const n = Number(r);
    return Number.isFinite(n) ? n : null;
  }

  protected vis(
    snapshot: ExplorationSnapshot,
    excludeOwnerId?: string,
  ): readonly ExplorationSnapshot["features"][number][] {
    return (
      this.cx?.getVisibleFeatures({
        followExtent: this.followsSlice("extent"),
        ignoreFilters: !this.followsSlice("filters"),
        excludeOwnerId,
      }) ?? snapshot.features
    );
  }

  /** What a widget shows in place of its content until there is data, or when it could not be loaded. */
  protected loadBody(snapshot: ExplorationSnapshot, fallbackError = ""): string {
    const { loading, error } = snapshot;
    if (!loading) return error || fallbackError ? errorHtml(error ?? fallbackError) + this.#undoHtml(snapshot) : "";
    return `<div class="honua-skeleton" style="height:26px"></div>`.repeat(3);
  }

  /** A filter can be what the server refuses, and the control that set it may be what the error replaces. */
  #undoHtml(snapshot: ExplorationSnapshot): string {
    if (!this.#canClear(snapshot)) return "";
    this.on("[data-undo]", () => this.#rAct("clear-filter"));
    return btnHtml("honua-btn-sm", "data-undo", "Clear filters");
  }

  #canClear({ filterClauses, searchText }: ExplorationSnapshot): boolean {
    const isSet = searchText || Object.values(filterClauses).some((c) => c.ownerId !== "base" && !c.pinned);
    return Boolean(isSet) && this.canPublish("filters");
  }

  /** The same for a widget that is drawn from the loaded rows. They can come later than the totals. */
  protected rowsBody(snapshot: ExplorationSnapshot): string {
    return this.loadBody({ ...snapshot, loading: snapshot.loading || (snapshot.refreshing && !snapshot.loadedRows) });
  }

  protected scope(snapshot: ExplorationSnapshot, shown: number): string {
    if (snapshot.loadedRows?.partialReason) return renderScopePill(this.#seesPart(snapshot), 0, 0);
    return renderScopePill(this.#seesPart(snapshot), shown, snapshot.allFeatures.length);
  }

  #seesPart(snapshot: ExplorationSnapshot): boolean {
    return this.followsSlice("extent") && snapshot.extent !== null;
  }

  protected on<T extends Element = HTMLElement>(sel: string, fn: PartHandler<T>, ev?: string): void {
    this.#parts.on(sel, fn, ev);
  }

  /** Show this HTML, and keep every element in it that is there already. */
  protected paint(html: string, target: Element = this): void {
    paintHtml(target, html, this.#wBar);
  }

  constructor(actorPrefix: string) {
    super();
    this.actorId = this.id || `${actorPrefix}-${++nextActorSeq}`;
  }

  get context(): ExplorationContext | null {
    return this.cx;
  }

  set context(ctx: ExplorationContext | null) {
    this.#manualCtx = ctx !== null;
    this.#bindContext(ctx);
  }

  refreshChrome(): void {
    if (this.isConnected && this.cx) this.#mountChrome(this.cx.getSnapshot());
  }

  connectedCallback(): void {
    ensureHonuaTheme();
    if (!this.#manualCtx) {
      this.#ctxClean?.();
      this.#ctxClean = requestExplorationContext(this, (ctx) => this.#bindContext(ctx));
    } else if (this.cx) this.#bindContext(this.cx);
    this.onConnected();
    if (this.cx) this.#doRender(this.cx.getSnapshot());
    else this.renderDisconnected();
  }

  disconnectedCallback(): void {
    this.onDisconnected();
    this.#wMenu = false;
    this.#watchPage("removeEventListener");
    this.#unsub?.();
    this.#unsub = null;
    this.#ctxClean?.();
    this.#ctxClean = null;
  }

  attributeChangedCallback(_name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue !== newValue && this.isConnected && this.cx) this.#doRender(this.cx.getSnapshot());
  }

  #chkSlice(attr: "follow" | "publish", slice: CouplingSlice, fallback: boolean): boolean {
    if (this.isIsolated()) return false;
    const ex = parseSliceAttr(this.ga(attr));
    if (!ex) return fallback;
    if (!ex.size || ex.has("none")) return false;
    return ex.has("all") || ex.has("*") || ex.has(slice);
  }

  protected isIsolated(): boolean {
    return isTruthyAttr(this, "isolated");
  }

  protected followsSlice(slice: CouplingSlice): boolean {
    if (slice === "extent" && !this.isIsolated() && isTruthyAttr(this, "follow-extent")) return true;
    return this.#chkSlice("follow", slice, slice !== "extent");
  }

  protected canPublish(slice: CouplingSlice): boolean {
    return this.#chkSlice("publish", slice, true);
  }

  protected hasExplicitPublish(slice: CouplingSlice): boolean {
    return this.#chkSlice("publish", slice, false);
  }

  protected emit(name: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, detail }));
  }

  protected subscribeSelfEcho(): boolean {
    return false;
  }

  protected onConnected(): void {}
  protected onDisconnected(): void {}
  protected renderDisconnected(): void {}
  protected abstract render(snapshot: ExplorationSnapshot): void;

  #doRender(snapshot: ExplorationSnapshot): void {
    this.render(snapshot);
    this.#mountChrome(snapshot);
  }

  #wcOpt(kind: "visibility" | "menu"): boolean {
    const attr = kind === "visibility" ? "visibility-toggle" : "menu";
    if (this.hasAttribute(attr)) return isTruthyAttr(this, attr);
    const exp = this.closest("honua-exploration");
    if (!exp || !isTruthyAttr(exp, "widget-controls")) return false;
    const raw = (exp.getAttribute("widget-controls") ?? "").trim().toLowerCase();
    return !raw || raw === "true" || raw === "1" || raw.split(/[\s,]+/).includes(kind);
  }

  /** A click or a key somewhere else, and any scroll, closes the open menu. */
  readonly #closeMenu = (event: Event): void => {
    const isInside = event.type === "click" && this.#wBar !== null && event.composedPath().includes(this.#wBar);
    const isOtherKey = event.type === "keydown" && (event as KeyboardEvent).key !== "Escape";
    if (!this.#wMenu || isInside || isOtherKey) return;
    this.#wMenu = false;
    this.refreshChrome();
  };

  #watchPage(change: "addEventListener" | "removeEventListener"): void {
    for (const type of ["click", "keydown"]) document[change](type, this.#closeMenu);
    for (const type of ["scroll", "resize"]) window[change](type, this.#closeMenu, true);
  }

  #rAct(act: string): void {
    this.#wMenu = false;
    if (act === "toggle-visibility") {
      this.#wCol = !this.#wCol;
      this.toggleAttribute("data-widget-collapsed", this.#wCol);
      this.refreshChrome();
    } else if (act === "toggle-extent") {
      if (this.followsSlice("extent")) this.setAttribute("follow-extent", "false");
      else this.setAttribute("follow-extent", "");
    } else if (act === "clear-filter") {
      if (!this.canPublish("filters")) return;
      this.cx?.clearFilters({ keepBase: true, keepPinned: true, ...this.ao });
      this.refreshChrome();
    } else if (act === "export-csv" && this.cx) {
      if (isReadingRows(this.cx.getSnapshot())) return;
      const csv = this.cx.exportCsv(undefined, {
        followExtent: this.followsSlice("extent"),
        ignoreFilters: !this.followsSlice("filters"),
      });
      const { loadedRows } = this.cx.getSnapshot();
      downloadBlob(csv, "text/csv;charset=utf-8", exportFileName(`${this.actorId}.csv`, loadedRows));
      this.refreshChrome();
    }
    this.emit("honua:widget-action", { action: act, widget: this.tagName.toLowerCase(), actorId: this.actorId });
  }

  #cClk(ev: Event): void {
    ev.stopPropagation();
    const t = ev.target as Element | null;
    if (t?.closest("[data-wc-vis]")) this.#rAct("toggle-visibility");
    else if (t?.closest("[data-wc-menu]")) {
      this.#wMenu = !this.#wMenu;
      this.refreshChrome();
    } else {
      const act = t?.closest<HTMLElement>("[data-wc-act]")?.dataset.wcAct;
      if (act) this.#rAct(act);
    }
  }

  #pMen(bar: HTMLElement): void {
    const menuEl = bar.querySelector<HTMLElement>(".honua-wc-menu");
    const menuBtn = bar.querySelector<HTMLElement>("[data-wc-menu]");
    if (!menuEl || !menuBtn) return;
    try {
      (menuEl as HTMLElement & { showPopover?: () => void }).showPopover?.();
    } catch {}
    const br = menuBtn.getBoundingClientRect();
    if (br.width <= 0 && br.height <= 0) return;
    const [mw, mh, vw, vh] = [
      menuEl.offsetWidth || 152,
      menuEl.offsetHeight || 110,
      window.innerWidth || 1024,
      window.innerHeight || 768,
    ];
    const left = Math.max(8, Math.min(br.right - mw, vw - mw - 8));
    const below = br.bottom + 5;
    const top = below + mh > vh - 8 && br.top - mh - 5 >= 8 ? br.top - mh - 5 : Math.min(below, vh - mh - 8);
    menuEl.style.left = `${Math.round(left)}px`;
    menuEl.style.top = `${Math.round(Math.max(8, top))}px`;
  }

  #mHtm(snapshot: ExplorationSnapshot): string {
    const fExt = this.followsSlice("extent");
    const canCsv = snapshot.capabilities.query && !isReadingRows(snapshot) && this.vis(snapshot).length > 0;
    const item = (act: string, lbl: string, cls = "honua-btn-sm") =>
      btnHtml(cls, `role="menuitem" data-wc-act="${act}"`, lbl);
    return `<div class="honua-wc-menu" role="menu" popover="manual">${item("toggle-visibility", this.#wCol ? "Expand widget" : "Collapse widget")}${item("toggle-extent", `${fExt ? "✓ " : ""}Follow viewport`, fExt ? "honua-btn-sm is-active" : "honua-btn-sm")}${this.#canClear(snapshot) ? item("clear-filter", "Clear filter") : ""}${canCsv ? item("export-csv", snapshot.loadedRows?.partialReason ? "Export CSV (partial)" : "Export CSV") : ""}</div>`;
  }

  #mountChrome(snapshot: ExplorationSnapshot): void {
    const [hasV, hasM] = [this.#wcOpt("visibility"), this.#wcOpt("menu")];
    const hdr = this.querySelector<HTMLElement>(".honua-panel-header,.honua-kpi-head,.honua-story-nav-head");
    if (!hdr || (!hasV && !hasM)) {
      this.#wBar?.remove();
      this.#wBar = null;
      this.#wMenu = false;
      this.#watchPage("removeEventListener");
      return;
    }
    this.toggleAttribute("data-widget-collapsed", this.#wCol);
    this.#watchPage(this.#wMenu ? "addEventListener" : "removeEventListener");
    if (!this.#wBar) {
      this.#wBar = document.createElement("span");
      this.#wBar.className = "honua-wc-bar";
      this.#wBar.addEventListener("click", (ev) => this.#cClk(ev));
    }
    const bar = this.#wBar;
    const visLbl = this.#wCol ? "Show widget" : "Hide widget";
    const menuHtml = hasM && this.#wMenu ? this.#mHtm(snapshot) : "";
    paintHtml(
      bar,
      `${hasV ? btnHtml(`honua-wc-btn${this.#wCol ? " is-active" : ""}`, `data-wc-vis aria-expanded="${!this.#wCol}" aria-label="${visLbl}" title="${visLbl}"`, this.#wCol ? ICONS.eyeOff : ICONS.eye) : ""}${hasM ? btnHtml(`honua-wc-btn${this.#wMenu ? " is-active" : ""}`, `data-wc-menu aria-haspopup="menu" aria-expanded="${this.#wMenu}" aria-label="Widget options" title="Widget options"`, ICONS.menu) : ""}${menuHtml}`,
    );
    const place = hdr.querySelector(".honua-panel-actions") ?? hdr;
    if (place.lastElementChild !== bar) place.append(bar);
    this.#pMen(bar);
  }

  #bindContext(ctx: ExplorationContext | null): void {
    if (this.cx === ctx && this.#unsub) return;
    this.#unsub?.();
    this.#unsub = null;
    this.cx = ctx;
    if (!ctx) return;
    this.#unsub = ctx.subscribe(
      (snapshot) => this.isConnected && this.#doRender(snapshot),
      this.subscribeSelfEcho() ? this.ao : undefined,
    );
    if (this.isConnected) this.#doRender(ctx.getSnapshot());
  }
}
