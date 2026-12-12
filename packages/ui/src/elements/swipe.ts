import { escapeHtml } from "@honua/sdk";
import { btnHtml, formatLabel, panelHtml } from "../format.js";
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
  ] as const;

  private pos = 50;
  private act = true;
  private init = false;

  constructor() {
    super("swipe");
  }

  protected override onConnected(): void {
    const p = this.gn("position");
    if (p !== null) this.pos = Math.max(0, Math.min(100, p));
    if (this.ga("active") === "false") this.act = false;
    const s = this.cx?.getSnapshot();
    if (s && s.swipe === null && !s.story) this.sync();
  }

  protected override onDisconnected(): void {
    this.init = false;
    if (this.cx && !this.cx.isDisposed) this.cx.setSwipe(null, { actorId: this.actorId });
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "position" && newValue !== null) {
      const n = Number(newValue);
      if (Number.isFinite(n)) this.pos = Math.max(0, Math.min(100, n));
    } else if (name === "active") this.act = newValue !== "false";
    this.sync();
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    if (!this.init) {
      this.init = true;
      if (snapshot.swipe === null && !snapshot.story) this.sync();
    }
    const beforeId = this.ga("before") ?? snapshot.swipe?.beforeLayerId ?? "";
    const afterId = this.ga("after") ?? snapshot.swipe?.afterLayerId ?? "";
    const isActive = Boolean(snapshot.swipe?.active);
    this.act = isActive;
    const pos = snapshot.swipe ? snapshot.swipe.position : this.pos;
    const beforeLabel =
      this.ga("before-label") ??
      snapshot.layers.find((l) => l.id === beforeId)?.label ??
      (beforeId ? formatLabel(beforeId) : "Before");
    const afterLabel =
      this.ga("after-label") ??
      snapshot.layers.find((l) => l.id === afterId)?.label ??
      (afterId ? formatLabel(afterId) : "After");
    const title = this.ga("label") ?? "Compare Layers";
    const ready = Boolean(beforeId && afterId);
    this.innerHTML = panelHtml(
      escapeHtml(title),
      `<div class="honua-swipe-labels"><span>${escapeHtml(beforeLabel)} (${Math.round(pos)}%)</span><span>${escapeHtml(afterLabel)} (${Math.round(100 - pos)}%)</span></div><input type="range" class="honua-range" data-swipe-range min="0" max="100" step="1" value="${Math.round(pos)}" aria-label="Layer comparison split position" ${ready && isActive ? "" : "disabled"} />`,
      btnHtml(
        `honua-btn-sm ${isActive ? "honua-btn-primary" : ""}`,
        `data-swipe-toggle ${ready ? "" : "disabled"}`,
        isActive ? "Split On" : "Split Off",
      ),
      "honua-swipe-body",
    );
    this.on("[data-swipe-toggle]", () => {
      this.act = !isActive;
      this.sync();
    });
    this.on<HTMLInputElement>(
      "[data-swipe-range]",
      (el) => {
        const n = Number(el.value);
        if (!Number.isFinite(n)) return;
        this.pos = Math.max(0, Math.min(100, n));
        this.act = true;
        this.sync();
      },
      "input",
    );
  }

  private sync(): void {
    const beforeId = this.ga("before") ?? "";
    const afterId = this.ga("after") ?? "";
    if (!this.cx || !this.canPublish("swipe") || !beforeId || !afterId) return;
    this.cx.setSwipe({ active: this.act, beforeLayerId: beforeId, afterLayerId: afterId, position: this.pos }, this.ao);
  }
}
