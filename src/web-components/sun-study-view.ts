/** Markup and text of `<honua-sun-study>`. */

import { escapeHtml } from "../controls/element-utils.js";
import { HOST_TEXT_TOKEN } from "../controls/theme-tokens.js";
import type { SunPosition } from "../scene-workspace/sun-position.js";
import { renderCspSafeShadowHtml } from "./csp-styles.js";
import { localeNumberFormat } from "./number-format.js";
import { MINUTES_PER_DAY } from "./sun-study-time.js";

/** Replaceable user-visible text. */
export interface HonuaSunStudyMessages {
  readonly label?: string;
  readonly date?: string;
  readonly timeOfDay?: string;
  readonly play?: string;
  readonly pause?: string;
  readonly shadows?: string;
  readonly timeZone?: (zone: string, utcOffset: string) => string;
  readonly day?: (altitudeDegrees: number, azimuthDegrees: number) => string;
  readonly night?: string;
  readonly noLocation?: string;
}

export interface SunStudyControls {
  readonly date: HTMLInputElement;
  readonly time: HTMLInputElement;
  readonly clock: HTMLOutputElement;
  readonly play: HTMLButtonElement;
  readonly shadows: HTMLInputElement;
  readonly zone: HTMLParagraphElement;
  readonly status: HTMLParagraphElement;
}

export interface SunStudyReading {
  readonly isoDate: string;
  readonly minutes: number;
  readonly clock: string;
  readonly stepMinutes: number;
  readonly playing: boolean;
  readonly shadows: boolean;
  readonly zone: string;
  readonly utcOffset: string;
  readonly sun: SunPosition | undefined;
  readonly locale: string | null;
}

const STYLES = `
:host { display: block; ${HOST_TEXT_TOKEN} }
section { display: grid; gap: 0.5rem; }
h3, p { margin: 0; }
label { display: grid; gap: 0.25rem; }
label.inline { display: flex; gap: 0.5rem; align-items: center; }
button { font: inherit; }
`;

/** Render the panel skeleton; values are filled by {@link updateSunStudyPanel}. */
export function renderSunStudyPanel(
  root: ShadowRoot,
  label: string,
  messages: HonuaSunStudyMessages,
): SunStudyControls {
  renderCspSafeShadowHtml(
    root,
    [
      `<style>${STYLES}</style><section part="sun-study" aria-label="${escapeHtml(label)}">`,
      `<h3 part="label">${escapeHtml(label)}</h3>`,
      `<label>${escapeHtml(messages.date ?? "Date")}<input type="date" part="date"></label>`,
      `<label>${escapeHtml(messages.timeOfDay ?? "Time of day")}<input type="range" part="time" min="0" max="${MINUTES_PER_DAY - 1}"></label>`,
      `<output part="clock"></output><button type="button" part="play"></button>`,
      `<label class="inline"><input type="checkbox" part="shadows">${escapeHtml(messages.shadows ?? "Show shadows")}</label>`,
      `<p part="time-zone"></p><p part="status" role="status" aria-live="polite"></p></section>`,
    ].join(""),
  );
  const part = <E extends Element>(name: string) => root.querySelector(`[part=${name}]`) as E;
  return {
    date: part("date"),
    time: part("time"),
    clock: part("clock"),
    play: part("play"),
    shadows: part("shadows"),
    zone: part("time-zone"),
    status: part("status"),
  };
}

/** Write the current reading into the rendered controls without replacing them, so focus stays put. */
export function updateSunStudyPanel(
  controls: SunStudyControls,
  reading: SunStudyReading,
  messages: HonuaSunStudyMessages,
): void {
  controls.date.value = reading.isoDate;
  controls.time.step = String(reading.stepMinutes);
  controls.time.value = String(reading.minutes);
  controls.time.setAttribute("aria-valuetext", reading.clock);
  controls.clock.textContent = reading.clock;
  controls.play.textContent = reading.playing ? (messages.pause ?? "Pause") : (messages.play ?? "Play through the day");
  controls.play.setAttribute("aria-pressed", String(reading.playing));
  controls.shadows.checked = reading.shadows;
  controls.zone.textContent =
    messages.timeZone?.(reading.zone, reading.utcOffset) ?? `Times are in ${reading.zone} (${reading.utcOffset}).`;
  controls.status.setAttribute("aria-live", reading.playing ? "off" : "polite");
  controls.status.textContent = sunStatusText(reading, messages);
}

function sunStatusText({ sun, locale }: SunStudyReading, messages: HonuaSunStudyMessages): string {
  if (!sun) return messages.noLocation ?? "Set the scene location to place the sun.";
  if (!sun.aboveHorizon) return messages.night ?? "Night: the sun is below the horizon, so there are no shadows.";
  if (messages.day) return messages.day(sun.altitudeDegrees, sun.azimuthDegrees);
  const angle = localeNumberFormat(locale, { maximumFractionDigits: 0 });
  return `Sun ${angle.format(sun.altitudeDegrees)}° above the horizon, bearing ${angle.format(sun.azimuthDegrees)}° from north.`;
}
