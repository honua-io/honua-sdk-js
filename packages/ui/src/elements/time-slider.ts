import { escapeHtml, filter } from "@honua/sdk";
import { isTruthyAttr, parseCsvNumbers } from "../cartography.js";
import { btnHtml, formatLabel, panelHtml } from "../format.js";
import type { ExplorationSnapshot } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

type DomainValue = string | number;

function buildDomain(
  snapshot: ExplorationSnapshot,
  field: string,
  minAttr: string | null,
  maxAttr: string | null,
  stepAttr: string | null,
): DomainValue[] {
  const num = (v: string | null) => (v !== null && Number.isFinite(Number(v)) ? Number(v) : null);
  const [nMin, nMax, nStep] = [num(minAttr), num(maxAttr), num(stepAttr)];
  if (nMin !== null && nMax !== null && nMax >= nMin) {
    const step = nStep && nStep > 0 ? nStep : Math.max(1, (nMax - nMin) / 10);
    const ticks: number[] = [];
    for (let v = nMin; v <= nMax + 1e-9 && ticks.length < 256; v += step) ticks.push(Number(v.toFixed(6)));
    return ticks;
  }
  const nums = new Set<number>();
  const strs = new Set<string>();
  for (const f of snapshot.allFeatures) {
    const raw = (f.properties as Record<string, unknown> | null)?.[field];
    if (typeof raw === "number" && Number.isFinite(raw)) nums.add(raw);
    else if (typeof raw === "string" && raw !== "") strs.add(raw);
  }
  return nums.size >= strs.size && nums.size > 0
    ? [...nums].sort((a, b) => a - b)
    : [...strs].sort((a, b) => a.localeCompare(b));
}

/**
 * `<honua-time-slider>` — Declarative temporal scrubber with Play/Pause playback, optional `speeds="1,4,10"`
 * multiplier toggle, and range readout. Writes a `pinned: true` range filter clause (`time-slider`)
 * into `ExplorationContext` and cleanly pauses/disposes on disconnect.
 */
