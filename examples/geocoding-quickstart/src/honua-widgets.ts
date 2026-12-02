import "@honua/app-platform/web-components";
import type { HonuaCoordinateConversionElement, HonuaSearchElement } from "@honua/app-platform/web-components";
import type * as maplibregl from "maplibre-gl";

import { mountHonuaMapControls } from "../../shared/honua-controls.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { type MapCameraSnapshot, bindViewportQuery, readCamera } from "../../shared/viewport-query.js";

export interface GeocodingWidgetsHandle {
  readonly syncSelection: (lng: number, lat: number) => void;
  readonly viewportQueryCount: () => number;
  readonly getCamera: () => MapCameraSnapshot;
  readonly dispose: () => void;
}

function createGeocodingToolsSection(): {
  readonly container: HTMLElement;
  readonly conversion: HonuaCoordinateConversionElement;
} {
  const container = document.createElement("section");
  container.className = "honua-geocoding-widgets";
  container.setAttribute("aria-label", "Search and coordinate tools");
  container.style.cssText = "display:grid;gap:10px;margin-top:14px;";

  const search = document.createElement("honua-search") as HonuaSearchElement;
  search.setAttribute("label", "Find address");

  const conversion = document.createElement("honua-coordinate-conversion") as HonuaCoordinateConversionElement;
  conversion.setAttribute("label", "Coordinate conversion");
  conversion.setAttribute("source-crs", "EPSG:4326");
  conversion.setAttribute("target-crs", "EPSG:3857");

  container.append(search, conversion);
  const anchor =
    document.querySelector<HTMLElement>(".result-panel") ?? document.querySelector<HTMLElement>(".implementation");
  anchor?.append(container);
  return { container, conversion };
}

/** Mount Honua map chrome, `<honua-search>`, `<honua-coordinate-conversion>`, and moveend tracking. */
export function mountGeocodingWidgets(
  map: maplibregl.Map,
  initialCenter: readonly [number, number],
  initialZoom: number,
): GeocodingWidgetsHandle {
  const controls = mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: "Honua Geocoding",
    initialCenter,
    initialZoom,
    theme: "light",
    onMapError: (targetMap) => attachMapErrorStatus(targetMap),
  });
  const { container, conversion } = createGeocodingToolsSection();
  const viewport = bindViewportQuery(map, {
    debounceMs: 200,
    onViewport: () => {
      const center = map.getCenter();
      conversion.setAttribute("value", `${center.lng.toFixed(5)}, ${center.lat.toFixed(5)}`);
    },
  });

  return {
    syncSelection: (lng, lat) => {
      conversion.setAttribute("value", `${lng.toFixed(5)}, ${lat.toFixed(5)}`);
    },
    viewportQueryCount: () => viewport.queryCount(),
    getCamera: () => readCamera(map),
    dispose: () => {
      viewport.dispose();
      controls.dispose();
      container.remove();
    },
  };
}
