import { escapeHtml, filter } from "@honua/sdk";
import { isTruthyAttr, parseCsvNumbers } from "../cartography.js";
import type { ExplorationContext } from "../context.js";
import { UNREADABLE, btnHtml, formatLabel, panelHtml } from "../format.js";
import type { ExplorationSnapshot, ReadingStatus } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

type DomainValue = string | number;

interface Domain {
  readonly status: ReadingStatus;
  readonly values: readonly DomainValue[];
}

function spreadTicks(min: number, max: number, step: number | null): number[] {
  const width = step && step > 0 ? step : Math.max(1, (max - min) / 10);
  const ticks: number[] = [];
  for (let v = min; v <= max + 1e-9 && ticks.length < 256; v += width) ticks.push(Number(v.toFixed(6)));
  return ticks;
}

/** The values of the whole Layer: each one when they are few, or an even spread between the first and the last. */
function readDomain(cx: ExplorationContext, field: string, step: number | null): Domain {
  const everyRow = { followExtent: false, ignoreFilters: true };
  const type = cx.getSnapshot().fields.find(({ name }) => name === field)?.type;
  const each = type === "date" ? null : cx.readGroups(field, "count", undefined, undefined, everyRow);
  if (each && each.status !== "failed") {
    const names = each.groups.map(({ category }) => category).filter((name) => name !== "Unknown");
    const areNumbers = type !== "string" && names.every((name) => name !== "" && Number.isFinite(Number(name)));
    const values = areNumbers ? names.map(Number) : names;
    return { status: each.status, values: sortValues(values) };
  }
  if (type === "string") return { status: "failed", values: [] };
  const [first, last] = (["min", "max"] as const).map((stat) => cx.computeMetric(stat, field, everyRow));
  const statuses = [first.status, last.status];
  const status = statuses.find((one) => one === "failed") ?? statuses.find((one) => one === "loading") ?? "ready";
  const hasValues = status === "ready" && first.count !== 0;
  const ticks = hasValues ? spreadTicks(first.value, last.value, step) : [];
  return { status, values: type === "date" ? ticks.map((tick) => new Date(tick).toISOString()) : ticks };
}

const sortValues = (values: readonly DomainValue[]): DomainValue[] =>
  [...values].sort((a, b) =>
    typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b)),
  );

function collectValues(snapshot: ExplorationSnapshot, field: string): DomainValue[] {
  const nums = new Set<number>();
  const strs = new Set<string>();
  for (const f of snapshot.allFeatures) {
    const raw = (f.properties as Record<string, unknown> | null)?.[field];
    if (typeof raw === "number" && Number.isFinite(raw)) nums.add(raw);
    else if (typeof raw === "string" && raw !== "") strs.add(raw);
  }
  return sortValues(nums.size >= strs.size && nums.size > 0 ? [...nums] : [...strs]);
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

  #domain: readonly DomainValue[] = [];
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

  /** False when nothing was playing. */
  #stopTimer(): boolean {
    clearInterval(this.#timer ?? undefined);
    this.#timer = null;
    const wasPlaying = this.#playing;
    this.#playing = false;
    return wasPlaying;
  }

  pause(): void {
    if (this.#stopTimer() && this.isConnected && this.cx) this.render(this.cx.getSnapshot());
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

  #findDomain(snapshot: ExplorationSnapshot, field: string): Domain {
    if (snapshot.loading || snapshot.error) return { status: "loading", values: [] };
    const [min, max, step] = [this.gn("min"), this.gn("max"), this.gn("step")];
    if (min !== null && max !== null && max >= min) return { status: "ready", values: spreadTicks(min, max, step) };
    if (this.cx?.readsStatistics) return readDomain(this.cx, field, step);
    return { status: "ready", values: collectValues(snapshot, field) };
  }

  #pendingBody(snapshot: ExplorationSnapshot, { status, values }: Domain): string {
    if (snapshot.loading || snapshot.error) return this.loadBody(snapshot);
    const loading = status === "loading" && !values.length;
    return this.loadBody({ ...snapshot, loading }, status === "failed" ? UNREADABLE : "");
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const field = this.ga("field") ?? "date";
    const label = this.ga("label") ?? formatLabel(field);
    const domain = this.#findDomain(snapshot, field);
    const nextDomain = domain.values;
    const loadBody = this.#pendingBody(snapshot, domain);
    if (loadBody) {
      if (snapshot.error || domain.status === "failed") this.#stopTimer();
      this.innerHTML = panelHtml(escapeHtml(label), loadBody, "", "honua-time-body");
      return;
    }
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
      `<div class="honua-time-controls">${btnHtml(this.#playing ? "honua-btn-primary" : "", `data-time-toggle ${canFilter ? "" : "disabled"} aria-label="${this.#playing ? "Pause playback" : "Play timeline"}"`, this.#playing ? "Pause" : "Play")}${speedBtn}<input type="range" class="honua-range" data-time-range min="0" max="${Math.max(0, this.#domain.length - 1)}" step="1" value="${idx}" aria-label="${escapeHtml(label)} range" ${canFilter ? "" : "disabled"} />${hasActiveClause ? btnHtml("honua-btn-ghost honua-btn-sm", "data-time-reset", "All") : ""}</div>${this.#domain.length > 1 ? `<div class="honua-time-bounds"><span>${escapeHtml(String(this.#domain[0]))}</span><span>${this.#activeCount(snapshot)} active</span><span>${escapeHtml(String(this.#domain[this.#domain.length - 1]))}</span></div>` : ""}`,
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

  #activeCount(snapshot: ExplorationSnapshot): string {
    if (!this.cx?.readsStatistics) return String(snapshot.features.length);
    const { status, value } = this.cx.computeMetric("count");
    if (status === "failed") return "unknown number";
    return status === "loading" ? "…" : value.toLocaleString("en-US");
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
