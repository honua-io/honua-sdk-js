import type * as maplibregl from "maplibre-gl";

export type ViewportBbox = readonly [number, number, number, number];

export interface MapCameraSnapshot {
  readonly lng: number;
  readonly lat: number;
  readonly zoom: number;
}

/** Read current camera center and zoom from a MapLibre map instance. */
export function readCamera(map: maplibregl.Map): MapCameraSnapshot {
  const center = map.getCenter();
  return { lng: center.lng, lat: center.lat, zoom: map.getZoom() };
}

export interface ViewportQueryContext {
  readonly bbox: ViewportBbox;
  readonly zoom: number;
  readonly signal: AbortSignal;
}

export interface BindViewportQueryOptions {
  readonly debounceMs?: number;
  readonly onViewport: (context: ViewportQueryContext) => void | Promise<void>;
  readonly onError?: (error: unknown) => void;
}

export interface ViewportQueryBinding {
  readonly refresh: () => Promise<void>;
  readonly queryCount: () => number;
  readonly lastBbox: () => ViewportBbox | undefined;
  readonly dispose: () => void;
}

function readViewportBbox(map: maplibregl.Map): ViewportBbox {
  const bounds = map.getBounds();
  return [
    Number(bounds.getWest().toFixed(6)),
    Number(bounds.getSouth().toFixed(6)),
    Number(bounds.getEast().toFixed(6)),
    Number(bounds.getNorth().toFixed(6)),
  ];
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

async function runViewportCallback(
  context: ViewportQueryContext,
  options: BindViewportQueryOptions,
): Promise<void> {
  try {
    await options.onViewport(context);
  } catch (error) {
    if (!context.signal.aborted && !isAbortError(error)) options.onError?.(error);
  }
}

/** Attach debounced `moveend` viewport re-querying with AbortController cancellation. */
export function bindViewportQuery(map: maplibregl.Map, options: BindViewportQueryOptions): ViewportQueryBinding {
  const debounceMs = options.debounceMs ?? 180;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let activeController: AbortController | undefined;
  let disposed = false;
  let count = 0;
  let latestBbox: ViewportBbox | undefined;

  const refresh = async (): Promise<void> => {
    if (disposed) return;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    latestBbox = readViewportBbox(map);
    count += 1;
    await runViewportCallback({ bbox: latestBbox, zoom: map.getZoom(), signal: controller.signal }, options);
  };

  const onMoveEnd = (): void => {
    if (disposed) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void refresh();
    }, debounceMs);
  };

  map.on("moveend", onMoveEnd);
  return {
    refresh,
    queryCount: () => count,
    lastBbox: () => latestBbox,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      map.off("moveend", onMoveEnd);
      if (timer !== undefined) clearTimeout(timer);
      activeController?.abort();
    },
  };
}
