import type { HonuaSubscription } from "@honua/sdk";
import { requestExplorationContext } from "../context-protocol.js";
import type { ExplorationContext } from "../context.js";
import { ensureHonuaTheme } from "../theme.js";
import type { ExplorationSnapshot } from "../types.js";

let nextActorSeq = 0;

const BaseHTMLElement: typeof HTMLElement =
  typeof HTMLElement !== "undefined" ? HTMLElement : (class {} as unknown as typeof HTMLElement);

/**
 * Base class for all `@honua/ui` custom elements.
 * - Discovers enclosing `<honua-exploration>` via W3C `context-request` (zero MutationObserver).
 * - Automatically disposes subscriptions and local listeners in `disconnectedCallback()`.
 */
export abstract class HonuaBaseElement extends BaseHTMLElement {
  protected explorationContext: ExplorationContext | null = null;
  protected readonly actorId: string;
  private contextCleanup: (() => void) | null = null;
  private storeUnsubscribe: HonuaSubscription | null = null;
  private localCleanups: Array<() => void> = [];
  private manualContext = false;

  constructor(actorPrefix: string) {
    super();
    nextActorSeq += 1;
    this.actorId = this.id || `${actorPrefix}-${nextActorSeq}`;
  }

  get context(): ExplorationContext | null {
    return this.explorationContext;
  }

  set context(ctx: ExplorationContext | null) {
    this.manualContext = ctx !== null;
    this.bindContext(ctx);
  }

  connectedCallback(): void {
    ensureHonuaTheme();
    if (!this.manualContext) {
      this.contextCleanup?.();
      this.contextCleanup = requestExplorationContext(this, (ctx) => {
        this.bindContext(ctx);
      });
    } else if (this.explorationContext) {
      this.bindContext(this.explorationContext);
    }
    this.onConnected();
    if (this.explorationContext) {
      this.render(this.explorationContext.getSnapshot());
    } else {
      this.renderDisconnected();
    }
  }

  disconnectedCallback(): void {
    this.onDisconnected();
    this.storeUnsubscribe?.();
    this.storeUnsubscribe = null;
    this.contextCleanup?.();
    this.contextCleanup = null;
    for (const cleanup of this.localCleanups.splice(0)) {
      cleanup();
    }
  }

  attributeChangedCallback(_name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (this.explorationContext) {
      this.render(this.explorationContext.getSnapshot());
    }
  }

  protected addCleanup(fn: () => void): void {
    this.localCleanups.push(fn);
  }

  protected subscribeSelfEcho(): boolean {
    return false;
  }

  protected onConnected(): void {}

  protected onDisconnected(): void {}

  protected renderDisconnected(): void {}

  protected abstract render(snapshot: ExplorationSnapshot): void;

  private bindContext(ctx: ExplorationContext | null): void {
    if (this.explorationContext === ctx && this.storeUnsubscribe) return;
    this.storeUnsubscribe?.();
    this.storeUnsubscribe = null;
    this.explorationContext = ctx;
    if (!ctx) return;

    const opts = this.subscribeSelfEcho() ? { actorId: this.actorId } : undefined;
    this.storeUnsubscribe = ctx.subscribe((snapshot) => {
      if (this.isConnected) {
        this.render(snapshot);
      }
    }, opts);

    if (this.isConnected) {
      this.render(ctx.getSnapshot());
    }
  }
}
