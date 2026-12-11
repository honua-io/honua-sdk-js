import { escapeHtml, filter } from "@honua/sdk";
import { isTruthyAttr } from "../carto.js";
import { formatLabel } from "../format.js";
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
  const numericMin = minAttr !== null && Number.isFinite(Number(minAttr)) ? Number(minAttr) : null;
  const numericMax = maxAttr !== null && Number.isFinite(Number(maxAttr)) ? Number(maxAttr) : null;
  const numericStep =
    stepAttr !== null && Number.isFinite(Number(stepAttr)) && Number(stepAttr) > 0 ? Number(stepAttr) : null;

  if (numericMin !== null && numericMax !== null && numericMax >= numericMin) {
    const step = numericStep ?? Math.max(1, (numericMax - numericMin) / 10);
    const ticks: number[] = [];
    for (let v = numericMin; v <= numericMax + 1e-9 && ticks.length < 256; v += step) {
      ticks.push(Number(v.toFixed(6)));
    }
    return ticks;
  }

  const seen = new Set<string>();
  const nums: number[] = [];
  const strs: string[] = [];

  for (const f of snapshot.allFeatures) {
    const raw = (f.properties as Record<string, unknown> | null)?.[field];
    if (raw === null || raw === undefined || raw === "") continue;
    if (typeof raw === "number" && Number.isFinite(raw)) {
      const k = String(raw);
      if (!seen.has(k)) {
        seen.add(k);
        nums.push(raw);
      }
    } else if (typeof raw === "string") {
      if (!seen.has(raw)) {
        seen.add(raw);
        strs.push(raw);
      }
    }
  }

  if (nums.length >= strs.length && nums.length > 0) {
    nums.sort((a, b) => a - b);
    return nums;
  }
  strs.sort((a, b) => a.localeCompare(b));
  return strs;
}

/**
 * `<honua-time-slider>` — Declarative temporal scrubber with Play/Pause playback and range readout.
 * Writes a `pinned: true` range filter clause (`time-slider`) into `ExplorationContext` so filter
 * resets preserve the active time window, and cleanly pauses/disposes on disconnect.
 */
