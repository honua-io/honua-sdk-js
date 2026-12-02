/**
 * Theme-token-aware shadow stylesheets for `<honua-overview-map>` and
 * `<honua-zoom-slider>`.
 *
 * @module
 */

import { themedCss } from "../../controls/theme-tokens.js";

export const OVERVIEW_MAP_STYLES = themedCss`
  .overview {
    background: var(--honua-ui-bg);
    border: 1px solid var(--honua-ui-border);
    border-radius: 8px;
    display: inline-grid;
    gap: 6px;
    max-width: 100%;
    padding: 8px;
  }
  .overview__bar {
    align-items: center;
    display: flex;
    gap: 8px;
    justify-content: space-between;
  }
  .overview__title {
    font-size: 13px;
    font-weight: 600;
    margin: 0;
  }
  .overview__toggle {
    min-height: 28px;
    padding: 0 8px;
  }
  .overview__toggle:focus-visible,
  .overview__canvas:focus-visible {
    outline: 2px solid var(--honua-ui-accent);
    outline-offset: 2px;
  }
  .overview__canvas {
    background: var(--honua-ui-surface);
    border: 1px solid var(--honua-ui-muted);
    border-radius: 6px;
    cursor: crosshair;
    display: block;
    line-height: 0;
    overflow: hidden;
    position: relative;
    touch-action: none;
  }
  .overview__svg {
    display: block;
    height: auto;
    max-width: 100%;
  }
  .overview__grid {
    fill: none;
    stroke: var(--honua-ui-border);
    stroke-width: 0.75;
  }
  .overview__land {
    fill: var(--honua-ui-border);
    opacity: 0.65;
  }
  .overview__extent {
    fill: var(--honua-ui-accent);
    fill-opacity: 0.22;
    stroke: var(--honua-ui-accent);
    stroke-width: 2;
  }
  .overview__status {
    color: var(--honua-ui-muted);
    font-size: 12px;
    margin: 0;
    max-width: 200px;
    overflow-wrap: anywhere;
  }
  @media (max-width: 240px) {
    .overview { display: grid; min-width: 0; width: 100%; }
    .overview__bar { align-items: flex-start; flex-direction: column; }
    .overview__toggle { width: 100%; }
  }
  @media (forced-colors: active), (prefers-contrast: more) {
    .overview { background: Canvas; border-color: CanvasText; color: CanvasText; }
    .overview__canvas { background: Canvas; border-color: CanvasText; }
    .overview__extent { fill: Highlight; stroke: Highlight; }
    .overview__toggle { background: ButtonFace; border-color: ButtonText; color: ButtonText; }
  }
`;

export const ZOOM_SLIDER_STYLES = themedCss`
  .zoom-slider {
    background: var(--honua-ui-bg);
    border: 1px solid var(--honua-ui-border);
    border-radius: 8px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 8px;
  }
  .zoom-slider--vertical { flex-direction: column; }
  .zoom-slider--horizontal { flex-direction: row; }
  .zoom-slider__btn {
    align-items: center;
    display: inline-flex;
    font-weight: 700;
    justify-content: center;
    min-height: 28px;
    min-width: 28px;
    padding: 0;
  }
  .zoom-slider__btn:focus-visible,
  .zoom-slider__track:focus-visible {
    outline: 2px solid var(--honua-ui-accent);
    outline-offset: 2px;
  }
  .zoom-slider__track {
    background: var(--honua-ui-surface);
    border: 1px solid var(--honua-ui-muted);
    border-radius: 999px;
    cursor: pointer;
    position: relative;
    touch-action: none;
  }
  .zoom-slider--vertical .zoom-slider__track { height: 120px; width: 10px; }
  .zoom-slider--horizontal .zoom-slider__track { height: 10px; width: 140px; }
  .zoom-slider__fill {
    background: var(--honua-ui-accent);
    border-radius: 999px;
    display: block;
    position: absolute;
  }
  .zoom-slider--vertical .zoom-slider__fill { bottom: 0; left: 0; right: 0; }
  .zoom-slider--horizontal .zoom-slider__fill { bottom: 0; left: 0; top: 0; }
  .zoom-slider__thumb {
    background: var(--honua-ui-accent);
    border: 2px solid var(--honua-ui-bg);
    border-radius: 50%;
    display: block;
    height: 16px;
    position: absolute;
    width: 16px;
  }
  .zoom-slider--vertical .zoom-slider__thumb { left: 50%; transform: translate(-50%, 50%); }
  .zoom-slider--horizontal .zoom-slider__thumb { top: 50%; transform: translate(-50%, -50%); }
  .zoom-slider__readout {
    color: var(--honua-ui-muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    min-width: 2.5em;
    text-align: center;
  }
  @media (max-width: 240px) {
    .zoom-slider--horizontal { flex-wrap: wrap; justify-content: center; }
    .zoom-slider--horizontal .zoom-slider__track { width: 100px; }
  }
  @media (forced-colors: active), (prefers-contrast: more) {
    .zoom-slider { background: Canvas; border-color: CanvasText; color: CanvasText; }
    .zoom-slider__btn { background: ButtonFace; border-color: ButtonText; color: ButtonText; }
    .zoom-slider__track { background: Canvas; border-color: ButtonText; forced-color-adjust: none; }
    .zoom-slider__fill { background: Highlight; }
    .zoom-slider__thumb { background: ButtonText; border-color: Canvas; }
  }
`;

/** Manage pointer capture + document-level drag listeners without losing events on DOM updates. */
export function beginControlPointerDrag(
  target: HTMLElement,
  event: PointerEvent,
  handlers: { readonly onMove: (ev: PointerEvent) => void; readonly onEnd: () => void },
): () => void {
  try {
    target.setPointerCapture?.(event.pointerId);
  } catch {
    /* synthetic jsdom events have no active pointer id */
  }
  const doc = target.ownerDocument;
  const finish = (): void => {
    dispose();
    handlers.onEnd();
  };
  const dispose = (): void => {
    doc?.removeEventListener("pointermove", handlers.onMove);
    doc?.removeEventListener("pointerup", finish);
    doc?.removeEventListener("pointercancel", finish);
  };
  doc?.addEventListener("pointermove", handlers.onMove);
  doc?.addEventListener("pointerup", finish);
  doc?.addEventListener("pointercancel", finish);
  handlers.onMove(event);
  return dispose;
}
