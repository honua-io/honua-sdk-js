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

type OverlaySlot = [HTMLDivElement | undefined, HTMLDivElement | undefined, boolean];
type ListenerAdder = (ev: string, id: string, fn: (e: FeatureOverlayPointerEvent) => void) => void;

const BOX =
  "position:absolute;border:1px solid var(--honua-ui-border,#d0d5dd);background:var(--honua-ui-bg,#fff);color:var(--honua-ui-fg,#172033);font:13px/1.4 system-ui,sans-serif;border-radius:6px;";

/**
 * Attach declarative click popups and/or hover tooltips to mounted MapLibre
 * layers with safe DOM rendering and automatic `[Symbol.dispose]` cleanup.
 */
export function attachFeatureOverlays(
  map: FeatureOverlaysMap,
  layerIds: readonly string[],
  options: FeatureOverlaysOptions,
): FeatureOverlaysHandle {
  const doc = map.getContainer?.()?.ownerDocument ?? (typeof document !== "undefined" ? document : undefined);
  const slot: OverlaySlot = [undefined, undefined, false];
  const off: Array<() => void> = [];
  const closePopup = (): void => {
    slot[0]?.remove();
    slot[0] = undefined;
  };
  const hideTooltip = (): void => {
    slot[1]?.remove();
    slot[1] = undefined;
    const c = map.getCanvas?.();
    if (c?.style) c.style.cursor = "";
  };
  const ids = layerIds.filter((id) => !id.endsWith("-polygon-outline") && !id.endsWith("-cluster-count"));
  const listen: ListenerAdder = (ev, id, fn) => {
    map.on?.(ev, id, fn);
    off.push(() => map.off?.(ev, id, fn));
  };
  if (options.popup) bindPopup([map, doc, slot, off, listen, closePopup], ids, options.popup);
  if (options.tooltip) bindTooltip([map, doc, slot, listen, hideTooltip], ids, options.tooltip);
  const dispose = (): void => {
    if (slot[2]) return;
    slot[2] = true;
    closePopup();
    hideTooltip();
    for (const u of off.splice(0)) u();
  };
  return { closePopup, hideTooltip, dispose, [Symbol.dispose]: dispose };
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

function bindPopup(
  env: readonly [FeatureOverlaysMap, Document | undefined, OverlaySlot, Array<() => void>, ListenerAdder, () => void],
  ids: readonly string[],
  render: FeaturePopupRenderer,
): void {
  const [map, doc, slot, off, listen, closePopup] = env;
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && slot[0]) closePopup();
  };
  doc?.addEventListener("keydown", onKey);
  off.push(() => doc?.removeEventListener("keydown", onKey));
  for (const id of ids) {
    listen("click", id, (ev) => {
      const content = !slot[2] && ev.features?.[0] ? render(ev.features[0]) : undefined;
      if (content == null) return closePopup();
      const host = map.getContainer?.();
      if (!host || !doc) return;
      closePopup();
      slot[0] = createPopupNode(doc, content, closePopup);
      placeNode(slot[0], map, [ev, 12]);
      host.appendChild(slot[0]);
    });
  }
}

function bindTooltip(
  env: readonly [FeatureOverlaysMap, Document | undefined, OverlaySlot, ListenerAdder, () => void],
  ids: readonly string[],
  render: FeatureTooltipRenderer,
): void {
  const [map, doc, slot, listen, hideTooltip] = env;
  for (const id of ids) {
    listen("mousemove", id, (ev) => {
      const text = !slot[2] && ev.features?.[0] ? render(ev.features[0]) : null;
      if (!text) return hideTooltip();
      const host = map.getContainer?.();
      if (!host || !doc) return;
      const c = map.getCanvas?.();
      if (c?.style) c.style.cursor = "pointer";
      if (!slot[1]) {
        slot[1] = mk(doc, "div", `${BOX}z-index:21;pointer-events:none;padding:4px 8px;white-space:nowrap`);
        slot[1].setAttribute("data-honua-feature-tooltip", "");
        slot[1].setAttribute("role", "tooltip");
        host.appendChild(slot[1]);
      }
      slot[1].textContent = text;
      placeNode(slot[1], map, [ev, 14]);
    });
    listen("mouseleave", id, hideTooltip);
  }
}

function mk<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, css: string): HTMLElementTagNameMap[K] {
  const n = doc.createElement(tag);
  if (css) n.style.cssText = css;
  return n;
}

function createPopupNode(
  doc: Document,
  content: Exclude<FeaturePopupContent, null | undefined>,
  onClose: () => void,
): HTMLDivElement {
  const card = mk(doc, "div", `${BOX}z-index:20;max-width:280px;padding:10px 12px`);
  card.setAttribute("data-honua-feature-popup", "");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "Feature details");
  const close = mk(doc, "button", "float:right;border:0;background:none;cursor:pointer");
  close.type = "button";
  close.setAttribute("aria-label", "Close popup");
  close.textContent = "×";
  close.addEventListener("click", onClose);
  card.appendChild(close);
  appendPopupBody(doc, card, content);
  return card;
}

function appendPopupBody(
  doc: Document,
  host: HTMLElement,
  content: Exclude<FeaturePopupContent, null | undefined>,
): void {
  if (typeof content === "string") {
    const p = mk(doc, "p", "margin:0");
    p.textContent = content;
    host.appendChild(p);
    return;
  }
  if (typeof content === "object" && "nodeType" in content && typeof content.nodeType === "number") {
    host.appendChild(content);
    return;
  }
  const card = content as FeaturePopupCard;
  if (card.title) {
    const h = mk(doc, "h3", "margin:0 0 6px");
    h.textContent = card.title;
    host.appendChild(h);
  }
  if (card.fields) {
    const dl = mk(doc, "dl", "margin:0");
    for (const [k, v] of Object.entries(card.fields)) {
      const dt = mk(doc, "dt", "font-weight:600");
      dt.textContent = k;
      const dd = mk(doc, "dd", "margin:0 0 4px");
      dd.textContent = v == null ? "—" : String(v);
      dl.append(dt, dd);
    }
    host.appendChild(dl);
  }
}

function placeNode(
  node: HTMLElement,
  map: FeatureOverlaysMap,
  target: readonly [FeatureOverlayPointerEvent, number],
): void {
  const [ev, dy] = target;
  const pt =
    ev.point && Number.isFinite(ev.point.x) && Number.isFinite(ev.point.y)
      ? ev.point
      : ev.lngLat && map.project
        ? map.project([ev.lngLat.lng, ev.lngLat.lat])
        : { x: 16, y: 16 };
  node.style.left = `${Math.round(pt.x)}px`;
  node.style.top = `${Math.max(0, Math.round(pt.y - dy))}px`;
  node.style.transform = "translate(-50%,-100%)";
}
