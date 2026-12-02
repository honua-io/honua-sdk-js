/**
 * Declarative 1-line click popups and hover tooltips for mounted MapLibre
 * layers using safe DOM APIs (`textContent` / `appendChild`, zero `innerHTML`)
 * and deterministic `[Symbol.dispose]` cleanup.
 *
 * @module
 */

/** Feature-like object supplied by MapLibre layer pointer events. */
export interface FeatureOverlayFeature {
  readonly id?: string | number;
  readonly properties?: Readonly<Record<string, unknown>> | null;
  readonly geometry?: unknown;
  readonly layer?: { readonly id?: string };
}

/** Structured card content returned by a declarative popup renderer. */
export interface FeaturePopupCard {
  readonly title?: string;
  readonly fields?: Readonly<Record<string, unknown>>;
}

/** Accepted return values from {@link FeaturePopupRenderer}. */
export type FeaturePopupContent = string | Node | FeaturePopupCard | null | undefined;

/** Declarative 1-line popup formatter for clicked features. */
export type FeaturePopupRenderer = (feature: FeatureOverlayFeature) => FeaturePopupContent;

/** Declarative 1-line tooltip formatter for hovered features. */
export type FeatureTooltipRenderer = (feature: FeatureOverlayFeature) => string | null | undefined;

/** Map pointer event subset consumed by {@link attachFeatureOverlays}. */
export interface FeatureOverlayPointerEvent {
  readonly features?: readonly FeatureOverlayFeature[];
  readonly point?: { readonly x: number; readonly y: number };
  readonly lngLat?: { readonly lng: number; readonly lat: number };
}

/** Duck-typed MapLibre map surface required for declarative overlays. */
export interface FeatureOverlaysMap {
  getContainer?(): HTMLElement;
  getCanvas?(): { readonly style?: { cursor: string } };
  project?(lngLat: [number, number]): { readonly x: number; readonly y: number };
  on?(event: string, layerId: string, listener: (event: FeatureOverlayPointerEvent) => void): unknown;
  off?(event: string, layerId: string, listener: (event: FeatureOverlayPointerEvent) => void): unknown;
}

/** Options for {@link attachFeatureOverlays}. */
export interface FeatureOverlaysOptions {
  readonly popup?: FeaturePopupRenderer;
  readonly tooltip?: FeatureTooltipRenderer;
}

/** Disposable handle returned by {@link attachFeatureOverlays}. */
export interface FeatureOverlaysHandle extends Disposable {
  closePopup(): void;
  hideTooltip(): void;
  dispose(): void;
}

interface LayerListenerBinding {
  readonly event: string;
  readonly layerId: string;
  readonly handler: (event: FeatureOverlayPointerEvent) => void;
}

class FeatureOverlaysSession implements FeatureOverlaysHandle {
  readonly #map: FeatureOverlaysMap;
  readonly #options: FeatureOverlaysOptions;
  readonly #bindings: LayerListenerBinding[] = [];
  readonly #doc: Document | undefined;
  #popupEl: HTMLDivElement | undefined;
  #tooltipEl: HTMLDivElement | undefined;
  #disposed = false;

  public constructor(map: FeatureOverlaysMap, layerIds: readonly string[], options: FeatureOverlaysOptions) {
    this.#map = map;
    this.#options = options;
    this.#doc = map.getContainer?.()?.ownerDocument ?? (typeof document !== "undefined" ? document : undefined);
    this.#bind(layerIds);
  }

  public closePopup(): void {
    this.#popupEl?.remove();
    this.#popupEl = undefined;
  }

  public hideTooltip(): void {
    this.#tooltipEl?.remove();
    this.#tooltipEl = undefined;
    this.#setCursor("");
  }