export class HonuaTimeSliderElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "field",
    "step",
    "min",
    "max",
    "mode",
    "interval",
    "autoplay",
    "label",
    ...HONUA_COUPLING_ATTRIBUTES,
    "source",
    "for",
    "exploration",
    "map",
  ] as const;

  private domain: DomainValue[] = [];
  private cursor = -1;
  private playing = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private autoplayStarted = false;
  private lastDomainKey = "";

  constructor() {
    super("time-slider");
  }

  play(): void {
    if (this.playing || this.domain.length <= 1) return;
    if (this.cursor < 0 || this.cursor >= this.domain.length - 1) {
      this.cursor = 0;
      this.applyTimeFilter();
    }
    this.playing = true;
    const intervalAttr = Number(this.getAttribute("interval"));
    const ms = Number.isFinite(intervalAttr) && intervalAttr >= 120 ? intervalAttr : 850;
    this.timer = setInterval(() => {
      if (!this.isConnected || !this.explorationContext || this.domain.length === 0) {
        this.pause();
        return;
      }
      this.cursor = (this.cursor + 1) % this.domain.length;
      this.applyTimeFilter();
      this.render(this.explorationContext.getSnapshot());
    }, ms);
    if (this.explorationContext) this.render(this.explorationContext.getSnapshot());
  }

  pause(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (!this.playing) return;
    this.playing = false;
    if (this.isConnected && this.explorationContext) {
      this.render(this.explorationContext.getSnapshot());
    }
  }

  reset(): void {
    this.pause();
    this.cursor = this.domain.length - 1;
    this.explorationContext?.setFilter("time-slider", null, { actorId: this.actorId });
    if (this.explorationContext) this.render(this.explorationContext.getSnapshot());
  }

  protected override onDisconnected(): void {
    this.pause();
    this.autoplayStarted = false;
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    const field = this.getAttribute("field") ?? "date";
    const label = this.getAttribute("label") ?? formatLabel(field);
    const nextDomain = buildDomain(
      snapshot,
      field,
      this.getAttribute("min"),
      this.getAttribute("max"),
      this.getAttribute("step"),
    );
    const domainKey = nextDomain.join("|");
    if (domainKey !== this.lastDomainKey) {
      this.lastDomainKey = domainKey;
      this.domain = nextDomain;
      if (this.cursor < 0 || this.cursor >= this.domain.length) {
        this.cursor = Math.max(0, this.domain.length - 1);
      }
    }

    if (!this.autoplayStarted && isTruthyAttr(this, "autoplay") && this.domain.length > 1) {
      this.autoplayStarted = true;
      this.cursor = 0;
      this.applyTimeFilter();
      this.play();
      return;
    }

    const canFilter = snapshot.capabilities.filter && this.canPublish("filters") && this.domain.length > 0;
    const idx = Math.max(0, Math.min(this.cursor, Math.max(0, this.domain.length - 1)));
    const mode = (this.getAttribute("mode") ?? "cumulative").toLowerCase();
    const startVal = mode === "window" ? this.domain[idx] : this.domain[0];
    const endVal = this.domain[idx];
    const hasActiveClause = Boolean(snapshot.filterClauses["time-slider"]);
    const rangeText =
      this.domain.length === 0
        ? "No temporal data"
        : mode === "window" || startVal === endVal
          ? String(endVal)
          : `${String(startVal)} → ${String(endVal)}`;

    this.innerHTML = `
      <section class="honua-panel">
        <div class="honua-panel-header">
          <h3 class="honua-panel-title">${escapeHtml(label)}</h3>
          <span class="honua-panel-meta">${escapeHtml(rangeText)}</span>
        </div>
        <div class="honua-time-body">
          <div class="honua-time-controls">
            <button type="button" class="honua-btn ${this.playing ? "honua-btn-primary" : ""}" data-time-toggle ${canFilter ? "" : "disabled"} aria-label="${this.playing ? "Pause playback" : "Play timeline"}">
              ${this.playing ? "Pause" : "Play"}
            </button>
            <input
              type="range"
              class="honua-range"
              data-time-range
              min="0"
              max="${Math.max(0, this.domain.length - 1)}"
              step="1"
              value="${idx}"
              aria-label="${escapeHtml(label)} range"
              ${canFilter ? "" : "disabled"}
            />
            ${
              hasActiveClause
                ? `<button type="button" class="honua-btn honua-btn-ghost" data-time-reset style="height:26px;padding:0 8px;font-size:11px">All</button>`
                : ""
            }
          </div>
          ${
            this.domain.length > 1
              ? `<div class="honua-time-bounds"><span>${escapeHtml(String(this.domain[0]))}</span><span>${snapshot.features.length} active</span><span>${escapeHtml(String(this.domain[this.domain.length - 1]))}</span></div>`
              : ""
          }
        </div>
      </section>
    `;

    this.querySelector("[data-time-toggle]")?.addEventListener("click", () => {
      if (this.playing) this.pause();
      else this.play();
    });

    this.querySelector("[data-time-reset]")?.addEventListener("click", () => {
      this.reset();
    });

    const rangeEl = this.querySelector<HTMLInputElement>("[data-time-range]");
    rangeEl?.addEventListener("input", () => {
      const nextIdx = Number(rangeEl.value);
      if (!Number.isFinite(nextIdx)) return;
      this.cursor = Math.max(0, Math.min(this.domain.length - 1, Math.floor(nextIdx)));
      this.applyTimeFilter();
    });
  }

  private applyTimeFilter(): void {
    if (!this.explorationContext || this.domain.length === 0) return;
    const field = this.getAttribute("field") ?? "date";
    const mode = (this.getAttribute("mode") ?? "cumulative").toLowerCase();
    const idx = Math.max(0, Math.min(this.cursor, this.domain.length - 1));
    const startVal = mode === "window" ? this.domain[idx] : this.domain[0];
    const endVal = this.domain[idx];
    const expr = mode === "window" ? filter.eq(field, endVal) : filter.between(field, startVal, endVal);

    this.explorationContext.setFilter("time-slider", expr, {
      actorId: this.actorId,
      label:
        mode === "window" ? `${formatLabel(field)}: ${String(endVal)}` : `${formatLabel(field)}: ≤ ${String(endVal)}`,
      pinned: true,
    });
  }
}
