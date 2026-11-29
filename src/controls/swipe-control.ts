/**
 * `<honua-swipe-control>` — framework-free custom element implementing the
 * dual-map "swipe"/compare trick (issue #279, candidate third control for the
 * native kit, #274).
 *
 * Two MapLibre maps are stacked (the host positions them; the control does
 * not own layout) and the control clips the **top** map against the **bottom**
 * map along a draggable divider via CSS `clip-path`. Dragging the divider (or
 * using the keyboard) reveals more or less of each map and emits a `change`
 * event with the divider position.
 *
 * Like the other controls, this element imports nothing from `maplibre-gl` or
 * the SDK core — it drives any MapLibre `Map` through the duck-typed
 * {@link HonuaSwipeMap} interface (it only needs `getContainer()`), so the
 * `@honua/app-platform/controls` entry stays bundle-independent. Node imports are
 * safe; the element no-ops without a DOM.
 *
 * ## Wiring
 * - `element.topMap = map` / `element.bottomMap = map`, or
 *   `element.connect(topMap, bottomMap)`. The top map is the one that gets
 *   clipped; the bottom map shows through the revealed region.
 *
 * ## Attributes
 * - `position` — divider position as a percentage 0–100 (default 50).
 * - `orientation` — `"vertical"` (default) or `"horizontal"`.
 * - `label` — optional accessible name of the divider. Supply this from the
 *   host application's message source when the divider needs an accessible
 *   name; the control does not provide a locale-specific fallback.
 * - `sync-cameras` — keep both maps' center, zoom, bearing and pitch in step:
 *   moving either map moves the other. The copy never echoes back, so the
 *   two maps cannot drive each other in a loop.
 * - `top-label` / `bottom-label` — optional side labels drawn against the
 *   handle: the bottom map's label on the side the bottom map shows through
 *   (leading), the top map's on the other (trailing). Each also extends the
 *   divider's `aria-valuetext`.
 *
 * ## Events
 * - `change` — `CustomEvent<HonuaSwipeChangeDetail>` (bubbles, composed)
 *   whenever the divider position changes: drag, keyboard, or programmatic
 *   `position` assignment.
 *
 * ## CSS parts
 * - `divider` — the full-length divider line.
 * - `handle` — the draggable grip on the divider.
 * - `top-label` / `bottom-label` — the side labels.
 *
 * The control stacks above map overlays (`z-index` from the
 * `--honua-swipe-z-index` custom property, default 10).
 *
 * ## Accessibility
 * The divider is an ARIA slider (`role="slider"`, `aria-valuenow/min/max`,
 * `aria-orientation`) with arrow-key control (ArrowLeft/ArrowRight or
 * ArrowUp/ArrowDown step by 1, with Shift = 10; PageUp/PageDown step by 10
 * in the ArrowUp/ArrowDown directions; Home/End jump to the ends).
 *
 * @module
 */

import { HTMLElementBase, escapeAttribute, globalDom, renderShadowRoot } from "./element-utils.js";
import { HOST_TEXT_TOKEN } from "./theme-tokens.js";
import type { HonuaSwipeCamera, HonuaSwipeChangeDetail, HonuaSwipeMap, HonuaSwipeOrientation } from "./types.js";

const DEFAULT_POSITION = 50;
const STEP = 1;
const STEP_LARGE = 10;
const MAX_POSITION = 100;
const SYNC_CAMERAS_ATTRIBUTE = "sync-cameras";
const TOP_LABEL_ATTRIBUTE = "top-label";
const BOTTOM_LABEL_ATTRIBUTE = "bottom-label";
/** PageUp/PageDown step by ten in the ArrowUp/ArrowDown directions. */
const PAGE_STEPS: Readonly<Record<string, number>> = { PageUp: -STEP_LARGE, PageDown: STEP_LARGE };

/**
 * Custom element implementing the dual-map swipe/compare divider. Registered
 * as `honua-swipe-control` by {@link defineHonuaSwipeControl} (which runs
 * automatically on import when a `customElements` registry exists).
 */
