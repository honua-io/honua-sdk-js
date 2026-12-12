import { createHonua } from "@honua/sdk";
import type { FilterExpr, HonuaClient, HonuaSource } from "@honua/sdk";
import type { Feature } from "geojson";
import { isTruthyAttr, openRing } from "../carto.js";
import {
  type ContextRequestEvent,
  HONUA_EXPLORATION_CONTEXT_KEY,
  getRegisteredHonuaSource,
  onRegisteredHonuaSource,
} from "../context-protocol.js";
import { type ExplorationContext, createExplorationContext } from "../context.js";
import { ensureHonuaTheme } from "../theme.js";
import type { ExplorationSnapshot, InteractionRule, RegisteredSourceInput } from "../types.js";

const BaseHTMLElement: typeof HTMLElement =
  typeof HTMLElement !== "undefined" ? HTMLElement : (class {} as unknown as typeof HTMLElement);

function isHonuaSource(input: unknown): input is HonuaSource<any> {
  return typeof input === "object" && input !== null && typeof (input as HonuaSource<any>).query === "function";
}

function parseSourceLocator(endpoint: string | null, sourceAttr: string): string | { service: string; layer: string } {
  if (/^https?:\/\//i.test(sourceAttr) || sourceAttr.startsWith("/") || sourceAttr.startsWith("./")) {
    return sourceAttr;
  }
  // Support `service:layer/id` or `service/layer`
  const cleaned = sourceAttr.includes(":") ? sourceAttr.slice(sourceAttr.indexOf(":") + 1) : sourceAttr;
  const slashIdx = cleaned.lastIndexOf("/");
  if (slashIdx > 0 && endpoint) {
    return {
      service: cleaned.slice(0, slashIdx),
      layer: cleaned.slice(slashIdx + 1),
    };
  }
  return endpoint ? `${endpoint.replace(/\/+$/, "")}/${sourceAttr.replace(/^\/+/, "")}` : sourceAttr;
}

