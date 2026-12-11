import { createHonua } from "@honua/sdk";
import type { HonuaClient, HonuaSource } from "@honua/sdk";
import type { Feature } from "geojson";
import {
  type ContextRequestEvent,
  HONUA_EXPLORATION_CONTEXT_KEY,
  getRegisteredHonuaSource,
  onRegisteredHonuaSource,
} from "../context-protocol.js";
import { type ExplorationContext, createExplorationContext } from "../context.js";
import { ensureHonuaTheme } from "../theme.js";
import type { InteractionRule, RegisteredSourceInput } from "../types.js";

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
  static readonly observedAttributes = ["endpoint", "source", "layout", "theme", "color-field"] as const;

  private explorationContext: ExplorationContext;
  private client: HonuaClient | null = null;
  private loadAbort: AbortController | null = null;
  private hydratedKey: string | null = null;
  private sourceWaitCleanup: (() => void) | null = null;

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
  }

  disconnectedCallback(): void {
    this.removeEventListener("context-request", this.handleContextRequest as EventListener);
    this.sourceWaitCleanup?.();
    this.sourceWaitCleanup = null;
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