export class HonuaSwipeControlElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["position", "orientation", "label", SYNC_CAMERAS_ATTRIBUTE, TOP_LABEL_ATTRIBUTE, BOTTOM_LABEL_ATTRIBUTE];
  }

  #topMap: HonuaSwipeMap | undefined;
  #bottomMap: HonuaSwipeMap | undefined;
  #position = DEFAULT_POSITION;
  #rendered = false;
  #dragging = false;
  #disposeDrag: (() => void) | undefined;
  #disposeCameraSync: (() => void) | undefined;

  /** The clipped (overlay) map. Reapplies the clip when assigned. */
  public get topMap(): HonuaSwipeMap | undefined {
    return this.#topMap;
  }

  public set topMap(map: HonuaSwipeMap | undefined) {
    this.#assignTopMap(map);
    this.#restartCameraSync();
  }

  /** The underlying map revealed by the clip. */
  public get bottomMap(): HonuaSwipeMap | undefined {
    return this.#bottomMap;
  }

  public set bottomMap(map: HonuaSwipeMap | undefined) {
    this.#bottomMap = map;
    this.#restartCameraSync();
  }

  /**
   * Wires both maps at once. The first map is clipped against the second.
   * Camera sync restarts once, after both are assigned, so an outgoing map
   * is never moved to match an incoming one.
   */
  public connect(topMap: HonuaSwipeMap, bottomMap?: HonuaSwipeMap): void {
    this.#assignTopMap(topMap);
    if (bottomMap) this.#bottomMap = bottomMap;
    this.#restartCameraSync();
  }

  #assignTopMap(map: HonuaSwipeMap | undefined): void {
    this.#clearClip(this.#topMap);
    this.#topMap = map;
    this.#applyClip();
  }

  /** Divider position as a percentage 0–100. Reflects the `position` attribute. */
  public get position(): number {
    return this.#position;
  }

  public set position(value: number) {
    this.#setPosition(value, true);
  }

  /** Divider orientation. Reflects the `orientation` attribute. */
  public get orientation(): HonuaSwipeOrientation {
    return this.#attr("orientation") === "horizontal" ? "horizontal" : "vertical";
  }

  public set orientation(value: HonuaSwipeOrientation) {
    if (typeof this.setAttribute !== "function") return;
    this.setAttribute("orientation", value === "horizontal" ? "horizontal" : "vertical");
  }

  /** Accessible name of the divider. Reflects the `label` attribute. */
  public get label(): string | null {
    return this.#label();
  }

  public set label(value: string | null) {
    this.#reflectOptional("label", value);
  }

  /** Whether both maps' cameras are kept in step. Reflects the `sync-cameras` attribute. */
  public get syncCameras(): boolean {
    return typeof this.hasAttribute === "function" && this.hasAttribute(SYNC_CAMERAS_ATTRIBUTE);
  }

  /** Keeps both maps' cameras in step; sets `sync-cameras`. */
  public enableCameraSync(): void {
    this.#reflectOptional(SYNC_CAMERAS_ATTRIBUTE, "");
  }

  /** Lets the maps move independently; removes `sync-cameras`. */
  public disableCameraSync(): void {
    this.#reflectOptional(SYNC_CAMERAS_ATTRIBUTE, null);
  }

  /** Label of the top (clipped) map's side. Reflects the `top-label` attribute. */
  public get topLabel(): string | null {
    return this.#attr(TOP_LABEL_ATTRIBUTE);
  }

  public set topLabel(value: string | null) {
    this.#reflectOptional(TOP_LABEL_ATTRIBUTE, value);
  }

  /** Label of the bottom (revealed) map's side. Reflects the `bottom-label` attribute. */
  public get bottomLabel(): string | null {
    return this.#attr(BOTTOM_LABEL_ATTRIBUTE);
  }

  public set bottomLabel(value: string | null) {
    this.#reflectOptional(BOTTOM_LABEL_ATTRIBUTE, value);
  }

  public attributeChangedCallback(name: string, _oldValue: string | null, newValue: string | null): void {
    if (name === "position") {
      const parsed = newValue === null ? DEFAULT_POSITION : Number(newValue);
      if (Number.isFinite(parsed)) this.#setPosition(parsed, false);
      return;
    }
    if (name === "orientation") {
      this.#updateDividerDom();
      this.#applyClip();
      return;
    }
    if (name === SYNC_CAMERAS_ATTRIBUTE) {
      this.#restartCameraSync();
      return;
    }
    if (name === "label" || name === TOP_LABEL_ATTRIBUTE || name === BOTTOM_LABEL_ATTRIBUTE) {
      this.#updateDividerDom();
    }
  }

  public connectedCallback(): void {
    this.#ensureShadowRoot();
    this.render();
    this.#applyClip();
    this.#restartCameraSync();
  }

  public disconnectedCallback(): void {
    this.#disposeDrag?.();
    this.#disposeDrag = undefined;
    this.#stopCameraSync();
  }

  /**
   * Mirrors each map's camera onto the other on every `move`. While one copy
   * is being applied, `move` events from either map are ignored, and a camera
   * already equal to the source is not re-applied, so a jump never echoes
   * back into the map that caused it.
   */
  #restartCameraSync(): void {
    this.#stopCameraSync();
    const top = this.#topMap;
    const bottom = this.#bottomMap;
    if (!this.syncCameras || !this.#isConnected() || !top || !bottom || top === bottom) return;
    if (!isCameraSyncable(top) || !isCameraSyncable(bottom)) return;
    let applying = false;
    const follow = (source: HonuaSwipeMap, target: HonuaSwipeMap) => () => {
      if (applying) return;
      const camera = readCamera(source);
      if (!camera || camerasEqual(camera, readCamera(target))) return;
      applying = true;
      try {
        target.jumpTo?.(camera);
      } finally {
        applying = false;
      }
    };
    const followTop = follow(top, bottom);
    const followBottom = follow(bottom, top);
    top.on?.("move", followTop);
    bottom.on?.("move", followBottom);
    this.#disposeCameraSync = () => {
      top.off?.("move", followTop);
      bottom.off?.("move", followBottom);
    };
    followTop();
  }

  #stopCameraSync(): void {
    this.#disposeCameraSync?.();
    this.#disposeCameraSync = undefined;
  }

  #isConnected(): boolean {
    return (this as { isConnected?: boolean }).isConnected !== false;
  }

  // ── position ───────────────────────────────────────────────

  #setPosition(value: number, fromProperty: boolean): void {
    const next = clampPercent(value);
    const changed = next !== this.#position;
    this.#position = next;
    if (fromProperty) this.#reflectPosition(next);
    this.#updateDividerDom();
    this.#applyClip();
    if (changed) this.#dispatchChange();
  }

  // ── clip-path application ──────────────────────────────────

  #applyClip(): void {
    const container = this.#topMap?.getContainer?.();
    if (!container?.style) return;
    const pct = `${this.#position}%`;
    // Reveal the top map only on the trailing side of the divider so the
    // bottom map shows through on the leading side.
    container.style.clipPath =
      this.orientation === "horizontal"
        ? `inset(${pct} 0 0 0)` // hide the top portion above the divider
        : this.#isRtl()
          ? `inset(0 ${pct} 0 0)` // hide the right portion before the divider
          : `inset(0 0 0 ${pct})`; // hide the left portion before the divider
  }

  #clearClip(map: HonuaSwipeMap | undefined): void {
    const container = map?.getContainer?.();
    if (container?.style) container.style.clipPath = "";
  }

  // ── rendering ──────────────────────────────────────────────

  #ensureShadowRoot(): void {
    if (!this.shadowRoot && typeof this.attachShadow === "function") {
      this.attachShadow({ mode: "open" });
    }
  }

  protected render(): void {
    const root = this.shadowRoot;
    if (!root) return;
    if (this.#rendered) {
      this.#updateDividerDom();
      return;
    }
    const label = this.#label();
    const ariaLabel = label === null ? "" : ` aria-label="${escapeAttribute(label)}"`;
    renderShadowRoot(
      root,
      structuralStyles() + sideLabelStyles() + horizontalSideLabelStyles(),
      `
      <div
        part="divider"
        class="divider"
        role="slider"
        tabindex="0"
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow="${this.#position}"
        aria-orientation="${this.#ariaOrientation()}"
        ${ariaLabel}
      >
        <span part="bottom-label" class="side-label side-label-bottom" aria-hidden="true" hidden></span>
        <span part="handle" class="handle" aria-hidden="true"></span>
        <span part="top-label" class="side-label side-label-top" aria-hidden="true" hidden></span>
      </div>
    `,
    );
    this.#rendered = true;
    this.#bindDivider(root);
    this.#updateDividerDom();
  }

  #divider(): HTMLElement | null {
    const root = this.shadowRoot;
    if (!root || typeof root.querySelector !== "function") return null;
    return root.querySelector<HTMLElement>(".divider");
  }

  #updateDividerDom(): void {
    const divider = this.#divider();
    if (!divider?.style) return;
    const pct = `${this.#position}%`;
    if (this.orientation === "horizontal") {
      divider.style.insetInlineStart = "0";
      divider.style.insetBlockStart = pct;
    } else {
      divider.style.insetBlockStart = "0";
      divider.style.insetInlineStart = pct;
    }
    divider.classList?.toggle("divider-horizontal", this.orientation === "horizontal");
    divider.setAttribute?.("aria-valuenow", String(this.#position));
    divider.setAttribute?.("aria-orientation", this.#ariaOrientation());
    this.#updateLabels(divider);
  }

  #updateLabels(divider: HTMLElement): void {
    setOptionalAttribute(divider, "aria-label", this.#label());
    this.#updateSideLabel(divider, ".side-label-bottom", this.bottomLabel);
    this.#updateSideLabel(divider, ".side-label-top", this.topLabel);
    setOptionalAttribute(divider, "aria-valuetext", this.#valueText());
  }

  #updateSideLabel(divider: HTMLElement, selector: string, text: string | null): void {
    const node = divider.querySelector?.<HTMLElement>(selector);
    if (!node) return;
    node.hidden = !text;
    if (node.textContent !== (text ?? "")) node.textContent = text ?? "";
  }

  /** `"<bottom> <n>%, <top> <100-n>%"`, naming each map's visible share; only the labelled sides. */
  #valueText(): string | null {
    const parts: string[] = [];
    const bottom = this.bottomLabel;
    const top = this.topLabel;
    if (bottom) parts.push(`${bottom} ${this.#position}%`);
    if (top) parts.push(`${top} ${MAX_POSITION - this.#position}%`);
    return parts.length > 0 ? parts.join(", ") : null;
  }

  // ── interaction ────────────────────────────────────────────

  #bindDivider(root: ShadowRoot): void {
    const divider = root.querySelector<HTMLElement>(".divider");
    if (!divider) return;
    divider.addEventListener("pointerdown", (event) => this.#onPointerDown(event as PointerEvent));
    divider.addEventListener("keydown", (event) => this.#onKeyDown(event as KeyboardEvent));
  }

  #onPointerDown(event: PointerEvent): void {
    if (typeof this.getBoundingClientRect !== "function") return;
    this.#dragging = true;
    const divider = this.#divider();
    divider?.setPointerCapture?.(event.pointerId);
    event.preventDefault?.();
    const move = (moveEvent: Event): void => {
      if (this.#dragging) this.#setPositionFromPointer(moveEvent as PointerEvent);
    };
    const up = (upEvent: Event): void => {
      this.#dragging = false;
      divider?.releasePointerCapture?.((upEvent as PointerEvent).pointerId);
      this.#disposeDrag?.();
      this.#disposeDrag = undefined;
    };
    const owner = (divider as EventTarget | null) ?? this;
    owner.addEventListener("pointermove", move as EventListener);
    owner.addEventListener("pointerup", up as EventListener);
    owner.addEventListener("pointercancel", up as EventListener);
    this.#disposeDrag = () => {
      owner.removeEventListener("pointermove", move as EventListener);
      owner.removeEventListener("pointerup", up as EventListener);
      owner.removeEventListener("pointercancel", up as EventListener);
    };
    this.#setPositionFromPointer(event);
  }

  #setPositionFromPointer(event: PointerEvent): void {
    const rect = this.getBoundingClientRect();
    if (!rect) return;
    const ratio =
      this.orientation === "horizontal"
        ? rect.height === 0
          ? 0
          : (event.clientY - rect.top) / rect.height
        : rect.width === 0
          ? 0
          : this.#isRtl()
            ? 1 - (event.clientX - rect.left) / rect.width
            : (event.clientX - rect.left) / rect.width;
    this.#setPosition(ratio * 100, true);
  }

  #onKeyDown(event: KeyboardEvent): void {
    const horizontal = this.orientation === "horizontal";
    const reverseInlineDirection = !horizontal && this.#isRtl();
    const step = event.shiftKey ? STEP_LARGE : STEP;
    const pageStep = PAGE_STEPS[event.key];
    if (pageStep !== undefined) {
      event.preventDefault?.();
      this.#setPosition(this.#position + pageStep, true);
      return;
    }
    let next: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        next = this.#position + (reverseInlineDirection && event.key === "ArrowRight" ? -step : step);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        next = this.#position - (reverseInlineDirection && event.key === "ArrowLeft" ? -step : step);
        break;
      case "Home":
        next = horizontal ? 100 : 0;
        break;
      case "End":
        next = horizontal ? 0 : 100;
        break;
      default:
        return;
    }
    event.preventDefault?.();
    this.#setPosition(next, true);
  }

  // ── helpers ────────────────────────────────────────────────

  #label(): string | null {
    return this.#attr("label");
  }

  #attr(name: string): string | null {
    return typeof this.getAttribute === "function" ? this.getAttribute(name) : null;
  }

  #isRtl(): boolean {
    const explicitDirection = this.#attr("dir")?.toLowerCase();
    if (explicitDirection === "rtl") return true;
    if (explicitDirection === "ltr") return false;
    return globalDom.getComputedStyle?.(this as unknown as Element).direction === "rtl";
  }

  /** ARIA describes the axis of the slider value, not the divider's visual axis. */
  #ariaOrientation(): "horizontal" | "vertical" {
    return this.orientation === "vertical" ? "horizontal" : "vertical";
  }

  #reflectOptional(name: string, value: string | null): void {
    if (typeof this.setAttribute !== "function") return;
    if (value === null) this.removeAttribute?.(name);
    else this.setAttribute(name, value);
  }

  #reflectPosition(value: number): void {
    if (typeof this.setAttribute !== "function" || typeof this.getAttribute !== "function") return;
    const serialized = String(value);
    if (this.getAttribute("position") !== serialized) this.setAttribute("position", serialized);
  }

  #dispatchChange(): void {
    if (!globalDom.CustomEvent || typeof this.dispatchEvent !== "function") return;
    const detail: HonuaSwipeChangeDetail = { position: this.#position, orientation: this.orientation };
    this.dispatchEvent(new globalDom.CustomEvent("change", { bubbles: true, composed: true, detail }));
  }
}

