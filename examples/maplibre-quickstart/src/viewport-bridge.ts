import * as maplibregl from "maplibre-gl";

import { bindViewportQuery } from "../../shared/viewport-query.js";
import type { FirstMapReady } from "./workflow.js";

export interface QuickstartViewportBridgeOptions {
  readonly map: maplibregl.Map;
  readonly ready: FirstMapReady<Record<string, unknown>>;
  readonly onViewportRefresh: (count: number) => void;
  readonly onMapError: (message: string) => void;
}

export interface QuickstartViewportBridgeHandle {
  readonly getCamera: () => { lng: number; lat: number; zoom: number };
  readonly dispose: () => void;
}

/** Attach map controls, error surfacing, and debounced moveend viewport re-querying. */
export function mountQuickstartViewportBridge(
  options: QuickstartViewportBridgeOptions,
): QuickstartViewportBridgeHandle {
  const { map, ready } = options;
  const navControl = new maplibregl.NavigationControl({ showCompass: false });
  const scaleControl = new maplibregl.ScaleControl({ maxWidth: 100, unit: "metric" });
  map.addControl(navControl, "top-right");
  map.addControl(scaleControl, "bottom-left");

  const onError = (event: { readonly error?: unknown }) => {
    options.onMapError(event.error instanceof Error ? event.error.message : "Map rendering error");
  };
  map.on("error", onError);
  const viewport = bindViewportQuery(map, {
    debounceMs: 200,
    onViewport: async ({ signal }) => {
      await ready.mounted.refresh({ signal });
      if (!signal.aborted) options.onViewportRefresh(viewport.queryCount());
    },
  });

  return {
    getCamera: () => {
      const center = map.getCenter();
      return { lng: center.lng, lat: center.lat, zoom: map.getZoom() };
    },
    dispose: () => {
      viewport.dispose();
      map.off("error", onError);
      if (map.hasControl(navControl)) map.removeControl(navControl);
      if (map.hasControl(scaleControl)) map.removeControl(scaleControl);
    },
  };
}