  public dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.closePopup();
    this.hideTooltip();
    for (const binding of this.#bindings) {
      this.#map.off?.(binding.event, binding.layerId, binding.handler);
    }
    this.#bindings.length = 0;
    this.#doc?.removeEventListener("keydown", this.#onKeyDown);
  }

  public [Symbol.dispose](): void {
    this.dispose();
  }

  #bind(layerIds: readonly string[]): void {
    const interactive = layerIds.filter((id) => !id.endsWith("-polygon-outline") && !id.endsWith("-cluster-count"));
    if (this.#options.popup) {
      this.#doc?.addEventListener("keydown", this.#onKeyDown);
      for (const layerId of interactive) {
        this.#addBinding("click", layerId, (event) => this.#onClick(event));
      }
    }
    if (this.#options.tooltip) {
      for (const layerId of interactive) {
        this.#addBinding("mousemove", layerId, (event) => this.#onMouseMove(event));
        this.#addBinding("mouseleave", layerId, () => this.hideTooltip());
      }
    }
  }

  #addBinding(event: string, layerId: string, handler: (event: FeatureOverlayPointerEvent) => void): void {
    this.#map.on?.(event, layerId, handler);
    this.#bindings.push({ event, layerId, handler });
  }

  readonly #onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && this.#popupEl) this.closePopup();
  };

  #onClick(event: FeatureOverlayPointerEvent): void {
    if (this.#disposed || !this.#options.popup) return;
    const feature = event.features?.[0];
    if (!feature) return;
    const content = this.#options.popup(feature);
    if (content === null || content === undefined) {
      this.closePopup();
      return;
    }
    const container = this.#map.getContainer?.();
    if (!container || !this.#doc) return;
    this.closePopup();
    const popup = buildPopupElement(this.#doc, content, () => this.closePopup());
    positionOverlay(popup, resolveEventPoint(this.#map, event), 12);
    container.appendChild(popup);
    this.#popupEl = popup;
  }

  #onMouseMove(event: FeatureOverlayPointerEvent): void {
    if (this.#disposed || !this.#options.tooltip) return;
    const feature = event.features?.[0];
    const text = feature ? this.#options.tooltip(feature) : null;
    if (!text) {
      this.hideTooltip();
      return;
    }
    const container = this.#map.getContainer?.();
    if (!container || !this.#doc) return;
    this.#setCursor("pointer");
    if (!this.#tooltipEl) {
      this.#tooltipEl = buildTooltipElement(this.#doc);
      container.appendChild(this.#tooltipEl);
    }
    this.#tooltipEl.textContent = text;
    positionOverlay(this.#tooltipEl, resolveEventPoint(this.#map, event), 14);
  }

  #setCursor(cursor: string): void {
    const canvas = this.#map.getCanvas?.();
    if (canvas?.style) canvas.style.cursor = cursor;
  }
}

/**
 * Attach declarative click popups and/or hover tooltips to mounted MapLibre
 * layers with safe DOM rendering and automatic `[Symbol.dispose]` cleanup.
 */
export function attachFeatureOverlays(
  map: FeatureOverlaysMap,
  layerIds: readonly string[],
  options: FeatureOverlaysOptions,
): FeatureOverlaysHandle {
  return new FeatureOverlaysSession(map, layerIds, options);
}

/** Internal adapter for {@link mountSource} returning a `PopupBindingHandle`-compatible disposer. */
export function bindDeclarativeFeatureOverlays(
  map: unknown,
  layerIds: readonly string[],
  options: { readonly popup?: unknown; readonly tooltip?: FeatureTooltipRenderer },
): { readonly layerId: string; remove(): void } | undefined {
  const popup = typeof options.popup === "function" ? (options.popup as FeaturePopupRenderer) : undefined;
  if (!popup && !options.tooltip) return undefined;
  const handle = attachFeatureOverlays(map as FeatureOverlaysMap, layerIds, { popup, tooltip: options.tooltip });
  return { layerId: layerIds[0] ?? "", remove: () => handle.dispose() };
}

const POPUP_STYLE =
  "position:absolute;z-index:20;min-width:160px;max-width:280px;padding:10px 12px;border-radius:8px;" +
  "border:1px solid var(--honua-ui-border,#d0d5dd);background:var(--honua-ui-bg,#fff);color:var(--honua-ui-fg,#172033);" +
  "box-shadow:0 8px 24px rgba(15,23,42,.18);font:13px/1.4 system-ui,-apple-system,sans-serif";
const CLOSE_STYLE =
  "float:right;border:none;background:transparent;color:inherit;cursor:pointer;font-size:16px;line-height:1;padding:0 2px";
const TOOLTIP_STYLE =
  "position:absolute;z-index:21;pointer-events:none;padding:4px 8px;border-radius:6px;white-space:nowrap;" +
  "border:1px solid var(--honua-ui-border,#d0d5dd);background:var(--honua-ui-bg,#fff);color:var(--honua-ui-fg,#172033);" +
  "box-shadow:0 4px 12px rgba(15,23,42,.14);font:12px/1.3 system-ui,-apple-system,sans-serif";

function buildPopupElement(
  doc: Document,
  content: Exclude<FeaturePopupContent, null | undefined>,
  onClose: () => void,
): HTMLDivElement {
  const card = doc.createElement("div");
  card.setAttribute("data-honua-feature-popup", "");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "Feature details");
  card.style.cssText = POPUP_STYLE;
  const close = doc.createElement("button");
  close.type = "button";
  close.setAttribute("aria-label", "Close popup");
  close.textContent = "×";
  close.style.cssText = CLOSE_STYLE;
  close.addEventListener("click", onClose);
  card.appendChild(close);
  appendPopupContent(doc, card, content);
  return card;
}

function appendPopupContent(
  doc: Document,
  host: HTMLElement,
  content: Exclude<FeaturePopupContent, null | undefined>,
): void {
  if (typeof content === "string") {
    const p = doc.createElement("p");
    p.style.margin = "0";
    p.textContent = content;
    host.appendChild(p);
    return;
  }
  if (isDomNode(content)) {
    host.appendChild(content);
    return;
  }
  if (content.title) {
    const heading = doc.createElement("h3");
    heading.style.margin = "0 0 6px";
    heading.style.fontSize = "14px";
    heading.textContent = content.title;
    host.appendChild(heading);
  }
  if (content.fields) {
    const list = doc.createElement("dl");
    list.style.margin = "0";
    for (const [key, value] of Object.entries(content.fields)) {
      const term = doc.createElement("dt");
      term.style.fontWeight = "600";
      term.textContent = key;
      const desc = doc.createElement("dd");
      desc.style.margin = "0 0 4px";
      desc.textContent = value === null || value === undefined ? "—" : String(value);
      list.appendChild(term);
      list.appendChild(desc);
    }
    host.appendChild(list);
  }
}

function buildTooltipElement(doc: Document): HTMLDivElement {
  const tip = doc.createElement("div");
  tip.setAttribute("data-honua-feature-tooltip", "");
  tip.setAttribute("role", "tooltip");
  tip.style.cssText = TOOLTIP_STYLE;
  return tip;
}

function resolveEventPoint(
  map: FeatureOverlaysMap,
  event: FeatureOverlayPointerEvent,
): { readonly x: number; readonly y: number } {
  if (event.point && Number.isFinite(event.point.x) && Number.isFinite(event.point.y)) return event.point;
  if (event.lngLat && map.project) return map.project([event.lngLat.lng, event.lngLat.lat]);
  return { x: 16, y: 16 };
}

function positionOverlay(
  element: HTMLElement,
  point: { readonly x: number; readonly y: number },
  offsetY: number,
): void {
  element.style.left = `${Math.round(point.x)}px`;
  element.style.top = `${Math.max(0, Math.round(point.y - offsetY))}px`;
  element.style.transform = "translate(-50%, -100%)";
}

function isDomNode(value: unknown): value is Node {
  return (
    typeof value === "object" && value !== null && "nodeType" in value && typeof (value as Node).nodeType === "number"
  );
}
