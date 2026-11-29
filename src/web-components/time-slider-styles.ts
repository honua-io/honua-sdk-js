/**
 * Structural styles for `<honua-time-slider>`, themable via the shared
 * `--honua-ui-*` custom properties. Deliberately declares no transition,
 * animation, or keyframes: the element owns no motion, so there is nothing for
 * `prefers-reduced-motion` to suppress.
 *
 * @module
 */

import { histogramStyles } from "./time-slider-histogram.js";
import { windowPresetStyles } from "./time-slider-presets.js";

export function timeSliderStyles(): string {
  return [
    hostStyles(),
    panelStyles(),
    scrubberStyles(),
    transportStyles(),
    windowPresetStyles(),
    histogramStyles(),
    narrowContainerStyles(),
    highContrastStyles(),
  ].join("");
}

function hostStyles(): string {
  return `
    :host {
      --honua-ui-bg: #ffffff;
      --honua-ui-fg: #172033;
      --honua-ui-muted: #667085;
      --honua-ui-border: #d0d5dd;
      --honua-ui-accent: #1d4ed8;
      --honua-ui-accent-fg: #ffffff;
      box-sizing: border-box;
      color: var(--honua-ui-fg);
      direction: inherit;
      display: block;
      font: 14px/1.4 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    :host([dir="rtl"]) { direction: rtl; }
    *, *::before, *::after { box-sizing: inherit; }
    button {
      border: 1px solid var(--honua-ui-border);
      background: var(--honua-ui-bg);
      border-radius: 6px;
      color: inherit;
      cursor: pointer;
      font: inherit;
      min-height: 32px;
      padding-block: 0;
      padding-inline: 10px;
    }
    button:disabled { cursor: not-allowed; opacity: 0.55; }
    button[aria-pressed="true"] {
      background: var(--honua-ui-accent);
      border-color: var(--honua-ui-accent);
      color: var(--honua-ui-accent-fg);
    }
  `;
}

function panelStyles(): string {
  return `
    h2 { font-size: 14px; margin: 0; }
    .panel {
      background: var(--honua-ui-bg);
      border: 1px solid var(--honua-ui-border);
      border-radius: 8px;
      display: grid;
      gap: 10px;
      min-width: 200px;
      padding-block: 10px;
      padding-inline: 10px;
      text-align: start;
    }
    .bar { align-items: center; display: flex; gap: 8px; justify-content: space-between; }
    .state { color: var(--honua-ui-muted); font-size: 12px; }
    .window { margin: 0; overflow-wrap: anywhere; }
    .track { display: block; min-width: 0; padding-block: 4px; position: relative; }
  `;
}

function scrubberStyles(): string {
  return `
    .slider {
      background: var(--honua-ui-border);
      block-size: 6px;
      border: 1px solid var(--honua-ui-muted);
      border-radius: 3px;
      cursor: pointer;
      inline-size: 100%;
      max-inline-size: 100%;
      position: relative;
      touch-action: none;
    }
    .slider[aria-disabled="true"] { cursor: not-allowed; opacity: 0.55; }
    .slider:focus-visible { outline: 2px solid var(--honua-ui-accent); outline-offset: 3px; }
    .fill {
      background: var(--honua-ui-accent);
      block-size: 100%;
      border-radius: 3px;
      display: block;
      inline-size: 0%;
      max-inline-size: 100%;
    }
    .thumb {
      background: var(--honua-ui-accent);
      block-size: 16px;
      border: 2px solid var(--honua-ui-bg);
      border-radius: 50%;
      display: block;
      inline-size: 16px;
      inset-block-start: -6px;
      inset-inline-start: 0%;
      position: absolute;
      transform: translateX(-50%);
    }
    :host([dir="rtl"]) .thumb { transform: translateX(50%); }
  `;
}

function transportStyles(): string {
  return `
    .transport { display: grid; gap: 6px; grid-template-columns: repeat(auto-fit, minmax(96px, 1fr)); }
    .transport button { min-width: 0; overflow-wrap: anywhere; white-space: normal; }
    .speed { align-items: center; display: flex; gap: 8px; }
    .speed select { flex: 1 1 auto; font: inherit; min-width: 0; }
    .hint { color: var(--honua-ui-muted); font-size: 12px; margin: 0; overflow-wrap: anywhere; }
  `;
}

function narrowContainerStyles(): string {
  return `
    @media (max-width: 320px) {
      .panel { min-width: 0; }
      .bar { align-items: flex-start; flex-direction: column; }
      .transport { grid-template-columns: minmax(0, 1fr); }
      .transport button { inline-size: 100%; }
      .speed { align-items: flex-start; flex-direction: column; }
      .speed select { inline-size: 100%; }
    }
  `;
}

function highContrastStyles(): string {
  return `
    @media (forced-colors: active), (prefers-contrast: more) {
      .panel { background: Canvas; border-color: CanvasText; color: CanvasText; }
      .state, .hint { color: GrayText; }
      button { background: ButtonFace; border-color: ButtonText; color: ButtonText; }
      button[aria-pressed="true"] { background: Highlight; border-color: Highlight; color: HighlightText; }
      button:disabled { color: GrayText; }
      button:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
      .slider { background: Canvas; border: 1px solid ButtonText; forced-color-adjust: none; }
      .fill { background: Highlight; }
      .thumb { background: ButtonText; border-color: Canvas; }
      .slider:focus-visible { outline: 2px solid Highlight; outline-offset: 3px; }
      .slider[aria-disabled="true"] { border-color: GrayText; }
    }
  `;
}