export class HonuaTimeSliderElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "field",
    "step",
    "min",
    "max",
    "mode",
    "interval",
    "speeds",
    "autoplay",
    "label",
    ...HONUA_COUPLING_ATTRIBUTES,
  ] as const;

  #domain: DomainValue[] = [];
  #cursor = -1;
  #playing = false;
  #timer: ReturnType<typeof setInterval> | null = null;
  #autoRan = false;
  #domKey = "";
  #spd = 1;

  constructor() {
    super("time-slider");
  }

  get playbackSpeed(): number {
    return this.#spd;
  }

  setSpeed(multiplier: number): void {
    if (!Number.isFinite(multiplier) || multiplier <= 0) return;
    this.#spd = multiplier;
    if (this.#playing) this.#startTimer();
    if (this.isConnected && this.cx) this.render(this.cx.getSnapshot());
  }

  #getSpeeds(): number[] {
    return parseCsvNumbers(this.ga("speeds")).filter((n) => n > 0);
  }

  #stepMs(): number {
    const iv = this.gn("interval");
    return Math.max(40, Math.round((iv && iv >= 120 ? iv : 850) / (this.#spd > 0 ? this.#spd : 1)));
  }

  #startTimer(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = setInterval(() => {
      if (!this.isConnected || !this.cx || this.#domain.length === 0) {
        this.pause();
        return;
      }
      this.#cursor = (this.#cursor + 1) % this.#domain.length;
      this.#setTimeFlt();
      this.render(this.cx.getSnapshot());
    }, this.#stepMs());
  }

  play(): void {
    if (this.#playing || this.#domain.length <= 1) return;
    if (this.#cursor < 0 || this.#cursor >= this.#domain.length - 1) {
      this.#cursor = 0;
      this.#setTimeFlt();
    }
    this.#playing = true;
    this.#startTimer();
    if (this.cx) this.render(this.cx.getSnapshot());
  }

  pause(): void {
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
    if (!this.#playing) return;
    this.#playing = false;
    if (this.isConnected && this.cx) this.render(this.cx.getSnapshot());
  }

  reset(): void {
    this.pause();
    this.#cursor = this.#domain.length - 1;
    this.cx?.setFilter("time-slider", null, this.ao);
    if (this.cx) this.render(this.cx.getSnapshot());
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return;
    if (name === "speeds") {
      const list = this.#getSpeeds();
      if (list.length > 0 && !list.includes(this.#spd)) this.#spd = list[0];
      if (this.#playing) this.#startTimer();
    } else if (name === "interval" && this.#playing) this.#startTimer();
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override onDisconnected(): void {
    this.pause();
    this.#autoRan = false;
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const field = this.ga("field") ?? "date";
    const label = this.ga("label") ?? formatLabel(field);
    const nextDomain = buildDomain(snapshot, field, this.ga("min"), this.ga("max"), this.ga("step"));
    const domainKey = nextDomain.join("|");
    if (domainKey !== this.#domKey) {
      this.#domKey = domainKey;
      this.#domain = nextDomain;
      if (this.#cursor < 0 || this.#cursor >= this.#domain.length) this.#cursor = Math.max(0, this.#domain.length - 1);
    }
    const speeds = this.#getSpeeds();
    if (speeds.length > 0 && !speeds.includes(this.#spd)) this.#spd = speeds[0];
    if (!this.#autoRan && isTruthyAttr(this, "autoplay") && this.#domain.length > 1) {
      this.#autoRan = true;
      this.#cursor = 0;
      this.#setTimeFlt();
      this.play();
      return;
    }
    const canFilter = snapshot.capabilities.filter && this.canPublish("filters") && this.#domain.length > 0;
    const idx = Math.max(0, Math.min(this.#cursor, Math.max(0, this.#domain.length - 1)));
    const mode = (this.ga("mode") ?? "cumulative").toLowerCase();
    const startVal = mode === "window" ? this.#domain[idx] : this.#domain[0];
    const endVal = this.#domain[idx];
    const hasActiveClause = Boolean(snapshot.filterClauses["time-slider"]);
    const rangeText =
      this.#domain.length === 0
        ? "No temporal data"
        : mode === "window" || startVal === endVal
          ? String(endVal)
          : `${String(startVal)} → ${String(endVal)}`;
    const speedBtn =
      speeds.length > 0
        ? btnHtml(
            "honua-btn-ghost honua-btn-sm",
            'data-time-speed aria-label="Playback speed" style="font-family:var(--honua-mono)"',
            `${this.#spd}x`,
          )
        : "";
    this.innerHTML = panelHtml(
      escapeHtml(label),
      `<div class="honua-time-controls">${btnHtml(this.#playing ? "honua-btn-primary" : "", `data-time-toggle ${canFilter ? "" : "disabled"} aria-label="${this.#playing ? "Pause playback" : "Play timeline"}"`, this.#playing ? "Pause" : "Play")}${speedBtn}<input type="range" class="honua-range" data-time-range min="0" max="${Math.max(0, this.#domain.length - 1)}" step="1" value="${idx}" aria-label="${escapeHtml(label)} range" ${canFilter ? "" : "disabled"} />${hasActiveClause ? btnHtml("honua-btn-ghost honua-btn-sm", "data-time-reset", "All") : ""}</div>${this.#domain.length > 1 ? `<div class="honua-time-bounds"><span>${escapeHtml(String(this.#domain[0]))}</span><span>${snapshot.features.length} active</span><span>${escapeHtml(String(this.#domain[this.#domain.length - 1]))}</span></div>` : ""}`,
      `<span class="honua-panel-meta">${escapeHtml(rangeText)}</span>`,
      "honua-time-body",
    );
    this.on("[data-time-toggle]", () => (this.#playing ? this.pause() : this.play()));
    this.on(
      "[data-time-speed]",
      () => speeds.length > 1 && this.setSpeed(speeds[(speeds.indexOf(this.#spd) + 1) % speeds.length]),
    );
    this.on("[data-time-reset]", () => this.reset());
    this.on<HTMLInputElement>(
      "[data-time-range]",
      (el) => {
        const nextIdx = Number(el.value);
        if (!Number.isFinite(nextIdx)) return;
        this.#cursor = Math.max(0, Math.min(this.#domain.length - 1, Math.floor(nextIdx)));
        this.#setTimeFlt();
      },
      "input",
    );
    this.refreshChrome();
  }

  #setTimeFlt(): void {
    if (!this.cx || this.#domain.length === 0) return;
    const field = this.ga("field") ?? "date";
    const mode = (this.ga("mode") ?? "cumulative").toLowerCase();
    const idx = Math.max(0, Math.min(this.#cursor, this.#domain.length - 1));
    const startVal = mode === "window" ? this.#domain[idx] : this.#domain[0];
    const endVal = this.#domain[idx];
    this.cx.setFilter(
      "time-slider",
      mode === "window" ? filter.eq(field, endVal) : filter.between(field, startVal, endVal),
      {
        ...this.ao,
        label:
          mode === "window" ? `${formatLabel(field)}: ${String(endVal)}` : `${formatLabel(field)}: ≤ ${String(endVal)}`,
        pinned: true,
      },
    );
  }
}
