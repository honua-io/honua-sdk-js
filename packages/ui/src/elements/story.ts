import { escapeHtml } from "@honua/sdk";
import type { BBox } from "geojson";
import { buildPresetFromAttributes, parseCsvNumbers, prefersReducedMotion } from "../cartography.js";
import { getFeatureId } from "../context.js";
import { btnHtml, parseCsvList, readFilter } from "../format.js";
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

  #headEl: HTMLDivElement | null = null;

  connectedCallback(): void {
    this.classList.add("honua-story-step");
    this.#ensureHeader();
    this.addEventListener("click", this.#onPick);
  }

  disconnectedCallback(): void {
    this.removeEventListener("click", this.#onPick);
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return;
    if (name === "title" || name === "subtitle") {
      this.#ensureHeader();
    } else if (name === "active") {
      const isAct = this.hasAttribute("active");
      this.classList.toggle("is-active", isAct);
      this.setAttribute("aria-current", isAct ? "step" : "false");
    }
  }

  readonly #onPick = (): void => {
    this.dispatchEvent(
      new CustomEvent("honua:story-step-select", {
        bubbles: true,
        composed: true,
        detail: { step: this },
      }),
    );
  };

  #ensureHeader(): void {
    const title = this.getAttribute("title");
    const subtitle = this.getAttribute("subtitle");
    if (!title && !subtitle) {
      this.#headEl?.remove();
      this.#headEl = null;
      return;
    }
    if (!this.#headEl) {
      this.#headEl = document.createElement("div");
      this.#headEl.className = "honua-story-step-head";
      this.prepend(this.#headEl);
    }
    this.#headEl.innerHTML = `${title ? `<h4 class="honua-story-step-title">${escapeHtml(title)}</h4>` : ""}${subtitle ? `<p class="honua-story-step-sub">${escapeHtml(subtitle)}</p>` : ""}`;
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

  #navEl: HTMLDivElement | null = null;
  #activeIdx = 0;
  #observer: IntersectionObserver | null = null;
  #initDone = false;
  #camDone = false;
  #lastN = -1;
  #sourceId: string | null = null;
  /** The fields of the source, or null until its first read is over. */
  #fields: ExplorationSnapshot["fields"] | null = null;

  constructor() {
    super("story");
  }

  get activeIndex(): number {
    return this.#activeIdx;
  }

  get steps(): HonuaStoryStepElement[] {
    return Array.from(this.querySelectorAll<HonuaStoryStepElement>("honua-story-step"));
  }

  goTo(index: number): void {
    const list = this.steps;
    if (list.length === 0) return;
    const clamped = Math.max(0, Math.min(list.length - 1, Math.floor(index)));
    this.#activeIdx = clamped;
    this.#applyStep(clamped);
    this.#renderNav();
  }

  next(): void {
    this.goTo(this.#activeIdx + 1);
  }

  prev(): void {
    this.goTo(this.#activeIdx - 1);
  }

  protected override onConnected(): void {
    this.classList.add("honua-story");
    const initialAttr = this.gn("active");
    if (initialAttr !== null) this.#activeIdx = Math.max(0, Math.floor(initialAttr));

    this.addEventListener("honua:story-step-select", this.#onStep as EventListener);
    this.#ensureNav();
    this.#watchScroll();
  }

  protected override onDisconnected(): void {
    this.removeEventListener("honua:story-step-select", this.#onStep as EventListener);
    this.#observer?.disconnect();
    this.#observer = null;
    this.#initDone = false;
    this.#camDone = false;
    this.#lastN = -1;
    this.#sourceId = null;
    this.#fields = null;
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "active" && newValue !== null && newValue.trim() !== "") {
      const idx = Number(newValue);
      if (Number.isFinite(idx) && Math.floor(idx) !== this.#activeIdx) this.goTo(idx);
    } else if (name === "mode") this.#watchScroll();
    else if (name === "label") this.#renderNav();
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    this.#ensureNav();
    const list = this.steps;
    if (list.length === 0) return;

    const featureCountChanged = snapshot.allFeatures.length !== this.#lastN && snapshot.allFeatures.length > 0;
    if (this.#learnFields(snapshot) || !this.#initDone || featureCountChanged) {
      this.#lastN = snapshot.allFeatures.length;
      this.#initDone = true;
      this.#applyStep(Math.min(this.#activeIdx, list.length - 1));
    }
    this.#renderNav();
  }

  /**
   * Learn the fields of a source once, and say whether that happened. A filter without matches can leave no fields to
   * look at, so they are never forgotten before the source changes.
   */
  #learnFields({ sourceId, fields, loading, error, allFeatures }: ExplorationSnapshot): boolean {
    if (sourceId !== this.#sourceId) {
      [this.#sourceId, this.#fields] = [sourceId, null];
      this.cx?.setFilter("story", null, this.ao);
    }
    const isOver = !loading && !error && (sourceId || allFeatures.length);
    if (!isOver || this.#fields?.length || (this.#fields && !fields.length)) return false;
    if (!fields.length && !allFeatures.length) return false;
    this.#fields = fields;
    return true;
  }

  readonly #onStep = (ev: Event): void => {
    const step = (ev as CustomEvent<{ step: HonuaStoryStepElement }>).detail?.step;
    if (!step) return;
    const idx = this.steps.indexOf(step);
    if (idx >= 0 && idx !== this.#activeIdx) this.goTo(idx);
  };

  #ensureNav(): void {
    if (this.#navEl && this.#navEl.parentElement === this) return;
    const nav = document.createElement("div");
    nav.className = "honua-story-nav";
    this.prepend(nav);
    this.#navEl = nav;
  }

  #renderNav(): void {
    if (!this.#navEl) return;
    const list = this.steps;
    const label = this.ga("label") ?? "Story Chapters";
    const total = list.length;
    const idx = Math.max(0, Math.min(this.#activeIdx, Math.max(0, total - 1)));

    const pills = list
      .map((step, i) => {
        const title = step.getAttribute("title") ?? `Chapter ${i + 1}`;
        return `<button type="button" class="honua-story-pill${i === idx ? " is-active" : ""}" data-story-idx="${i}" aria-current="${i === idx ? "step" : "false"}" title="${escapeHtml(title)}" >${i + 1}</button>`;
      })
      .join("");

    this.paint(
      `<div class="honua-story-nav-head"><span class="honua-panel-title">${escapeHtml(label)}</span><span class="honua-panel-meta">${total > 0 ? `${idx + 1} / ${total}` : "0 / 0"}</span></div><div class="honua-story-nav-controls">${btnHtml("honua-btn-sm", `data-story-prev ${idx <= 0 ? "disabled" : ""}`, "Prev")}<div class="honua-story-pills" role="tablist" aria-label="Story chapters">${pills}</div>${btnHtml("honua-btn-sm honua-btn-primary", `data-story-next ${idx >= total - 1 ? "disabled" : ""}`, "Next")}</div>`,
      this.#navEl,
    );

    this.on("[data-story-prev]", () => this.prev());
    this.on("[data-story-next]", () => this.next());
    this.on<HTMLButtonElement>("[data-story-idx]", (btn) => {
      const target = Number(btn.dataset.storyIdx);
      if (Number.isFinite(target)) this.goTo(target);
    });
    this.refreshChrome();
  }

  #watchScroll(): void {
    this.#observer?.disconnect();
    this.#observer = null;
    const list = this.steps;
    if (this.ga("mode") === "manual" || typeof IntersectionObserver === "undefined" || !list.length) return;
    this.#observer = new IntersectionObserver(
      (entries) => {
        let [bestIdx, bestRatio] = [-1, 0];
        for (const e of entries) {
          if (e.isIntersecting && e.intersectionRatio > bestRatio) {
            const idx = this.steps.indexOf(e.target as HonuaStoryStepElement);
            if (idx >= 0) [bestIdx, bestRatio] = [idx, e.intersectionRatio];
          }
        }
        if (bestIdx >= 0 && bestIdx !== this.#activeIdx) this.goTo(bestIdx);
      },
      { threshold: [0.55, 0.75] },
    );
    list.forEach((s) => this.#observer?.observe(s));
  }

  #applyStep(index: number): void {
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
    const [readable, problem] = readFilter(fA, this.#fields ?? []);
    // The type of a value depends on its field, so a filter waits until the fields are known.
    const pf = this.#fields ? readable : null;
    step.querySelector(":scope > .honua-error")?.remove();
    step.insertAdjacentHTML("afterbegin", problem);
    ctx.setFilter("story", pf, { ...o, label: pf ? `Chapter: ${fA?.trim()}` : undefined });
    const preset = buildPresetFromAttributes(a("preset"), {
      field: a("field") ?? snap.colorField,
      breaksAttr: a("breaks"),
      paletteAttr: a("palette"),
    });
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
      const t = snap.allFeatures.find((f) => getFeatureId(f) === hid);
      if (t) ctx.selectFeature(t, { ...o, openDrawer: false });
    } else if (snap.selectedFeatureId) ctx.selectFeature(null, { ...o, openDrawer: false });
    const angles = ["zoom", "pitch", "bearing"]
      .map((name) => {
        const raw = a(name);
        return [name, raw === null || raw.trim() === "" ? Number.NaN : Number(raw)] as const;
      })
      .filter(([, value]) => Number.isFinite(value));
    const [center, bounds] = [parseCsvNumbers(a("center")), parseCsvNumbers(a("bounds"))];
    const camera = {
      ...(center.length === 2 ? { center: center as [number, number] } : {}),
      ...(bounds.length === 4 ? { bounds: bounds as BBox } : {}),
      ...Object.fromEntries(angles),
    };
    if (Object.keys(camera).length) {
      const instant = !this.#camDone || prefersReducedMotion();
      this.#camDone = true;
      ctx.setCamera({ ...camera, duration: instant ? 0 : 650 }, o);
    }
    ctx.setStoryStep({ activeIndex: index, totalSteps: list.length, title }, o);
    this.emit("honua:story-step", { index, title, step });
  }
}
