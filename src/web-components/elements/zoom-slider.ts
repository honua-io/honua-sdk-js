/**
 * `<honua-zoom-slider>` — continuous vertical or horizontal zoom scrubber with
 * two-way MapLibre synchronization, full ARIA slider keyboard support, and
 * `[Symbol.dispose]` teardown.
 *
 * @module
 */

import { listenForHonuaMapReady, resolveHonuaMapFromContext } from "../../controls/element-utils.js";
import { HonuaElementBase, escapeAttribute, escapeHtml } from "./base.js";
import { ZOOM_SLIDER_STYLES, beginControlPointerDrag } from "./classic-control-styles.js";
import { baseStyles } from "./styles.js";

/** Orientation of `<honua-zoom-slider>`. */
export type HonuaZoomSliderOrientation = "vertical" | "horizontal";

/** Duck-typed MapLibre map surface consumed by `<honua-zoom-slider>`. */
export interface HonuaZoomSliderMap {
  getZoom(): number;
  getMinZoom?(): number;
  getMaxZoom?(): number;
  setZoom?(zoom: number): unknown;
  jumpTo?(options: { zoom: number }): unknown;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  off?(event: string, listener: (...args: unknown[]) => void): unknown;
}

/** Detail payload for `honua-zoom-change`. */
export interface HonuaZoomChangeDetail {
  readonly zoom: number;
  readonly min: number;
  readonly max: number;
}

/** Caller-supplied localized copy for `<honua-zoom-slider>`. */
export interface HonuaZoomSliderMessages {
  readonly label?: string;
  readonly zoomInLabel?: string;
  readonly zoomOutLabel?: string;
  readonly valueText?: (zoom: number) => string;
}

const DEFAULT_MIN_ZOOM = 0;
const DEFAULT_MAX_ZOOM = 22;
const DEFAULT_STEP = 0.5;
const LARGE_STEP_MULTIPLIER = 4;