/**
 * Registers the swipe control custom element (`honua-swipe-control`). Invoked
 * automatically on import when a global `customElements` registry is present;
 * call explicitly when using a scoped registry. Skips the registration when
 * the tag is already defined.
 */
export function defineHonuaSwipeControl(registry = globalDom.customElements): void {
  if (!registry) return;
  if (!registry.get("honua-swipe-control")) {
    registry.define("honua-swipe-control", HonuaSwipeControlElement);
  }
}

if (globalDom.customElements) {
  defineHonuaSwipeControl(globalDom.customElements);
}

function isCameraSyncable(map: HonuaSwipeMap): boolean {
  return (
    typeof map.on === "function" &&
    typeof map.off === "function" &&
    typeof map.jumpTo === "function" &&
    typeof map.getCenter === "function" &&
    typeof map.getZoom === "function"
  );
}

function readCamera(map: HonuaSwipeMap): HonuaSwipeCamera | undefined {
  const center = map.getCenter?.();
  const zoom = map.getZoom?.();
  if (!isFiniteCenter(center) || zoom === undefined) return undefined;
  return { center: [center.lng, center.lat], zoom, bearing: map.getBearing?.() ?? 0, pitch: map.getPitch?.() ?? 0 };
}

function isFiniteCenter(center: { lng: number; lat: number } | undefined): center is { lng: number; lat: number } {
  return center !== undefined && Number.isFinite(center.lng) && Number.isFinite(center.lat);
}

