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

const CHROME_SHADOW_CSS = `
:host { display: inline-block; }
.maplibregl-ctrl-group {
  display: flex;
  flex-direction: column;
  background: var(--honua-ui-surface, var(--hn-surface-elevated, var(--hn-surface, #0f172a)));
  border: 1px solid var(--honua-ui-border, var(--hn-border-control, rgba(148, 163, 184, 0.55)));
  border-radius: 6px;
  overflow: hidden;
  box-shadow: 0 2px 8px rgba(2, 6, 23, 0.28);
}
.maplibregl-ctrl-group button,
.maplibregl-ctrl-home {
  appearance: none;
  background: var(--honua-ui-surface, var(--hn-surface-elevated, var(--hn-surface, #0f172a)));
  color: var(--honua-ui-text, var(--hn-ink, #f8fafc));
  border: 1px solid var(--honua-ui-border, var(--hn-border-control, rgba(148, 163, 184, 0.55)));
  border-radius: 6px;
  min-width: 30px;
  height: 30px;
  padding: 0 8px;
  font: 600 13px/1 system-ui, sans-serif;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.maplibregl-ctrl-group button {
  width: 30px;
  border: 0;
  border-radius: 0;
  padding: 0;
}
.maplibregl-ctrl-group button + button {
  border-top: 1px solid var(--honua-ui-border, var(--hn-border-control, rgba(148, 163, 184, 0.35)));
}
.maplibregl-ctrl-group button:hover,
.maplibregl-ctrl-home:hover {
  background: var(--honua-ui-surface-hover, var(--hn-surface, #1e293b));
}
.maplibregl-ctrl-zoom-in::after { content: "+"; font-size: 16px; line-height: 1; }
.maplibregl-ctrl-zoom-out::after { content: "\\2212"; font-size: 16px; line-height: 1; }
.maplibregl-ctrl-scale {
  background: var(--honua-ui-surface, var(--hn-surface-elevated, var(--hn-surface, #0f172a)));
  color: var(--honua-ui-text, var(--hn-ink, #f8fafc));
  border: 1px solid var(--honua-ui-border, var(--hn-border-control, rgba(148, 163, 184, 0.55)));
  border-top: 0;
  padding: 2px 6px;
  font: 500 11px/1.2 system-ui, sans-serif;
  border-radius: 0 0 4px 4px;
}
`;

let sharedChromeSheet: CSSStyleSheet | undefined;

function getChromeShadowSheet(): CSSStyleSheet | undefined {
  if (sharedChromeSheet) return sharedChromeSheet;
  const Sheet = (globalThis as typeof globalThis & { CSSStyleSheet?: typeof CSSStyleSheet }).CSSStyleSheet;
  if (!Sheet || typeof Sheet.prototype.replaceSync !== "function") return undefined;
  sharedChromeSheet = new Sheet();
  sharedChromeSheet.replaceSync(CHROME_SHADOW_CSS);
  return sharedChromeSheet;
}

function installChromeShadowStyles(elements: readonly HTMLElement[]): void {
  const sheet = getChromeShadowSheet();
  if (!sheet) return;
  for (const element of elements) {
    const root = element.shadowRoot;
    if (root && !root.adoptedStyleSheets.includes(sheet)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    }
  }
}

function createChromeElements(
  map: maplibregl.Map,
  center: readonly [number, number],
  zoomLevel: number,
): {
  readonly dock: HTMLElement;
  readonly zoom: HonuaZoomElement;
  readonly home: HonuaHomeElement;
  readonly scaleBar: HonuaScaleBarElement;
} {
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
  return { dock, zoom, home, scaleBar };
}

/** Mount real Honua Web Components chrome (`<honua-zoom>`, `<honua-home>`, `<honua-scale-bar>`, `<honua-map-status>`). */
export function mountHonuaMapControls(
  map: maplibregl.Map,
  options: HonuaMapControlsOptions,
): HonuaMapControlsHandle {
  const attribution = options.attribution ?? "Honua SDK";
  const initialCenter = options.initialCenter ?? [map.getCenter().lng, map.getCenter().lat];
  const initialZoom = options.initialZoom ?? map.getZoom();

  const { dock, zoom, home, scaleBar } = createChromeElements(map, initialCenter, initialZoom);
  const statusElement = createStatusFooter(attribution);
  options.container.append(dock, scaleBar, statusElement);
  installChromeShadowStyles([zoom, home, scaleBar]);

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
