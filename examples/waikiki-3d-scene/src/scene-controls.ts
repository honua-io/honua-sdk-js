import { createSceneStore } from "@honua/app-platform/scene-workspace";
import type {
  HonuaBasemapControlElement,
  HonuaLayerListElement,
  HonuaLegendElement,
  HonuaSceneBookmarksElement,
  HonuaSunChangeDetail,
  HonuaSunStudyElement,
  HonuaWebComponentController,
} from "@honua/app-platform/web-components";
import type * as maplibregl from "maplibre-gl";
import { bindLayerListToMap } from "../../shared/honua-controls.js";
import { OPEN_BASEMAP_STYLES, createSentinel2ImageryStyle, isOfflineDemoMode } from "../../shared/live-open-basemap.js";
import { WAIKIKI_BOOKMARKS, WAIKIKI_VIEWS, applyAtmosphere } from "./waikiki-scene-data.js";

export type WaikikiBasemapId = "liberty" | "satellite" | "dark";

function buildWaikikiBasemapState(active: WaikikiBasemapId): Record<string, unknown> {
  return {
    status: "ready",
    layers: [
      {
        id: "liberty",
        title: "3D Streets",
        type: "background",
        visible: active === "liberty",
        metadata: { basemap: true },
      },
      {
        id: "satellite",
        title: "Sentinel-2 3D",
        type: "background",
        visible: active === "satellite",
        metadata: { basemap: true },
      },
      {
        id: "dark",
        title: "Dark Matter 3D",
        type: "background",
        visible: active === "dark",
        metadata: { basemap: true },
      },
    ],
    filters: {},
    bookmarks: [],
  };
}