/** Sets the attribute, or removes it for `null`; tolerates headless stubs without the methods. */
function setOptionalAttribute(element: HTMLElement, name: string, value: string | null): void {
  if (value === null) element.removeAttribute?.(name);
  else element.setAttribute?.(name, value);
}

function camerasEqual(left: HonuaSwipeCamera, right: HonuaSwipeCamera | undefined): boolean {
  return (
    right !== undefined &&
    left.center[0] === right.center[0] &&
    left.center[1] === right.center[1] &&
    left.zoom === right.zoom &&
    left.bearing === right.bearing &&
    left.pitch === right.pitch
  );
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_POSITION;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/** Structural-only styles; theme via `::part(divider)` / `::part(handle)`. */
function structuralStyles(): string {
  return `
    :host {
      ${HOST_TEXT_TOKEN}
      position: absolute;
      inset: 0;
      z-index: var(--honua-swipe-z-index, 10);
      display: block;
      box-sizing: border-box;
      min-width: 0;
      max-width: 100%;
      min-height: 0;
      max-height: 100%;
      pointer-events: none;
    }
    .divider {
      position: absolute;
      inset-block-start: 0;
      block-size: 100%;
      inline-size: 0;
      box-sizing: border-box;
      max-width: 100%;
      max-height: 100%;
      border-inline-start: 2px solid currentColor;
      transform: translateX(-1px);
      cursor: ew-resize;
      pointer-events: auto;
      touch-action: none;
    }
    .divider-horizontal {
      inline-size: 100%;
      block-size: 0;
      border-inline-start: none;
      border-block-start: 2px solid currentColor;
      transform: translateY(-1px);
      cursor: ns-resize;
    }
    .handle {
      position: absolute;
      inset-block-start: 50%;
      inset-inline-start: 0;
      inline-size: 1.5em;
      block-size: 1.5em;
      transform: translate(-50%, -50%);
      border-radius: 50%;
      background: currentColor;
    }
    .divider-horizontal .handle {
      inset-block-start: 0;
      inset-inline-start: 50%;
    }
    @media (forced-colors: active), (prefers-contrast: more) {
      .divider {
        forced-color-adjust: none;
        border-color: ButtonText;
      }
      .handle {
        background: ButtonText;
        outline: 2px solid Canvas;
        outline-offset: 1px;
      }
    }
  `;
}

/** The side labels drawn against the handle, on each map's side of the divider. */
function sideLabelStyles(): string {
  return `
    .side-label {
      position: absolute;
      inset-block-start: 50%;
      max-inline-size: 12em;
      padding-block: 0.2em;
      padding-inline: 0.5em;
      border-radius: 0.25em;
      background: Canvas;
      color: CanvasText;
      font: 600 0.8125rem/1.3 system-ui, sans-serif;
      inline-size: max-content;
      overflow-wrap: anywhere;
      pointer-events: none;
    }
    .side-label[hidden] {
      display: none;
    }
    .side-label-bottom {
      inset-inline-end: 1.25em;
      transform: translateY(-50%);
    }
    .side-label-top {
      inset-inline-start: 1.25em;
      transform: translateY(-50%);
    }
  `;
}

/** A horizontal divider stacks the labels above and below the handle instead of beside it. */
function horizontalSideLabelStyles(): string {
  return `
    .divider-horizontal .side-label {
      inset-block-start: auto;
      inset-inline: 0;
      margin-inline: auto;
      transform: none;
    }
    .divider-horizontal .side-label-bottom {
      inset-block-end: 1.25em;
    }
    .divider-horizontal .side-label-top {
      inset-block-start: 1.25em;
    }
    @media (forced-colors: active), (prefers-contrast: more) {
      .side-label {
        border: 1px solid CanvasText;
      }
    }
  `;
}