/**
 * THE ONE declarative exploration & dashboard container (`<honua-exploration>`).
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
    "sync-url",
  ] as const;

  private ctx: ExplorationContext;
  private client: HonuaClient | null = null;
  private loadAbort: AbortController | null = null;
  private hydKey: string | null = null;
  private srcWait: (() => void) | null = null;
  private urlClean: (() => void) | null = null;
  private urlTimer: ReturnType<typeof setTimeout> | null = null;
  private inUrl = false;
  private srcVal: RegisteredSourceInput | string | null = null;

  constructor() {
    super();
    this.ctx = createExplorationContext();
  }

  get context(): ExplorationContext {
    return this.ctx;
  }

  get source(): RegisteredSourceInput | string | null {
    return this.srcVal ?? this.getAttribute("source");
  }

  set source(input: RegisteredSourceInput | string | null) {
    this.srcVal = input;
    if (!input) return;
    if (typeof input === "string") {
      if (this.getAttribute("source") !== input) this.setAttribute("source", input);
      void this.hydAttrs();
      return;
    }
    void this.hydInput(input);
  }

  setFeatures(features: readonly Feature[], sourceId?: string): void {
    this.ctx.setFeatures(features, {
      sourceId: sourceId ?? this.getAttribute("source") ?? "features",
      colorField: this.getAttribute("color-field") ?? undefined,
    });
  }

  connectedCallback(): void {
    ensureHonuaTheme();
    if (this.ctx.isDisposed) {
      this.ctx = createExplorationContext();
    }
    this.addEventListener("context-request", this.onCtxReq as EventListener);
    this.addEventListener("click", this.onToggleClick);
    if (typeof document !== "undefined") document.addEventListener("keydown", this.onKey);
    const colorField = this.getAttribute("color-field");
    if (colorField) {
      this.ctx.setColorField(colorField);
    }
    this.readInline();
    void this.hydAttrs();
    this.startUrl();
  }

  disconnectedCallback(): void {
    this.removeEventListener("context-request", this.onCtxReq as EventListener);
    this.removeEventListener("click", this.onToggleClick);
    if (typeof document !== "undefined") document.removeEventListener("keydown", this.onKey);
    this.srcWait?.();
    this.srcWait = null;
    this.stopUrl();
    this.loadAbort?.abort();
    this.loadAbort = null;
    this.ctx.dispose();
    if (this.client) {
      void this.client.dispose();
      this.client = null;
    }
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "color-field") {
      this.ctx.setColorField(newValue);
    } else if (name === "theme") {
      this.querySelectorAll("honua-map").forEach((el) => {
        (el as { syncTheme?: () => void }).syncTheme?.();
      });
    } else if (name === "endpoint" || name === "source") {
      void this.hydAttrs();
    } else if (name === "sync-url") {
      this.startUrl();
    }
  }

  private stopUrl(): void {
    if (this.urlTimer) {
      clearTimeout(this.urlTimer);
      this.urlTimer = null;
    }
    this.urlClean?.();
    this.urlClean = null;
  }

  private startUrl(): void {
    this.stopUrl();
    if (!isTruthyAttr(this, "sync-url") || typeof window === "undefined") return;

    this.readUrl();

    const onUrlChange = () => {
      if (this.isConnected) this.readUrl();
    };
    window.addEventListener("hashchange", onUrlChange);
    window.addEventListener("popstate", onUrlChange);

    const unsub = this.ctx.subscribe(
      (snap) => {
        if (this.inUrl || !this.isConnected) return;
        if (this.urlTimer) clearTimeout(this.urlTimer);
        this.urlTimer = setTimeout(() => {
          this.urlTimer = null;
          this.saveUrl(snap);
        }, 120);
      },
      { actorId: "url-sync" },
    );

    this.urlClean = () => {
      window.removeEventListener("hashchange", onUrlChange);
      window.removeEventListener("popstate", onUrlChange);
      unsub();
    };
  }

  private readUrl(): void {
    if (typeof window === "undefined") return;
    const p = new URLSearchParams(window.location.hash.slice(1) || window.location.search.slice(1));
    if (!["basemap", "search", "cam", "filters", "draw"].some((k) => p.has(k))) return;
    this.inUrl = true;
    const o = { actorId: "url-sync" };
    try {
      const bm = p.get("basemap");
      if (bm) this.ctx.setBasemap(bm, o);
      const q = p.get("search");
      if (q !== null) this.ctx.setSearch(q, o);
      const c = p.get("cam")?.split(",").map(Number);
      if (c && c.length >= 3 && c.slice(0, 3).every(Number.isFinite)) {
        this.ctx.setCamera(
          {
            center: [c[0], c[1]],
            zoom: c[2],
            ...(Number.isFinite(c[3]) ? { pitch: c[3] } : {}),
            ...(Number.isFinite(c[4]) ? { bearing: c[4] } : {}),
            duration: 0,
          },
          o,
        );
      }
      const f = p.get("filters");
      if (f) {
        try {
          const arr = JSON.parse(f) as Array<{ ownerId: string; expr: FilterExpr; label?: string }>;
          if (Array.isArray(arr)) {
            this.ctx.clearFilters({ keepBase: true, keepPinned: true, ...o });
            for (const x of arr)
              if (x?.ownerId && x.expr) this.ctx.setFilter(x.ownerId, x.expr, { ...o, label: x.label });
          }
        } catch {}
      }
      const d = p.get("draw");
      if (d) {
        const pts = d
          .split(";")
          .map((s) => s.split(",").map(Number))
          .filter((xy) => xy.length === 2 && Number.isFinite(xy[0]) && Number.isFinite(xy[1]))
          .map((xy) => [xy[0], xy[1]] as [number, number]);
        if (pts.length >= 3)
          this.ctx.setSpatialFilter(
            "draw",
            { type: "Polygon", coordinates: [[...pts, pts[0]]] },
            { ...o, label: "Drawn area" },
          );
      }
    } finally {
      this.inUrl = false;
    }
  }

  private saveUrl(snap: ExplorationSnapshot): void {
    if (typeof window === "undefined" || typeof history === "undefined") return;
    const p = new URLSearchParams();
    if (snap.basemap && snap.basemap !== "daylight") p.set("basemap", snap.basemap);
    if (snap.searchText) p.set("search", snap.searchText);
    const ctr = snap.camera?.center ?? snap.viewport?.center;
    const z = snap.camera?.zoom ?? snap.viewport?.zoom;
    if (ctr && z !== undefined) {
      const parts = [ctr[0].toFixed(4), ctr[1].toFixed(4), z.toFixed(2)];
      if (snap.camera?.pitch || snap.camera?.bearing) {
        parts.push((snap.camera?.pitch ?? 0).toFixed(0));
        if (snap.camera?.bearing) parts.push(snap.camera.bearing.toFixed(0));
      }
      p.set("cam", parts.join(","));
    }
    const flt = Object.values(snap.filterClauses)
      .filter((c) => c.ownerId !== "base" && !c.geometry)
      .map((c) => ({ ownerId: c.ownerId, expr: c.expr, ...(c.label ? { label: c.label } : {}) }));
    if (flt.length) p.set("filters", JSON.stringify(flt));
    const dg = snap.filterClauses.draw?.geometry;
    if (dg?.type === "Polygon" && dg.coordinates[0]?.length >= 4) {
      const open = openRing(dg.coordinates[0]);
      if (open.length >= 3) p.set("draw", open.map((pt) => `${pt[0].toFixed(5)},${pt[1].toFixed(5)}`).join(";"));
    }
    const next = p.toString() ? `#${p.toString()}` : "";
    if (window.location.hash !== next) {
      try {
        history.replaceState(null, "", `${window.location.pathname}${window.location.search}${next}`);
      } catch {}
    }
  }

  private togglePres(): void {
    if (isTruthyAttr(this, "presentation")) this.removeAttribute("presentation");
    else this.setAttribute("presentation", "");
  }

  private readonly onToggleClick = (ev: Event): void => {
    const t = (ev.target as Element | null)?.closest<HTMLElement>("[data-honua-toggle]")?.dataset.honuaToggle;
    if (t === "presentation") this.togglePres();
    else if (t === "left" || t === "right" || t === "top" || t === "bottom")
      this.toggleAttribute(`data-collapsed-${t}`);
  };

  private readonly onKey = (ev: KeyboardEvent): void => {
    if (this.getAttribute("layout") === "canvas" && (ev.ctrlKey || ev.metaKey) && ev.key === ".") {
      ev.preventDefault();
      this.togglePres();
    }
  };

  private readonly onCtxReq = (event: Event): void => {
    const req = event as ContextRequestEvent<ExplorationContext>;
    if (req.context !== HONUA_EXPLORATION_CONTEXT_KEY) return;
    req.stopPropagation();
    req.callback(this.ctx);
  };

  private readInline(): void {
    const scripts = this.querySelectorAll('script[type="application/json"]');
    for (const script of scripts) {
      const raw = script.textContent?.trim();
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (
          script.hasAttribute("data-honua-features") ||
          (typeof parsed === "object" && parsed !== null && "features" in parsed)
        ) {
          const fc = parsed as { features?: Feature[]; id?: string; colorField?: string };
          if (Array.isArray(fc.features)) {
            this.ctx.setFeatures(fc.features, {
              sourceId: fc.id ?? this.getAttribute("source") ?? "inline",
              colorField: fc.colorField ?? this.getAttribute("color-field") ?? undefined,
            });
          }
        } else if (Array.isArray(parsed)) {
          this.ctx.addRules(parsed as InteractionRule[]);
        }
      } catch {
        // ignore malformed inline JSON script
      }
    }
  }

  private async hydAttrs(): Promise<void> {
    const sourceAttr = this.getAttribute("source");
    const endpoint = this.getAttribute("endpoint");
    if (!sourceAttr) return;

    const key = `${endpoint ?? ""}::${sourceAttr}`;
    if (this.hydKey === key) return;
    this.hydKey = key;

    const registered = getRegisteredHonuaSource(sourceAttr);
    if (registered) {
      await this.hydInput(registered);
      return;
    }

    // Yield one microtask so sibling ES module top-level `registerHonuaSource()` runs before HTTP fallback
    await Promise.resolve();
    if (!this.isConnected) {
      if (this.hydKey === key) this.hydKey = null;
      return;
    }

    const lateRegistered = getRegisteredHonuaSource(sourceAttr);
    if (lateRegistered) {
      await this.hydInput(lateRegistered);
      return;
    }

    // Also subscribe in case the app registers a named source asynchronously
    const looksLikeNamedKey =
      !/^https?:\/\//i.test(sourceAttr) && !sourceAttr.startsWith("/") && !sourceAttr.startsWith("./") && !endpoint;
    if (looksLikeNamedKey) {
      this.srcWait?.();
      this.srcWait = onRegisteredHonuaSource(sourceAttr, (input) => {
        if (this.isConnected) {
          void this.hydInput(input);
        }
      });
      return;
    }

    this.loadAbort?.abort();
    this.loadAbort = new AbortController();

    if (!this.client) {
      this.client = createHonua({ baseUrl: endpoint ?? undefined });
    }

    const locator = parseSourceLocator(endpoint, sourceAttr);
    try {
      const source =
        typeof locator === "string"
          ? await this.client.open(locator, { signal: this.loadAbort.signal })
          : this.client.layer(locator.service, locator.layer);
      await this.ctx.attachSource(source, {
        colorField: this.getAttribute("color-field") ?? undefined,
        signal: this.loadAbort.signal,
      });
    } catch (err) {
      if (this.loadAbort.signal.aborted) return;
      this.ctx.notify({
        severity: "error",
        title: "Failed to load source",
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async hydInput(input: RegisteredSourceInput): Promise<void> {
    if (isHonuaSource(input)) {
      await this.ctx.attachSource(input, {
        colorField: this.getAttribute("color-field") ?? undefined,
      });
      return;
    }

    if (!input || !Array.isArray(input.features)) return;

    if (input.layers) {
      for (const layer of input.layers) {
        this.ctx.registerLayer(layer);
      }
    }

    this.ctx.setFeatures(input.features, {
      sourceId: input.id ?? this.getAttribute("source") ?? "dataset",
      fields: input.fields,
      capabilities: input.capabilities,
      colorField: input.colorField ?? this.getAttribute("color-field") ?? undefined,
    });
  }
}
