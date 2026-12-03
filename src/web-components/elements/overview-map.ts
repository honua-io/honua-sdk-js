/**
 * `<honua-overview-map>` — collapsible corner inset minimap synced to a primary
 * MapLibre map's viewport extent with click/drag/keyboard re-centering and
 * deterministic `[Symbol.dispose]` cleanup.
 *
 * @module
 */

import { listenForHonuaMapReady, resolveHonuaMapFromContext } from "../../controls/element-utils.js";
import { HonuaElementBase, escapeAttribute, escapeHtml } from "./base.js";
import { OVERVIEW_MAP_STYLES, beginControlPointerDrag } from "./classic-control-styles.js";
import { baseStyles } from "./styles.js";

/** Geographic bounding box `[west, south, east, north]`. */
export type OverviewMapBounds = readonly [number, number, number, number];

/** Duck-typed MapLibre map surface consumed by `<honua-overview-map>`. */
export interface HonuaOverviewMapTarget {
  getBounds?(): {
    getWest(): number;
    getSouth(): number;
    getEast(): number;
    getNorth(): number;
  };
  getCenter?(): { readonly lng: number; readonly lat: number };
  getZoom?(): number;
  jumpTo?(options: { center: [number, number] }): unknown;
  setCenter?(center: [number, number]): unknown;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  off?(event: string, listener: (...args: unknown[]) => void): unknown;
}

/** Detail payload for `honua-overview-navigate`. */
export interface HonuaOverviewNavigateDetail {
  readonly center: readonly [number, number];
}

/** Detail payload for `honua-overview-toggle`. */
export interface HonuaOverviewToggleDetail {
  readonly collapsed: boolean;
}

/** Caller-supplied localized copy for `<honua-overview-map>`. */
export interface HonuaOverviewMapMessages {
  readonly label?: string;
  readonly expandLabel?: string;
  readonly collapseLabel?: string;
  readonly canvasLabel?: string;
  readonly empty?: string;
}

const DEFAULT_WORLD_BOUNDS: OverviewMapBounds = [-180, -85, 180, 85];
const DEFAULT_WIDTH = 180;
const DEFAULT_HEIGHT = 120;
const KEYBOARD_PAN_FRACTION = 0.08;
const WORLD_LAND_PATHS = [
  "M18,22 L48,18 L60,34 L46,54 L36,64 L26,46 Z",
  "M50,64 L66,68 L60,104 L48,96 L44,78 Z",
  "M82,18 L112,16 L120,34 L106,46 L84,42 Z",
  "M86,46 L112,48 L116,84 L96,92 L84,70 Z",
  "M116,20 L160,22 L166,52 L140,60 L122,46 Z",
  "M138,74 L162,76 L160,96 L138,94 Z",
] as const;

