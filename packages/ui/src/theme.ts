export const HONUA_THEME_CSS = `
:root,
[data-honua-theme="light"],
honua-exploration[theme="light"] {
  --honua-font: "Inter", "IBM Plex Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  --honua-mono: "JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, monospace;
  --honua-bg: #f3f5f7;
  --honua-surface: #ffffff;
  --honua-surface-subtle: #edf1f5;
  --honua-surface-hover: #e5ebf1;
  --honua-border: #d5dde5;
  --honua-border-strong: #b6c3d0;
  --honua-ink: #0f1b26;
  --honua-ink-secondary: #3e5062;
  --honua-ink-muted: #5b6e80;
  --honua-accent: #0b6e8c;
  --honua-accent-hover: #085972;
  --honua-accent-soft: #e1f1f6;
  --honua-accent-ink: #ffffff;
  --honua-success: #157a4f;
  --honua-success-soft: #e2f5ec;
  --honua-warning: #a85d0a;
  --honua-warning-soft: #fef3e2;
  --honua-danger: #c02a2a;
  --honua-danger-soft: #fdeaea;
  --honua-map-bg: #d7e1e7;
  --honua-map-land: #e4e8e5;
  --honua-map-land-stroke: #b3bfc6;
  --honua-map-grid: rgba(15, 27, 38, 0.055);
  --honua-radius: 10px;
  --honua-radius-sm: 6px;
  --honua-shadow-overlay: 0 12px 32px rgba(15, 27, 38, 0.14);
  --honua-ease: cubic-bezier(0.16, 1, 0.3, 1);
  color-scheme: light;
}

[data-honua-theme="dark"],
honua-exploration[theme="dark"] {
  --honua-bg: #0b1117;
  --honua-surface: #121b24;
  --honua-surface-subtle: #17232f;
  --honua-surface-hover: #1d2c3b;
  --honua-border: #243546;
  --honua-border-strong: #364e66;
  --honua-ink: #edf3f8;
  --honua-ink-secondary: #a2b5c8;
  --honua-ink-muted: #7f95aa;
  --honua-accent: #27b4d4;
  --honua-accent-hover: #41c6e4;
  --honua-accent-soft: rgba(39, 180, 212, 0.15);
  --honua-accent-ink: #07141c;
  --honua-success: #2ec486;
  --honua-success-soft: rgba(46, 196, 134, 0.14);
  --honua-warning: #f0a429;
  --honua-warning-soft: rgba(240, 164, 41, 0.15);
  --honua-danger: #f2555a;
  --honua-danger-soft: rgba(242, 85, 90, 0.16);
  --honua-map-bg: #121a22;
  --honua-map-land: #1b2530;
  --honua-map-land-stroke: #314254;
  --honua-map-grid: rgba(237, 243, 248, 0.045);
  --honua-shadow-overlay: 0 16px 40px rgba(0, 0, 0, 0.48);
  color-scheme: dark;
}

honua-exploration,
honua-map,
honua-indicator,
honua-chart,
honua-feature-table,
honua-feature-inspection,
honua-filter-builder,
honua-layer-list,
honua-legend,
honua-search,
honua-export,
honua-alert-banner,
honua-time-slider,
honua-swipe,
honua-basemap-switcher,
honua-story,
honua-story-step {
  box-sizing: border-box;
  font-family: var(--honua-font);
  color: var(--honua-ink);
}

honua-exploration *,
honua-map *,
honua-indicator *,
honua-chart *,
honua-feature-table *,
honua-feature-inspection *,
honua-filter-builder *,
honua-layer-list *,
honua-legend *,
honua-search *,
honua-export *,
honua-alert-banner *,
honua-time-slider *,
honua-swipe *,
honua-basemap-switcher *,
honua-story *,
honua-story-step * {
  box-sizing: border-box;
}

honua-exploration {
  display: block;
  position: relative;
  background: var(--honua-bg);
  color: var(--honua-ink);
  font-size: 13px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
}

honua-exploration ::selection {
  background: var(--honua-accent-soft);
  color: var(--honua-ink);
}

honua-exploration[layout="grid"] {
  display: grid;
  gap: 12px;
  grid-template-columns: repeat(12, minmax(0, 1fr));
  align-items: stretch;
}

/* Zero-specificity default 12-column spans so unstyled direct children never collapse into skinny columns */
:where(
  honua-exploration[layout="grid"] > honua-alert-banner,
  honua-exploration[layout="grid"] > honua-feature-table,
  honua-exploration[layout="grid"] > honua-filter-builder,
  honua-exploration[layout="grid"] > honua-time-slider
) {
  grid-column: span 12;
}

:where(honua-exploration[layout="grid"] > honua-map) {
  grid-column: span 8;
}

:where(
  honua-exploration[layout="grid"] > honua-indicator,
  honua-exploration[layout="grid"] > honua-chart,
  honua-exploration[layout="grid"] > honua-legend,
  honua-exploration[layout="grid"] > honua-layer-list,
  honua-exploration[layout="grid"] > honua-swipe,
  honua-exploration[layout="grid"] > honua-search,
  honua-exploration[layout="grid"] > honua-basemap-switcher,
  honua-exploration[layout="grid"] > honua-export
) {
  grid-column: span 4;
}

:where(honua-exploration[layout="grid"] > honua-feature-inspection) {
  display: contents;
}

honua-exploration[layout="split"] {
  display: grid;
  gap: 12px;
  grid-template-columns: minmax(0, 1.55fr) minmax(320px, 1fr);
  align-items: stretch;
}

honua-exploration[layout="stack"] {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.honua-panel {
  background: var(--honua-surface);
  border: 1px solid var(--honua-border);
  border-radius: var(--honua-radius);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.honua-panel-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--honua-border);
  background: var(--honua-surface);
}

.honua-panel-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin-left: auto;
}

.honua-scope-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid var(--honua-border);
  background: var(--honua-surface-subtle);
  color: var(--honua-ink-secondary);
  font-size: 10.5px;
  font-weight: 550;
  line-height: 1.5;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.honua-panel-title {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--honua-ink);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.honua-panel-meta {
  font-size: 11px;
  color: var(--honua-ink-muted);
  font-variant-numeric: tabular-nums;
}

.honua-num {
  font-variant-numeric: tabular-nums;
}

.honua-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border-radius: var(--honua-radius-sm);
  border: 1px solid var(--honua-border);
  background: var(--honua-surface);
  color: var(--honua-ink);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background 150ms var(--honua-ease), border-color 150ms var(--honua-ease), color 150ms var(--honua-ease);
}

.honua-btn:hover:not(:disabled) {
  background: var(--honua-surface-hover);
  border-color: var(--honua-border-strong);
}

.honua-btn:focus-visible,
.honua-input:focus-visible,
.honua-select:focus-visible {
  outline: 2px solid var(--honua-accent);
  outline-offset: 1px;
}

.honua-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.honua-btn-primary {
  background: var(--honua-accent);
  border-color: var(--honua-accent);
  color: var(--honua-accent-ink);
}

.honua-btn-primary:hover:not(:disabled) {
  background: var(--honua-accent-hover);
  border-color: var(--honua-accent-hover);
}

.honua-btn-ghost {
  border-color: transparent;
  background: transparent;
  color: var(--honua-ink-secondary);
}

.honua-btn-ghost:hover:not(:disabled) {
  background: var(--honua-surface-subtle);
  color: var(--honua-ink);
}

.honua-input,
.honua-select {
  height: 30px;
  padding: 0 10px;
  border-radius: var(--honua-radius-sm);
  border: 1px solid var(--honua-border);
  background: var(--honua-surface);
  color: var(--honua-ink);
  font-family: inherit;
  font-size: 12px;
  min-width: 0;
}

.honua-input::placeholder {
  color: var(--honua-ink-muted);
}

.honua-skeleton {
  border-radius: 4px;
  background: linear-gradient(90deg, var(--honua-surface-subtle) 25%, var(--honua-surface-hover) 50%, var(--honua-surface-subtle) 75%);
  background-size: 200% 100%;
  animation: honua-shimmer 1.4s ease infinite;
}

@keyframes honua-shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

.honua-empty {
  padding: 20px 14px;
  text-align: center;
  color: var(--honua-ink-muted);
  font-size: 12px;
}

.honua-error {
  padding: 10px 14px;
  background: var(--honua-danger-soft);
  color: var(--honua-danger);
  border-radius: var(--honua-radius-sm);
  font-size: 12px;
  font-weight: 500;
}

/* Indicator */
honua-indicator {
  display: block;
}

.honua-kpi {
  background: var(--honua-surface);
  border: 1px solid var(--honua-border);
  border-radius: var(--honua-radius);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  height: 100%;
}

.honua-kpi-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}

.honua-kpi-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--honua-ink-secondary);
}

.honua-kpi-value {
  font-size: 24px;
  font-weight: 650;
  letter-spacing: -0.025em;
  line-height: 1.1;
  color: var(--honua-ink);
  font-variant-numeric: tabular-nums;
}

.honua-kpi-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--honua-ink-muted);
  font-variant-numeric: tabular-nums;
}

.honua-kpi-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: var(--honua-accent-soft);
  color: var(--honua-accent);
}

/* Map */
honua-map {
  display: block;
  min-height: 340px;
}

.honua-map-shell {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 340px;
  background: var(--honua-map-bg);
  border: 1px solid var(--honua-border);
  border-radius: var(--honua-radius);
  overflow: hidden;
}

.honua-map-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.honua-map-canvas canvas {
  display: block;
}

.honua-map-canvas .maplibregl-map {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  font: 11px/1.4 var(--honua-font);
}

.honua-map-canvas .maplibregl-canvas-container {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  cursor: grab;
}

.honua-map-canvas .maplibregl-canvas-container:active {
  cursor: grabbing;
}

.honua-map-canvas .maplibregl-control-container {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 3;
}

.honua-map-canvas .maplibregl-ctrl-bottom-right {
  position: absolute;
  right: 10px;
  bottom: 10px;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  pointer-events: none;
}

.honua-map-canvas .maplibregl-ctrl {
  pointer-events: auto;
}

.honua-map-canvas .maplibregl-ctrl-scale {
  background: color-mix(in srgb, var(--honua-surface) 88%, transparent);
  color: var(--honua-ink-secondary);
  border: 1.5px solid var(--honua-ink-secondary);
  border-top: none;
  padding: 0 5px;
  font-size: 10px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
  border-radius: 0 0 2px 2px;
}

.honua-map-canvas .maplibregl-ctrl-attrib {
  background: color-mix(in srgb, var(--honua-surface) 86%, transparent);
  color: var(--honua-ink-muted);
  border: 1px solid var(--honua-border);
  border-radius: 999px;
  padding: 1px 7px;
  font-size: 10px;
  line-height: 1.5;
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.honua-map-canvas .maplibregl-ctrl-attrib.maplibregl-compact .maplibregl-ctrl-attrib-inner {
  display: none;
}

.honua-map-canvas .maplibregl-ctrl-attrib.maplibregl-compact.maplibregl-compact-show .maplibregl-ctrl-attrib-inner {
  display: inline;
}

.honua-map-canvas .maplibregl-ctrl-attrib-button {
  position: static;
  flex-shrink: 0;
  appearance: none;
  border: none;
  background: transparent;
  color: var(--honua-ink-secondary);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  width: 18px;
  height: 18px;
  padding: 0;
  cursor: pointer;
}

.honua-map-canvas .maplibregl-ctrl-attrib-button::before {
  content: "i";
}

.honua-map-canvas .maplibregl-ctrl-attrib a {
  color: var(--honua-ink-secondary);
  text-decoration: none;
}

.honua-map-canvas .maplibregl-ctrl-attrib a:hover {
  text-decoration: underline;
}

.honua-map-hud {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 5;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.honua-map-overlay {
  position: absolute;
  z-index: 4;
  display: flex;
  flex-direction: column;
  gap: 6px;
  pointer-events: none;
  max-width: calc(100% - 68px);
}

.honua-map-overlay:empty {
  display: none;
}

.honua-map-overlay > * {
  pointer-events: auto;
}

.honua-map-overlay-top-left {
  top: 10px;
  left: 10px;
  align-items: flex-start;
}

.honua-map-overlay-top-right {
  top: 10px;
  right: 48px;
  align-items: flex-end;
}

.honua-map-overlay-bottom-left {
  bottom: 44px;
  left: 10px;
  align-items: flex-start;
}

.honua-map-overlay-bottom-right {
  bottom: 64px;
  right: 10px;
  align-items: flex-end;
}

.honua-basemap-compact {
  position: relative;
  display: inline-flex;
  align-items: flex-start;
}

.honua-basemap-trigger {
  position: relative;
  width: 36px;
  height: 36px;
  padding: 2px;
  border-radius: 7px;
  border: 1.5px solid color-mix(in srgb, var(--honua-surface) 92%, var(--honua-border-strong));
  background: var(--honua-surface);
  box-shadow: 0 2px 8px rgba(15, 27, 38, 0.22);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: transform 120ms var(--honua-ease), box-shadow 120ms var(--honua-ease), border-color 120ms var(--honua-ease);
}

.honua-basemap-trigger:hover {
  transform: translateY(-1px);
  border-color: var(--honua-accent);
  box-shadow: 0 4px 12px rgba(15, 27, 38, 0.26);
}

.honua-basemap-trigger:focus-visible {
  outline: 2px solid var(--honua-accent);
  outline-offset: 2px;
}

.honua-basemap-trigger-swatch,
.honua-basemap-swatch {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 4px;
  overflow: hidden;
  border: 1px solid rgba(15, 27, 38, 0.12);
}

.honua-basemap-trigger-swatch svg,
.honua-basemap-swatch svg {
  display: block;
  width: 100%;
  height: 100%;
}

.honua-basemap-popover {
  position: absolute;
  top: 0;
  left: 42px;
  display: flex;
  align-items: stretch;
  gap: 5px;
  padding: 5px;
  border-radius: 8px;
  border: 1px solid var(--honua-border-strong);
  background: color-mix(in srgb, var(--honua-surface) 95%, transparent);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  box-shadow: var(--honua-shadow-overlay);
  z-index: 6;
}

.honua-basemap-popover[hidden] {
  display: none;
}

.honua-map-overlay-top-right .honua-basemap-popover,
.honua-map-overlay-bottom-right .honua-basemap-popover {
  left: auto;
  right: 42px;
}

.honua-map-overlay-bottom-left .honua-basemap-popover,
.honua-map-overlay-bottom-right .honua-basemap-popover {
  top: auto;
  bottom: 0;
}

.honua-basemap-tile {
  appearance: none;
  border: 1.5px solid transparent;
  background: transparent;
  padding: 2px;
  border-radius: 6px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  cursor: pointer;
  color: var(--honua-ink-secondary);
  font-family: inherit;
  transition: background 120ms var(--honua-ease), border-color 120ms var(--honua-ease), color 120ms var(--honua-ease);
}

.honua-basemap-tile:hover {
  background: var(--honua-surface-subtle);
  color: var(--honua-ink);
}

.honua-basemap-tile .honua-basemap-swatch {
  width: 38px;
  height: 30px;
}

.honua-basemap-tile-label {
  font-size: 10px;
  font-weight: 550;
  line-height: 1.1;
  white-space: nowrap;
}

.honua-basemap-tile.is-active {
  border-color: var(--honua-accent);
  background: var(--honua-accent-soft);
  color: var(--honua-ink);
}

.honua-basemap-tile.is-active .honua-basemap-tile-label {
  font-weight: 650;
}

.honua-map-hud .honua-btn {
  width: 30px;
  height: 30px;
  padding: 0;
  background: var(--honua-surface);
}

.honua-map-status {
  position: absolute;
  left: 10px;
  bottom: 10px;
  z-index: 4;
  padding: 4px 9px;
  border-radius: var(--honua-radius-sm);
  border: 1px solid var(--honua-border);
  background: var(--honua-surface);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--honua-ink-secondary);
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.honua-map-tooltip {
  position: absolute;
  z-index: 6;
  pointer-events: none;
  padding: 6px 10px;
  border-radius: var(--honua-radius-sm);
  border: 1px solid var(--honua-border-strong);
  background: var(--honua-surface);
  color: var(--honua-ink);
  font-size: 12px;
  box-shadow: var(--honua-shadow-overlay);
  max-width: 240px;
  transform: translate(12px, -12px);
}

.honua-map-popup {
  position: absolute;
  left: 10px;
  top: 52px;
  z-index: 5;
  width: 240px;
  background: var(--honua-surface);
  border: 1px solid var(--honua-border-strong);
  border-radius: var(--honua-radius);
  box-shadow: var(--honua-shadow-overlay);
  overflow: hidden;
}

.honua-map-popup-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px;
  border-bottom: 1px solid var(--honua-border);
  font-weight: 600;
  font-size: 12px;
}

.honua-map-popup-body {
  padding: 8px 10px;
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 10px;
  font-size: 11.5px;
}

.honua-map-popup-body dt {
  color: var(--honua-ink-muted);
  margin: 0;
}

.honua-map-popup-body dd {
  margin: 0;
  text-align: right;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

/* Chart */
honua-chart {
  display: block;
}

.honua-chart-body {
  padding: 10px 14px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.honua-chart-row {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 5px 7px;
  margin: 0 -7px;
  border: 1px solid transparent;
  border-radius: var(--honua-radius-sm);
  background: transparent;
  color: inherit;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  width: calc(100% + 14px);
  transition: background 140ms var(--honua-ease), border-color 140ms var(--honua-ease), opacity 140ms var(--honua-ease);
}

.honua-chart-row:hover {
  background: var(--honua-surface-subtle);
}

.honua-chart-row[aria-pressed="true"] {
  background: var(--honua-accent-soft);
  border-color: var(--honua-accent);
}

.honua-chart-row.is-dimmed {
  opacity: 0.45;
}

.honua-chart-row-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.honua-chart-cat {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 500;
  color: var(--honua-ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.honua-swatch {
  width: 9px;
  height: 9px;
  border-radius: 2px;
  flex-shrink: 0;
}

.honua-swatch-nodata {
  border: 1px dashed var(--honua-border-strong);
}

.honua-chart-val {
  font-size: 12px;
  font-weight: 600;
  color: var(--honua-ink-secondary);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.honua-chart-track {
  display: block;
  height: 7px;
  width: 100%;
  border-radius: 999px;
  background: var(--honua-surface-subtle);
  overflow: hidden;
}

.honua-chart-bar {
  display: block;
  height: 100%;
  border-radius: 999px;
  transition: width 220ms var(--honua-ease);
}

/* Table */
honua-feature-table {
  display: block;
}

.honua-table-wrap {
  overflow: auto;
  max-height: 240px;
}

.honua-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
}

.honua-status-alert {
  background: var(--honua-danger-soft);
  color: var(--honua-danger);
}

.honua-status-active {
  background: var(--honua-success-soft);
  color: var(--honua-success);
}

.honua-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.honua-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--honua-surface-subtle);
  color: var(--honua-ink-secondary);
  font-weight: 600;
  text-align: left;
  padding: 8px 12px;
  border-bottom: 1px solid var(--honua-border);
  white-space: nowrap;
  user-select: none;
}

.honua-table th.is-num,
.honua-table td.is-num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.honua-table th button {
  all: unset;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: inherit;
}

.honua-table td {
  padding: 7px 12px;
  border-bottom: 1px solid var(--honua-border);
  color: var(--honua-ink);
  white-space: nowrap;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.honua-table tbody tr {
  cursor: pointer;
  transition: background 120ms var(--honua-ease);
}

.honua-table tbody tr:hover {
  background: var(--honua-surface-subtle);
}

.honua-table tbody tr.is-selected {
  background: var(--honua-accent-soft);
}

/* Slide-over Inspection Drawer */
honua-feature-inspection {
  display: block;
}

.honua-drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
  background: rgba(8, 16, 24, 0.28);
  opacity: 0;
  pointer-events: none;
  transition: opacity 180ms var(--honua-ease);
}

.honua-drawer-backdrop.is-open {
  opacity: 1;
  pointer-events: auto;
}

.honua-drawer {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(380px, 92vw);
  z-index: 41;
  background: var(--honua-surface);
  border-left: 1px solid var(--honua-border);
  box-shadow: var(--honua-shadow-overlay);
  display: flex;
  flex-direction: column;
  transform: translateX(100%);
  transition: transform 220ms var(--honua-ease);
}

.honua-drawer.is-open {
  transform: translateX(0);
}

.honua-drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 16px 18px 14px;
  border-bottom: 1px solid var(--honua-border);
}

.honua-drawer-title {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
  letter-spacing: -0.015em;
  color: var(--honua-ink);
}

.honua-drawer-sub {
  margin-top: 3px;
  font-size: 11.5px;
  color: var(--honua-ink-muted);
  font-family: var(--honua-mono);
}

.honua-drawer-body {
  flex: 1;
  overflow: auto;
  padding: 14px 18px;
}

.honua-kv-list {
  margin: 0;
  display: flex;
  flex-direction: column;
}

.honua-kv-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 14px;
  padding: 8px 0;
  border-bottom: 1px solid var(--honua-border);
}

.honua-kv-row dt {
  margin: 0;
  font-size: 12px;
  color: var(--honua-ink-muted);
}

.honua-kv-row dd {
  margin: 0;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--honua-ink);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.honua-drawer-foot {
  padding: 12px 18px;
  border-top: 1px solid var(--honua-border);
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

/* Filter builder, search, layers, legend, export, alert */
honua-filter-builder,
honua-layer-list,
honua-legend,
honua-search,
honua-export,
honua-alert-banner,
honua-time-slider,
honua-swipe,
honua-basemap-switcher,
honua-story,
honua-story-step {
  display: block;
}

.honua-search-box {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
}

.honua-search-box .honua-search-icon {
  position: absolute;
  left: 9px;
  color: var(--honua-ink-muted);
  display: inline-flex;
  pointer-events: none;
}

.honua-search-box .honua-input {
  width: 100%;
  padding-left: 30px;
  padding-right: 54px;
}

.honua-search-meta {
  position: absolute;
  right: 8px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--honua-ink-muted);
  font-variant-numeric: tabular-nums;
}

.honua-filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.honua-chip-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.honua-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--honua-accent-soft);
  color: var(--honua-accent);
  font-size: 11.5px;
  font-weight: 500;
}

.honua-chip button {
  all: unset;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  opacity: 0.75;
}

.honua-chip button:hover {
  opacity: 1;
}

.honua-layer-items,
.honua-legend-items {
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.honua-layer-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}

.honua-layer-label {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}

.honua-legend-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
}

.honua-legend-entry {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--honua-ink-secondary);
  font-variant-numeric: tabular-nums;
}

.honua-legend-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: var(--honua-radius-sm);
  border: 1px solid var(--honua-border);
  background: var(--honua-surface);
  color: var(--honua-ink);
  font-family: inherit;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: background 140ms var(--honua-ease), border-color 140ms var(--honua-ease), opacity 140ms var(--honua-ease);
}

.honua-legend-btn:hover {
  background: var(--honua-surface-subtle);
  border-color: var(--honua-border-strong);
}

.honua-legend-btn[aria-pressed="true"] {
  background: var(--honua-accent-soft);
  border-color: var(--honua-accent);
  color: var(--honua-ink);
  font-weight: 600;
}

.honua-legend-btn.is-dimmed {
  opacity: 0.45;
}

.honua-legend-count {
  font-size: 10.5px;
  color: var(--honua-ink-muted);
  font-variant-numeric: tabular-nums;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--honua-surface-subtle);
}

.honua-legend-prop {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
  font-size: 11.5px;
  color: var(--honua-ink-secondary);
  font-variant-numeric: tabular-nums;
}

.honua-legend-prop-stop {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.honua-prop-dot {
  display: inline-block;
  border-radius: 999px;
  border: 1.5px solid #ffffff;
  box-shadow: 0 0 0 1px var(--honua-border);
  flex-shrink: 0;
}

.honua-legend-heat {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.honua-heat-ramp {
  height: 9px;
  border-radius: 999px;
  width: 100%;
}

.honua-heat-labels {
  display: flex;
  justify-content: space-between;
  font-size: 10.5px;
  color: var(--honua-ink-muted);
  font-variant-numeric: tabular-nums;
}

/* Table inline filter bar */
.honua-table-filterbar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--honua-border);
  background: var(--honua-surface-subtle);
}

.honua-table-filterbar .honua-input {
  flex: 1;
  height: 26px;
}

.honua-table-filterbar .honua-select {
  height: 26px;
}

/* Time slider, Swipe & Basemap switcher */
.honua-time-body,
.honua-swipe-body {
  padding: 10px 14px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.honua-time-controls {
  display: flex;
  align-items: center;
  gap: 10px;
}

.honua-range {
  flex: 1;
  accent-color: var(--honua-accent);
  cursor: pointer;
}

.honua-time-bounds,
.honua-swipe-labels {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: var(--honua-ink-muted);
  font-variant-numeric: tabular-nums;
}

.honua-basemap-bar {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.honua-segmented {
  display: inline-flex;
  align-items: center;
  padding: 2px;
  border-radius: var(--honua-radius-sm);
  border: 1px solid var(--honua-border);
  background: var(--honua-surface-subtle);
  gap: 2px;
}

.honua-seg-btn {
  border: 1px solid transparent;
  background: transparent;
  color: var(--honua-ink-secondary);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  height: 24px;
  padding: 0 9px;
  border-radius: 4px;
  cursor: pointer;
  transition: background 140ms var(--honua-ease), color 140ms var(--honua-ease);
}

.honua-seg-btn:hover {
  color: var(--honua-ink);
}

.honua-seg-btn.is-active {
  background: var(--honua-surface);
  color: var(--honua-ink);
  border-color: var(--honua-border);
  font-weight: 600;
}

/* Map swipe split overlay */
.honua-map-swipe-overlay {
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
}

.honua-swipe-divider {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--honua-accent);
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.75);
  transform: translateX(-1px);
}

.honua-swipe-handle {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 28px;
  height: 28px;
  border-radius: 999px;
  background: var(--honua-surface);
  border: 2px solid var(--honua-accent);
  color: var(--honua-accent);
  font-size: 12px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow: var(--honua-shadow-overlay);
}

.honua-swipe-badge {
  position: absolute;
  top: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--honua-surface);
  border: 1px solid var(--honua-border);
  font-size: 11px;
  font-weight: 600;
  color: var(--honua-ink);
  white-space: nowrap;
}

.honua-swipe-badge-before {
  right: 10px;
}

.honua-swipe-badge-after {
  left: 10px;
}

/* Story map container & chapters */
.honua-story {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.honua-story-nav {
  position: sticky;
  top: 0;
  z-index: 3;
  background: var(--honua-surface);
  border: 1px solid var(--honua-border);
  border-radius: var(--honua-radius);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.honua-story-nav-head,
.honua-story-nav-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.honua-story-pills {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.honua-story-pill {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  border: 1px solid var(--honua-border);
  background: var(--honua-surface-subtle);
  color: var(--honua-ink-secondary);
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.honua-story-pill.is-active {
  background: var(--honua-accent);
  border-color: var(--honua-accent);
  color: var(--honua-accent-ink);
}

.honua-story-step {
  padding: 14px 16px;
  border-radius: var(--honua-radius);
  border: 1px solid var(--honua-border);
  background: var(--honua-surface);
  cursor: pointer;
  transition: border-color 160ms var(--honua-ease), box-shadow 160ms var(--honua-ease), opacity 160ms var(--honua-ease);
  opacity: 0.72;
}

.honua-story-step.is-active {
  opacity: 1;
  border-color: var(--honua-accent);
  box-shadow: 0 0 0 1px var(--honua-accent-soft);
}

.honua-story-step-head {
  margin-bottom: 6px;
}

.honua-story-step-title {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
  color: var(--honua-ink);
}

.honua-story-step-sub {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--honua-ink-muted);
}

/* Alert banner */
.honua-alert-stack {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.honua-alert {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 14px;
  border-radius: var(--honua-radius);
  border: 1px solid var(--honua-border);
  background: var(--honua-surface);
  font-size: 12.5px;
}

.honua-alert-critical,
.honua-alert-high,
.honua-alert-error {
  background: var(--honua-danger-soft);
  border-color: var(--honua-danger);
  color: var(--honua-danger);
}

.honua-alert-acknowledged {
  opacity: 0.65;
}

.honua-alert-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.honua-alert-warning {
  background: var(--honua-warning-soft);
  border-color: var(--honua-warning);
  color: var(--honua-warning);
}

.honua-alert-success {
  background: var(--honua-success-soft);
  border-color: var(--honua-success);
  color: var(--honua-success);
}

.honua-alert-info {
  background: var(--honua-accent-soft);
  border-color: var(--honua-accent);
  color: var(--honua-accent);
}

.honua-alert-main {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}

.honua-alert-copy {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 4px 10px;
}

.honua-alert-title {
  font-weight: 650;
}

.honua-alert-detail {
  color: var(--honua-ink);
  opacity: 0.9;
}

.honua-alert-time {
  font-family: var(--honua-mono);
  font-size: 11px;
  opacity: 0.78;
}

.honua-alert-nominal {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 14px;
  border-radius: var(--honua-radius);
  border: 1px solid var(--honua-border);
  background: var(--honua-surface);
  color: var(--honua-ink-secondary);
  font-size: 12px;
}

.honua-pulse-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--honua-success);
  flex-shrink: 0;
}

@media (max-width: 900px) {
  honua-exploration[layout="grid"],
  honua-exploration[layout="split"] {
    grid-template-columns: 1fr;
  }
  :where(honua-exploration[layout="grid"] > *) {
    grid-column: 1 / -1;
  }
}

@media (prefers-reduced-motion: reduce) {
  honua-exploration *,
  honua-map *,
  honua-story * {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
`;

let themeInjected = false;

export function ensureHonuaTheme(): void {
  if (themeInjected || typeof document === "undefined") return;
  if (document.querySelector("style[data-honua-ui-theme]")) {
    themeInjected = true;
    return;
  }
  const style = document.createElement("style");
  style.setAttribute("data-honua-ui-theme", "1");
  style.textContent = HONUA_THEME_CSS;
  document.head.appendChild(style);
  themeInjected = true;
}
