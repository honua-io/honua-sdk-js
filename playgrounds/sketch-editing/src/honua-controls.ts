import "@honua/app-platform/web-components";
import type {
  HonuaHomeElement,
  HonuaLayerListElement,
  HonuaLayerVisibilityChangeDetail,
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
  readonly theme?: "dark" | "light";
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
:host { display: inline-block; font-variant-numeric: tabular-nums; }
.maplibregl-ctrl-group {
  display: flex;
  flex-direction: column;
  background: var(--honua-ui-bg, var(--hn-surface-elevated, #0f172a));
  border: 1px solid var(--honua-ui-border, var(--hn-border-control, rgba(148, 163, 184, 0.45)));
  border-radius: 10px;
  overflow: hidden;
  box-shadow: 0 4px 14px rgba(2, 6, 23, 0.22);
}
.maplibregl-ctrl-group button,
.maplibregl-ctrl-home {
  appearance: none;
  background: var(--honua-ui-bg, var(--hn-surface-elevated, #0f172a));
  color: var(--honua-ui-fg, var(--hn-ink, #f8fafc));
  border: 1px solid var(--honua-ui-border, var(--hn-border-control, rgba(148, 163, 184, 0.45)));
  border-radius: 10px;
  min-width: 34px;
  height: 34px;
  padding: 0 10px;
  font: 600 12px/1 system-ui, -apple-system, sans-serif;
  letter-spacing: -0.01em;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color 160ms ease-out;
}
.maplibregl-ctrl-group button {
  width: 34px;
  border: 0;
  border-radius: 0;
  padding: 0;
}
.maplibregl-ctrl-group button + button {
  border-top: 1px solid var(--honua-ui-border, var(--hn-border-control, rgba(148, 163, 184, 0.3)));
}
.maplibregl-ctrl-group button:hover,
.maplibregl-ctrl-home:hover {
  background: var(--honua-ui-surface, var(--hn-surface, #1e293b));
}
.maplibregl-ctrl-group button:focus-visible,
.maplibregl-ctrl-home:focus-visible {
  outline: 2px solid #38bdf8;
  outline-offset: -2px;
}
.maplibregl-ctrl-zoom-in::after,
.maplibregl-ctrl-zoom-out::after {
  content: "";
  display: block;
  width: 14px;
  height: 14px;
  background-color: currentColor;
  mask-repeat: no-repeat;
  mask-position: center;
  mask-size: 14px 14px;
  -webkit-mask-repeat: no-repeat;
  -webkit-mask-position: center;
  -webkit-mask-size: 14px 14px;
}
.maplibregl-ctrl-zoom-in::after {
  mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath stroke='%23000' stroke-width='2' stroke-linecap='round' d='M8 3v10M3 8h10'/%3E%3C/svg%3E");
  -webkit-mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath stroke='%23000' stroke-width='2' stroke-linecap='round' d='M8 3v10M3 8h10'/%3E%3C/svg%3E");
}
.maplibregl-ctrl-zoom-out::after {
  mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath stroke='%23000' stroke-width='2' stroke-linecap='round' d='M3 8h10'/%3E%3C/svg%3E");
  -webkit-mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath stroke='%23000' stroke-width='2' stroke-linecap='round' d='M3 8h10'/%3E%3C/svg%3E");
}
.maplibregl-ctrl-scale {
  background: var(--honua-ui-bg, var(--hn-surface-elevated, #0f172a));
  color: var(--honua-ui-fg, var(--hn-ink, #f8fafc));
  border: 1px solid var(--honua-ui-border, var(--hn-border-control, rgba(148, 163, 184, 0.55)));
  border-top: 0;
  padding: 3px 8px;
  font: 500 11px/1.2 system-ui, -apple-system, sans-serif;
  font-variant-numeric: tabular-nums;
  border-radius: 0 0 6px 6px;
}
.map-status {
  background: var(--honua-ui-bg, var(--hn-surface-elevated, rgba(15, 23, 42, 0.92))) !important;
  color: var(--honua-ui-fg, var(--hn-ink, #f1f5f9)) !important;
  border: 1px solid var(--honua-ui-border, var(--hn-border-control, rgba(148, 163, 184, 0.45))) !important;
  border-radius: 10px !important;
  padding: 5px 10px !important;
  font: 500 11.5px/1.3 system-ui, -apple-system, sans-serif !important;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 4px 14px rgba(2, 6, 23, 0.22);
  gap: 8px !important;
  align-items: center;
  flex-wrap: nowrap !important;
  white-space: nowrap !important;
  overflow: hidden !important;
}
.map-status span,
.map-status [part] {
  color: var(--honua-ui-fg, var(--hn-ink, #f1f5f9)) !important;
  opacity: 1 !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  white-space: nowrap !important;
}
.map-status button[data-fullscreen] {
  flex: none !important;
  background: transparent !important;
  color: var(--honua-ui-fg, var(--hn-ink, #f1f5f9)) !important;
  border: 1px solid var(--honua-ui-border, var(--hn-border-control, rgba(148, 163, 184, 0.45))) !important;
  border-radius: 6px !important;
  padding: 2px 8px !important;
  font: 600 11px/1.2 system-ui, -apple-system, sans-serif !important;
  cursor: pointer;
}
@media (max-width: 640px) {
  .map-status {
    padding: 4px 8px !important;
    font-size: 10.5px !important;
    gap: 6px !important;
    flex-wrap: nowrap !important;
    white-space: nowrap !important;
    overflow: hidden !important;
  }
  .map-status span {
    overflow: hidden !important;
    text-overflow: ellipsis !important;
    white-space: nowrap !important;
  }
  .map-status button[data-fullscreen] {
    display: none !important;
  }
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

function bindStatusViewport(statusElement: HonuaMapStatusElement, map: maplibregl.Map): () => void {
  const listeners = new Set<(state: Record<string, unknown>) => void>();
  const readState = () => {
    const center = map.getCenter();
    return {
      viewport: {
        center: [center.lng, center.lat] as [number, number],
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
      },
    };
  };
  const notify = () => {
    const next = readState();
    for (const listener of listeners) listener(next);
  };
  statusElement.controller = {
    getState: readState,
    subscribe: (listener: (state: Record<string, unknown>) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
  } as unknown as HonuaMapStatusElement["controller"];
  map.on("moveend", notify);
  return () => {
    map.off("moveend", notify);
    statusElement.controller = undefined;
  };
}

function applyChromeTheme(elements: readonly HTMLElement[], theme: "dark" | "light"): void {
  const vars: Readonly<Record<string, string>> =
    theme === "light"
      ? {
          "--honua-ui-bg": "rgba(255, 255, 255, 0.94)",
          "--honua-ui-surface": "#f1f5f9",
          "--honua-ui-fg": "#0f172a",
          "--honua-ui-muted": "#334155",
          "--honua-ui-border": "rgba(15, 23, 42, 0.18)",
        }
      : {
          "--honua-ui-bg": "rgba(11, 28, 44, 0.92)",
          "--honua-ui-surface": "#163550",
          "--honua-ui-fg": "#f1f5f9",
          "--honua-ui-muted": "#cbd5e1",
          "--honua-ui-border": "rgba(148, 210, 224, 0.34)",
        };
  for (const element of elements) {
    for (const [token, value] of Object.entries(vars)) {
      element.style.setProperty(token, value);
    }
  }
}

export interface MapLayerToggleItem {
  readonly id: string;
  readonly title: string;
  readonly visible: boolean;
}

/** Bind a `<honua-layer-list>` to MapLibre layer visibility using the canonical `honua-layer-visibility-change` event. */
export function bindLayerListToMap(
  layerList: HonuaLayerListElement,
  map: maplibregl.Map,
  layers: readonly MapLayerToggleItem[],
): () => void {
  layerList.layers = [...layers];
  const onVisibilityChange = (event: Event): void => {
    const detail = (event as CustomEvent<HonuaLayerVisibilityChangeDetail>).detail;
    if (detail?.layerId && map.getLayer(detail.layerId)) {
      map.setLayoutProperty(detail.layerId, "visibility", detail.visible ? "visible" : "none");
    }
  };
  layerList.addEventListener("honua-layer-visibility-change", onVisibilityChange);
  return () => {
    layerList.removeEventListener("honua-layer-visibility-change", onVisibilityChange);
  };
}

const FALLBACK_1X1_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
  0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 96, 96, 96, 248, 15, 0, 1, 5, 1, 2, 173, 146, 154, 114, 0, 0, 0, 0, 73, 69,
  78, 68, 174, 66, 96, 130,
]);

/** Encode the live MapLibre WebGL canvas into real PNG bytes, falling back to a valid 1x1 PNG if tainted. */
export async function captureMapPngBytes(map: maplibregl.Map): Promise<Uint8Array> {
  const canvas = map.getCanvas();
  if (!canvas || typeof canvas.toBlob !== "function") return FALLBACK_1X1_PNG;
  try {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((out) => resolve(out), "image/png"));
    if (blob && blob.size > 0) return new Uint8Array(await blob.arrayBuffer());
  } catch {
    // Tainted WebGL canvas fallback below.
  }
  return FALLBACK_1X1_PNG;
}

/** Mount real Honua Web Components chrome (`<honua-zoom>`, `<honua-home>`, `<honua-scale-bar>`, `<honua-map-status>`). */
export function mountHonuaMapControls(map: maplibregl.Map, options: HonuaMapControlsOptions): HonuaMapControlsHandle {
  const attribution = options.attribution ?? "Honua SDK";
  const initialCenter = options.initialCenter ?? [map.getCenter().lng, map.getCenter().lat];
  const initialZoom = options.initialZoom ?? map.getZoom();

  const { dock, zoom, home, scaleBar } = createChromeElements(map, initialCenter, initialZoom);
  const statusElement = createStatusFooter(attribution);
  options.container.append(dock, scaleBar, statusElement);
  const chromeNodes = [zoom, home, scaleBar, statusElement];
  if (options.theme) applyChromeTheme(chromeNodes, options.theme);
  const detachViewport = bindStatusViewport(statusElement, map);
  installChromeShadowStyles(chromeNodes);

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
      detachViewport();
      detachErrors();
      dock.remove();
      scaleBar.remove();
      statusElement.remove();
    },
  };
}
