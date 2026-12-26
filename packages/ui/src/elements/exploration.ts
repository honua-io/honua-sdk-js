import { createHonua, escapeHtml } from "@honua/sdk";
import type { HonuaClient } from "@honua/sdk";
import { isBuiltInBasemap, readSharedFilters, readSharedPreset } from "@honua/sdk/cartography";
import type { QueryFeature } from "@honua/sdk/query";
import { isTruthyAttr, openRing, parseLoadMode } from "../cartography.js";
import { isStoredId } from "../context-aggregation.js";
import {
  type ContextRequestEvent,
  HONUA_EXPLORATION_CONTEXT_KEY,
  getRegisteredHonuaSource,
  hydrateSourceInput,
  onRegisteredHonuaSource,
} from "../context-protocol.js";
import { type ExplorationContext, createExplorationContext, getFeatureId } from "../context.js";
import { ICONS, btnHtml, renderPartialPill } from "../format.js";
import { paintHtml } from "../paint.js";
import { ensureHonuaTheme } from "../theme.js";
import type { CameraState, ExplorationSnapshot, InteractionRule, RegisteredSourceInput } from "../types.js";
import { BaseHTMLElement } from "./base.js";
import { parseBasemapPresets } from "./basemap-switcher.js";

function parseSourceLocator(endpoint: string | null, src: string): string | { service: string; layer: string } {
  if (!endpoint || /^(?:https?:\/\/|\.?\/)/i.test(src)) return src;
  const serviceLayer = /^(?:[^/:]+:)?([^/]+)\/(\d+)$/.exec(src);
  if (serviceLayer) return { service: serviceLayer[1], layer: serviceLayer[2] };
  return `${endpoint.replace(/\/+$/, "")}/${src}`;
}

/**
 * `<honua-exploration>` — Container that opens a Layer and shares its filters, selection and visible area.
 * - Owns ONE `ExplorationContext` provided to descendants via W3C `context-request` (zero MutationObserver).
 * - Auto-hydrates from `endpoint` + `source`, registered local datasets, or inline JSON `<script>` blocks.
 * - Automatically disposes its context and SDK client on `disconnectedCallback()`.
 */
export class HonuaExplorationElement extends BaseHTMLElement {
  static readonly observedAttributes = [
    "endpoint",
    "source",
    "layout",
    "surface",
    "presentation",
    "theme",
    "color-field",
    "load",
    "sync-url",
    "drawer-toggle",
    "visibility-toggle",
    "share-toggle",
    "widget-controls",
  ] as const;

  #context: ExplorationContext;
  #client: HonuaClient | null = null;
  #ownsClient = false;
  #clientEndpoint: string | null = null;
  #loadAbort: AbortController | null = null;
  #hydrationKey: string | null = null;
  #sourceWait: (() => void) | null = null;
  #urlCleanup: (() => void) | null = null;
  #urlTimer: ReturnType<typeof setTimeout> | null = null;
  #syncingUrl = false;
  #sourceValue: RegisteredSourceInput | string | null = null;
  #widgetBar: HTMLDivElement | null = null;
  #shareOpen = false;
  #selOff: (() => void) | null = null;

  constructor() {
    super();
    this.#context = createExplorationContext();
  }

  get context(): ExplorationContext {
    return this.#context;
  }

  #releaseClient(): void {
    if (this.#ownsClient && this.#client) void this.#client.dispose();
    this.#client = null;
    this.#ownsClient = false;
    this.#clientEndpoint = null;
  }

  get client(): HonuaClient | null {
    return this.#client;
  }