/** Collapsible corner inset minimap synced to a primary MapLibre map's viewport. */
export class HonuaOverviewMapElement<T = Record<string, unknown>>
  extends HonuaElementBase<T, HonuaOverviewMapMessages>
  implements Disposable
{
  public static get observedAttributes(): string[] {
    return ["for", "label", "collapsed", "width", "height", "world-bounds"];
  }

  #map: HonuaOverviewMapTarget | undefined;
  #disposeMapReady: (() => void) | undefined;
  #disposeMapEvents: (() => void) | undefined;
  #disposeDrag: (() => void) | undefined;
  #dragging = false;

  public get map(): HonuaOverviewMapTarget | undefined {
    return this.#map;
  }

  public set map(map: HonuaOverviewMapTarget | undefined) {
    if (this.#map === map) return;
    this.#detachMapListeners();
    this.#map = map;
    if (this.isConnected) this.#attachMapListeners();
    this.render();
  }

  public get collapsed(): boolean {
    return typeof this.hasAttribute === "function" && this.hasAttribute("collapsed");
  }

  public toggle(): void {
    const next = !this.collapsed;
    if (next) this.setAttribute("collapsed", "");
    else this.removeAttribute("collapsed");
    this.dispatchTypedEvent<HonuaOverviewToggleDetail>("honua-overview-toggle", { collapsed: next });
  }

  public expand(): void {
    if (this.collapsed) this.toggle();
  }

  public collapse(): void {
    if (!this.collapsed) this.toggle();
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
      this.map = map as HonuaOverviewMapTarget;
    });
    if (!this.#map) {
      const resolved = resolveHonuaMapFromContext(this) as HonuaOverviewMapTarget | undefined;
      if (resolved) this.#map = resolved;
    }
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
      const resolved = resolveHonuaMapFromContext(this) as HonuaOverviewMapTarget | undefined;
      if (resolved) this.map = resolved;
    }
    this.render();
  }

  protected override render(): void {
    const label = this.messages.label ?? this.readStringAttribute("label", "Overview map");
    const collapsed = this.collapsed;
    const toggleLabel = collapsed
      ? (this.messages.expandLabel ?? "Expand overview")
      : (this.messages.collapseLabel ?? "Collapse overview");
    const width = positiveInt(this.getAttribute("width"), DEFAULT_WIDTH);
    const height = positiveInt(this.getAttribute("height"), DEFAULT_HEIGHT);
    const bounds = this.#readViewportBounds();
    const world = parseBoundsAttribute(this.getAttribute("world-bounds"));
    const bodyHtml = collapsed
      ? ""
      : bounds
        ? renderOverviewSvg({
            width,
            height,
            world,
            viewport: bounds,
            canvasLabel: this.messages.canvasLabel ?? `${label} viewport`,
          })
        : `<p class="overview__status" role="status">${escapeHtml(this.messages.empty ?? "Connect a map to show overview extent.")}</p>`;

    const hasCanvas = !collapsed && Boolean(bounds);
    this.setShadowHtml(`
      <style>${baseStyles()}${OVERVIEW_MAP_STYLES}</style>
      <section class="overview" part="panel" aria-label="${escapeAttribute(label)}">
        <div class="overview__bar">
          <h2 class="overview__title">${escapeHtml(label)}</h2>
          <button type="button" class="overview__toggle" data-overview-toggle="toggle" aria-expanded="${String(!collapsed)}"${hasCanvas ? ' aria-controls="overview-canvas"' : ""} aria-label="${escapeAttribute(toggleLabel)}">${collapsed ? "+" : "−"}</button>
        </div>
        ${bodyHtml}
      </section>
    `);
    this.#bindShadowEvents(world);
  }

  #attachMapListeners(): void {
    this.#detachMapListeners();
    if (!this.#map?.on) return;
    const onMove = (): void => {
      if (!this.#dragging) this.#syncViewportExtent();
    };
    this.#map.on("move", onMove);
    this.#map.on("moveend", onMove);
    this.#map.on("zoom", onMove);
    const target = this.#map;
    this.#disposeMapEvents = () => {
      target.off?.("move", onMove);
      target.off?.("moveend", onMove);
      target.off?.("zoom", onMove);
    };
  }

  #syncViewportExtent(): void {
    if (this.collapsed) return;
    const extentRect = this.shadowRoot?.querySelector<SVGRectElement>("[data-extent-box]");
    const bounds = this.#readViewportBounds();
    if (!extentRect || !bounds) {
      this.render();
      return;
    }
    const width = positiveInt(this.getAttribute("width"), DEFAULT_WIDTH);
    const height = positiveInt(this.getAttribute("height"), DEFAULT_HEIGHT);
    const world = parseBoundsAttribute(this.getAttribute("world-bounds"));
    const rect = projectBounds(bounds, world, { width, height });
    extentRect.setAttribute("x", String(rect.x));
    extentRect.setAttribute("y", String(rect.y));
    extentRect.setAttribute("width", String(rect.w));
    extentRect.setAttribute("height", String(rect.h));
  }

  #detachMapListeners(): void {
    this.#disposeMapEvents?.();
    this.#disposeMapEvents = undefined;
  }

  #bindShadowEvents(world: OverviewMapBounds): void {
    const toggleButton = this.shadowRoot?.querySelector<HTMLButtonElement>("[data-overview-toggle]");
    toggleButton?.addEventListener("click", () => this.toggle());
    const canvas = this.shadowRoot?.querySelector<HTMLElement>("[data-overview-canvas]");
    if (!canvas) return;
    canvas.addEventListener("pointerdown", (event) => this.#startDrag(canvas, event, world));
    canvas.addEventListener("keydown", (event) => this.#handleCanvasKey(event, world));
  }

  #startDrag(canvas: HTMLElement, event: PointerEvent, world: OverviewMapBounds): void {
    this.#stopDrag();
    this.#dragging = true;
    this.#disposeDrag = beginControlPointerDrag(canvas, event, {
      onMove: (moveEv) => {
        if (this.#dragging) this.#recenterFromPointer(canvas, moveEv, world);
      },
      onEnd: () => {
        this.#stopDrag();
        this.#syncViewportExtent();
      },
    });
  }

  #stopDrag(): void {
    this.#dragging = false;
    this.#disposeDrag?.();
    this.#disposeDrag = undefined;
  }

  #recenterFromPointer(canvas: HTMLElement, event: PointerEvent, world: OverviewMapBounds): void {
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const fx = clampUnit((event.clientX - rect.left) / rect.width);
    const fy = clampUnit((event.clientY - rect.top) / rect.height);
    const lng = world[0] + fx * (world[2] - world[0]);
    const lat = world[3] - fy * (world[3] - world[1]);
    this.#applyCenter([roundCoord(lng), roundCoord(lat)]);
  }

  #handleCanvasKey(event: KeyboardEvent, world: OverviewMapBounds): void {
    const current = this.#readCenter();
    if (!current) return;
    const stepLng = (world[2] - world[0]) * KEYBOARD_PAN_FRACTION;
    const stepLat = (world[3] - world[1]) * KEYBOARD_PAN_FRACTION;
    const deltas: Record<string, readonly [number, number]> = {
      ArrowLeft: [-stepLng, 0],
      ArrowRight: [stepLng, 0],
      ArrowUp: [0, stepLat],
      ArrowDown: [0, -stepLat],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    const lng = clampRange(current[0] + delta[0], world[0], world[2]);
    const lat = clampRange(current[1] + delta[1], world[1], world[3]);
    this.#applyCenter([roundCoord(lng), roundCoord(lat)]);
  }

  #applyCenter(center: readonly [number, number]): void {
    const target: [number, number] = [center[0], center[1]];
    if (this.#map?.jumpTo) this.#map.jumpTo({ center: target });
    else if (this.#map?.setCenter) this.#map.setCenter(target);
    else if (this.controller) this.controller.setViewport({ center: target });
    this.dispatchTypedEvent<HonuaOverviewNavigateDetail>("honua-overview-navigate", { center });
    this.#syncViewportExtent();
  }

  #readViewportBounds(): OverviewMapBounds | undefined {
    const bounds = this.#map?.getBounds?.();
    if (bounds) {
      const box: OverviewMapBounds = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
      if (box.every(Number.isFinite)) return box;
    }
    const center = this.#readCenter();
    if (!center) return undefined;
    const zoom = this.#map?.getZoom?.() ?? this.state?.viewport?.zoom ?? 4;
    const halfLng = Math.min(180, 180 / Math.max(1, 2 ** (zoom - 1)));
    const halfLat = Math.min(85, 85 / Math.max(1, 2 ** (zoom - 1)));
    return [center[0] - halfLng, center[1] - halfLat, center[0] + halfLng, center[1] + halfLat];
  }

  #readCenter(): readonly [number, number] | undefined {
    const mapCenter = this.#map?.getCenter?.();
    if (mapCenter && Number.isFinite(mapCenter.lng) && Number.isFinite(mapCenter.lat)) {
      return [mapCenter.lng, mapCenter.lat];
    }
    const vp = this.state?.viewport?.center;
    if (vp && Number.isFinite(vp[0]) && Number.isFinite(vp[1])) return [vp[0], vp[1]];
    return undefined;
  }
}

