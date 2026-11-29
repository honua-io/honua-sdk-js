/**
 * Window presets for `<honua-time-slider>`: the `window-presets` grammar, the
 * preset control's markup, and which preset the controller's window matches.
 *
 * A preset is a fixed window length in milliseconds, or `"all"` for one window
 * spanning the whole extent. Tokens are a positive number with an optional
 * unit (`ms`, `s`, `m`, `h`, `d`, `w`; a bare number is milliseconds) or `all`.
 *
 * @module
 */

import type { HonuaTimeSliderMessages, HonuaTimeSliderWindow } from "./types.js";

/** A fixed window length in milliseconds, or `"all"` for one window spanning the whole extent. */
export type HonuaTimeSliderWindowPreset = number | "all";

export const WHOLE_EXTENT_PRESET = "all";

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const DAYS_PER_WEEK = 7;
const MS_PER_MINUTE = SECONDS_PER_MINUTE * MS_PER_SECOND;
const MS_PER_HOUR = MINUTES_PER_HOUR * MS_PER_MINUTE;
const MS_PER_DAY = HOURS_PER_DAY * MS_PER_HOUR;
const MS_PER_WEEK = DAYS_PER_WEEK * MS_PER_DAY;

const DURATION_UNITS_MS: Readonly<Record<string, number>> = {
  ms: 1,
  s: MS_PER_SECOND,
  m: MS_PER_MINUTE,
  h: MS_PER_HOUR,
  d: MS_PER_DAY,
  w: MS_PER_WEEK,
};

/** Largest unit first, so a preset is named in the coarsest unit that divides it evenly. */
const DURATION_NAMES: readonly (readonly [number, string])[] = [
  [MS_PER_WEEK, "week"],
  [MS_PER_DAY, "day"],
  [MS_PER_HOUR, "hour"],
  [MS_PER_MINUTE, "minute"],
  [MS_PER_SECOND, "second"],
];

/** Parses a `window-presets` attribute value, dropping invalid and repeated tokens. */
export function parseWindowPresets(declared: string | null): HonuaTimeSliderWindowPreset[] {
  if (!declared) return [];
  const presets: HonuaTimeSliderWindowPreset[] = [];
  for (const token of declared.split(",")) {
    const preset = parseWindowPreset(token);
    if (preset !== undefined && !presets.includes(preset)) presets.push(preset);
  }
  return presets;
}

/** Parses one token: `all`, or a positive number with an optional duration unit. */
export function parseWindowPreset(token: string): HonuaTimeSliderWindowPreset | undefined {
  const trimmed = token.trim().toLowerCase();
  if (trimmed === WHOLE_EXTENT_PRESET) return WHOLE_EXTENT_PRESET;
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)?$/.exec(trimmed);
  if (!match) return undefined;
  const windowMs = Number(match[1]) * (DURATION_UNITS_MS[match[2] ?? "ms"] ?? 1);
  return Number.isFinite(windowMs) && windowMs > 0 ? windowMs : undefined;
}

export function isWindowPreset(value: HonuaTimeSliderWindowPreset): boolean {
  return value === WHOLE_EXTENT_PRESET || (Number.isFinite(value) && value > 0);
}

/** The window length a preset applies over `extent`. */
export function presetWindowMs(preset: HonuaTimeSliderWindowPreset, extent: HonuaTimeSliderWindow): number {
  return preset === WHOLE_EXTENT_PRESET ? extent.end - extent.start : preset;
}

/** The configured preset matching the window: `"all"` when it spans the extent, else one of equal length. */
export function matchingWindowPreset(
  presets: readonly HonuaTimeSliderWindowPreset[],
  window: HonuaTimeSliderWindow,
  extent: HonuaTimeSliderWindow,
): HonuaTimeSliderWindowPreset | undefined {
  const spansExtent = window.start <= extent.start && window.end >= extent.end;
  if (spansExtent && presets.includes(WHOLE_EXTENT_PRESET)) return WHOLE_EXTENT_PRESET;
  return presets.find((preset) => preset === window.end - window.start);
}

/** The preset control, or nothing when no presets are offered. */
export function windowPresetTemplate(presets: readonly HonuaTimeSliderWindowPreset[]): string {
  if (presets.length === 0) return "";
  return `
        <label class="preset" part="window-preset">
          <span data-time-preset-label></span>
          <select data-time-preset>
            ${presets.map((preset) => `<option value="${preset}"></option>`).join("")}
          </select>
        </label>`;
}

/**
 * Labels the preset control and selects the active preset (none for a custom
 * window). Returns the control so the caller can set whether it is operable.
 */
export function syncWindowPresetControl(
  root: ShadowRoot,
  messages: HonuaTimeSliderMessages,
  active: HonuaTimeSliderWindowPreset | undefined,
): HTMLSelectElement | null {
  labelWindowPresetControl(root, messages);
  const select = root.querySelector<HTMLSelectElement>("[data-time-preset]");
  if (!select) return null;
  if (active === undefined) select.selectedIndex = -1;
  else if (select.value !== String(active)) select.value = String(active);
  return select;
}

function labelWindowPresetControl(root: ShadowRoot, messages: HonuaTimeSliderMessages): void {
  const label = root.querySelector("[data-time-preset-label]");
  const text = messages.windowPresetLabel ?? "Window";
  if (label && label.textContent !== text) label.textContent = text;
  for (const option of root.querySelectorAll<HTMLOptionElement>("[data-time-preset] option")) {
    const name = windowPresetName(messages, parseWindowPreset(option.value));
    if (option.textContent !== name) option.textContent = name;
  }
}

function windowPresetName(messages: HonuaTimeSliderMessages, preset: HonuaTimeSliderWindowPreset | undefined): string {
  if (preset === undefined) return "";
  return messages.windowPresetOption?.(preset) ?? describeWindowPreset(preset);
}

/** English default name of a preset, in the coarsest unit that divides it evenly. */
function describeWindowPreset(preset: HonuaTimeSliderWindowPreset): string {
  if (preset === WHOLE_EXTENT_PRESET) return "All";
  const [unitMs, name] = DURATION_NAMES.find(([unit]) => preset >= unit && preset % unit === 0) ?? [1, "ms"];
  const count = preset / unitMs;
  if (unitMs === 1) return `${count} ms`;
  return `${count} ${name}${count === 1 ? "" : "s"}`;
}

/** Styles for the preset control, including its narrow-container stacking. */
export function windowPresetStyles(): string {
  return `
    .preset { align-items: center; display: flex; gap: 8px; }
    .preset select { flex: 1 1 auto; font: inherit; min-width: 0; }
    @media (max-width: 320px) {
      .preset { align-items: flex-start; flex-direction: column; }
      .preset select { inline-size: 100%; }
    }
  `;
}