function createBasemapController(
  map: maplibregl.Map,
  reapplyOverlays: () => void,
): HonuaWebComponentController<Record<string, unknown>> {
  const listeners = new Set<(state: Record<string, unknown>) => void>();
  let active: WaikikiBasemapId = "liberty";
  return {
    getState: () => buildWaikikiBasemapState(active),
    subscribe: (listener: (state: Record<string, unknown>) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setLayerVisibility: (id: string, visible: unknown) => {
      if (visible !== true || (id !== "liberty" && id !== "satellite" && id !== "dark")) return;
      active = id;
      if (isOfflineDemoMode()) {
        applyAtmosphere(map, id === "dark" ? "twilight" : id === "satellite" ? "topo" : "daylight");
      } else {
        const nextStyle = id === "satellite" ? createSentinel2ImageryStyle("2024") : OPEN_BASEMAP_STYLES[id];
        map.once("style.load", reapplyOverlays);
        map.setStyle(nextStyle);
      }
      const next = buildWaikikiBasemapState(active);
      for (const listener of listeners) listener(next);
    },
  } as unknown as HonuaWebComponentController<Record<string, unknown>>;
}

function bindBookmarksWidget(map: maplibregl.Map): (viewId: string) => void {
  const bookmarksEl = document.getElementById("waikiki-bookmarks") as HonuaSceneBookmarksElement | null;
  const store = createSceneStore({ camera: WAIKIKI_BOOKMARKS[0]!.camera });
  const flyToView = (viewId: string) => {
    const view = WAIKIKI_VIEWS.find((candidate) => candidate.id === viewId) ?? WAIKIKI_VIEWS[0]!;
    map.flyTo({
      center: [view.center[0], view.center[1]],
      zoom: view.zoom,
      pitch: view.pitch,
      bearing: view.bearing,
      duration: 750,
    });
    for (const pill of document.querySelectorAll<HTMLButtonElement>(".view-pill")) {
      pill.setAttribute("aria-pressed", String(pill.dataset.viewId === view.id));
    }
  };
  if (bookmarksEl) {
    bookmarksEl.store = store;
    bookmarksEl.bookmarks = WAIKIKI_BOOKMARKS;
    bookmarksEl.addEventListener("honua-scene-bookmarks-change", (event) => {
      const detail = (event as CustomEvent<{ action?: string; bookmark?: { id?: string } }>).detail;
      if (detail?.action === "apply" && detail.bookmark?.id) flyToView(detail.bookmark.id);
    });
  }
  return flyToView;
}

function bindSceneLayersAndLegend(map: maplibregl.Map): void {
  const layerList = document.getElementById("waikiki-layers") as HonuaLayerListElement | null;
  if (layerList) {
    const offline = isOfflineDemoMode();
    bindLayerListToMap(layerList, map, [
      { id: "waikiki-buildings-3d", title: "3D Waikīkī Landmark Towers", visible: true },
      ...(offline ? [{ id: "diamond-head-3d", title: "Diamond Head (Lēʻahi) Relief", visible: true }] : []),
      { id: "waikiki-flood-fill", title: "1m King-Tide Surge Envelope", visible: false },
    ]);
  }
  const legend = document.getElementById("waikiki-legend") as HonuaLegendElement | null;
  if (legend) {
    legend.items = [
      { id: "highrise", label: "High-rise towers (90–122 m)", color: "#f6c98e" },
      { id: "midrise", label: "Mid-rise beachfront (45–89 m)", color: "#7dd3fc" },
      { id: "pavilion", label: "Coastal pavilions (14–44 m)", color: "#38bdf8" },
      { id: "leahi", label: "Lēʻahi 3D Terrain DEM (232 m)", color: "#8ca16c" },
      { id: "surge", label: "1m King-tide surge zone", color: "#0ea5e9" },
    ];
  }
}

export interface WaikikiStudioOptions {
  readonly buildings: GeoJSON.FeatureCollection<GeoJSON.Polygon>;
  readonly onSunChange: (detail: HonuaSunChangeDetail) => void;
  readonly reapplyOverlays: () => void;
}

const STUDIO_WIDGET_SHADOW_CSS = `
button {
  background: rgba(18, 46, 72, 0.92);
  color: #f1f7fb;
  border: 1px solid rgba(148, 210, 224, 0.35);
  border-radius: 8px;
  padding: 5px 10px;
  font: 600 12px/1.2 system-ui, -apple-system, sans-serif;
  cursor: pointer;
}
button:hover { background: rgba(2, 132, 199, 0.35); border-color: #38bdf8; }
input, select {
  background: rgba(11, 29, 46, 0.92);
  color: #f1f7fb;
  border: 1px solid rgba(148, 210, 224, 0.32);
  border-radius: 6px;
}
`;

function styleStudioWidgets(elements: readonly (HTMLElement | null)[]): void {
  const Sheet = (globalThis as typeof globalThis & { CSSStyleSheet?: typeof CSSStyleSheet }).CSSStyleSheet;
  if (!Sheet || typeof Sheet.prototype.replaceSync !== "function") return;
  const sheet = new Sheet();
  sheet.replaceSync(STUDIO_WIDGET_SHADOW_CSS);
  for (const el of elements) {
    const root = el?.shadowRoot;
    if (root && !root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  }
}

export function bindWaikikiStudioWidgets(
  map: maplibregl.Map,
  options: WaikikiStudioOptions,
): { readonly flyToView: (viewId: string) => void; readonly setSunTime: (time: string) => void } {
  const sunStudy = document.getElementById("waikiki-sun-study") as HonuaSunStudyElement | null;
  if (sunStudy) {
    sunStudy.beforeLayerId = "waikiki-buildings-3d";
    sunStudy.buildings = options.buildings as never;
    sunStudy.map = map as never;
    sunStudy.addEventListener("honua-sun-change", (event) => {
      options.onSunChange((event as CustomEvent<HonuaSunChangeDetail>).detail);
    });
  }
  const flyToView = bindBookmarksWidget(map);
  const basemapEl = document.getElementById("waikiki-basemap") as HonuaBasemapControlElement | null;
  if (basemapEl) basemapEl.controller = createBasemapController(map, options.reapplyOverlays);
  bindSceneLayersAndLegend(map);
  styleStudioWidgets([sunStudy, document.getElementById("waikiki-bookmarks")]);
  return { flyToView, setSunTime: (time) => sunStudy?.setAttribute("time", time) };
}
