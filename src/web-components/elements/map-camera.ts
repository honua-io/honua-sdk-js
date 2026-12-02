/**
 * Renderer-agnostic camera methods and viewport event forwarding for
 * `<honua-map>`. Operates against any duck-typed live map instance and falls
 * back to the shared {@link HonuaWebComponentController} when headless.
 *
 * @module
 */

import type { HonuaWebComponentController } from "../types.js";

/** Geographic bounding box `[west, south, east, north]`. */
export type HonuaMapBounds = readonly [number, number, number, number];

/** Options for {@link HonuaMapElement.flyTo}. */
export interface HonuaMapFlyToOptions {
  readonly center?: readonly [number, number];
  readonly zoom?: number;
  readonly bearing?: number;
  readonly pitch?: number;
  readonly duration?: number;
}

/** Options for {@link HonuaMapElement.fitBounds}. */
export interface HonuaMapFitBoundsOptions {
  readonly padding?: number;
  readonly maxZoom?: number;
  readonly duration?: number;
}

/** Detail payload for `honua-map-move`, `honua-map-moveend`, `honua-map-zoom`, and `honua-map-zoomend`. */
export interface HonuaMapMoveDetail {
  readonly center?: readonly [number, number];
  readonly zoom?: number;
  readonly bearing?: number;
  readonly pitch?: number;
  readonly bounds?: HonuaMapBounds;
}

/** Detail payload for `honua-map-contextmenu`. */
export interface HonuaMapContextMenuDetail {
  readonly lngLat?: readonly [number, number];
  readonly point?: readonly [number, number];
  readonly originalEvent?: unknown;
}

/** Minimal duck-typed renderer map surface consumed by `<honua-map>` camera helpers. */
export interface HonuaMapCameraTarget {
  jumpTo?(options: Readonly<Record<string, unknown>>): unknown;
  flyTo?(options: Readonly<Record<string, unknown>>): unknown;
  fitBounds?(bounds: [[number, number], [number, number]], options?: Readonly<Record<string, unknown>>): unknown;
  setCenter?(center: [number, number]): unknown;
  setZoom?(zoom: number): unknown;
  zoomIn?(): unknown;
  zoomOut?(): unknown;
  getCenter?(): { readonly lng: number; readonly lat: number };
  getZoom?(): number;
  getBearing?(): number;
  getPitch?(): number;
  getBounds?(): { getWest(): number; getSouth(): number; getEast(): number; getNorth(): number };
  resize?(): unknown;
  on?(event: string, listener: (...args: unknown[]) => void): unknown;
  off?(event: string, listener: (...args: unknown[]) => void): unknown;
}

export interface MapCameraContext<T = Record<string, unknown>> {
  readonly map: HonuaMapCameraTarget | undefined;
  readonly controller: HonuaWebComponentController<T> | undefined;
}

export function setMapCameraView<T>(ctx: MapCameraContext<T>, center: readonly [number, number], zoom?: number): void {
  const nextCenter: [number, number] = [center[0], center[1]];
  if (!ctx.map) {
    ctx.controller?.setViewport({ center: nextCenter, ...(zoom !== undefined ? { zoom } : {}) });
    return;
  }
  if (ctx.map.jumpTo) {
    ctx.map.jumpTo({ center: nextCenter, ...(zoom !== undefined ? { zoom } : {}) });
  } else {
    ctx.map.setCenter?.(nextCenter);
    if (zoom !== undefined) ctx.map.setZoom?.(zoom);
  }
}

export function flyMapCamera<T>(ctx: MapCameraContext<T>, options: HonuaMapFlyToOptions): void {
  if (!ctx.map) {
    ctx.controller?.setViewport({
      ...(options.center ? { center: [options.center[0], options.center[1]] } : {}),
      ...(options.zoom !== undefined ? { zoom: options.zoom } : {}),
    });
    return;
  }
  const payload: Record<string, unknown> = {
    ...(options.center ? { center: [options.center[0], options.center[1]] } : {}),
    ...(options.zoom !== undefined ? { zoom: options.zoom } : {}),
    ...(options.bearing !== undefined ? { bearing: options.bearing } : {}),
    ...(options.pitch !== undefined ? { pitch: options.pitch } : {}),
    ...(options.duration !== undefined ? { duration: options.duration } : {}),
  };
  if (ctx.map.flyTo) ctx.map.flyTo(payload);
  else if (ctx.map.jumpTo) ctx.map.jumpTo(payload);
}

export function fitMapCameraBounds<T>(
  ctx: MapCameraContext<T>,
  bounds: HonuaMapBounds,
  options?: HonuaMapFitBoundsOptions,
): void {
  if (!ctx.map) {
    const center: [number, number] = [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2];
    ctx.controller?.setViewport({ center });
    return;
  }
  const pair: [[number, number], [number, number]] = [
    [bounds[0], bounds[1]],
    [bounds[2], bounds[3]],
  ];
  ctx.map.fitBounds?.(pair, options ? { ...options } : undefined);
}

