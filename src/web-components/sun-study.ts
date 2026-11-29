/**
 * `<honua-sun-study>`: date and time of day for a sun and shadow study on a MapLibre scene, with play
 * through the day. Times are wall-clock times in the stated `time-zone` (default: the viewer's).
 */

import { type SunLocation, type SunPosition, computeSunPosition } from "../scene-workspace/sun-position.js";
import type { ShadowBuildingCollection } from "../scene-workspace/sun-shadows.js";
import {
  type MapLibreSunStudyTarget,
  type SunStudyQuality,
  type SunStudyResult,
  applyMapLibreSunStudy,
  clearMapLibreSunStudy,
} from "../scene-workspace/sun-study-maplibre.js";
import {
  MINUTES_PER_DAY,
  clockText,
  isIsoDate,
  knownTimeZone,
  parseClockTime,
  todayIn,
  utcOffsetLabel,
  zoneOffsetMinutes,
  zonedInstant,
} from "./sun-study-time.js";
import {
  type HonuaSunStudyMessages,
  type SunStudyControls,
  renderSunStudyPanel,
  updateSunStudyPanel,
} from "./sun-study-view.js";

export type { HonuaSunStudyMessages } from "./sun-study-view.js";

const globalDom = globalThis as typeof globalThis & {
  HTMLElement?: typeof HTMLElement;
  CustomEvent?: typeof CustomEvent;
};
const HTMLElementBase: typeof HTMLElement = globalDom.HTMLElement ?? (class {} as unknown as typeof HTMLElement);

export interface HonuaSunChangeDetail {
  /** The studied instant, ISO 8601 in UTC. */
  readonly instant: string;
  readonly isoDate: string;
  readonly minutes: number;
  readonly timeZone: string;
  readonly quality: SunStudyQuality;
  readonly sun?: SunPosition;
  readonly phase?: SunStudyResult["phase"];
  readonly shadowCount: number;
  /** Why the map rejected the study (for example mid style reload); the reading is still reported. */
  readonly applyError?: unknown;
}

const DEFAULT_STEP_MINUTES = 15;
const DEFAULT_PLAY_INTERVAL_MS = 250;
const NOON_MINUTES = 720;
const RERENDER_ATTRIBUTES = new Set(["label"]);

