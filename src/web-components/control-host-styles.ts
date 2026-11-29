/**
 * The host, direction and button rules the time slider and measurement panel
 * share, themed through the `--honua-ui-*` tokens.
 *
 * @module
 */

import { themedCss } from "../controls/theme-tokens.js";

export function directionalControlStyles(): string {
  return themedCss`
    :host {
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
