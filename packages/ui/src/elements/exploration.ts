import { createHonua } from "@honua/sdk";
import type { FilterExpr, HonuaClient, HonuaSource } from "@honua/sdk";
import type { Feature } from "geojson";
import { isTruthyAttr } from "../carto.js";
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
  static readonly observedAttributes = ["endpoint", "source", "layout", "theme", "color-field", "sync-url"] as const;

  private explorationContext: ExplorationContext;
  private client: HonuaClient | null = null;
  private loadAbort: AbortController | null = null;
  private hydratedKey: string | null = null;
  private sourceWaitCleanup: (() => void) | null = null;
  private urlSyncCleanup: (() => void) | null = null;
  private urlWriteTimer: ReturnType<typeof setTimeout> | null = null;
  private applyingUrlState = false;

  constructor() {
    super();
    this.explorationContext = createExplorationContext();
  }

  get context(): ExplorationContext {
    return this.explorationContext;
  }

  set source(input: RegisteredSourceInput | null) {
    if (!input) return;
    void this.hydrateFromInput(input);
  }

  setFeatures(features: readonly Feature[], sourceId?: string): void {
    this.explorationContext.setFeatures(features, {
      sourceId: sourceId ?? this.getAttribute("source") ?? "features",
      colorField: this.getAttribute("color-field") ?? undefined,
    });
  }

  connectedCallback(): void {
    ensureHonuaTheme();
    if (this.explorationContext.isDisposed) {
      this.explorationContext = createExplorationContext();
    }
    this.addEventListener("context-request", this.handleContextRequest as EventListener);
    const colorField = this.getAttribute("color-field");
    if (colorField) {
      this.explorationContext.setColorField(colorField);
    }
    this.parseInlineScripts();
    void this.hydrateFromAttributes();
    this.setupUrlSync();
  }

  disconnectedCallback(): void {
    this.removeEventListener("context-request", this.handleContextRequest as EventListener);
    this.sourceWaitCleanup?.();
    this.sourceWaitCleanup = null;
    this.teardownUrlSync();
    this.loadAbort?.abort();
    this.loadAbort = null;
    this.explorationContext.dispose();
    if (this.client) {
      void this.client.dispose();
      this.client = null;
    }
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "color-field") {
      this.explorationContext.setColorField(newValue);
    } else if (name === "theme") {
      this.querySelectorAll("honua-map").forEach((el) => {
        (el as { syncTheme?: () => void }).syncTheme?.();
      });
    } else if (name === "endpoint" || name === "source") {
      void this.hydrateFromAttributes();
    } else if (name === "sync-url") {
      this.setupUrlSync();
    }
  }

  private teardownUrlSync(): void {
    if (this.urlWriteTimer) {
      clearTimeout(this.urlWriteTimer);
      this.urlWriteTimer = null;
    }
    this.urlSyncCleanup?.();
    this.urlSyncCleanup = null;
  }

  private setupUrlSync(): void {
    this.teardownUrlSync();
    if (!isTruthyAttr(this, "sync-url") || typeof window === "undefined") return;

    this.restoreFromUrl();

    const onUrlChange = () => {
      if (this.isConnected) this.restoreFromUrl();
    };
    window.addEventListener("hashchange", onUrlChange);
    window.addEventListener("popstate", onUrlChange);

    const unsub = this.explorationContext.subscribe((snap) => {
      if (this.applyingUrlState || !this.isConnected) return;
      if (this.urlWriteTimer) clearTimeout(this.urlWriteTimer);
      this.urlWriteTimer = setTimeout(() => {
        this.urlWriteTimer = null;
        this.writeToUrl(snap);
      }, 120);
    });

    this.urlSyncCleanup = () => {
      window.removeEventListener("hashchange", onUrlChange);
      window.removeEventListener("popstate", onUrlChange);
      unsub();
    };
  }

  private restoreFromUrl(): void {
    if (typeof window === "undefined") return;
    const raw = window.location.hash.slice(1) || window.location.search.slice(1);
    const p = new URLSearchParams(raw);
    if (!["basemap", "search", "cam", "filters"].some((k) => p.has(k))) return;
    this.applyingUrlState = true;
    try {
      const bm = p.get("basemap");
      if (bm) this.explorationContext.setBasemap(bm, { actorId: "url-sync" });
      const q = p.get("search");
      if (q !== null) this.explorationContext.setSearch(q, { actorId: "url-sync" });
      const c = p.get("cam")?.split(",").map(Number);
      if (c && c.length >= 3 && c.slice(0, 3).every(Number.isFinite)) {
        this.explorationContext.setCamera(
          {
            center: [c[0], c[1]],
            zoom: c[2],
            ...(Number.isFinite(c[3]) ? { pitch: c[3] } : {}),
            ...(Number.isFinite(c[4]) ? { bearing: c[4] } : {}),
            duration: 0,
          },
          { actorId: "url-sync" },
        );
      }
      const f = p.get("filters");
      if (f) {
        try {
          const arr = JSON.parse(f) as Array<{ ownerId: string; expr: FilterExpr; label?: string }>;
          if (Array.isArray(arr)) {
            this.explorationContext.clearFilters({ keepBase: true, keepPinned: true, actorId: "url-sync" });
            for (const x of arr) {
              if (x?.ownerId && x.expr)
                this.explorationContext.setFilter(x.ownerId, x.expr, { actorId: "url-sync", label: x.label });
            }
          }
        } catch {}
      }
    } finally {
      this.applyingUrlState = false;
    }
  }

  private writeToUrl(snap: ExplorationSnapshot): void {
    if (typeof window === "undefined" || typeof history === "undefined") return;
    const p = new URLSearchParams();
    if (snap.basemap && snap.basemap !== "daylight") p.set("basemap", snap.basemap);
    if (snap.searchText) p.set("search", snap.searchText);
    const ctr = snap.camera?.center ?? snap.viewport?.center;
    const z = snap.camera?.zoom ?? snap.viewport?.zoom;
    if (ctr && z !== undefined) {
      const parts = [ctr[0].toFixed(4), ctr[1].toFixed(4), z.toFixed(2)];
      if (snap.camera?.pitch) parts.push(snap.camera.pitch.toFixed(0));
      if (snap.camera?.bearing) parts.push(snap.camera.bearing.toFixed(0));
      p.set("cam", parts.join(","));
    }
    const flt = Object.values(snap.filterClauses)
      .filter((c) => c.ownerId !== "base" && !c.geometry)
      .map((c) => ({ ownerId: c.ownerId, expr: c.expr, ...(c.label ? { label: c.label } : {}) }));
    if (flt.length > 0) p.set("filters", JSON.stringify(flt));
    const qs = p.toString();
    const next = qs ? `#${qs}` : "";
    if (window.location.hash !== next) {
      try {
        history.replaceState(null, "", `${window.location.pathname}${window.location.search}${next}`);
      } catch {}
    }
  }

  private readonly handleContextRequest = (event: Event): void => {
    const req = event as ContextRequestEvent<ExplorationContext>;
    if (req.context !== HONUA_EXPLORATION_CONTEXT_KEY) return;
    req.stopPropagation();
    req.callback(this.explorationContext);
  };

  private parseInlineScripts(): void {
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
            this.explorationContext.setFeatures(fc.features, {
              sourceId: fc.id ?? this.getAttribute("source") ?? "inline",
              colorField: fc.colorField ?? this.getAttribute("color-field") ?? undefined,
            });
          }
        } else if (Array.isArray(parsed)) {
          this.explorationContext.addRules(parsed as InteractionRule[]);
        }
      } catch {
        // ignore malformed inline JSON script
      }
    }
  }

  private async hydrateFromAttributes(): Promise<void> {
    const sourceAttr = this.getAttribute("source");
    const endpoint = this.getAttribute("endpoint");
    if (!sourceAttr) return;

    const key = `${endpoint ?? ""}::${sourceAttr}`;
    if (this.hydratedKey === key) return;
    this.hydratedKey = key;

    const registered = getRegisteredHonuaSource(sourceAttr);
    if (registered) {
      await this.hydrateFromInput(registered);
      return;
    }

    // Yield one microtask so sibling ES module top-level `registerHonuaSource()` runs before HTTP fallback
    await Promise.resolve();
    if (!this.isConnected) return;

    const lateRegistered = getRegisteredHonuaSource(sourceAttr);
    if (lateRegistered) {
      await this.hydrateFromInput(lateRegistered);
      return;
    }

    // Also subscribe in case the app registers a named source asynchronously
    const looksLikeNamedKey =
      !/^https?:\/\//i.test(sourceAttr) && !sourceAttr.startsWith("/") && !sourceAttr.startsWith("./") && !endpoint;
    if (looksLikeNamedKey) {
      this.sourceWaitCleanup?.();
      this.sourceWaitCleanup = onRegisteredHonuaSource(sourceAttr, (input) => {
        if (this.isConnected) {
          void this.hydrateFromInput(input);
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
      await this.explorationContext.attachSource(source, {
        colorField: this.getAttribute("color-field") ?? undefined,
        signal: this.loadAbort.signal,
      });
    } catch (err) {
      if (this.loadAbort.signal.aborted) return;
      this.explorationContext.notify({
        severity: "error",
        title: "Failed to load source",
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async hydrateFromInput(input: RegisteredSourceInput): Promise<void> {
    if (isHonuaSource(input)) {
      await this.explorationContext.attachSource(input, {
        colorField: this.getAttribute("color-field") ?? undefined,
      });
      return;
    }

    if (input.layers) {
      for (const layer of input.layers) {
        this.explorationContext.registerLayer(layer);
      }
    }

    this.explorationContext.setFeatures(input.features, {
      sourceId: input.id ?? this.getAttribute("source") ?? "dataset",
      fields: input.fields,
      capabilities: input.capabilities,
      colorField: input.colorField ?? this.getAttribute("color-field") ?? undefined,
    });
  }
}
