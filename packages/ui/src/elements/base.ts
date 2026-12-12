import type { HonuaSubscription } from "@honua/sdk";
import { isTruthyAttr } from "../carto.js";
import { requestExplorationContext } from "../context-protocol.js";
import type { ExplorationContext } from "../context.js";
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
] as const;

let nextActorSeq = 0;

export const BaseHTMLElement: typeof HTMLElement =
  typeof HTMLElement !== "undefined" ? HTMLElement : (class {} as unknown as typeof HTMLElement);

function parseSliceAttr(raw: string | null): Set<string> | null {
  if (raw === null) return null;
  const tokens = raw
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
  return new Set(tokens);
}

/**
 * Base class for all `@honua/ui` custom elements.
 * - Discovers enclosing `<honua-exploration>` via W3C `context-request` (zero MutationObserver).
 * - Supports opt-in / selective reactive coupling via `follow`, `publish`, `isolated`, and `follow-extent`.
 * - Automatically disposes subscriptions and local listeners in `disconnectedCallback()`.
 */
export abstract class HonuaBaseElement extends BaseHTMLElement {
  protected cx: ExplorationContext | null = null;
  protected readonly actorId: string;
  private ctxClean: (() => void) | null = null;
  private unsub: HonuaSubscription | null = null;
  private cleanups: Array<() => void> = [];
  private manualCtx = false;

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
    if (r === null) return null;
    const n = Number(r);
    return Number.isFinite(n) ? n : null;
  }

  protected on<T extends Element = HTMLElement>(sel: string, fn: (el: T, ev: Event) => void, ev = "click"): void {
    this.querySelectorAll<T>(sel).forEach((el) => el.addEventListener(ev, (e) => fn(el, e)));
  }

  constructor(actorPrefix: string) {
    super();
    nextActorSeq += 1;
    this.actorId = this.id || `${actorPrefix}-${nextActorSeq}`;
  }

  get context(): ExplorationContext | null {
    return this.cx;
  }

  set context(ctx: ExplorationContext | null) {
    this.manualCtx = ctx !== null;
    this.bindContext(ctx);
  }

  connectedCallback(): void {
    ensureHonuaTheme();
    if (!this.manualCtx) {
      this.ctxClean?.();
      this.ctxClean = requestExplorationContext(this, (ctx) => {
        this.bindContext(ctx);
      });
    } else if (this.cx) {
      this.bindContext(this.cx);
    }
    this.onConnected();
    if (this.cx) {
      this.render(this.cx.getSnapshot());
    } else {
      this.renderDisconnected();
    }
  }

  disconnectedCallback(): void {
    this.onDisconnected();
    this.unsub?.();
    this.unsub = null;
    this.ctxClean?.();
    this.ctxClean = null;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }

  attributeChangedCallback(_name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (this.cx) this.render(this.cx.getSnapshot());
  }

  private chkSlice(attr: "follow" | "publish", slice: CouplingSlice, fallback: boolean): boolean {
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
    return this.chkSlice("follow", slice, slice !== "extent");
  }

  protected canPublish(slice: CouplingSlice): boolean {
    return this.chkSlice("publish", slice, true);
  }

  protected hasExplicitPublish(slice: CouplingSlice): boolean {
    return this.chkSlice("publish", slice, false);
  }

  protected emit(name: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(name, { bubbles: true, composed: true, detail }));
  }

  protected addCleanup(fn: () => void): void {
    this.cleanups.push(fn);
  }

  protected subscribeSelfEcho(): boolean {
    return false;
  }

  protected onConnected(): void {}
  protected onDisconnected(): void {}
  protected renderDisconnected(): void {}
  protected abstract render(snapshot: ExplorationSnapshot): void;

  private bindContext(ctx: ExplorationContext | null): void {
    if (this.cx === ctx && this.unsub) return;
    this.unsub?.();
    this.unsub = null;
    this.cx = ctx;
    if (!ctx) return;
    const opts = this.subscribeSelfEcho() ? { actorId: this.actorId } : undefined;
    this.unsub = ctx.subscribe((snapshot) => {
      if (this.isConnected) this.render(snapshot);
    }, opts);
    if (this.isConnected) this.render(ctx.getSnapshot());
  }
}
