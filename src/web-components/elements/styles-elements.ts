import { themedCss } from "../../controls/theme-tokens.js";

const MAP_STYLES = themedCss`
  :host { direction: inherit; }
  :host([dir="rtl"]) { direction: rtl; }
  .map {
    background: #dbeafe;
    border: 1px solid var(--honua-ui-border);
    border-radius: 8px;
    display: grid;
    grid-template-rows: auto minmax(220px, 1fr) auto;
    min-height: 320px;
    overflow: hidden;
  }
  .map__chrome, .map__footer {
    align-items: center;
    background: var(--honua-ui-bg);
    color: var(--honua-ui-fg);
    display: flex;
    gap: 8px;
    justify-content: space-between;
    padding-block: 8px;
    padding-inline: 10px;
  }
  .map__controls { align-items: center; display: flex; gap: 6px; }
  .icon-button { min-width: 32px; padding: 0; }
  .zoom { min-width: 32px; text-align: center; }
  .map__canvas {
    background:
      linear-gradient(90deg, rgba(255,255,255,0.32) 1px, transparent 1px),
      linear-gradient(0deg, rgba(255,255,255,0.32) 1px, transparent 1px),
      #bfdbfe;
    background-size: 40px 40px;
    min-height: 220px;
    overflow: hidden;
    position: relative;
  }
  .map__renderer {
    height: 100%;
    inset: 0;
    min-height: inherit;
    position: absolute;
    width: 100%;
  }
  .map__renderer.maplibregl-map,
  .map__renderer .maplibregl-map,
  .map__renderer .maplibregl-canvas-container,
  .map__renderer .maplibregl-canvas {
    height: 100%;
    width: 100%;
  }
  .map__renderer .maplibregl-canvas-container {
    inset: 0;
    position: absolute;
  }
  .map__renderer .maplibregl-canvas {
    inset-block-start: 0;
    inset-inline-start: 0;
    position: absolute;
  }
  .map__status {
    background: var(--honua-ui-bg);
    border-radius: 6px;
    color: var(--honua-ui-fg);
    inset-block-start: 10px;
    inset-inline-start: 10px;
    padding-block: 4px;
    padding-inline: 7px;
    position: absolute;
    z-index: 1;
  }
  .map__status:empty { display: none; }
  .maplibregl-ctrl-attrib,
  .maplibregl-control-container {
    display: none;
  }
  @media (forced-colors: active), (prefers-contrast: more) {
    .map {
      background: Canvas;
      border-color: CanvasText;
      color: CanvasText;
    }
    .map__chrome, .map__footer, .map__status {
      background: Canvas;
      color: CanvasText;
    }
    .map__canvas { background: Canvas; }
    .map__controls button { border-color: ButtonText; color: ButtonText; }
  }
  @media (max-width: 320px) {
    .map { min-width: 0; }
    .map__chrome, .map__footer {
      align-items: stretch;
      flex-direction: column;
    }
    .map__controls { justify-content: space-between; width: 100%; }
  }
`;

const LEGEND_STYLES = `
  @media (max-width: 320px) {
    .panel { min-width: 0; }
    .legend li { align-items: flex-start; min-width: 0; }
    .legend li > span:last-child { min-width: 0; overflow-wrap: anywhere; }
  }
  @media (forced-colors: active), (prefers-contrast: more) {
    .legend li { color: CanvasText; }
    .legend .swatch {
      background: Canvas;
      border: 2px solid CanvasText;
      forced-color-adjust: none;
    }
  }
`;

const LAYER_LIST_STYLES = `
  .layer-row {
    border-top: 1px solid transparent;
    display: grid;
    gap: 4px;
  }
  .layer-row[draggable="true"] { cursor: grab; }
  .layer-row__tools {
    align-items: center;
    display: flex;
    gap: 6px;
    padding-inline-start: 24px;
  }
  .opacity { flex: 1; min-width: 60px; }
  .move { min-width: 32px; padding: 0; }
  @media (forced-colors: active), (prefers-contrast: more) {
    .layer-row {
      border-top-color: CanvasText;
    }
    .layer-row input[type="checkbox"]:checked + span {
      color: Highlight;
    }
    .layer-row__tools button {
      border-color: ButtonText;
    }
  }
  @media (max-width: 320px) {
    .panel { min-width: 0; }
    .layer-row__tools { flex-wrap: wrap; padding-left: 0; }
    .opacity { min-width: 0; width: 100%; }
    .move { flex: 1 1 32px; }
  }
`;