export function stepMapCameraZoom<T>(ctx: MapCameraContext<T>, delta: 1 | -1): void {
  if (!ctx.map) {
    const current = readMapCameraZoom(ctx) ?? 0;
    ctx.controller?.setViewport({ zoom: current + delta });
    return;
  }
  if (delta > 0 && ctx.map.zoomIn) {
    ctx.map.zoomIn();
  } else if (delta < 0 && ctx.map.zoomOut) {
    ctx.map.zoomOut();
  } else {
    ctx.map.setZoom?.((readMapCameraZoom(ctx) ?? 0) + delta);
  }
}

export function readMapCameraCenter<T>(ctx: MapCameraContext<T>): readonly [number, number] | undefined {
  const mapCenter = ctx.map?.getCenter?.();
  if (mapCenter && Number.isFinite(mapCenter.lng) && Number.isFinite(mapCenter.lat)) {
    return Object.freeze([mapCenter.lng, mapCenter.lat] as const);
  }
  const vp = ctx.controller?.getState().viewport.center;
  if (vp && Number.isFinite(vp[0]) && Number.isFinite(vp[1])) return Object.freeze([vp[0], vp[1]] as const);
  return undefined;
}

export function readMapCameraZoom<T>(ctx: MapCameraContext<T>): number | undefined {
  const mapZoom = ctx.map?.getZoom?.();
  if (typeof mapZoom === "number" && Number.isFinite(mapZoom)) return mapZoom;
  const vpZoom = ctx.controller?.getState().viewport.zoom;
  return typeof vpZoom === "number" && Number.isFinite(vpZoom) ? vpZoom : undefined;
}

export function readMapCameraBounds<T>(ctx: MapCameraContext<T>): HonuaMapBounds | undefined {
  const b = ctx.map?.getBounds?.();
  if (!b) return undefined;
  const tuple: HonuaMapBounds = [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()];
  return tuple.every(Number.isFinite) ? Object.freeze(tuple) : undefined;
}

export function readMapMoveDetail<T>(ctx: MapCameraContext<T>): HonuaMapMoveDetail {
  const center = readMapCameraCenter(ctx);
  const zoom = readMapCameraZoom(ctx);
  const bearing = ctx.map?.getBearing?.();
  const pitch = ctx.map?.getPitch?.();
  const bounds = readMapCameraBounds(ctx);
  return Object.freeze({
    ...(center ? { center } : {}),
    ...(zoom !== undefined ? { zoom } : {}),
    ...(typeof bearing === "number" && Number.isFinite(bearing) ? { bearing } : {}),
    ...(typeof pitch === "number" && Number.isFinite(pitch) ? { pitch } : {}),
    ...(bounds ? { bounds } : {}),
  });
}

const VIEWPORT_EVENTS = [
  ["move", "honua-map-move"],
  ["moveend", "honua-map-moveend"],
  ["zoom", "honua-map-zoom"],
  ["zoomend", "honua-map-zoomend"],
] as const;

/** Subscribe to renderer camera and contextmenu events and forward as `<honua-map>` custom events. */
export function bindMapViewportEvents<T>(
  ctx: MapCameraContext<T>,
  dispatch: (name: string, detail: HonuaMapMoveDetail | HonuaMapContextMenuDetail) => void,
): () => void {
  const map = ctx.map;
  if (!map?.on) return () => undefined;
  const cleanups: Array<() => void> = [];
  for (const [mapEvent, domEvent] of VIEWPORT_EVENTS) {
    const handler = (): void => dispatch(domEvent, readMapMoveDetail(ctx));
    map.on(mapEvent, handler);
    cleanups.push(() => map.off?.(mapEvent, handler));
  }
  const onContextMenu = (raw: unknown): void => dispatch("honua-map-contextmenu", normalizeContextMenuDetail(raw));
  map.on("contextmenu", onContextMenu);
  cleanups.push(() => map.off?.("contextmenu", onContextMenu));
  return () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  };
}

function normalizeContextMenuDetail(raw: unknown): HonuaMapContextMenuDetail {
  if (!raw || typeof raw !== "object") return Object.freeze({});
  const event = raw as {
    lngLat?: { lng?: number; lat?: number };
    point?: { x?: number; y?: number };
    originalEvent?: unknown;
  };
  const lngLat =
    event.lngLat && Number.isFinite(event.lngLat.lng) && Number.isFinite(event.lngLat.lat)
      ? Object.freeze([event.lngLat.lng as number, event.lngLat.lat as number] as const)
      : undefined;
  const point =
    event.point && Number.isFinite(event.point.x) && Number.isFinite(event.point.y)
      ? Object.freeze([event.point.x as number, event.point.y as number] as const)
      : undefined;
  return Object.freeze({
    ...(lngLat ? { lngLat } : {}),
    ...(point ? { point } : {}),
    ...(event.originalEvent !== undefined ? { originalEvent: event.originalEvent } : {}),
  });
}