  set client(next: HonuaClient | null) {
    if (this.#client === next && !this.#ownsClient) return;
    this.#releaseClient();
    this.#client = next;
    this.#clientEndpoint = next?.baseUrl ?? null;
    this.#hydrationKey = null;
    if (this.isConnected && this.getAttribute("source")) void this.#hydrateAttributes();
  }

  get source(): RegisteredSourceInput | string | null {
    return this.#sourceValue ?? this.getAttribute("source");
  }

  set source(input: RegisteredSourceInput | string | null) {
    this.#sourceValue = input;
    if (!input) return;
    if (typeof input === "string") {
      if (this.getAttribute("source") !== input) this.setAttribute("source", input);
      void this.#hydrateAttributes();
      return;
    }
    void this.#hydrateInput(input);
  }

  setFeatures(features: readonly QueryFeature[], sourceId?: string): void {
    this.#context.setFeatures(features, {
      sourceId: sourceId ?? this.getAttribute("source") ?? "features",
      colorField: this.getAttribute("color-field") ?? undefined,
    });
  }

  connectedCallback(): void {
    ensureHonuaTheme();
    const previous = this.#context.isDisposed ? this.#context : null;
    if (previous) this.#context = createExplorationContext();
    this.addEventListener("context-request", this.#onContextRequest as EventListener);
    this.addEventListener("click", this.#onToggleClick);
    document.addEventListener("keydown", this.#onKeyDown);
    document.addEventListener("click", this.#onDocClick);
    const colorField = this.getAttribute("color-field");
    if (colorField) {
      this.#context.setColorField(colorField);
    }
    this.#readInline();
    this.#syncWidgets();
    const hasSourceAttribute = Boolean(this.getAttribute("source"));
    if (previous) this.#context.continueFrom(previous, { withData: !hasSourceAttribute });
    if (hasSourceAttribute) void this.#hydrateAttributes();
    this.#startUrlSync();
  }

  disconnectedCallback(): void {
    this.removeEventListener("context-request", this.#onContextRequest as EventListener);
    this.removeEventListener("click", this.#onToggleClick);
    document.removeEventListener("keydown", this.#onKeyDown);
    document.removeEventListener("click", this.#onDocClick);
    this.#sourceWait?.();
    this.#sourceWait = null;
    this.#selOff?.();
    this.#selOff = null;
    this.#stopUrlSync();
    this.#loadAbort?.abort();
    this.#loadAbort = null;
    this.#hydrationKey = null;
    this.#context.dispose();
    this.#releaseClient();
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "color-field") {
      this.#context.setColorField(newValue);
    } else if (name === "theme") {
      this.querySelectorAll("honua-map,honua-basemap-switcher").forEach((el) => {
        (el as { syncTheme?: () => void }).syncTheme?.();
      });
    } else if (name === "endpoint" || name === "source" || name === "load") {
      void this.#hydrateAttributes();
    } else if (name === "sync-url" || name === "share-toggle") {
      this.#startUrlSync();
      this.#syncWidgets();
    } else if (name === "drawer-toggle" || name === "visibility-toggle" || name === "layout") {
      this.#syncWidgets();
    } else if (name === "widget-controls") {
      this.querySelectorAll("*").forEach((el) => {
        (el as { refreshChrome?: () => void }).refreshChrome?.();
      });
    }
  }

  #stopUrlSync(): void {
    clearTimeout(this.#urlTimer ?? undefined);
    this.#urlTimer = null;
    this.#urlCleanup?.();
    this.#urlCleanup = null;
  }

  #startUrlSync(): void {
    this.#stopUrlSync();
    const sync = isTruthyAttr(this, "sync-url");
    const share = isTruthyAttr(this, "share-toggle");
    if (!sync && !share) return;

    this.#readUrl();
    if (!sync) return;
    for (const map of this.querySelectorAll("honua-map")) {
      const pub = map.getAttribute("publish");
      if (pub !== null && !/\b(?:all|camera)\b/i.test(pub)) {
        console.warn("sync-url: map may not publish camera");
      }
    }

    const onUrlChange = () => {
      if (this.isConnected) this.#readUrl();
    };
    window.addEventListener("hashchange", onUrlChange);
    window.addEventListener("popstate", onUrlChange);

    const unsub = this.#context.subscribe(
      (snap) => {
        if (this.#syncingUrl || !this.isConnected) return;
        clearTimeout(this.#urlTimer ?? undefined);
        this.#urlTimer = setTimeout(() => {
          this.#urlTimer = null;
          this.#saveUrl(snap);
        }, 120);
      },
      { actorId: "url-sync" },
    );

    this.#urlCleanup = () => {
      window.removeEventListener("hashchange", onUrlChange);
      window.removeEventListener("popstate", onUrlChange);
      unsub();
    };
  }

  #toParams(snap: ExplorationSnapshot): URLSearchParams {
    const params = new URLSearchParams();
    if (snap.hasChosenBasemap) params.set("basemap", snap.basemap);
    if (snap.searchText) params.set("search", snap.searchText);
    const { center, zoom, pitch = 0, bearing = 0 }: CameraState = snap.viewport ?? snap.camera ?? {};
    if (center && zoom !== undefined) {
      const parts = [center[0].toFixed(4), center[1].toFixed(4), zoom.toFixed(2)];
      const angles = [pitch, bearing].map(Math.round);
      if (angles.some(Boolean)) parts.push(...angles.map((angle) => `${angle}`));
      params.set("cam", parts.join(","));
    }
    const flt = Object.values(snap.filterClauses)
      .filter((c) => c.ownerId !== "base" && !c.geometry)
      .map((c) => ({
        ownerId: c.ownerId,
        expr: c.expr,
        ...(c.label && { label: c.label }),
        ...(c.pinned && { pinned: true }),
      }));
    if (flt.length) params.set("filters", JSON.stringify(flt));
    const dg = snap.filterClauses.draw?.geometry;
    if (dg?.type === "Polygon" && dg.coordinates[0]?.length >= 4) {
      const open = openRing(dg.coordinates[0]);
      if (open.length >= 3) params.set("draw", open.map((pt) => `${pt[0].toFixed(5)},${pt[1].toFixed(5)}`).join(";"));
    }
    const v = snap.visualization as Record<string, unknown> | null;
    if (v?.kind) {
      const { values: _omit, ...serializable } = v;
      params.set("viz", JSON.stringify(serializable));
    }
    if (isStoredId(snap.selectedFeatureId)) params.set("sel", snap.selectedFeatureId!);
    return params;
  }

  getShareUrl(): string {
    const q = this.#toParams(this.#context.getSnapshot()).toString();
    const hash = q ? `#${q}` : "";
    return `${window.location.origin}${window.location.pathname}${window.location.search}${hash}`;
  }

  getEmbedHtml(url = this.getShareUrl()): string {
    return `<iframe src="${escapeHtml(url)}" width="100%" height="600" style="border:0" loading="lazy" allowfullscreen></iframe>`;
  }

  /** The application keeps its base filter and its pinned filters, whatever a link says. */
  #isLinkFilter(ownerId: unknown): boolean {
    if (!ownerId || typeof ownerId !== "string" || ownerId === "base") return false;
    return !this.#context.getSnapshot().filterClauses[ownerId]?.pinned;
  }

  /** Whether the page names this basemap itself, on a map, in a switcher or in a step of a story. */
  #isOffered(basemap: string): boolean {
    const elements = (this.getRootNode() as Document).querySelectorAll(
      "[basemap],[basemap-switcher],honua-basemap-switcher",
    );
    const lists = [...elements].flatMap((el) => [
      el.getAttribute("basemap"),
      el.getAttribute("value"),
      ...["presets", "basemap-switcher"].flatMap((name) =>
        parseBasemapPresets(el.getAttribute(name)).map(({ id }) => id),
      ),
    ]);
    return lists.some((offered) => offered?.trim() === basemap);
  }

  /** The elements that offer a basemap can still be on their way while the page loads. */
  #restoreBasemap(basemap?: string): void {
    if (!basemap) return;
    if (isBuiltInBasemap(basemap) || this.#isOffered(basemap))
      this.#context.setBasemap(basemap, { actorId: "url-sync" });
    else if (document.readyState === "loading")
      document.addEventListener("DOMContentLoaded", () => this.isConnected && this.#restoreBasemap(basemap), {
        once: true,
      });
  }

  #uFlt(params: URLSearchParams, opts: { readonly actorId: string }): void {
    const flt = params.get("filters");
    if (flt) {
      const shared = readSharedFilters(flt);
      if (shared) this.#context.clearFilters({ keepBase: true, keepPinned: true, ...opts });
      else console.warn("The filters in the address of this page are damaged and are left out");
      for (const { ownerId, expr, label } of shared ?? [])
        if (this.#isLinkFilter(ownerId)) this.#context.setFilter(ownerId, expr, { ...opts, label });
    }
    const draw = params.get("draw");
    if (draw && this.#isLinkFilter("draw")) {
      const pts = draw
        .split(";")
        .map((s) => s.split(",").map(Number))
        .filter((xy) => xy.length === 2 && Number.isFinite(xy[0]) && Number.isFinite(xy[1])) as [number, number][];
      if (pts.length >= 3)
        this.#context.setSpatialFilter(
          "draw",
          { type: "Polygon", coordinates: [[...pts, pts[0]]] },
          { ...opts, label: "Drawn area" },
        );
    }
  }

  #uSel(sel: string | null): void {
    if (!sel) return;
    this.#selOff?.();
    const pick = () => {
      const hit = this.#context.getSnapshot().allFeatures.find((f) => getFeatureId(f) === sel);
      if (!hit) return false;
      this.#context.selectFeature(hit, { actorId: "url-sync", openDrawer: false });
      return true;
    };
    if (!pick()) {
      const off = this.#context.subscribe(() => {
        if (pick()) {
          off();
          this.#selOff = null;
        }
      });
      this.#selOff = off;
    }
  }

  #readUrl(): void {
    const params = new URLSearchParams(window.location.hash.slice(1) || window.location.search.slice(1));
    if (!["basemap", "search", "cam", "filters", "draw", "viz", "sel"].some((k) => params.has(k))) return;
    this.#syncingUrl = true;
    const opts = { actorId: "url-sync" };
    try {
      this.#restoreBasemap(params.get("basemap")?.trim());
      const q = params.get("search");
      if (q !== null) this.#context.setSearch(q, opts);
      const cam = params
        .get("cam")
        ?.split(",")
        .map((part) => (part.trim() === "" ? Number.NaN : Number(part)));
      if (cam && cam.length >= 3 && cam.slice(0, 3).every(Number.isFinite)) {
        this.#context.setCamera(
          {
            center: [cam[0], cam[1]],
            zoom: cam[2],
            ...(Number.isFinite(cam[3]) ? { pitch: cam[3] } : {}),
            ...(Number.isFinite(cam[4]) ? { bearing: cam[4] } : {}),
            duration: 0,
          },
          opts,
        );
      }
      this.#uFlt(params, opts);
      const viz = params.get("viz");
      if (viz) {
        try {
          const preset = readSharedPreset(JSON.parse(viz));
          if (preset) this.#context.setVisualization(preset, opts);
        } catch {}
      }
      this.#uSel(params.get("sel"));
    } finally {
      this.#syncingUrl = false;
    }
  }

  #saveUrl(snap: ExplorationSnapshot): void {
    const qs = this.#toParams(snap).toString();
    const next = qs ? `#${qs}` : "";
    if (window.location.hash !== next)
      try {
        history.replaceState(null, "", `${window.location.pathname}${window.location.search}${next}`);
      } catch (error) {
        console.warn("sync-url: cannot update URL", error);
      }
  }

  #syncWidgets(): void {
    const hasD = isTruthyAttr(this, "drawer-toggle");
    const hasV = isTruthyAttr(this, "visibility-toggle");
    const hasS = isTruthyAttr(this, "share-toggle");
    if (!hasD && !hasV && !hasS) {
      this.#widgetBar?.remove();
      this.#widgetBar = null;
      this.#shareOpen = false;
      return;
    }
    if (!this.#widgetBar || this.#widgetBar.parentElement !== this) {
      this.#widgetBar = document.createElement("div");
      this.#widgetBar.className = "honua-widget-bar";
      this.#widgetBar.setAttribute("role", "toolbar");
      this.#widgetBar.setAttribute("aria-label", "Map controls");
      this.appendChild(this.#widgetBar);
    }
    const hasL = Boolean(this.querySelector(':scope>[slot="left"],:scope>[data-dock="left"]'));
    const hasR = Boolean(this.querySelector(':scope>[slot="right"],:scope>[data-dock="right"]'));
    const side = hasL || !hasR ? "left" : "right";
    const exp = !this.hasAttribute(`data-collapsed-${side}`);
    const hid = this.hasAttribute("data-widgets-hidden");
    const visLbl = hid ? "Show widgets" : "Hide widgets";
    const pop =
      hasS && this.#shareOpen
        ? `<div class="honua-share-pop" role="menu">${btnHtml("honua-btn-sm", 'data-honua-share="link"', "Copy Link")}${btnHtml("honua-btn-sm", 'data-honua-share="embed"', "Copy Embed")}${renderPartialPill(this.#context.getSnapshot().loadedRows)}</div>`
        : "";
    paintHtml(
      this.#widgetBar,
      `${hasD ? btnHtml("", `data-honua-toggle="${side}" aria-expanded="${exp}" aria-label="Toggle panel" title="Toggle panel"`, ICONS.menu) : ""}${hasV ? btnHtml(hid ? "is-active" : "", `data-honua-toggle="widgets" aria-pressed="${hid}" aria-label="${visLbl}" title="${visLbl}"`, hid ? ICONS.eyeOff : ICONS.eye) : ""}${hasS ? btnHtml(this.#shareOpen ? "is-active" : "", `data-honua-toggle="share" aria-expanded="${this.#shareOpen}" aria-label="Share map" title="Share map"`, ICONS.share) : ""}${pop}`,
    );
  }

  #togglePresentation(): void {
    if (isTruthyAttr(this, "presentation")) this.removeAttribute("presentation");
    else this.setAttribute("presentation", "");
  }

  readonly #onDocClick = (ev: MouseEvent): void => {
    if (this.#shareOpen && this.#widgetBar && !ev.composedPath().includes(this.#widgetBar)) {
      this.#shareOpen = false;
      this.#syncWidgets();
    }
  };

  #handleShareCopy(shareBtn: HTMLButtonElement): void {
    const kind = shareBtn.dataset.honuaShare === "embed" ? "embed" : "link";
    const url = this.getShareUrl();
    const embedHtml = this.getEmbedHtml(url);
    try {
      void navigator.clipboard?.writeText?.(kind === "embed" ? embedHtml : url)?.catch?.(() => {});
    } catch {}
    this.dispatchEvent(
      new CustomEvent("honua:share", {
        bubbles: true,
        composed: true,
        detail: { kind, url, embedHtml, loadedRows: this.#context.getSnapshot().loadedRows },
      }),
    );
    const orig = shareBtn.dataset.origLabel ?? shareBtn.textContent ?? "";
    shareBtn.dataset.origLabel = orig;
    shareBtn.textContent = "Copied!";
    setTimeout(() => {
      if (shareBtn.isConnected) {
        shareBtn.textContent = orig;
        delete shareBtn.dataset.origLabel;
      }
    }, 1400);
  }

  readonly #onToggleClick = (ev: Event): void => {
    const shareBtn = (ev.target as Element | null)?.closest<HTMLButtonElement>("[data-honua-share]");
    if (shareBtn) {
      ev.stopPropagation();
      this.#handleShareCopy(shareBtn);
      return;
    }
    const target = (ev.target as Element | null)?.closest<HTMLElement>("[data-honua-toggle]")?.dataset.honuaToggle;
    if (target === "presentation") this.#togglePresentation();
    else if (target === "share") {
      ev.stopPropagation();
      this.#shareOpen = !this.#shareOpen;
      this.#syncWidgets();
    } else if (target === "widgets") {
      this.toggleAttribute("data-widgets-hidden");
      this.#syncWidgets();
    } else if (target) {
      this.toggleAttribute(`data-collapsed-${target}`);
      this.#syncWidgets();
    }
  };

  readonly #onKeyDown = (ev: KeyboardEvent): void => {
    if (this.#shareOpen && ev.key === "Escape") {
      this.#shareOpen = false;
      this.#syncWidgets();
    } else if (this.getAttribute("layout") === "canvas" && (ev.ctrlKey || ev.metaKey) && ev.key === ".") {
      ev.preventDefault();
      this.#togglePresentation();
    }
  };

  readonly #onContextRequest = (event: Event): void => {
    const req = event as ContextRequestEvent<ExplorationContext>;
    if (req.context !== HONUA_EXPLORATION_CONTEXT_KEY) return;
    req.stopPropagation();
    req.callback(this.#context);
  };

  #readInline(): void {
    for (const s of this.querySelectorAll('script[type="application/json"]')) {
      const raw = s.textContent?.trim();
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (
          s.hasAttribute("data-honua-features") ||
          (typeof parsed === "object" && parsed !== null && "features" in parsed)
        ) {
          const fc = parsed as { features?: QueryFeature[]; id?: string; colorField?: string };
          if (Array.isArray(fc.features))
            this.#context.setFeatures(fc.features, {
              sourceId: fc.id ?? this.getAttribute("source") ?? "inline",
              colorField: fc.colorField ?? this.getAttribute("color-field") ?? undefined,
            });
        } else if (Array.isArray(parsed)) this.#context.addRules(parsed as InteractionRule[]);
      } catch {}
    }
  }

  #cancelActiveLoad(): void {
    this.#loadAbort?.abort();
    this.#loadAbort = null;
  }

  async #startRemoteLoad(ep: string | null, src: string): Promise<void> {
    this.#loadAbort?.abort();
    const abort = new AbortController();
    this.#loadAbort = abort;
    const normalizedEndpoint = ep ?? null;
    if (!this.#client || (this.#ownsClient && this.#clientEndpoint !== normalizedEndpoint)) {
      this.#releaseClient();
      this.#client = createHonua({ baseUrl: ep ?? undefined });
      this.#ownsClient = true;
      this.#clientEndpoint = normalizedEndpoint;
    }
    const loc = parseSourceLocator(ep, src);
    const client = this.#client;
    try {
      const options = { ...this.#attachOptions(), signal: abort.signal };
      await this.#context.openSource(() => client.open(loc, { signal: abort.signal }), options);
    } catch (err) {
      if (!abort.signal.aborted)
        this.#context.notify({
          severity: "error",
          title: "Failed to load source",
          detail: err instanceof Error ? err.message : String(err),
        });
    }
  }

  async #hydrateAttributes(): Promise<void> {
    const src = this.getAttribute("source");
    const ep = this.getAttribute("endpoint") ?? (this.#ownsClient ? null : (this.#client?.baseUrl ?? null));
    if (!src) return;
    const key = `${ep ?? ""}::${src}::${this.getAttribute("load") ?? ""}`;
    if (this.#hydrationKey === key) return;
    this.#hydrationKey = key;
    const reg = getRegisteredHonuaSource(src);
    if (reg) {
      this.#cancelActiveLoad();
      return this.#hydrateInput(reg);
    }
    await Promise.resolve();
    if (!this.isConnected || this.#hydrationKey !== key) {
      if (this.#hydrationKey === key) this.#hydrationKey = null;
      return;
    }
    const late = getRegisteredHonuaSource(src);
    if (late) {
      this.#cancelActiveLoad();
      return this.#hydrateInput(late);
    }
    if (!/^(?:https?:\/\/|\.?\/)/i.test(src) && !ep) {
      this.#cancelActiveLoad();
      this.#sourceWait?.();
      this.#sourceWait = onRegisteredHonuaSource(src, (input) => {
        if (this.isConnected) void this.#hydrateInput(input);
      });
      return;
    }
    await this.#startRemoteLoad(ep, src);
  }

  async #hydrateInput(input: RegisteredSourceInput): Promise<void> {
    await hydrateSourceInput(this.#context, input, this.getAttribute("source") ?? "dataset", this.#attachOptions());
  }

  #attachOptions() {
    return {
      colorField: this.getAttribute("color-field") ?? undefined,
      load: parseLoadMode(this.getAttribute("load")),
    };
  }
}
