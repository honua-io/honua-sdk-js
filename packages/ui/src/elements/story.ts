import { escapeHtml } from "@honua/sdk";
import type { BBox } from "geojson";
import { buildPresetFromAttributes, parseCsvNumbers, parseDeclarativeFilter, prefersReducedMotion } from "../carto.js";
import { getFeatureId } from "../context.js";
import { parseCsvList } from "../format.js";
import type { CameraState, ExplorationSnapshot } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

const BaseHTMLElement: typeof HTMLElement =
  typeof HTMLElement !== "undefined" ? HTMLElement : (class {} as unknown as typeof HTMLElement);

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
    this.addEventListener("click", this.handleSelectClick);
  }

  disconnectedCallback(): void {
    this.removeEventListener("click", this.handleSelectClick);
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

  private readonly handleSelectClick = (): void => {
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
    this.headEl.innerHTML = `
      ${title ? `<h4 class="honua-story-step-title">${escapeHtml(title)}</h4>` : ""}
      ${subtitle ? `<p class="honua-story-step-sub">${escapeHtml(subtitle)}</p>` : ""}
    `;
  }
}

/**
 * `<honua-story>` — Declarative scrollytelling & stepped story map orchestrator.
 * Supports both scroll-triggered (`IntersectionObserver`) and Next / Prev / chapter-pill navigation.
 * Transitioning chapters flies `<honua-map>`, swaps cartographic presets/layers/swipe, applies a
 * keyed `story` filter, highlights the featured asset, and updates all bound KPIs/charts/legend/grid.
 */
