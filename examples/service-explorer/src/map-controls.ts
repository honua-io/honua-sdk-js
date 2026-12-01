import type { Result } from "@honua/sdk-js";
import * as maplibregl from "maplibre-gl";

import { mountHonuaMapControls } from "../../shared/honua-controls.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { bindViewportQuery } from "../../shared/viewport-query.js";

export interface ServiceExplorerControlsOptions {
  readonly onViewportRefresh: (signal: AbortSignal) => Promise<void>;
  readonly onError: (message: string) => void;
}

export interface ServiceExplorerControlsHandle {
  readonly viewportQueryCount: () => number;
  readonly getCamera: () => { lng: number; lat: number; zoom: number };
  readonly dispose: () => void;
}

function collectCoords(node: unknown, bounds: maplibregl.LngLatBounds): void {
  if (!Array.isArray(node)) return;
  if (node.length >= 2 && typeof node[0] === "number" && typeof node[1] === "number") {
    bounds.extend([node[0], node[1]]);
    return;
  }
  for (const child of node) collectCoords(child, bounds);
}

/** Fit map camera to projected feature geometries so results never render off-screen. */
export function fitServiceExplorerBounds(map: maplibregl.Map, result: Result<Record<string, unknown>>): void {
  const bounds = new maplibregl.LngLatBounds();
  for (const feature of result.features) {
    const geom = feature.geometry as { coordinates?: unknown; x?: number; y?: number } | undefined;
    if (!geom) continue;
    if (typeof geom.x === "number" && typeof geom.y === "number") {
      bounds.extend([geom.x, geom.y]);
    } else if (geom.coordinates !== undefined) {
      collectCoords(geom.coordinates, bounds);
    }
  }
  if (!bounds.isEmpty()) {
    map.fitBounds(bounds, { padding: 48, maxZoom: 13, duration: 0 });
  }
}

/** Mount Honua Web Components controls, error status, and debounced moveend refresh. */
export function mountServiceExplorerControls(
  map: maplibregl.Map,
  options: ServiceExplorerControlsOptions,
): ServiceExplorerControlsHandle {
  const controls = mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: "Honua Service Explorer",
    initialCenter: [-157.8583, 21.3069],
    initialZoom: 10,
    onMapError: (targetMap) =>
      attachMapErrorStatus(targetMap, {
        onError: options.onError,
      }),
  });

  const viewport = bindViewportQuery(map, {
    debounceMs: 220,
    onViewport: ({ signal }) => options.onViewportRefresh(signal),
  });

  return {
    viewportQueryCount: () => viewport.queryCount(),
    getCamera: () => {
      const center = map.getCenter();
      return { lng: center.lng, lat: center.lat, zoom: map.getZoom() };
    },
    dispose: () => {
      viewport.dispose();
      controls.dispose();
    },
  };
}
