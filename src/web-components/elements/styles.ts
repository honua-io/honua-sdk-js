import { themedCss } from "../../controls/theme-tokens.js";

const BASE_STYLES = themedCss`
  :host {
    box-sizing: border-box;
    color: var(--honua-ui-fg);
    display: block;
    font: 14px/1.4 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }
  *, *::before, *::after { box-sizing: inherit; }
  button, input, select { font: inherit; }
  button {
    border: 1px solid var(--honua-ui-border);
    background: var(--honua-ui-bg);
    border-radius: 6px;
    color: inherit;
    cursor: pointer;
    min-height: 32px;
    padding: 0 10px;
  }
  button:disabled { cursor: not-allowed; opacity: 0.55; }
  h2 { font-size: 14px; margin: 0; }
  .empty, .muted { color: var(--honua-ui-muted); }
  .sr-only {
    border: 0;
    clip: rect(0 0 0 0);
    height: 1px;
    margin: -1px;
    overflow: hidden;
    padding: 0;
    position: absolute;
    width: 1px;
  }
`;

const LIST_STYLES = themedCss`
  :host { direction: inherit; }
  :host([dir="rtl"]) { direction: rtl; }
  .panel {
    background: var(--honua-ui-bg);
    border: 1px solid var(--honua-ui-border);
    border-radius: 8px;
    margin: 0;
    padding-block: 10px;
    padding-inline: 10px;
  }
  legend { font-weight: 650; padding-block: 0; padding-inline: 4px; }
  .stack { display: grid; gap: 8px; }
  .check-row { align-items: center; display: flex; gap: 8px; min-height: 28px; }
  .legend {
    display: grid;
    gap: 8px;
    list-style: none;
    margin-block-start: 10px;
    margin-inline: 0;
    padding: 0;
  }
  .legend li { align-items: center; display: flex; gap: 8px; min-height: 24px; }
  .swatch {
    background: var(--swatch);
    border: 1px solid rgba(15, 23, 42, 0.18);
    border-radius: 3px;
    display: inline-block;
    height: 16px;
    width: 24px;
  }
  img.swatch { object-fit: cover; }
`;

const CONTROL_PANEL_STYLES = themedCss`
  :host { direction: inherit; }
  :host([dir="rtl"]) { direction: rtl; }
  .control-panel {
    background: var(--honua-ui-bg);
    border: 1px solid var(--honua-ui-border);
    border-radius: 8px;
    display: grid;
    gap: 10px;
    min-width: 180px;
    max-width: 100%;
    min-inline-size: 0;
    padding-block: 10px;
    padding-inline: 10px;
  }
  .control-panel > * { min-width: 0; max-width: 100%; }
  button { padding-block: 0; padding-inline: 10px; }
  .control-panel__bar {
    align-items: center;
    display: flex;
    gap: 8px;
    justify-content: space-between;
    min-width: 0;
  }
  .control-panel__bar h2,
  .control-panel__bar span {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .control-panel__bar span {
    color: var(--honua-ui-muted);
    font-size: 12px;
  }
  .button-stack {
    display: grid;
    gap: 6px;
  }
  .button-stack button {
    justify-content: flex-start;
    text-align: start;
  }
  .segmented {
    display: grid;
    gap: 6px;
    grid-template-columns: repeat(auto-fit, minmax(72px, 1fr));
  }
  .segmented button {
    min-width: 0;
    overflow-wrap: anywhere;
    padding-block: 0;
    padding-inline: 8px;
    white-space: normal;
  }
  button[aria-pressed="true"] {
    background: var(--honua-ui-accent);
    border-color: var(--honua-ui-accent);
    color: var(--honua-ui-accent-fg);
  }
  p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  @media (max-width: 240px) {
    .control-panel {
      min-width: 0;
    }
    .control-panel__bar {
      align-items: flex-start;
      flex-direction: column;
    }
    .control-panel__bar h2 {
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .segmented {
      grid-template-columns: 1fr;
    }
    .button-stack button,
    .segmented button,
    .control-panel > button {
      width: 100%;
    }
  }
  @media (min-width: 241px) and (max-width: 320px) {
    .segmented { grid-template-columns: repeat(auto-fit, minmax(0, 1fr)); }
  }
  @media (forced-colors: active), (prefers-contrast: more) {
    .control-panel {
      background: Canvas;
      border-color: CanvasText;
      color: CanvasText;
    }
    .control-panel__bar span { color: CanvasText; }
    .button-stack button {
      background: ButtonFace;
      border-color: ButtonText;
      color: ButtonText;
    }
  }
`;

export function baseStyles(): string {
  return BASE_STYLES;
}

export function listStyles(): string {
  return LIST_STYLES;
}

export function controlPanelStyles(): string {
  return CONTROL_PANEL_STYLES;
}