export class HonuaSunStudyElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label", "date", "time", "time-zone", "longitude", "latitude", "quality", "step-minutes", "locale"];
  }

  #map: MapLibreSunStudyTarget | undefined;
  #buildings: ShadowBuildingCollection | undefined;
  #messages: HonuaSunStudyMessages = {};
  #controls: SunStudyControls | undefined;
  #timer: ReturnType<typeof setInterval> | undefined;
  #reading: HonuaSunChangeDetail | undefined;

  /** Draw shadows below this layer, normally the building extrusion layer. */
  public beforeLayerId: string | undefined;

  /** Map scene to light and shade. Replacing it clears the study from the previous map. */
  public get map(): MapLibreSunStudyTarget | undefined {
    return this.#map;
  }

  public set map(map: MapLibreSunStudyTarget | undefined) {
    if (map === this.#map) return;
    if (this.#map) clearMapLibreSunStudy(this.#map);
    this.#map = map;
    this.#study();
  }

  public get buildings(): ShadowBuildingCollection | undefined {
    return this.#buildings;
  }

  /** Buildings whose `height` (and optional `min_height`) properties cast the shadows. */
  public set buildings(buildings: ShadowBuildingCollection | undefined) {
    this.#buildings = buildings;
    this.#study();
  }

  public get messages(): HonuaSunStudyMessages {
    return this.#messages;
  }

  public set messages(messages: HonuaSunStudyMessages | undefined) {
    this.#messages = messages ?? {};
    this.#render();
  }

  /** The scene location the sun is computed for, from the `longitude` and `latitude` attributes. */
  public get location(): SunLocation | undefined {
    const longitude = Number(this.getAttribute("longitude") ?? Number.NaN);
    const latitude = Number(this.getAttribute("latitude") ?? Number.NaN);
    return Number.isFinite(longitude) && Number.isFinite(latitude) && Math.abs(latitude) <= 90
      ? { longitude, latitude }
      : undefined;
  }

  public set location(location: SunLocation | undefined) {
    if (!location) {
      this.removeAttribute("longitude");
      this.removeAttribute("latitude");
      return;
    }
    this.setAttribute("longitude", String(location.longitude));
    this.setAttribute("latitude", String(location.latitude));
  }

  public get timeZone(): string {
    return knownTimeZone(this.getAttribute("time-zone"));
  }

  public get isoDate(): string {
    const date = this.getAttribute("date");
    return isIsoDate(date) ? date : todayIn(this.timeZone);
  }

  /** Minutes past local midnight. */
  public get minutes(): number {
    return parseClockTime(this.getAttribute("time")) ?? NOON_MINUTES;
  }

  public get quality(): SunStudyQuality {
    return this.getAttribute("quality") === "light-only" ? "light-only" : "shadows";
  }

  public get playing(): boolean {
    return this.#timer !== undefined;
  }

  /** The last studied reading. */
  public get reading(): HonuaSunChangeDetail | undefined {
    return this.#reading;
  }

  /** Advance through the day by `step-minutes` every tick, stopping at the end of the day. */
  public play(): void {
    if (this.#timer !== undefined) return;
    if (this.minutes + this.#stepMinutes() >= MINUTES_PER_DAY) this.setAttribute("time", clockText(0));
    this.#timer = setInterval(() => this.#tick(), this.#playIntervalMs());
    this.#study();
  }

  public pause(): void {
    if (this.#timer === undefined) return;
    clearInterval(this.#timer);
    this.#timer = undefined;
    this.#study();
  }

  public connectedCallback(): void {
    this.#render();
  }

  public disconnectedCallback(): void {
    this.pause();
    if (this.#map) clearMapLibreSunStudy(this.#map);
    this.#controls = undefined;
  }

  public attributeChangedCallback(name: string): void {
    if (RERENDER_ATTRIBUTES.has(name)) this.#render();
    else this.#study();
  }

  #tick(): void {
    const next = this.minutes + this.#stepMinutes();
    if (next >= MINUTES_PER_DAY) {
      this.setAttribute("time", clockText(MINUTES_PER_DAY - 1));
      this.pause();
      return;
    }
    this.setAttribute("time", clockText(next));
  }

  #stepMinutes(): number {
    const step = Number(this.getAttribute("step-minutes"));
    return Number.isFinite(step) && step >= 1 ? Math.round(step) : DEFAULT_STEP_MINUTES;
  }

  #playIntervalMs(): number {
    const interval = Number(this.getAttribute("play-interval-ms"));
    return Number.isFinite(interval) && interval > 0 ? interval : DEFAULT_PLAY_INTERVAL_MS;
  }

  #render(): void {
    if (!this.isConnected) return;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    if (!this.shadowRoot) return;
    const label = this.getAttribute("label") ?? this.#messages.label ?? "Sun and shadow study";
    this.#controls = renderSunStudyPanel(this.shadowRoot, label, this.#messages);
    this.#bindControls(this.#controls);
    this.#study();
  }

  #bindControls(controls: SunStudyControls): void {
    controls.date.addEventListener("change", () => {
      if (isIsoDate(controls.date.value)) this.setAttribute("date", controls.date.value);
    });
    controls.time.addEventListener("input", () => this.setAttribute("time", clockText(Number(controls.time.value))));
    controls.play.addEventListener("click", () => (this.playing ? this.pause() : this.play()));
    controls.shadows.addEventListener("change", () =>
      this.setAttribute("quality", controls.shadows.checked ? "shadows" : "light-only"),
    );
  }

  /** Compute the sun for the current reading, apply it to the map, update the panel and report it. */
  #study(): void {
    if (!this.isConnected || !this.#controls) return;
    const { isoDate, minutes, timeZone, quality, location } = this;
    const instant = zonedInstant(isoDate, minutes, timeZone);
    const applied = location ? this.#apply(instant, location) : {};
    this.#reading = {
      instant: instant.toISOString(),
      isoDate,
      minutes,
      timeZone,
      quality,
      shadowCount: 0,
      ...applied,
    };
    updateSunStudyPanel(
      this.#controls,
      {
        isoDate,
        minutes,
        clock: clockText(minutes),
        stepMinutes: this.#stepMinutes(),
        playing: this.playing,
        shadows: quality === "shadows",
        zone: timeZone,
        utcOffset: utcOffsetLabel(zoneOffsetMinutes(instant.getTime(), timeZone)),
        sun: this.#reading.sun,
        locale: this.getAttribute("locale"),
      },
      this.#messages,
    );
    this.#dispatch(this.#reading);
  }

  #apply(instant: Date, location: SunLocation): Partial<HonuaSunChangeDetail> {
    const sun = computeSunPosition(instant, location);
    const reading = { sun, phase: sun.aboveHorizon ? ("day" as const) : ("night" as const) };
    if (!this.#map) return reading;
    try {
      return applyMapLibreSunStudy(this.#map, {
        date: instant,
        location,
        quality: this.quality,
        ...(this.#buildings ? { buildings: this.#buildings } : {}),
        ...(this.beforeLayerId ? { beforeLayerId: this.beforeLayerId } : {}),
      });
    } catch (applyError) {
      return { ...reading, applyError };
    }
  }

  #dispatch(detail: HonuaSunChangeDetail): void {
    if (!globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    this.dispatchEvent(new globalDom.CustomEvent("honua-sun-change", { bubbles: true, composed: true, detail }));
  }
}

declare global {
  interface HTMLElementEventMap {
    "honua-sun-change": CustomEvent<HonuaSunChangeDetail>;
  }
}
