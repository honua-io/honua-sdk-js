import { describe, expect, it } from "vitest";
import { HONUA_THEME_CSS } from "../src/theme.js";

const FOCUS_VISIBLE_SELECTORS = [
  ".honua-btn",
  ".honua-input",
  ".honua-select",
  ".honua-basemap-trigger",
  ".honua-basemap-tile",
  ".honua-chart-row",
  ".honua-hist-col",
  ".honua-legend-btn",
  ".honua-seg-btn",
  ".honua-story-pill",
  ".honua-story-step",
  ".honua-range-in",
  ".honua-toc-btn",
  ".honua-toc-main",
  ".honua-toc-group-btn",
  ".honua-chip button",
  ".honua-scatter-pt",
  ".honua-table th button",
  ".honua-table tbody tr",
] as const;

describe("browser-eval UI layout and interaction regressions", () => {
  it("uses minmax(0,1fr) at <=900px so wide maps or tables cannot overflow mobile viewports", () => {
    expect(HONUA_THEME_CSS).toContain(
      '@media (max-width:900px){honua-exploration:is([layout="grid"],[layout="split"],[layout="workbench"]){grid-template-columns:minmax(0,1fr)}',
    );
    expect(HONUA_THEME_CSS).not.toContain("{grid-template-columns:1fr}");
  });

  it("hides closed drawers from focus and layout overflow while keeping open drawers interactive", () => {
    expect(HONUA_THEME_CSS).toMatch(/\.honua-drawer\{[^}]*visibility:hidden;pointer-events:none/);
    expect(HONUA_THEME_CSS).toMatch(/\.honua-drawer\.is-open\{[^}]*visibility:visible;pointer-events:auto/);
  });

  it("offsets top-left map overlays clear of canvas widget bar and open left dock", () => {
    expect(HONUA_THEME_CSS).toContain(
      'honua-exploration[layout="canvas"]:where(:has(>.honua-widget-bar)) .honua-map-overlay-top-left{top:56px}',
    );
    expect(HONUA_THEME_CSS).toContain(
      'honua-exploration[layout="canvas"]:where(:not([data-collapsed-left]):not([presentation]):has(>:is([slot="left"],[data-dock="left"]))) .honua-map-overlay-top-left{top:10px;left:334px}',
    );
    expect(HONUA_THEME_CSS).toContain(
      'honua-exploration[layout="canvas"]:where(:has(>.honua-widget-bar)) .honua-map-overlay-top-left{top:56px;left:10px}',
    );
  });

  it("disables text selection and touch scrolling on timeseries SVG brush to prevent dragstart/pointercancel", () => {
    expect(HONUA_THEME_CSS).toContain(".honua-ts-svg{touch-action:none;user-select:none;cursor:crosshair}");
  });

  it("constrains search match metadata cleanly so it cannot overflow or block input interaction", () => {
    expect(HONUA_THEME_CSS).toMatch(
      /\.honua-search-meta\{[^}]*display:block;[^}]*pointer-events:none;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap/,
    );
    expect(HONUA_THEME_CSS).toMatch(/\.honua-search-meta\[data-partial\]\{[^}]*max-width:none/);
  });
});

describe("browser-eval UI focus and contrast regressions", () => {
  it("applies focus-visible outlines to custom interactive controls", () => {
    const match = /:is\(([^)]+)\):focus-visible\{outline:2px solid var\(--honua-accent\)/.exec(HONUA_THEME_CSS);
    expect(match).not.toBeNull();
    const selectors = match?.[1] ?? "";
    for (const sel of FOCUS_VISIBLE_SELECTORS) expect(selectors).toContain(sel);
  });

  it("preserves WCAG AA contrast by avoiding low-opacity text stacking and brightening dark danger ink", () => {
    expect(HONUA_THEME_CSS).toContain("--honua-danger:#f77276");
    expect(HONUA_THEME_CSS).toContain(".honua-alert-acknowledged{border-style:dashed}");
    expect(HONUA_THEME_CSS).toContain(".honua-alert-detail{color:var(--honua-ink)}");
    expect(HONUA_THEME_CSS).toContain(".honua-alert-time{font-size:11px;font-family:var(--honua-mono)}");
    expect(HONUA_THEME_CSS).toContain(".honua-toc-item.is-hidden .honua-toc-main{color:var(--honua-ink-muted)}");
    expect(HONUA_THEME_CSS).not.toContain(
      ".honua-story-step{padding:14px 16px;border-radius:var(--honua-radius);border:1px solid var(--honua-border);background:var(--honua-surface);cursor:pointer;opacity:.72}",
    );
  });
});
