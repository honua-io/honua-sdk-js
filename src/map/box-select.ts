/**
 * Rubber-band marquee box-select and box-zoom interaction for duck-typed
 * MapLibre maps with Shift-drag or toggle activation, Escape cancellation,
 * and `[Symbol.dispose]` cleanup.
 *
 * @module
 */

/** Operating mode for {@link createBoxSelectInteraction}. */
export type BoxSelectMode = "select" | "zoom";

/** Pointer trigger behavior for {@link createBoxSelectInteraction}. */
export type BoxSelectTrigger = "shift-drag" | "always" | "manual";

/** Geographic bounding box `[west, south, east, north]`. */
export type BoxSelectBbox = readonly [number, number, number, number];

/** Screen-space pixel rectangle `[[minX, minY], [maxX, maxY]]`. */
export type BoxSelectPixelBounds = readonly [readonly [number, number], readonly [number, number]];

/** Feature-like object returned by `map.queryRenderedFeatures()`. */
export interface BoxSelectFeature {
  readonly id?: string | number;
  readonly source?: string;
  readonly sourceLayer?: string;
  readonly properties?: Readonly<Record<string, unknown>> | null;
  readonly geometry?: unknown;
  readonly layer?: { readonly id?: string };
}

/** Result emitted when a `"select"` marquee completes. */
export interface BoxSelectResult {
  readonly mode: "select";
  readonly bbox: BoxSelectBbox;
  readonly pixelBounds: BoxSelectPixelBounds;
  readonly features: readonly BoxSelectFeature[];
}

/** Result emitted when a `"zoom"` marquee completes. */
export interface BoxZoomResult {
  readonly mode: "zoom";
  readonly bbox: BoxSelectBbox;
  readonly pixelBounds: BoxSelectPixelBounds;
}

/** Minimal duck-typed MapLibre map surface for box selection and box zoom. */
export interface BoxSelectMap {
  getContainer(): HTMLElement;
  unproject(point: [number, number]): { readonly lng: number; readonly lat: number };
  queryRenderedFeatures?(
    geometry: [[number, number], [number, number]],
    options?: { readonly layers?: readonly string[] },
  ): readonly BoxSelectFeature[];
  fitBounds?(bounds: [[number, number], [number, number]], options?: Readonly<Record<string, unknown>>): unknown;
  readonly dragPan?: {
    disable?(): void;
    enable?(): void;
    isEnabled?(): boolean;
  };
}

/** Options for {@link createBoxSelectInteraction}. */
export interface BoxSelectInteractionOptions {
  readonly mode?: BoxSelectMode;
  readonly trigger?: BoxSelectTrigger;
  readonly layers?: readonly string[];
  readonly minPixels?: number;
  readonly padding?: number;
  readonly onSelect?: (result: BoxSelectResult) => void;
  readonly onZoom?: (result: BoxZoomResult) => void;
  readonly onCancel?: () => void;
}

/** Disposable handle returned by {@link createBoxSelectInteraction}. */
export interface BoxSelectInteractionHandle extends Disposable {
  readonly mode: BoxSelectMode;
  readonly active: boolean;
  readonly dragging: boolean;
  setMode(mode: BoxSelectMode): void;
  activate(): void;
  deactivate(): void;
  cancel(): void;
  dispose(): void;
}

interface DragState {
  readonly startX: number;
  readonly startY: number;
  currentX: number;
  currentY: number;
  readonly restoreDragPan: boolean;
}

const DEFAULT_MIN_PIXELS = 4;
const DEFAULT_FIT_PADDING = 24;

class BoxSelectSession implements BoxSelectInteractionHandle {
  readonly #map: BoxSelectMap;
  readonly #container: HTMLElement;
  readonly #doc: Document | undefined;
  readonly #options: BoxSelectInteractionOptions;
  readonly #trigger: BoxSelectTrigger;
  readonly #minPixels: number;
  readonly #padding: number;
  #mode: BoxSelectMode;
  #active: boolean;
  #disposed = false;
  #drag: DragState | undefined;
  #overlay: HTMLDivElement | undefined;

  public constructor(map: BoxSelectMap, options: BoxSelectInteractionOptions) {
    this.#map = map;
    this.#container = map.getContainer();
    this.#doc = this.#container.ownerDocument ?? (typeof document !== "undefined" ? document : undefined);
    this.#options = options;
    this.#mode = options.mode === "zoom" ? "zoom" : "select";
    this.#trigger = options.trigger ?? "shift-drag";
    this.#minPixels = resolveMinPixels(options.minPixels);
    this.#padding = resolvePadding(options.padding);
    this.#active = this.#trigger === "always";
    this.#bind();
  }