const SEARCH_STYLES = themedCss`
  :host { direction: inherit; }
  :host([dir="rtl"]) { direction: rtl; }
  .search {
    border: 1px solid var(--honua-ui-border);
    border-radius: 8px;
    min-width: 0;
    padding-block: 10px;
    padding-inline: 10px;
    width: 100%;
  }
  form button { padding-block: 0; padding-inline: 10px; }
  form { display: grid; gap: 8px; grid-template-columns: minmax(0, 1fr) auto; min-width: 0; }
  input {
    border: 1px solid var(--honua-ui-muted);
    border-radius: 6px;
    min-height: 32px;
    min-width: 0;
    padding-block: 0;
    padding-inline: 9px;
  }
  .results {
    display: grid;
    gap: 6px;
    list-style: none;
    margin-block-start: 10px;
    margin-inline: 0;
    padding: 0;
  }
  .results button { text-align: start; width: 100%; }
  .suggestions {
    border: 1px solid var(--honua-ui-border);
    border-radius: 6px;
    display: grid;
    list-style: none;
    margin-block-start: 6px;
    margin-inline: 0;
    overflow: hidden;
    padding: 0;
  }
  .suggestions[hidden] { display: none; }
  .suggestions [role="option"] {
    cursor: pointer;
    padding-block: 6px;
    padding-inline: 9px;
  }
  .suggestions [role="option"][aria-selected="true"] {
    background: var(--honua-ui-accent);
    color: var(--honua-ui-accent-fg);
  }
  .status { color: var(--honua-ui-muted); margin-block-start: 6px; margin-inline: 0; }
  .status:empty { display: none; }
  @media (max-width: 320px) {
    form { grid-template-columns: minmax(0, 1fr); }
    form button { width: 100%; }
  }
  @media (forced-colors: active), (prefers-contrast: more) {
    .search, input, button, .suggestions { border-color: CanvasText; }
    .suggestions [role="option"][aria-selected="true"] {
      background: Highlight;
      color: HighlightText;
    }
  }
`;

const EDITOR_STYLES = themedCss`
  :host { direction: inherit; }
  :host([dir="rtl"]) { direction: rtl; }
  .editor {
    border: 1px solid var(--honua-ui-border);
    border-radius: 8px;
    padding-block: 10px;
    padding-inline: 10px;
  }
  button { padding-block: 0; padding-inline: 10px; }
  .editor__bar, .editor__actions { align-items: center; display: flex; gap: 8px; justify-content: space-between; }
  .editor__actions { justify-content: flex-start; }
  .selection { margin-block: 10px 4px; margin-inline: 0; }
  .muted { margin-block: 0 10px; margin-inline: 0; }
  @media (forced-colors: active), (prefers-contrast: more) {
    .editor {
      background: Canvas;
      border-color: CanvasText;
      color: CanvasText;
    }
    .editor__actions button {
      border-color: ButtonText;
      color: ButtonText;
    }
  }
  @media (max-width: 320px) {
    .editor { min-width: 0; }
    .editor__bar { align-items: flex-start; flex-direction: column; }
    .editor__actions { flex-wrap: wrap; }
    .editor__actions button {
      flex: 1 1 120px;
      min-width: 0;
      overflow-wrap: anywhere;
      white-space: normal;
    }
  }
`;

const FORCED_COLORS_CONTROL_PANEL_BASE = `
    .control-panel {
      background: Canvas;
      border-color: CanvasText;
      color: CanvasText;
    }
    .control-panel__bar span, .empty { color: CanvasText; }`;

const BASEMAP_CONTROL_STYLES = `
  @media (forced-colors: active), (prefers-contrast: more) {${FORCED_COLORS_CONTROL_PANEL_BASE}
    .segmented button {
      background: ButtonFace;
      border: 2px solid ButtonText;
      color: ButtonText;
      forced-color-adjust: none;
    }
    .segmented button[aria-pressed="true"] {
      background: Highlight;
      border-color: Highlight;
      color: HighlightText;
    }
    .segmented button:focus-visible {
      outline: 2px solid Highlight;
      outline-offset: 2px;
    }
  }
`;

const ACTION_PANEL_STYLES = `
  @media (forced-colors: active), (prefers-contrast: more) {${FORCED_COLORS_CONTROL_PANEL_BASE}
    .button-stack button {
      background: ButtonFace;
      border: 2px solid ButtonText;
      color: ButtonText;
      forced-color-adjust: none;
    }
    .button-stack button:disabled {
      border-color: GrayText;
      color: GrayText;
    }
  }
`;

export function mapStyles(): string {
  return MAP_STYLES;
}

export function legendStyles(): string {
  return LEGEND_STYLES;
}

export function layerListStyles(): string {
  return LAYER_LIST_STYLES;
}

export function searchStyles(): string {
  return SEARCH_STYLES;
}

export function editorStyles(): string {
  return EDITOR_STYLES;
}

export function basemapControlStyles(): string {
  return BASEMAP_CONTROL_STYLES;
}

export function actionPanelStyles(): string {
  return ACTION_PANEL_STYLES;
}
