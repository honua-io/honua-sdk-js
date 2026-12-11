import { escapeHtml } from "@honua/sdk";
import { formatLabel } from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

/**
 * `<honua-swipe before="..." after="...">` — Declarative split-screen before/after layer comparison slider
 * synced reactively to `ExplorationContext.swipe` and `<honua-map>`.
 */
export class HonuaSwipeElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "before",
    "after",
    "before-label",
    "after-label",
    "position",
    "active",
    "label",
    ...HONUA_COUPLING_ATTRIBUTES,
    "source",
    "for",
    "exploration",
    "map",
  ] as const;

  private position = 50;
  private active = true;
  private syncedInitial = false;

  constructor() {
    super("swipe");
  }

  protected override onConnected(): void {
    const posAttr = Number(this.getAttribute("position"));
    if (Number.isFinite(posAttr) && this.getAttribute("position") !== null) {
      this.position = Math.max(0, Math.min(100, posAttr));
    }
    if (this.getAttribute("active") === "false") {
      this.active = false;
    }
    if (this.explorationContext) {
      const snap = this.explorationContext.getSnapshot();
      if (snap.swipe === null && !snap.story) {
        this.syncSwipeToContext();
      }
    }
  }

  protected override onDisconnected(): void {
    this.syncedInitial = false;
    if (this.explorationContext && !this.explorationContext.isDisposed) {
      this.explorationContext.setSwipe(null, { actorId: this.actorId });
    }
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "position" && newValue !== null) {
      const n = Number(newValue);
      if (Number.isFinite(n)) this.position = Math.max(0, Math.min(100, n));
    } else if (name === "active") {
      this.active = newValue !== "false";
    }
    this.syncSwipeToContext();
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    if (!this.syncedInitial) {
      this.syncedInitial = true;
      // Only push initial swipe when no external actor (e.g. <honua-story>) already owns swipe state
      if (snapshot.swipe === null && !snapshot.story) {
        this.syncSwipeToContext();
      }
    }

    const beforeId = this.getAttribute("before") ?? snapshot.swipe?.beforeLayerId ?? "";
    const afterId = this.getAttribute("after") ?? snapshot.swipe?.afterLayerId ?? "";
    const isActive = Boolean(snapshot.swipe?.active);
    this.active = isActive;
    const pos = snapshot.swipe ? snapshot.swipe.position : this.position;

    const beforeLayer = snapshot.layers.find((l) => l.id === beforeId);
    const afterLayer = snapshot.layers.find((l) => l.id === afterId);
    const beforeLabel =
      this.getAttribute("before-label") ?? beforeLayer?.label ?? (beforeId ? formatLabel(beforeId) : "Before");
    const afterLabel =
      this.getAttribute("after-label") ?? afterLayer?.label ?? (afterId ? formatLabel(afterId) : "After");
    const title = this.getAttribute("label") ?? "Compare Layers";
    const ready = Boolean(beforeId && afterId);

    this.innerHTML = `
      <section class="honua-panel">
        <div class="honua-panel-header">
          <h3 class="honua-panel-title">${escapeHtml(title)}</h3>
          <button type="button" class="honua-btn ${isActive ? "honua-btn-primary" : ""}" data-swipe-toggle ${ready ? "" : "disabled"} style="height:24px;padding:0 8px;font-size:11px">
            ${isActive ? "Split On" : "Split Off"}
          </button>
        </div>
        <div class="honua-swipe-body">
          <div class="honua-swipe-labels">
            <span>${escapeHtml(beforeLabel)} (${Math.round(pos)}%)</span>
            <span>${escapeHtml(afterLabel)} (${Math.round(100 - pos)}%)</span>
          </div>
          <input
            type="range"
            class="honua-range"
            data-swipe-range
            min="0"
            max="100"
            step="1"
            value="${Math.round(pos)}"
            aria-label="Layer comparison split position"
            ${ready && isActive ? "" : "disabled"}
          />
        </div>
      </section>
    `;

    this.querySelector("[data-swipe-toggle]")?.addEventListener("click", () => {
      this.active = !isActive;
      this.syncSwipeToContext();
    });

    const rangeEl = this.querySelector<HTMLInputElement>("[data-swipe-range]");
    rangeEl?.addEventListener("input", () => {
      const n = Number(rangeEl.value);
      if (!Number.isFinite(n)) return;
      this.position = Math.max(0, Math.min(100, n));
      this.active = true;
      this.syncSwipeToContext();
    });
  }

  private syncSwipeToContext(): void {
    const beforeId = this.getAttribute("before") ?? "";
    const afterId = this.getAttribute("after") ?? "";
    if (!this.explorationContext || !this.canPublish("swipe") || !beforeId || !afterId) return;
    this.explorationContext.setSwipe(
      {
        active: this.active,
        beforeLayerId: beforeId,
        afterLayerId: afterId,
        position: this.position,
      },
      { actorId: this.actorId },
    );
  }
}