  public get mode(): BoxSelectMode {
    return this.#mode;
  }

  public get active(): boolean {
    return this.#active && !this.#disposed;
  }

  public get dragging(): boolean {
    return this.#drag !== undefined;
  }

  public setMode(mode: BoxSelectMode): void {
    this.#mode = mode === "zoom" ? "zoom" : "select";
  }

  public activate(): void {
    if (!this.#disposed) this.#active = true;
  }

  public deactivate(): void {
    this.cancel();
    this.#active = false;
  }

  public cancel(): void {
    if (!this.#drag) return;
    const shouldRestore = this.#drag.restoreDragPan;
    this.#drag = undefined;
    this.#removeOverlay();
    if (shouldRestore) this.#map.dragPan?.enable?.();
    this.#options.onCancel?.();
  }

  public dispose(): void {
    if (this.#disposed) return;
    this.cancel();
    this.#disposed = true;
    this.#active = false;
    this.#container.removeEventListener("pointerdown", this.#onPointerDown);
    this.#doc?.removeEventListener("pointermove", this.#onPointerMove);
    this.#doc?.removeEventListener("pointerup", this.#onPointerUp);
    this.#doc?.removeEventListener("pointercancel", this.#onPointerCancel);
    this.#doc?.removeEventListener("keydown", this.#onKeyDown);
  }

  public [Symbol.dispose](): void {
    this.dispose();
  }

  #bind(): void {
    this.#container.addEventListener("pointerdown", this.#onPointerDown);
    this.#doc?.addEventListener("pointermove", this.#onPointerMove);
    this.#doc?.addEventListener("pointerup", this.#onPointerUp);
    this.#doc?.addEventListener("pointercancel", this.#onPointerCancel);
    this.#doc?.addEventListener("keydown", this.#onKeyDown);
  }

  #removeOverlay(): void {
    this.#overlay?.remove();
    this.#overlay = undefined;
  }

  readonly #onPointerDown = (event: PointerEvent): void => {
    if (this.#disposed || event.button !== 0 || this.#drag) return;
    if (!this.#active && !(this.#trigger === "shift-drag" && event.shiftKey)) return;
    const point = relativePoint(this.#container, event);
    const restoreDragPan = this.#map.dragPan?.isEnabled
      ? this.#map.dragPan.isEnabled()
      : Boolean(this.#map.dragPan?.enable);
    this.#map.dragPan?.disable?.();
    this.#drag = { startX: point[0], startY: point[1], currentX: point[0], currentY: point[1], restoreDragPan };
    this.#overlay = createMarqueeElement(this.#container);
    updateMarqueeRect(this.#overlay, computePixelBounds(this.#drag));
    event.preventDefault();
  };

  readonly #onPointerMove = (event: PointerEvent): void => {
    if (this.#disposed || !this.#drag) return;
    const point = relativePoint(this.#container, event);
    this.#drag.currentX = point[0];
    this.#drag.currentY = point[1];
    if (this.#overlay) updateMarqueeRect(this.#overlay, computePixelBounds(this.#drag));
  };

  readonly #onPointerUp = (event: PointerEvent): void => {
    if (this.#disposed || !this.#drag) return;
    const point = relativePoint(this.#container, event);
    this.#drag.currentX = point[0];
    this.#drag.currentY = point[1];
    const finished = this.#drag;
    this.#drag = undefined;
    this.#removeOverlay();
    if (finished.restoreDragPan) this.#map.dragPan?.enable?.();
    completeMarquee(this.#map, finished, {
      mode: this.#mode,
      minPixels: this.#minPixels,
      padding: this.#padding,
      options: this.#options,
    });
  };

  readonly #onPointerCancel = (): void => {
    if (!this.#disposed && this.#drag) this.cancel();
  };

  readonly #onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && this.#drag) {
      event.preventDefault();
      this.cancel();
    }
  };
}

/**
 * Attach a rubber-band box-select / box-zoom interaction to a MapLibre map
 * container. Supports Shift-drag by default, programmatic `activate()`, and
 * `Escape` cancellation.
 */
export function createBoxSelectInteraction(
  map: BoxSelectMap,
  options: BoxSelectInteractionOptions = {},
): BoxSelectInteractionHandle {
  return new BoxSelectSession(map, options);
}

function relativePoint(
  container: HTMLElement,
  event: { readonly clientX: number; readonly clientY: number },
): [number, number] {
  const rect = container.getBoundingClientRect();
  return [event.clientX - rect.left, event.clientY - rect.top];
}

function computePixelBounds(drag: DragState): BoxSelectPixelBounds {
  const minX = Math.min(drag.startX, drag.currentX);
  const minY = Math.min(drag.startY, drag.currentY);
  const maxX = Math.max(drag.startX, drag.currentX);
  const maxY = Math.max(drag.startY, drag.currentY);
  return Object.freeze([Object.freeze([minX, minY] as const), Object.freeze([maxX, maxY] as const)] as const);
}

function unprojectBbox(map: BoxSelectMap, pixelBounds: BoxSelectPixelBounds): BoxSelectBbox {
  const sw = map.unproject([pixelBounds[0][0], pixelBounds[1][1]]);
  const ne = map.unproject([pixelBounds[1][0], pixelBounds[0][1]]);
  return Object.freeze([
    Math.min(sw.lng, ne.lng),
    Math.min(sw.lat, ne.lat),
    Math.max(sw.lng, ne.lng),
    Math.max(sw.lat, ne.lat),
  ]);
}

function completeMarquee(
  map: BoxSelectMap,
  drag: DragState,
  config: {
    readonly mode: BoxSelectMode;
    readonly minPixels: number;
    readonly padding: number;
    readonly options: BoxSelectInteractionOptions;
  },
): void {
  const pixelBounds = computePixelBounds(drag);
  const width = pixelBounds[1][0] - pixelBounds[0][0];
  const height = pixelBounds[1][1] - pixelBounds[0][1];
  if (width < config.minPixels || height < config.minPixels) {
    config.options.onCancel?.();
    return;
  }
  const bbox = unprojectBbox(map, pixelBounds);
  if (config.mode === "zoom") {
    map.fitBounds?.(
      [
        [bbox[0], bbox[1]],
        [bbox[2], bbox[3]],
      ],
      { padding: config.padding },
    );
    config.options.onZoom?.({ mode: "zoom", bbox, pixelBounds });
    return;
  }
  const queryOptions = config.options.layers ? { layers: config.options.layers } : undefined;
  const rect: [[number, number], [number, number]] = [
    [pixelBounds[0][0], pixelBounds[0][1]],
    [pixelBounds[1][0], pixelBounds[1][1]],
  ];
  const features = map.queryRenderedFeatures ? map.queryRenderedFeatures(rect, queryOptions) : [];
  config.options.onSelect?.({ mode: "select", bbox, pixelBounds, features: Object.freeze([...features]) });
}

function createMarqueeElement(container: HTMLElement): HTMLDivElement {
  const doc = container.ownerDocument ?? document;
  const box = doc.createElement("div");
  box.setAttribute("data-honua-box-select-marquee", "");
  box.setAttribute("aria-hidden", "true");
  box.style.position = "absolute";
  box.style.pointerEvents = "none";
  box.style.border = "2px dashed var(--honua-ui-accent, #1d4ed8)";
  box.style.background = "rgba(29, 78, 216, 0.14)";
  box.style.boxSizing = "border-box";
  box.style.zIndex = "12";
  container.append(box);
  return box;
}

function updateMarqueeRect(element: HTMLDivElement, bounds: BoxSelectPixelBounds): void {
  element.style.left = `${bounds[0][0]}px`;
  element.style.top = `${bounds[0][1]}px`;
  element.style.width = `${Math.max(0, bounds[1][0] - bounds[0][0])}px`;
  element.style.height = `${Math.max(0, bounds[1][1] - bounds[0][1])}px`;
}

function resolveMinPixels(value: number | undefined): number {
  if (value === undefined) return DEFAULT_MIN_PIXELS;
  if (!Number.isFinite(value) || value < 0) throw new RangeError("minPixels must be a non-negative finite number.");
  return value;
}

function resolvePadding(value: number | undefined): number {
  if (value === undefined) return DEFAULT_FIT_PADDING;
  if (!Number.isFinite(value) || value < 0) throw new RangeError("padding must be a non-negative finite number.");
  return value;
}