/** Continuous vertical or horizontal zoom scrubber with two-way MapLibre sync. */
export class HonuaZoomSliderElement<T = Record<string, unknown>>
  extends HonuaElementBase<T, HonuaZoomSliderMessages>
  implements Disposable
{
  public static get observedAttributes(): string[] {
    return ["for", "label", "orientation", "min", "max", "step", "value"];
  }

  #map: HonuaZoomSliderMap | undefined;
  #zoom = 2;
  #syncingFromSlider = false;
  #dragging = false;
  #disposeDrag: (() => void) | undefined;
  #disposeMapReady: (() => void) | undefined;
  #disposeMapEvents: (() => void) | undefined;

  public get map(): HonuaZoomSliderMap | undefined {
    return this.#map;
  }

  public set map(map: HonuaZoomSliderMap | undefined) {
    if (this.#map === map) return;
    this.#detachMapListeners();
    this.#map = map;
    if (map) this.#readFromMap();
    if (this.isConnected) this.#attachMapListeners();
    this.render();
  }

  public get orientation(): HonuaZoomSliderOrientation {
    return this.getAttribute("orientation") === "horizontal" ? "horizontal" : "vertical";
  }

  public set orientation(value: HonuaZoomSliderOrientation) {
    this.setAttribute("orientation", value === "horizontal" ? "horizontal" : "vertical");
  }

  public get min(): number {
    const attr = parseFiniteNumber(this.getAttribute("min"));
    if (attr !== undefined) return attr;
    const mapMin = this.#map?.getMinZoom?.();
    return typeof mapMin === "number" && Number.isFinite(mapMin) ? mapMin : DEFAULT_MIN_ZOOM;
  }

  public get max(): number {
    const attr = parseFiniteNumber(this.getAttribute("max"));
    if (attr !== undefined) return attr;
    const mapMax = this.#map?.getMaxZoom?.();
    return typeof mapMax === "number" && Number.isFinite(mapMax) ? mapMax : DEFAULT_MAX_ZOOM;
  }

  public get step(): number {
    const parsed = parseFiniteNumber(this.getAttribute("step"));
    return parsed !== undefined && parsed > 0 ? parsed : DEFAULT_STEP;
  }

  public get zoom(): number {
    return this.#zoom;
  }

  public set zoom(value: number) {
    this.#commitZoom(value);
  }

  public dispose(): void {
    this.#stopDrag();
    this.#detachMapListeners();
    this.#disposeMapReady?.();
    this.#disposeMapReady = undefined;
  }

  public [Symbol.dispose](): void {
    this.dispose();
  }

  public override connectedCallback(): void {
    super.connectedCallback();
    this.#disposeMapReady ??= listenForHonuaMapReady(this, (map) => {
      if (!this.getAttribute("for") && this.#map) return;
      this.map = map as HonuaZoomSliderMap;
    });
    if (!this.#map) {
      const resolved = resolveHonuaMapFromContext(this) as HonuaZoomSliderMap | undefined;
      if (resolved) this.#map = resolved;
    }
    this.#syncInitialValue();
    this.#attachMapListeners();
    this.render();
  }

  public override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.dispose();
  }

  public override attributeChangedCallback(name?: string): void {
    this.resolveControllerFromContext();
    if (name === "for") {
      const resolved = resolveHonuaMapFromContext(this) as HonuaZoomSliderMap | undefined;
      if (resolved) this.map = resolved;
    }
    if (name === "value") {
      const parsed = parseFiniteNumber(this.getAttribute("value"));
      if (parsed !== undefined) this.#zoom = clampZoom(parsed, this.min, this.max);
    }
    this.render();
  }

  protected override stateChanged(): void {
    const zoom = this.state?.viewport?.zoom;
    if (typeof zoom === "number" && Number.isFinite(zoom) && !this.#map) {
      this.#zoom = clampZoom(zoom, this.min, this.max);
    }
  }

  protected override render(): void {
    const label = this.messages.label ?? this.readStringAttribute("label", "Zoom level");
    const orientation = this.orientation;
    const min = this.min;
    const max = Math.max(min + 0.01, this.max);
    const current = clampZoom(this.#zoom, min, max);
    const percent = Math.round(((current - min) / (max - min)) * 1000) / 10;
    const valueText = this.messages.valueText ? this.messages.valueText(current) : `Zoom ${formatZoom(current)}`;
    this.setShadowHtml(
      renderZoomSliderHtml({
        label,
        orientation,
        min,
        max,
        current,
        valueText,
        zoomInLabel: this.messages.zoomInLabel ?? "Zoom in",
        zoomOutLabel: this.messages.zoomOutLabel ?? "Zoom out",
      }),
    );
    this.#applyTrackGeometry(orientation, `${percent}%`);
    this.#bindShadowEvents();
  }

  #applyTrackGeometry(orientation: HonuaZoomSliderOrientation, percent: string): void {
    const fill = this.shadowRoot?.querySelector<HTMLElement>("[data-zoom-fill]");
    const thumb = this.shadowRoot?.querySelector<HTMLElement>("[data-zoom-thumb]");
    if (orientation === "vertical") {
      if (fill?.style) fill.style.height = percent;
      if (thumb?.style) thumb.style.bottom = percent;
    } else {
      if (fill?.style) fill.style.width = percent;
      if (thumb?.style) thumb.style.left = percent;
    }
  }

  #syncInitialValue(): void {
    if (this.#map) {
      this.#readFromMap();
      return;
    }
    const attr = parseFiniteNumber(this.getAttribute("value"));
    if (attr !== undefined) {
      this.#zoom = clampZoom(attr, this.min, this.max);
      return;
    }
    const vpZoom = this.state?.viewport?.zoom;
    if (typeof vpZoom === "number" && Number.isFinite(vpZoom)) {
      this.#zoom = clampZoom(vpZoom, this.min, this.max);
    }
  }

  #readFromMap(): void {
    const mapZoom = this.#map?.getZoom?.();
    if (typeof mapZoom === "number" && Number.isFinite(mapZoom)) {
      this.#zoom = clampZoom(mapZoom, this.min, this.max);
    }
  }

  #attachMapListeners(): void {
    this.#detachMapListeners();
    if (!this.#map?.on) return;
    const onZoom = (): void => {
      if (this.#syncingFromSlider) return;
      this.#readFromMap();
      if (this.#dragging) this.#syncLiveDom(this.#zoom, this.min, Math.max(this.min + 0.01, this.max));
      else this.render();
    };
    this.#map.on("zoom", onZoom);
    this.#map.on("zoomend", onZoom);
    const target = this.#map;
    this.#disposeMapEvents = () => {
      target.off?.("zoom", onZoom);
      target.off?.("zoomend", onZoom);
    };
  }

  #detachMapListeners(): void {
    this.#disposeMapEvents?.();
    this.#disposeMapEvents = undefined;
  }

  #bindShadowEvents(): void {
    const root = this.shadowRoot;
    if (!root) return;
    root.querySelector<HTMLButtonElement>('[data-zoom-step="in"]')?.addEventListener("click", () => {
      this.#commitZoom(this.#zoom + this.step);
    });
    root.querySelector<HTMLButtonElement>('[data-zoom-step="out"]')?.addEventListener("click", () => {
      this.#commitZoom(this.#zoom - this.step);
    });
    const track = root.querySelector<HTMLElement>("[data-zoom-slider]");
    if (!track) return;
    track.addEventListener("keydown", (event) => this.#onSliderKeyDown(event));
    track.addEventListener("pointerdown", (event) => this.#startDrag(track, event));
  }

  #startDrag(track: HTMLElement, event: PointerEvent): void {
    this.#stopDrag();
    this.#dragging = true;
    this.#disposeDrag = beginControlPointerDrag(track, event, {
      onMove: (moveEv) => {
        if (this.#dragging) this.#updateFromPointer(track, moveEv);
      },
      onEnd: () => this.#stopDrag(),
    });
  }

  #stopDrag(): void {
    this.#dragging = false;
    this.#disposeDrag?.();
    this.#disposeDrag = undefined;
  }

  #syncLiveDom(next: number, min: number, max: number): void {
    const pct = `${Math.round(((next - min) / Math.max(0.01, max - min)) * 1000) / 10}%`;
    const valueText = this.messages.valueText ? this.messages.valueText(next) : `Zoom ${formatZoom(next)}`;
    const track = this.shadowRoot?.querySelector<HTMLElement>("[data-zoom-slider]");
    track?.setAttribute("aria-valuenow", String(next));
    track?.setAttribute("aria-valuetext", valueText);
    const readout = this.shadowRoot?.querySelector<HTMLElement>(".zoom-slider__readout");
    if (readout) readout.textContent = formatZoom(next);
    this.#applyTrackGeometry(this.orientation, pct);
  }

  #onSliderKeyDown(event: KeyboardEvent): void {
    const step = this.step;
    const large = step * LARGE_STEP_MULTIPLIER;
    const targets: Record<string, number> = {
      ArrowUp: this.#zoom + step,
      ArrowRight: this.#zoom + step,
      ArrowDown: this.#zoom - step,
      ArrowLeft: this.#zoom - step,
      PageUp: this.#zoom + large,
      PageDown: this.#zoom - large,
      Home: this.min,
      End: this.max,
    };
    const next = targets[event.key];
    if (next === undefined) return;
    event.preventDefault();
    this.#commitZoom(next);
  }

  #updateFromPointer(track: HTMLElement, event: PointerEvent): void {
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const ratio =
      this.orientation === "vertical"
        ? 1 - (event.clientY - rect.top) / rect.height
        : (event.clientX - rect.left) / rect.width;
    const clamped = Math.min(1, Math.max(0, ratio));
    this.#commitZoom(this.min + clamped * (this.max - this.min));
  }

  #commitZoom(rawZoom: number): void {
    if (!Number.isFinite(rawZoom)) return;
    const min = this.min;
    const max = Math.max(min, this.max);
    const next = roundZoom(clampZoom(rawZoom, min, max));
    this.#zoom = next;
    this.#syncingFromSlider = true;
    try {
      if (this.#map?.setZoom) this.#map.setZoom(next);
      else if (this.#map?.jumpTo) this.#map.jumpTo({ zoom: next });
      else if (this.controller) this.controller.setViewport({ zoom: next });
    } finally {
      this.#syncingFromSlider = false;
    }
    this.dispatchTypedEvent<HonuaZoomChangeDetail>("honua-zoom-change", { zoom: next, min, max });
    if (this.#dragging) this.#syncLiveDom(next, min, max);
    else this.render();
  }
}

function renderZoomSliderHtml(input: {
  readonly label: string;
  readonly orientation: HonuaZoomSliderOrientation;
  readonly min: number;
  readonly max: number;
  readonly current: number;
  readonly valueText: string;
  readonly zoomInLabel: string;
  readonly zoomOutLabel: string;
}): string {
  const { label, orientation, min, max, current, valueText, zoomInLabel, zoomOutLabel } = input;
  const first =
    orientation === "vertical"
      ? { kind: "in", text: "+", aria: zoomInLabel }
      : { kind: "out", text: "−", aria: zoomOutLabel };
  const second =
    orientation === "vertical"
      ? { kind: "out", text: "−", aria: zoomOutLabel }
      : { kind: "in", text: "+", aria: zoomInLabel };
  return `
    <style>${baseStyles()}${ZOOM_SLIDER_STYLES}</style>
    <section class="zoom-slider zoom-slider--${orientation}" part="panel" aria-label="${escapeAttribute(label)}">
      <button type="button" class="zoom-slider__btn" data-zoom-step="${first.kind}" aria-label="${escapeAttribute(first.aria)}">${first.text}</button>
      <div class="zoom-slider__track" part="track" data-zoom-slider="track" role="slider" tabindex="0" aria-label="${escapeAttribute(label)}" aria-orientation="${orientation}" aria-valuemin="${min}" aria-valuemax="${max}" aria-valuenow="${roundZoom(current)}" aria-valuetext="${escapeAttribute(valueText)}">
        <span class="zoom-slider__fill" part="fill" data-zoom-fill></span>
        <span class="zoom-slider__thumb" part="thumb" data-zoom-thumb></span>
      </div>
      <button type="button" class="zoom-slider__btn" data-zoom-step="${second.kind}" aria-label="${escapeAttribute(second.aria)}">${second.text}</button>
      <span class="zoom-slider__readout" aria-hidden="true">${escapeHtml(formatZoom(current))}</span>
    </section>
  `;
}

function parseFiniteNumber(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === "") return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function clampZoom(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundZoom(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatZoom(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}
