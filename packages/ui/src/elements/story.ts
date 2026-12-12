import { escapeHtml } from "@honua/sdk";
import type { BBox } from "geojson";
import { buildPresetFromAttributes, parseCsvNumbers, parseDeclarativeFilter, prefersReducedMotion } from "../carto.js";
import { getFeatureId } from "../context.js";
import { btnHtml, parseCsvList } from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { BaseHTMLElement, HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

/**
 * `<honua-story-step>` — Declarative narrative chapter inside `<honua-story>`.
 * Specifies camera (`center`, `zoom`, `pitch`, `bearing`, `bounds`), cartographic `preset` + `field`,
 * chapter `filter`, visible `layers`, `highlight` feature ID, optional `basemap`, and `swipe-before`/`swipe-after`.
 */
export class HonuaStoryStepElement extends BaseHTMLElement {
  static readonly observedAttributes = [
    "title",
    "subtitle",
    "center",
    "zoom",
    "pitch",
    "bearing",
    "bounds",
    "preset",
    "field",
    "breaks",
    "palette",
    "filter",
    "layers",
    "highlight",
    "basemap",
    "swipe-before",
    "swipe-after",
    "active",
  ] as const;

  private headEl: HTMLDivElement | null = null;

  connectedCallback(): void {
    this.classList.add("honua-story-step");
    this.ensureHeader();
    this.addEventListener("click", this.onPick);
  }

  disconnectedCallback(): void {
    this.removeEventListener("click", this.onPick);
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return;
    if (name === "title" || name === "subtitle") {
      this.ensureHeader();
    } else if (name === "active") {
      const isAct = this.hasAttribute("active");
      this.classList.toggle("is-active", isAct);
      this.setAttribute("aria-current", isAct ? "step" : "false");
    }
  }

  private readonly onPick = (): void => {
    this.dispatchEvent(
      new CustomEvent("honua:story-step-select", {
        bubbles: true,
        composed: true,
        detail: { step: this },
      }),
    );
  };

  private ensureHeader(): void {
    const title = this.getAttribute("title");
    const subtitle = this.getAttribute("subtitle");
    if (!title && !subtitle) return;
    if (!this.headEl) {
      this.headEl = document.createElement("div");
      this.headEl.className = "honua-story-step-head";
      this.prepend(this.headEl);
    }
    this.headEl.innerHTML = `${title ? `<h4 class="honua-story-step-title">${escapeHtml(title)}</h4>` : ""}${subtitle ? `<p class="honua-story-step-sub">${escapeHtml(subtitle)}</p>` : ""}`;
  }
}

/**
 * `<honua-story>` — Declarative scrollytelling & stepped story map orchestrator.
 * Supports both scroll-triggered (`IntersectionObserver`) and Next / Prev / chapter-pill navigation.
 * Transitioning chapters flies `<honua-map>`, swaps cartographic presets/layers/swipe, applies a
 * keyed `story` filter, highlights the featured asset, and updates all bound KPIs/charts/legend/grid.
 */
export class HonuaStoryElement extends HonuaBaseElement {
  static readonly observedAttributes = ["active", "mode", "label", ...HONUA_COUPLING_ATTRIBUTES] as const;

  private navEl: HTMLDivElement | null = null;
  private activeIdx = 0;
  private observer: IntersectionObserver | null = null;
  private initDone = false;
  private camDone = false;
  private lastN = -1;

  constructor() {
    super("story");
  }

  get activeIndex(): number {
    return this.activeIdx;
  }

  get steps(): HonuaStoryStepElement[] {
    return Array.from(this.querySelectorAll<HonuaStoryStepElement>("honua-story-step"));
  }

  goTo(index: number): void {
    const list = this.steps;
    if (list.length === 0) return;
    const clamped = Math.max(0, Math.min(list.length - 1, Math.floor(index)));
    this.activeIdx = clamped;
    this.applyStep(clamped);
    this.renderNav();
  }

  next(): void {
    this.goTo(this.activeIdx + 1);
  }

  prev(): void {
    this.goTo(this.activeIdx - 1);
  }

  protected override onConnected(): void {
    this.classList.add("honua-story");
    const initialAttr = this.gn("active");
    if (initialAttr !== null) this.activeIdx = Math.max(0, Math.floor(initialAttr));

    this.addEventListener("honua:story-step-select", this.onStep as EventListener);
    this.ensureNav();
    this.watchScroll();
  }

  protected override onDisconnected(): void {
    this.removeEventListener("honua:story-step-select", this.onStep as EventListener);
    this.observer?.disconnect();
    this.observer = null;
    this.initDone = false;
    this.camDone = false;
    this.lastN = -1;
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "active" && newValue !== null) {
      const idx = Number(newValue);
      if (Number.isFinite(idx) && Math.floor(idx) !== this.activeIdx) {
        this.goTo(idx);
      }
    } else if (name === "mode") {
      this.watchScroll();
    } else if (name === "label") {
      this.renderNav();
    }
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    this.ensureNav();
    const list = this.steps;
    if (list.length === 0) return;

    const featureCountChanged = snapshot.allFeatures.length !== this.lastN && snapshot.allFeatures.length > 0;
    if (!this.initDone || featureCountChanged) {
      this.lastN = snapshot.allFeatures.length;
      this.initDone = true;
      this.applyStep(Math.min(this.activeIdx, list.length - 1));
    }
    this.renderNav();
  }

  private readonly onStep = (ev: Event): void => {
    const step = (ev as CustomEvent<{ step: HonuaStoryStepElement }>).detail?.step;
    if (!step) return;
    const idx = this.steps.indexOf(step);
    if (idx >= 0 && idx !== this.activeIdx) {
      this.goTo(idx);
    }
  };

  private ensureNav(): void {
    if (this.navEl && this.navEl.parentElement === this) return;
    const nav = document.createElement("div");
    nav.className = "honua-story-nav";
    this.prepend(nav);
    this.navEl = nav;
  }

  private renderNav(): void {
    if (!this.navEl) return;
    const list = this.steps;
    const label = this.ga("label") ?? "Story Chapters";
    const total = list.length;
    const idx = Math.max(0, Math.min(this.activeIdx, Math.max(0, total - 1)));

    const pills = list
      .map((step, i) => {
        const title = step.getAttribute("title") ?? `Chapter ${i + 1}`;
        return `<button type="button" class="honua-story-pill${i === idx ? " is-active" : ""}" data-story-idx="${i}" aria-current="${i === idx ? "step" : "false"}" title="${escapeHtml(title)}" >${i + 1}</button>`;
      })
      .join("");

    this.navEl.innerHTML = `<div class="honua-story-nav-head"><span class="honua-panel-title">${escapeHtml(label)}</span><span class="honua-panel-meta">${total > 0 ? `${idx + 1} / ${total}` : "0 / 0"}</span></div><div class="honua-story-nav-controls">${btnHtml("honua-btn-sm", `data-story-prev ${idx <= 0 ? "disabled" : ""}`, "Prev")}<div class="honua-story-pills" role="tablist" aria-label="Story chapters">${pills}</div>${btnHtml("honua-btn-sm honua-btn-primary", `data-story-next ${idx >= total - 1 ? "disabled" : ""}`, "Next")}</div>`;

    this.on("[data-story-prev]", () => this.prev());
    this.on("[data-story-next]", () => this.next());
    this.on<HTMLButtonElement>("[data-story-idx]", (btn) => {
      const target = Number(btn.dataset.storyIdx);
      if (Number.isFinite(target)) this.goTo(target);
    });
  }

  private watchScroll(): void {
    this.observer?.disconnect();
    this.observer = null;
    const list = this.steps;
    if (this.ga("mode") === "manual" || typeof IntersectionObserver === "undefined" || !list.length) return;
    this.observer = new IntersectionObserver(
      (entries) => {
        let [bestIdx, bestRatio] = [-1, 0];
        for (const e of entries) {
          if (e.isIntersecting && e.intersectionRatio > bestRatio) {
            const idx = this.steps.indexOf(e.target as HonuaStoryStepElement);
            if (idx >= 0) [bestIdx, bestRatio] = [idx, e.intersectionRatio];
          }
        }
        if (bestIdx >= 0 && bestIdx !== this.activeIdx) this.goTo(bestIdx);
      },
      { threshold: [0.55, 0.75] },
    );
    list.forEach((s) => this.observer?.observe(s));
  }

  private applyStep(index: number): void {
    const list = this.steps;
    const step = list[index];
    if (!step) return;
    list.forEach((s, i) => (i === index ? s.setAttribute("active", "") : s.removeAttribute("active")));

    const ctx = this.cx;
    if (!ctx) return;
    const snap = ctx.getSnapshot();
    const a = (k: string) => step.getAttribute(k);
    const title = a("title") ?? `Chapter ${index + 1}`;
    const o = this.ao;
    const fA = a("filter");
    const pf = parseDeclarativeFilter(fA);
    ctx.setFilter("story", pf, { ...o, label: pf ? `Chapter: ${fA?.trim()}` : undefined });
    const preset = buildPresetFromAttributes(
      a("preset"),
      a("field") ?? snap.colorField,
      snap.allFeatures,
      a("breaks"),
      a("palette"),
      snap.categoryColors,
    );
    if (preset) ctx.setVisualization(preset, o);
    const lA = a("layers");
    if (lA) {
      const w = new Set(parseCsvList(lA));
      const all = w.has("all") || w.has("*");
      for (const l of snap.layers) if (l.kind !== "primary") ctx.toggleLayer(l.id, all || w.has(l.id), o);
    }
    const bm = a("basemap");
    if (bm) ctx.setBasemap(bm, o);
    const [sb, sa] = [a("swipe-before"), a("swipe-after")];
    if (sb && sa) ctx.setSwipe({ active: true, beforeLayerId: sb, afterLayerId: sa, position: 50 }, o);
    else if (snap.swipe?.active) ctx.setSwipe(null, o);
    const hid = a("highlight");
    if (hid) {
      const t = snap.allFeatures.find((f, i) => getFeatureId(f, i) === hid);
      if (t) ctx.selectFeature(t, { ...o, openDrawer: false });
    } else if (snap.selectedFeatureId) ctx.selectFeature(null, { ...o, openDrawer: false });
    const num = (k: string) => {
      const r = a(k);
      return r !== null && Number.isFinite(Number(r)) ? Number(r) : undefined;
    };
    const [ctr, bnd, zoom, pitch, bearing] = [
      parseCsvNumbers(a("center")),
      parseCsvNumbers(a("bounds")),
      num("zoom"),
      num("pitch"),
      num("bearing"),
    ];
    if (bnd.length === 4 || ctr.length === 2 || zoom !== undefined || pitch !== undefined || bearing !== undefined) {
      const instant = !this.camDone || prefersReducedMotion();
      this.camDone = true;
      ctx.setCamera(
        {
          ...(ctr.length === 2 ? { center: [ctr[0], ctr[1]] as const } : {}),
          ...(bnd.length === 4 ? { bounds: [bnd[0], bnd[1], bnd[2], bnd[3]] as BBox } : {}),
          ...(zoom !== undefined ? { zoom } : {}),
          ...(pitch !== undefined ? { pitch } : {}),
          ...(bearing !== undefined ? { bearing } : {}),
          duration: instant ? 0 : 650,
        },
        o,
      );
    }
    ctx.setStoryStep({ activeIndex: index, totalSteps: list.length, title }, o);
    this.emit("honua:story-step", { index, title, step });
  }
}
