/**
 * Map chrome that wraps a duck-typed MapLibre map control, or a home button
 * that returns to the viewpoint stored on the compat shim.
 */

import type { IControl, Map as MapLibreMap } from "maplibre-gl";

import { HTMLElementBase } from "../controls/element-utils.js";
import { escapeAttributeValue, renderLabelledSection } from "./labelled-section.js";

interface CompatView {
  zoom?: number;
  goTo?: (target: unknown) => unknown;
  container?: unknown;
}

interface DuckMapLngLat {
  readonly lng: number;
  readonly lat: number;
  distanceTo?(other: DuckMapLngLat): number;
}

interface DuckMapLibreMap {
  getCanvas(): HTMLCanvasElement;
  getContainer(): HTMLElement;
  zoomIn(options?: unknown, eventData?: unknown): unknown;
  zoomOut?(options?: unknown, eventData?: unknown): unknown;
  getZoom?(): number;
  getMinZoom?(): number;
  getMaxZoom?(): number;
  getCenter?(): DuckMapLngLat;
  unproject?(point: [number, number]): DuckMapLngLat;
  getStyle?(): { readonly sources?: Record<string, { readonly attribution?: unknown }> } | undefined;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  off?(event: string, listener: (...args: unknown[]) => void): unknown;
}

type ChromeMap = MapLibreMap | CompatView;

function labelOf(element: HTMLElement, fallback: string): string {
  return element.getAttribute("label") ?? fallback;
}

abstract class HonuaChromeElement extends HTMLElementBase {
  #map: ChromeMap | undefined;
  #mountedMap: MapLibreMap | undefined;
  #view: unknown;
  #control: IControl | undefined;

  public get map(): ChromeMap | undefined {
    return this.#map;
  }

