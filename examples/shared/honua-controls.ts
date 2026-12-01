import "@honua/app-platform/web-components";
import type {
  HonuaHomeElement,
  HonuaMapStatusElement,
  HonuaScaleBarElement,
  HonuaZoomElement,
} from "@honua/app-platform/web-components";
import type * as maplibregl from "maplibre-gl";

export interface HonuaMapControlsOptions {
  readonly container: HTMLElement;
  readonly attribution?: string;
  readonly initialCenter?: readonly [number, number];
  readonly initialZoom?: number;
  readonly onMapError?: (map: maplibregl.Map, statusElement: HTMLElement) => () => void;
}

export interface HonuaMapControlsHandle {
  readonly dock: HTMLElement;
  readonly statusElement: HonuaMapStatusElement;
  readonly dispose: () => void;
}

function createDockElement(): HTMLElement {
  const dock = document.createElement("div");
  dock.className = "honua-controls-dock";
  dock.dataset.honuaControls = "true";
  dock.setAttribute("aria-label", "Map controls");
  dock.style.cssText =
    "position:absolute;top:8px;right:8px;z-index:4;display:flex;flex-direction:row;gap:4px;align-items:flex-start;pointer-events:none;";
  return dock;
}

function createStatusFooter(attribution: string): HonuaMapStatusElement {
  const status = document.createElement("honua-map-status") as HonuaMapStatusElement;
  status.setAttribute("label", "Map status");
  status.setAttribute("attribution", attribution);
  status.style.cssText =
    "position:absolute;left:8px;bottom:8px;z-index:4;pointer-events:auto;max-width:calc(100% - 140px);";
  return status;
}

function bindHomeReset(
  home: HonuaHomeElement,
  map: maplibregl.Map,
  view: { readonly center: readonly [number, number]; readonly zoom: number },
): void {
  home.view = {
    goTo: () => {
      map.easeTo({ center: [view.center[0], view.center[1]], zoom: view.zoom, duration: 250 });
    },
  };
}

function createChromeElements(
  map: maplibregl.Map,
  center: readonly [number, number],
  zoomLevel: number,
): { readonly dock: HTMLElement; readonly scaleBar: HonuaScaleBarElement } {
  const dock = createDockElement();
  const zoom = document.createElement("honua-zoom") as HonuaZoomElement;
  zoom.setAttribute("label", "Zoom");
  zoom.style.pointerEvents = "auto";
  zoom.map = map;

  const home = document.createElement("honua-home") as HonuaHomeElement;
  home.setAttribute("label", "Reset view");
  home.style.pointerEvents = "auto";
  bindHomeReset(home, map, { center, zoom: zoomLevel });

  const scaleBar = document.createElement("honua-scale-bar") as HonuaScaleBarElement;
  scaleBar.setAttribute("label", "Map scale");
  scaleBar.style.cssText = "position:absolute;right:8px;bottom:8px;z-index:4;pointer-events:auto;";
  scaleBar.map = map;

  dock.append(zoom, home);
  return { dock, scaleBar };
}

/** Mount real Honua Web Components chrome (`<honua-zoom>`, `<honua-home>`, `<honua-scale-bar>`, `<honua-map-status>`). */
export function mountHonuaMapControls(
  map: maplibregl.Map,
  options: HonuaMapControlsOptions,
): HonuaMapControlsHandle {
  const attribution = options.attribution ?? "Honua SDK";
  const initialCenter = options.initialCenter ?? [map.getCenter().lng, map.getCenter().lat];
  const initialZoom = options.initialZoom ?? map.getZoom();

  const { dock, scaleBar } = createChromeElements(map, initialCenter, initialZoom);
  const statusElement = createStatusFooter(attribution);
  options.container.append(dock, scaleBar, statusElement);

  const detachErrors = options.onMapError ? options.onMapError(map, statusElement) : () => {};

  const updateViewportAttribution = (): void => {
    const center = map.getCenter();
    const z = map.getZoom().toFixed(1);
    statusElement.setAttribute(
      "attribution",
      `${attribution} · z${z} (${center.lat.toFixed(3)}, ${center.lng.toFixed(3)})`,
    );
  };
  map.on("moveend", updateViewportAttribution);
  updateViewportAttribution();

  return {
    dock,
    statusElement,
    dispose: () => {
      map.off("moveend", updateViewportAttribution);
      detachErrors();
      dock.remove();
      scaleBar.remove();
      statusElement.remove();
    },
  };
}