function renderOverviewSvg(input: {
  readonly width: number;
  readonly height: number;
  readonly world: OverviewMapBounds;
  readonly viewport: OverviewMapBounds;
  readonly canvasLabel: string;
}): string {
  const { width, height, world, viewport, canvasLabel } = input;
  const rect = projectBounds(viewport, world, { width, height });
  const landPaths = WORLD_LAND_PATHS.map((d) => `<path class="overview__land" d="${d}" />`).join("");
  return `
    <div id="overview-canvas" class="overview__canvas" data-overview-canvas="viewport" role="region" tabindex="0" aria-label="${escapeAttribute(canvasLabel)}">
      <svg class="overview__svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true">
        <line class="overview__grid" x1="0" y1="${height / 2}" x2="${width}" y2="${height / 2}" />
        <line class="overview__grid" x1="${width / 2}" y1="0" x2="${width / 2}" y2="${height}" />
        <g transform="scale(${width / DEFAULT_WIDTH}, ${height / DEFAULT_HEIGHT})">${landPaths}</g>
        <rect class="overview__extent" data-extent-box x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="2" />
      </svg>
    </div>
  `;
}

function projectBounds(
  viewport: OverviewMapBounds,
  world: OverviewMapBounds,
  size: { readonly width: number; readonly height: number },
): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } {
  const { width, height } = size;
  const spanLng = Math.max(1e-6, world[2] - world[0]);
  const spanLat = Math.max(1e-6, world[3] - world[1]);
  const left = clampUnit((viewport[0] - world[0]) / spanLng) * width;
  const right = clampUnit((viewport[2] - world[0]) / spanLng) * width;
  const top = clampUnit((world[3] - viewport[3]) / spanLat) * height;
  const bottom = clampUnit((world[3] - viewport[1]) / spanLat) * height;
  const w = Math.max(6, Math.abs(right - left));
  const h = Math.max(6, Math.abs(bottom - top));
  return {
    x: roundCoord(Math.min(Math.max(0, Math.min(left, right)), width - w)),
    y: roundCoord(Math.min(Math.max(0, Math.min(top, bottom)), height - h)),
    w: roundCoord(Math.min(width, w)),
    h: roundCoord(Math.min(height, h)),
  };
}

function parseBoundsAttribute(raw: string | null): OverviewMapBounds {
  if (!raw) return DEFAULT_WORLD_BOUNDS;
  const parts = raw.split(",").map((part) => Number(part.trim()));
  if (parts.length !== 4 || !parts.every(Number.isFinite) || parts[2] <= parts[0] || parts[3] <= parts[1]) {
    return DEFAULT_WORLD_BOUNDS;
  }
  return [parts[0], parts[1], parts[2], parts[3]];
}

function positiveInt(raw: string | null, fallback: number): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 60 ? Math.round(parsed) : fallback;
}

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function clampRange(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundCoord(value: number): number {
  return Math.round(value * 1000) / 1000;
}