  public set map(map: ChromeMap | undefined) {
    if (this.#map === map) return;
    this.#detachControl();
    this.#map = map;
    this.render();
  }

  public get view(): unknown {
    return this.#view;
  }

  public set view(view: unknown) {
    this.#view = view;
    this.render();
  }

  /** Compat view pushed by the host. A MapLibre map is not a view. */
  protected compatView(): CompatView | undefined {
    if (isCompatView(this.#view)) return this.#view;
    if (isCompatView(this.#map)) return this.#map;
    return undefined;
  }

  public connectedCallback(): void {
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this.render();
  }

  public disconnectedCallback(): void {
    this.#detachControl();
  }

  public attributeChangedCallback(): void {
    this.render();
  }

  protected abstract fallback(): string;
  protected abstract control(): IControl | undefined;
  /** Control chrome wired to the compat view when no MapLibre map is mounted. */
  protected renderCompat(_section: HTMLElement): void {}

  #detachControl(): void {
    const control = this.#control;
    const mountedMap = this.#mountedMap;
    this.#control = undefined;
    this.#mountedMap = undefined;
    if (!control || !mountedMap) return;
    try {
      control.onRemove(mountedMap);
    } catch {
      // A control that failed onAdd can still be replaced on the next render.
    }
  }

  protected render(): void {
    this.#detachControl();
    if (!this.shadowRoot || !this.isConnected) return;
    const label = labelOf(this, this.fallback());
    renderLabelledSection(this.shadowRoot, label, "<slot></slot>");
    const section = this.shadowRoot.querySelector("section");
    if (!section) return;
    const control = this.control();
    if (control && isMapLibreMap(this.#map)) {
      const targetMap = this.#map;
      this.#control = control;
      this.#mountedMap = targetMap;
      try {
        section.append(control.onAdd(targetMap));
        return;
      } catch {
        this.#detachControl();
        // The control rejected this map. The compat view still gets a control.
      }
    }
    this.renderCompat(section);
  }
}

function isMapLibreMap(value: unknown): value is MapLibreMap {
  if (!value || typeof value !== "object") return false;
  const map = value as {
    getCanvas?: unknown;
    getContainer?: unknown;
    zoomIn?: unknown;
  };
  return (
    typeof map.getCanvas === "function" && typeof map.getContainer === "function" && typeof map.zoomIn === "function"
  );
}

function isCompatView(value: unknown): value is CompatView {
  return !!value && typeof value !== "object" ? false : !!value && !isMapLibreMap(value);
}

function createZoomControl(): IControl {
  let container: HTMLDivElement | undefined;
  let zoomInButton: HTMLButtonElement | undefined;
  let zoomOutButton: HTMLButtonElement | undefined;
  let boundMap: DuckMapLibreMap | undefined;
  let onZoomIn: ((event: MouseEvent) => void) | undefined;
  let onZoomOut: ((event: MouseEvent) => void) | undefined;
  let updateButtons: (() => void) | undefined;

  return {
    onAdd(map: MapLibreMap): HTMLElement {
      const target = map as unknown as DuckMapLibreMap;
      boundMap = target;
      container = document.createElement("div");
      container.className = "maplibregl-ctrl maplibregl-ctrl-group";

      zoomInButton = createIconButton("maplibregl-ctrl-zoom-in", "Zoom in");
      zoomOutButton = createIconButton("maplibregl-ctrl-zoom-out", "Zoom out");

      onZoomIn = (event: MouseEvent) => {
        target.zoomIn({}, { originalEvent: event });
      };
      onZoomOut = (event: MouseEvent) => {
        target.zoomOut?.({}, { originalEvent: event });
      };
      zoomInButton.addEventListener("click", onZoomIn);
      zoomOutButton.addEventListener("click", onZoomOut);

      updateButtons = () => {
        if (!zoomInButton || !zoomOutButton) return;
        const zoom = target.getZoom?.();
        const maxZoom = target.getMaxZoom?.();
        const minZoom = target.getMinZoom?.();
        const atMax = typeof zoom === "number" && typeof maxZoom === "number" && zoom >= maxZoom;
        const atMin = typeof zoom === "number" && typeof minZoom === "number" && zoom <= minZoom;
        zoomInButton.disabled = atMax;
        zoomInButton.setAttribute("aria-disabled", String(atMax));
        zoomOutButton.disabled = atMin;
        zoomOutButton.setAttribute("aria-disabled", String(atMin));
      };

      target.on?.("zoom", updateButtons);
      updateButtons();
      container.append(zoomInButton, zoomOutButton);
      return container;
    },
    onRemove(map?: MapLibreMap): void {
      const target = (map as unknown as DuckMapLibreMap | undefined) ?? boundMap;
      if (updateButtons) target?.off?.("zoom", updateButtons);
      if (zoomInButton && onZoomIn) zoomInButton.removeEventListener("click", onZoomIn);
      if (zoomOutButton && onZoomOut) zoomOutButton.removeEventListener("click", onZoomOut);
      container?.remove();
      container = undefined;
      zoomInButton = undefined;
      zoomOutButton = undefined;
      boundMap = undefined;
      onZoomIn = undefined;
      onZoomOut = undefined;
      updateButtons = undefined;
    },
  };
}

function createScaleControl(options: {
  readonly maxWidth: number;
  readonly unit: "metric" | "imperial" | "nautical";
}): IControl {
  let container: HTMLDivElement | undefined;
  let boundMap: DuckMapLibreMap | undefined;
  let updateScale: (() => void) | undefined;

  return {
    onAdd(map: MapLibreMap): HTMLElement {
      const target = map as unknown as DuckMapLibreMap;
      boundMap = target;
      container = document.createElement("div");
      container.className = "maplibregl-ctrl maplibregl-ctrl-scale";

      updateScale = () => {
        if (!container) return;
        const maxMeters = measureMapScaleMeters(target, options.maxWidth);
        const formatted = formatLiveScale(maxMeters, options.maxWidth, options.unit);
        container.style.width = `${formatted.widthPx}px`;
        container.textContent = formatted.label;
      };

      target.on?.("move", updateScale);
      updateScale();
      return container;
    },
    onRemove(map?: MapLibreMap): void {
      const target = (map as unknown as DuckMapLibreMap | undefined) ?? boundMap;
      if (updateScale) target?.off?.("move", updateScale);
      container?.remove();
      container = undefined;
      boundMap = undefined;
      updateScale = undefined;
    },
  };
}

function createFullscreenControl(): IControl {
  let container: HTMLDivElement | undefined;
  let button: HTMLButtonElement | undefined;
  let onClick: (() => void) | undefined;
  let onFullscreenChange: (() => void) | undefined;
  let doc: Document | undefined;

  return {
    onAdd(map: MapLibreMap): HTMLElement {
      const target = map as unknown as DuckMapLibreMap;
      const mapContainer = target.getContainer();
      doc = mapContainer?.ownerDocument ?? document;
      container = doc.createElement("div");
      container.className = "maplibregl-ctrl maplibregl-ctrl-group";

      button = createIconButton("maplibregl-ctrl-fullscreen", "Enter fullscreen", doc);

      const syncButton = () => {
        if (!button || !doc) return;
        const active = doc.fullscreenElement === mapContainer;
        button.className = active ? "maplibregl-ctrl-shrink" : "maplibregl-ctrl-fullscreen";
        const label = active ? "Exit fullscreen" : "Enter fullscreen";
        button.setAttribute("aria-label", label);
        button.title = label;
      };

      onClick = () => {
        if (!doc) return;
        if (doc.fullscreenElement === mapContainer) {
          if (typeof doc.exitFullscreen === "function") void doc.exitFullscreen();
          return;
        }
        const host = mapContainer instanceof HTMLElement ? mapContainer : doc.documentElement;
        if (typeof host?.requestFullscreen === "function") void host.requestFullscreen();
      };

      onFullscreenChange = syncButton;
      button.addEventListener("click", onClick);
      doc.addEventListener("fullscreenchange", onFullscreenChange);
      syncButton();
      container.append(button);
      return container;
    },
    onRemove(): void {
      if (button && onClick) button.removeEventListener("click", onClick);
      if (doc && onFullscreenChange) doc.removeEventListener("fullscreenchange", onFullscreenChange);
      container?.remove();
      container = undefined;
      button = undefined;
      onClick = undefined;
      onFullscreenChange = undefined;
      doc = undefined;
    },
  };
}

function createAttributionControl(customAttributions: readonly string[]): IControl {
  let container: HTMLDivElement | undefined;
  let inner: HTMLDivElement | undefined;
  let boundMap: DuckMapLibreMap | undefined;
  let updateAttributions: (() => void) | undefined;

  return {
    onAdd(map: MapLibreMap): HTMLElement {
      const target = map as unknown as DuckMapLibreMap;
      boundMap = target;
      container = document.createElement("div");
      container.className = "maplibregl-ctrl maplibregl-ctrl-attrib";
      inner = document.createElement("div");
      inner.className = "maplibregl-ctrl-attrib-inner";
      container.append(inner);

      updateAttributions = () => {
        if (!inner) return;
        inner.textContent = collectAttributions(customAttributions, target).join(" | ");
      };

      target.on?.("styledata", updateAttributions);
      target.on?.("sourcedata", updateAttributions);
      updateAttributions();
      return container;
    },
    onRemove(map?: MapLibreMap): void {
      const target = (map as unknown as DuckMapLibreMap | undefined) ?? boundMap;
      if (updateAttributions) {
        target?.off?.("styledata", updateAttributions);
        target?.off?.("sourcedata", updateAttributions);
      }
      container?.remove();
      container = undefined;
      inner = undefined;
      boundMap = undefined;
      updateAttributions = undefined;
    },
  };
}

function createIconButton(className: string, label: string, doc: Document = document): HTMLButtonElement {
  const button = doc.createElement("button");
  button.type = "button";
  button.className = className;
  button.setAttribute("aria-label", label);
  button.title = label;
  const icon = doc.createElement("span");
  icon.className = "maplibregl-ctrl-icon";
  icon.setAttribute("aria-hidden", "true");
  button.append(icon);
  return button;
}

function collectAttributions(customAttributions: readonly string[], target: DuckMapLibreMap): string[] {
  const items: string[] = [];
  const seen = new Set<string>();
  const pushText = (raw: string) => {
    const text = stripHtmlTags(raw).trim();
    if (!text || seen.has(text)) return;
    seen.add(text);
    items.push(text);
  };
  for (const item of customAttributions) pushText(item);
  const sources = target.getStyle?.()?.sources;
  if (!sources || typeof sources !== "object") return items;
  for (const source of Object.values(sources)) {
    if (typeof source?.attribution === "string") pushText(source.attribution);
  }
  return items;
}

function stripHtmlTags(value: string): string {
  return value.replace(/<[^>]*>/g, "");
}

function haversineMeters(a: DuckMapLngLat, b: DuckMapLngLat): number {
  const rad = Math.PI / 180;
  const lat1 = a.lat * rad;
  const lat2 = b.lat * rad;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function measureMapScaleMeters(map: DuckMapLibreMap, maxWidth: number): number {
  const container = map.getContainer();
  const width = container?.clientWidth ?? 0;
  const height = container?.clientHeight ?? 0;
  if (width > 0 && typeof map.unproject === "function") {
    const y = height / 2;
    const x = width / 2;
    const left = map.unproject([x - maxWidth / 2, y]);
    const right = map.unproject([x + maxWidth / 2, y]);
    const dist = typeof left?.distanceTo === "function" ? left.distanceTo(right) : haversineMeters(left, right);
    if (Number.isFinite(dist) && dist > 0) return dist;
  }
  const zoom = map.getZoom?.();
  const lat = map.getCenter?.()?.lat ?? 0;
  if (typeof zoom === "number" && Number.isFinite(zoom)) {
    const cosLat = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
    return ((156_543.03392 * cosLat) / 2 ** zoom) * maxWidth;
  }
  return 1_000;
}

function roundScaleNumber(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const pow10 = 10 ** (Math.floor(Math.log10(value)) || 0);
  const ratio = value / pow10;
  const multiplier = ratio >= 10 ? 10 : ratio >= 5 ? 5 : ratio >= 3 ? 3 : ratio >= 2 ? 2 : 1;
  return pow10 * multiplier;
}

function formatLiveScale(
  maxMeters: number,
  maxWidth: number,
  unit: "metric" | "imperial" | "nautical",
): { readonly widthPx: number; readonly label: string } {
  if (unit === "imperial") {
    const maxFeet = maxMeters * 3.2808399;
    if (maxFeet > 5280) {
      const maxMiles = maxFeet / 5280;
      const distance = roundScaleNumber(maxMiles);
      return { widthPx: Math.max(1, Math.round(maxWidth * (distance / maxMiles))), label: `${distance} mi` };
    }
    const distance = roundScaleNumber(maxFeet);
    return { widthPx: Math.max(1, Math.round(maxWidth * (distance / maxFeet))), label: `${distance} ft` };
  }
  if (unit === "nautical") {
    const maxNautical = maxMeters / 1852;
    const distance = roundScaleNumber(maxNautical);
    return { widthPx: Math.max(1, Math.round(maxWidth * (distance / maxNautical))), label: `${distance} nm` };
  }
  const distance = roundScaleNumber(maxMeters);
  const ratio = maxMeters > 0 ? distance / maxMeters : 1;
  const label = distance >= 1000 ? `${distance / 1000} km` : `${distance} m`;
  return { widthPx: Math.max(1, Math.round(maxWidth * ratio)), label };
}

export class HonuaZoomElement extends HonuaChromeElement {
  public static get observedAttributes(): string[] {
    return ["label"];
  }

  protected fallback(): string {
    return "Zoom";
  }

  protected control(): IControl | undefined {
    if (this.compatView() || !isMapLibreMap(this.map)) return undefined;
    return createZoomControl();
  }

  protected override renderCompat(section: HTMLElement): void {
    const group = document.createElement("div");
    group.className = "maplibregl-ctrl maplibregl-ctrl-group";
    group.append(
      this.zoomButton("maplibregl-ctrl-zoom-in", "Zoom in", 1),
      this.zoomButton("maplibregl-ctrl-zoom-out", "Zoom out", -1),
    );
    section.append(group);
  }

  private zoomButton(className: string, label: string, delta: number): HTMLButtonElement {
    const button = createIconButton(className, label);
    button.addEventListener("click", () => this.step(delta));
    return button;
  }

  private step(delta: number): void {
    const view = this.compatView();
    if (!view) return;
    const current = typeof view.zoom === "number" && Number.isFinite(view.zoom) ? view.zoom : 2;
    const next = current + delta;
    view.zoom = next;
    if (typeof view.goTo === "function") void view.goTo.call(view, { zoom: next });
  }
}

export class HonuaScaleBarElement extends HonuaChromeElement {
  public static get observedAttributes(): string[] {
    return ["label"];
  }

  #text = "";
  #unit = "metric";

  public get text(): string {
    return this.#text;
  }

  public set text(text: string | undefined) {
    this.#text = text ?? "";
    this.render();
  }

  public get unit(): string {
    return this.#unit;
  }

  public set unit(unit: string | undefined) {
    this.#unit = unit ?? "metric";
    this.render();
  }

  protected fallback(): string {
    return "Scale";
  }

  protected control(): IControl | undefined {
    if (this.compatView() || this.#text.trim() || !isMapLibreMap(this.map)) return undefined;
    const unit = this.#unit === "imperial" || this.#unit === "nautical" ? this.#unit : "metric";
    return createScaleControl({ maxWidth: 80, unit });
  }

  protected override renderCompat(section: HTMLElement): void {
    const node = document.createElement("div");
    node.className = "maplibregl-ctrl maplibregl-ctrl-scale";
    node.textContent = this.scaleLabel();
    section.append(node);
  }

  private scaleLabel(): string {
    if (this.#text.trim()) return this.#text;
    const zoom = this.compatView()?.zoom;
    if (typeof zoom !== "number" || !Number.isFinite(zoom)) return "";
    return formatScaleBar(zoom, this.#unit);
  }
}

export class HonuaFullscreenElement extends HonuaChromeElement {
  public static get observedAttributes(): string[] {
    return ["label"];
  }

  protected fallback(): string {
    return "Fullscreen";
  }

  protected control(): IControl | undefined {
    if (this.compatView() || !isMapLibreMap(this.map)) return undefined;
    return createFullscreenControl();
  }

  protected override renderCompat(section: HTMLElement): void {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "maplibregl-ctrl-fullscreen";
    button.textContent = labelOf(this, "Fullscreen");
    button.addEventListener("click", () => {
      const container = this.compatView()?.container;
      const target = container instanceof HTMLElement ? container : this.ownerDocument?.documentElement;
      const request = target?.requestFullscreen;
      if (typeof request === "function") void request.call(target);
    });
    section.append(button);
  }
}

export class HonuaAttributionElement extends HonuaChromeElement {
  public static get observedAttributes(): string[] {
    return ["label"];
  }

  #attributions: readonly string[] = [];

  public get attributions(): readonly string[] {
    return this.#attributions;
  }

  public set attributions(attributions: readonly string[] | undefined) {
    this.#attributions = attributions ?? [];
    this.render();
  }

  protected fallback(): string {
    return "Attribution";
  }

  protected control(): IControl | undefined {
    if (!isMapLibreMap(this.map)) return undefined;
    return createAttributionControl(this.#attributions);
  }

  protected override renderCompat(section: HTMLElement): void {
    const node = document.createElement("div");
    node.className = "maplibregl-ctrl maplibregl-ctrl-attrib";
    node.textContent = this.#attributions.join(" | ");
    section.append(node);
  }
}

export class HonuaCompassElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label"];
  }

  #view: { rotation?: number; goTo?: (target: unknown) => unknown } | undefined;

  public get view(): { rotation?: number; goTo?: (target: unknown) => unknown } | undefined {
    return this.#view;
  }

  public set view(view: { rotation?: number; goTo?: (target: unknown) => unknown } | undefined) {
    this.#view = view;
    this.render();
  }

  public connectedCallback(): void {
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this.render();
  }

  public attributeChangedCallback(): void {
    this.render();
  }

  public reset(): void {
    if (this.#view) this.#view.rotation = 0;
    void this.#view?.goTo?.({ rotation: 0 });
    this.render();
  }

  private render(): void {
    if (!this.shadowRoot) return;
    const label = labelOf(this, "Compass");
    renderLabelledSection(
      this.shadowRoot,
      label,
      `<button type="button" class="maplibregl-ctrl-compass">${escapeAttributeValue(label)}</button>`,
    );
    this.shadowRoot.querySelector("button")?.addEventListener("click", () => this.reset());
  }
}

export class HonuaHomeElement extends HTMLElementBase {
  public static get observedAttributes(): string[] {
    return ["label"];
  }

  #view: { goTo?: (target: unknown) => unknown } | undefined;
  #viewpoint: { center?: unknown; zoom?: number } | undefined;

  public get view(): { goTo?: (target: unknown) => unknown } | undefined {
    return this.#view;
  }

  public set view(view: { goTo?: (target: unknown) => unknown } | undefined) {
    this.#view = view;
  }

  public get viewpoint(): { center?: unknown; zoom?: number } | undefined {
    return this.#viewpoint;
  }

  public set viewpoint(viewpoint: { center?: unknown; zoom?: number } | undefined) {
    this.#viewpoint = viewpoint;
    this.render();
  }

  public connectedCallback(): void {
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
    this.render();
  }

  public attributeChangedCallback(): void {
    this.render();
  }

  public go(): void {
    const target = { center: this.#viewpoint?.center, zoom: this.#viewpoint?.zoom };
    void this.#view?.goTo?.(target);
  }

  private render(): void {
    if (!this.shadowRoot) return;
    const label = labelOf(this, "Home");
    renderLabelledSection(
      this.shadowRoot,
      label,
      `<button type="button" class="maplibregl-ctrl-home">${escapeAttributeValue(label)}</button>`,
    );
    this.shadowRoot.querySelector("button")?.addEventListener("click", () => this.go());
  }
}

function formatScaleBar(zoom: number, unit: string): string {
  const scale = 591657527.591555 / 2 ** zoom;
  const ratioText = `1:${Math.max(1, Math.round(scale)).toLocaleString("en-US")}`;
  if (unit === "imperial") return `${ratioText} | ${formatImperialDistance(scale)}`;
  if (unit === "dual") return `${ratioText} | ${formatMetricDistance(scale)} / ${formatImperialDistance(scale)}`;
  return `${ratioText} | ${formatMetricDistance(scale)}`;
}

function formatMetricDistance(scale: number): string {
  const meters = Math.max(1, Math.round(scale * 0.00028));
  if (meters >= 1000) return `${Math.round(meters / 1000)} km`;
  return `${meters} m`;
}

function formatImperialDistance(scale: number): string {
  const feet = Math.max(1, Math.round(scale * 0.0009186351706));
  if (feet >= 5280) return `${Math.round(feet / 5280)} mi`;
  return `${feet} ft`;
}