export class HonuaStoryElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "active",
    "mode",
    "label",
    ...HONUA_COUPLING_ATTRIBUTES,
    "source",
    "for",
    "exploration",
    "map",
  ] as const;

  private navEl: HTMLDivElement | null = null;
  private activeIdx = 0;
  private observer: IntersectionObserver | null = null;
  private initialApplied = false;
  private hasAppliedCamera = false;
  private lastFeatureCount = -1;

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
    const initialAttr = Number(this.getAttribute("active"));
    if (Number.isFinite(initialAttr) && this.getAttribute("active") !== null) {
      this.activeIdx = Math.max(0, Math.floor(initialAttr));
    }

    this.addEventListener("honua:story-step-select", this.handleStepClick as EventListener);
    this.ensureNav();
    this.setupScrollObserver();
  }

  protected override onDisconnected(): void {
    this.removeEventListener("honua:story-step-select", this.handleStepClick as EventListener);
    this.observer?.disconnect();
    this.observer = null;
    this.initialApplied = false;
    this.hasAppliedCamera = false;
    this.lastFeatureCount = -1;
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "active" && newValue !== null) {
      const idx = Number(newValue);
      if (Number.isFinite(idx) && Math.floor(idx) !== this.activeIdx) {
        this.goTo(idx);
      }
    } else if (name === "mode") {
      this.setupScrollObserver();
    } else if (name === "label") {
      this.renderNav();
    }
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    this.ensureNav();
    const list = this.steps;
    if (list.length === 0) return;

    const featureCountChanged =
      snapshot.allFeatures.length !== this.lastFeatureCount && snapshot.allFeatures.length > 0;
    if (!this.initialApplied || featureCountChanged) {
      this.lastFeatureCount = snapshot.allFeatures.length;
      this.initialApplied = true;
      this.applyStep(Math.min(this.activeIdx, list.length - 1));
    }
    this.renderNav();
  }

  private readonly handleStepClick = (ev: Event): void => {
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
    const label = this.getAttribute("label") ?? "Story Chapters";
    const total = list.length;
    const idx = Math.max(0, Math.min(this.activeIdx, Math.max(0, total - 1)));

    const pills = list
      .map((step, i) => {
        const title = step.getAttribute("title") ?? `Chapter ${i + 1}`;
        return `
          <button
            type="button"
            class="honua-story-pill${i === idx ? " is-active" : ""}"
            data-story-idx="${i}"
            aria-current="${i === idx ? "step" : "false"}"
            title="${escapeHtml(title)}"
          >${i + 1}</button>
        `;
      })
      .join("");

    this.navEl.innerHTML = `
      <div class="honua-story-nav-head">
        <span class="honua-panel-title">${escapeHtml(label)}</span>
        <span class="honua-panel-meta">${total > 0 ? `${idx + 1} / ${total}` : "0 / 0"}</span>
      </div>
      <div class="honua-story-nav-controls">
        <button type="button" class="honua-btn" data-story-prev ${idx <= 0 ? "disabled" : ""} style="height:26px;padding:0 9px">Prev</button>
        <div class="honua-story-pills" role="tablist" aria-label="Story chapters">${pills}</div>
        <button type="button" class="honua-btn honua-btn-primary" data-story-next ${idx >= total - 1 ? "disabled" : ""} style="height:26px;padding:0 9px">Next</button>
      </div>
    `;

    this.navEl.querySelector("[data-story-prev]")?.addEventListener("click", () => this.prev());
    this.navEl.querySelector("[data-story-next]")?.addEventListener("click", () => this.next());
    this.navEl.querySelectorAll<HTMLButtonElement>("[data-story-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = Number(btn.dataset.storyIdx);
        if (Number.isFinite(target)) this.goTo(target);
      });
    });
  }

  private setupScrollObserver(): void {
    this.observer?.disconnect();
    this.observer = null;
    if (this.getAttribute("mode") === "manual" || typeof IntersectionObserver === "undefined") return;
    const list = this.steps;
    if (list.length === 0) return;

    this.observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const idx = this.steps.indexOf(entry.target as HonuaStoryStepElement);
            if (idx >= 0) {
              bestRatio = entry.intersectionRatio;
              bestIdx = idx;
            }
          }
        }
        if (bestIdx >= 0 && bestIdx !== this.activeIdx) {
          this.goTo(bestIdx);
        }
      },
      { threshold: [0.55, 0.75] },
    );

    for (const step of list) {
      this.observer.observe(step);
    }
  }

  private applyStep(index: number): void {
    const list = this.steps;
    const step = list[index];
    if (!step) return;

    for (let i = 0; i < list.length; i += 1) {
      if (i === index) {
        list[i].setAttribute("active", "");
      } else {
        list[i].removeAttribute("active");
      }
    }

    const ctx = this.explorationContext;
    if (!ctx) return;
    const snap = ctx.getSnapshot();
    const title = step.getAttribute("title") ?? `Chapter ${index + 1}`;

    // 1. Keyed story filter clause (clears previous story filter when omitted)
    const filterAttr = step.getAttribute("filter");
    const parsedFilter = parseDeclarativeFilter(filterAttr);
    ctx.setFilter("story", parsedFilter, {
      actorId: this.actorId,
      label: parsedFilter ? `Chapter: ${filterAttr?.trim()}` : undefined,
    });

    // 2. Cartographic visualization preset
    const presetAttr = step.getAttribute("preset");
    if (presetAttr) {
      const preset = buildPresetFromAttributes(
        presetAttr,
        step.getAttribute("field") ?? snap.colorField,
        snap.allFeatures,
        step.getAttribute("breaks"),
        step.getAttribute("palette"),
        snap.categoryColors,
      );
      if (preset) {
        ctx.setVisualization(preset, { actorId: this.actorId });
      }
    }

    // 3. Layer visibility toggles
    const layersAttr = step.getAttribute("layers");
    if (layersAttr) {
      const wanted = new Set(parseCsvList(layersAttr));
      const showAll = wanted.has("all") || wanted.has("*");
      for (const layer of snap.layers) {
        if (layer.kind === "primary") continue;
        ctx.toggleLayer(layer.id, showAll || wanted.has(layer.id), { actorId: this.actorId });
      }
    }

    // 4. Optional chapter basemap
    const basemapAttr = step.getAttribute("basemap");
    if (basemapAttr) {
      ctx.setBasemap(basemapAttr, { actorId: this.actorId });
    }

    // 5. Optional before/after swipe comparison
    const swipeBefore = step.getAttribute("swipe-before");
    const swipeAfter = step.getAttribute("swipe-after");
    if (swipeBefore && swipeAfter) {
      ctx.setSwipe(
        { active: true, beforeLayerId: swipeBefore, afterLayerId: swipeAfter, position: 50 },
        { actorId: this.actorId },
      );
    } else if (snap.swipe?.active) {
      ctx.setSwipe(null, { actorId: this.actorId });
    }

    // 6. Highlight featured asset
    const highlightId = step.getAttribute("highlight");
    if (highlightId) {
      const target = snap.allFeatures.find((f, i) => getFeatureId(f, i) === highlightId) ?? null;
      if (target) {
        ctx.selectFeature(target, { actorId: this.actorId, openDrawer: false });
      }
    } else if (snap.selectedFeatureId) {
      ctx.selectFeature(null, { actorId: this.actorId, openDrawer: false });
    }

    // 7. Camera transition (center/zoom/pitch/bearing/bounds)
    const centerNums = parseCsvNumbers(step.getAttribute("center"));
    const boundsNums = parseCsvNumbers(step.getAttribute("bounds"));
    const zoomAttr = step.getAttribute("zoom");
    const pitchAttr = step.getAttribute("pitch");
    const bearingAttr = step.getAttribute("bearing");
    const zoom = zoomAttr !== null && Number.isFinite(Number(zoomAttr)) ? Number(zoomAttr) : undefined;
    const pitch = pitchAttr !== null && Number.isFinite(Number(pitchAttr)) ? Number(pitchAttr) : undefined;
    const bearing = bearingAttr !== null && Number.isFinite(Number(bearingAttr)) ? Number(bearingAttr) : undefined;

    if (
      boundsNums.length === 4 ||
      centerNums.length === 2 ||
      zoom !== undefined ||
      pitch !== undefined ||
      bearing !== undefined
    ) {
      const instant = !this.hasAppliedCamera || prefersReducedMotion();
      this.hasAppliedCamera = true;
      const cam: CameraState = {
        ...(centerNums.length === 2 ? { center: [centerNums[0], centerNums[1]] as const } : {}),
        ...(boundsNums.length === 4
          ? { bounds: [boundsNums[0], boundsNums[1], boundsNums[2], boundsNums[3]] as BBox }
          : {}),
        ...(zoom !== undefined ? { zoom } : {}),
        ...(pitch !== undefined ? { pitch } : {}),
        ...(bearing !== undefined ? { bearing } : {}),
        duration: instant ? 0 : 650,
      };
      ctx.setCamera(cam, { actorId: this.actorId });
    }

    ctx.setStoryStep({ activeIndex: index, totalSteps: list.length, title }, { actorId: this.actorId });

    this.dispatchEvent(
      new CustomEvent("honua:story-step", {
        bubbles: true,
        composed: true,
        detail: { index, title, step },
      }),
    );
  }
}
