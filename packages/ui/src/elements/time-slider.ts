import { type FilterExpr, escapeHtml, filter } from "@honua/sdk";
import { isTruthyAttr, parseCsvNumbers } from "../cartography.js";
import type { ExplorationContext } from "../context.js";
import { UNREADABLE, btnHtml, formatLabel, panelHtml } from "../format.js";
import type { ExplorationSnapshot, ReadingStatus } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

type DomainValue = string | number;

interface Domain {
  readonly status: ReadingStatus;
  readonly values: readonly DomainValue[];
  /** Whether rows can lie between two values, because these are even steps. */
  readonly isSpread?: boolean;
}

const MOST_TICKS = 256;

/** Even steps from the first value to the last. The last one is a tick of its own, also when the steps pass it. */
function spreadTicks(min: number, max: number, step: number | null): number[] {
  if (!(max >= min)) return [];
  const tenth = (max - min) / 10;
  const width = step && step > 0 ? step : Number.isInteger(min) && Number.isInteger(max) ? Math.max(1, tenth) : tenth;
  const count = Math.min(MOST_TICKS, Math.ceil((max - min) / width - 1e-9)) || 0;
  const between = Array.from({ length: count }, (_, index) => Number((min + width * index).toPrecision(15)));
  return [min, ...between.slice(1), ...(max > min ? [max] : [])];
}

const DAY = 86_400_000;

/** Moments between two others. Between two days these are days, which also a field without a time can be compared with. */
function spreadDates(first: number, last: number, step: number | null): string[] {
  const isBetweenDays = first % DAY === 0 && last % DAY === 0;
  const wholeDays = Math.max(1, Math.ceil((last - first) / DAY / 10)) * DAY;
  const clampedStep = step !== null && isBetweenDays ? Math.max(DAY, Math.ceil(step / DAY) * DAY) : step;
  const moments = spreadTicks(first, last, clampedStep ?? (isBetweenDays ? wholeDays : null));
  const length = moments.every((moment) => moment % DAY === 0) ? 10 : undefined;
  return moments.map((moment) => new Date(moment).toISOString().slice(0, length));
}

/** The values of the whole Layer: each one when they are few, or an even spread between the first and the last. */
function readDomain(cx: ExplorationContext, field: string, step: number | null): Domain {
  const everyRow = { followExtent: false, ignoreFilters: true };
  const type = cx.getSnapshot().fields.find(({ name }) => name === field)?.type;
  const each = type === "date" ? null : cx.readGroups(field, "count", undefined, undefined, everyRow);
  if (each && each.status !== "failed") {
    const stored = each.groups.flatMap(({ storedValues }) => storedValues);
    const values = stored.filter(
      (value): value is DomainValue => typeof value === "number" || (typeof value === "string" && value !== ""),
    );
    return { status: each.status, values: sortValues(values) };
  }
  if (type === "string") return { status: "failed", values: [] };
  const [first, last] = (["min", "max"] as const).map((stat) => cx.computeMetric(stat, field, everyRow));
  const statuses = [first.status, last.status];
  const status = statuses.find((one) => one === "failed") ?? statuses.find((one) => one === "loading") ?? "ready";
  const hasValues = status === "ready" && first.count !== 0;
  const spread = type === "date" ? spreadDates : spreadTicks;
  const values = hasValues ? spread(first.value, last.value, step) : [];
  return { status, values, isSpread: true };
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
  #isSpread = false;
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
    if (min !== null && max !== null && max >= min)
      return { status: "ready", values: spreadTicks(min, max, step), isSpread: true };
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
      this.paint(panelHtml(escapeHtml(label), loadBody, "", "honua-time-body"));
      return;
    }
    this.#isSpread = Boolean(domain.isSpread);
    const domainKey = nextDomain.join("|");
    if (domainKey !== this.#domKey) {
      this.#domKey = domainKey;
      this.#domain = nextDomain;
      if (this.#cursor < 0 || this.#cursor >= this.#domain.length) this.#cursor = this.#domain.length - 1;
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
    const idx = this.#position;
    const hasActiveClause = Boolean(snapshot.filterClauses["time-slider"]);
    const rangeText =
      this.#domain.length === 0
        ? "No temporal data"
        : this.#isWindow
          ? this.#windowText(idx)
          : [...new Set([this.#domain[0], this.#domain[idx]])].join(" → ");
    const speedBtn =
      speeds.length > 0
        ? btnHtml(
            "honua-btn-ghost honua-btn-sm",
            'data-time-speed aria-label="Playback speed" style="font-family:var(--honua-mono)"',
            `${this.#spd}x`,
          )
        : "";
    this.paint(
      panelHtml(
        escapeHtml(label),
        `<div class="honua-time-controls">${btnHtml(this.#playing ? "honua-btn-primary" : "", `data-time-toggle ${canFilter ? "" : "disabled"} aria-label="${this.#playing ? "Pause playback" : "Play timeline"}"`, this.#playing ? "Pause" : "Play")}${speedBtn}<input type="range" class="honua-range" data-time-range min="0" max="${Math.max(0, this.#domain.length - 1)}" step="1" value="${idx}" aria-label="${escapeHtml(label)} range" ${canFilter ? "" : "disabled"} />${hasActiveClause ? btnHtml("honua-btn-ghost honua-btn-sm", "data-time-reset", "All") : ""}</div>${this.#domain.length > 1 ? `<div class="honua-time-bounds"><span>${escapeHtml(String(this.#domain[0]))}</span><span>${this.#activeCount(snapshot)} active</span><span>${escapeHtml(String(this.#domain[this.#domain.length - 1]))}</span></div>` : ""}`,
        `<span class="honua-panel-meta">${escapeHtml(rangeText)}</span>`,
        "honua-time-body",
      ),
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
    const idx = this.#position;
    const [name, end] = [formatLabel(field), this.#domain[idx]];
    this.cx.setFilter(
      "time-slider",
      this.#isWindow ? this.#windowFilter(field, idx) : filter.between(field, this.#domain[0], end),
      {
        ...this.ao,
        label: this.#isWindow ? `${name}: ${this.#windowText(idx)}` : `${name}: ≤ ${end}`,
        pinned: true,
      },
    );
  }

  get #position(): number {
    return Math.max(0, Math.min(this.#cursor, this.#domain.length - 1));
  }

  get #isWindow(): boolean {
    return this.ga("mode")?.toLowerCase() === "window";
  }

  /** Where the window that starts at a tick ends, when rows can lie between it and the next one. */
  #windowEnd(index: number): DomainValue | undefined {
    return this.#isSpread ? this.#domain[index + 1] : undefined;
  }

  #windowFilter(field: string, index: number): FilterExpr {
    const [start, end] = [this.#domain[index], this.#windowEnd(index)];
    return end === undefined ? filter.eq(field, start) : filter.and(filter.gte(field, start), filter.lt(field, end));
  }

  #windowText(index: number): string {
    const [start, end] = [this.#domain[index], this.#windowEnd(index)];
    const isOneUnit = Number.isInteger(start) && Number(end) === Number(start) + 1;
    return end === undefined || isOneUnit ? `${start}` : `${start} to before ${end}`;
  }
}
