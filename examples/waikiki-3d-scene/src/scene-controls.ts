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
import { type SceneAtmosphereId, WAIKIKI_BOOKMARKS, WAIKIKI_VIEWS, applyAtmosphere } from "./waikiki-scene-data.js";

function createAtmosphereController(map: maplibregl.Map): HonuaWebComponentController<Record<string, unknown>> {
  const listeners = new Set<(state: Record<string, unknown>) => void>();
  let active: SceneAtmosphereId = "twilight";
  const buildState = () => ({
    status: "ready",
    layers: [
      {
        id: "twilight",
        title: "Pacific Twilight",
        type: "background",
        visible: active === "twilight",
        metadata: { basemap: true },
      },
      {
        id: "daylight",
        title: "Sunlit Reef",
        type: "background",
        visible: active === "daylight",
        metadata: { basemap: true },
      },
      {
        id: "topo",
        title: "Coastal Topo",
        type: "background",
        visible: active === "topo",
        metadata: { basemap: true },
      },
    ],
    filters: {},
    bookmarks: [],
  });
  return {
    getState: buildState,
    subscribe: (listener: (state: Record<string, unknown>) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setLayerVisibility: (id: string, visible: unknown) => {
      if (visible !== true) return;
      if (id === "twilight" || id === "daylight" || id === "topo") {
        active = id;
        applyAtmosphere(map, id);
        const next = buildState();
        for (const listener of listeners) listener(next);
      }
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

export function bindWaikikiStudioWidgets(
  map: maplibregl.Map,
  buildings: GeoJSON.FeatureCollection<GeoJSON.Polygon>,
  onSunChange: (detail: HonuaSunChangeDetail) => void,
): { readonly flyToView: (viewId: string) => void; readonly setSunTime: (time: string) => void } {
  const sunStudy = document.getElementById("waikiki-sun-study") as HonuaSunStudyElement | null;
  if (sunStudy) {
    sunStudy.beforeLayerId = "waikiki-buildings-3d";
    sunStudy.buildings = buildings as never;
    sunStudy.map = map as never;
    sunStudy.addEventListener("honua-sun-change", (event) => {
      onSunChange((event as CustomEvent<HonuaSunChangeDetail>).detail);
    });
  }
  const flyToView = bindBookmarksWidget(map);
  const basemapEl = document.getElementById("waikiki-basemap") as HonuaBasemapControlElement | null;
  if (basemapEl) basemapEl.controller = createAtmosphereController(map);
  bindSceneLayersAndLegend(map);
  return { flyToView, setSunTime: (time) => sunStudy?.setAttribute("time", time) };
}

function bindSceneLayersAndLegend(map: maplibregl.Map): void {
  const layerList = document.getElementById("waikiki-layers") as HonuaLayerListElement | null;
  if (layerList) {
    layerList.layers = [
      { id: "waikiki-buildings-3d", title: "3D Waikīkī Skyline (46 towers)", visible: true },
      { id: "diamond-head-3d", title: "Diamond Head (Lēʻahi) Relief", visible: true },
      { id: "waikiki-reef-fill", title: "Coral Reef & Beach Shelf", visible: true },
      { id: "waikiki-flood-fill", title: "1m King-Tide Surge Envelope", visible: false },
      { id: "waikiki-roads-line", title: "Kalākaua & Kūhiō Avenues", visible: true },
    ];
    layerList.addEventListener("honua-layer-visibility-change", (event) => {
      const detail = (event as CustomEvent<{ layerId?: string; visible?: boolean }>).detail;
      if (detail?.layerId && map.getLayer(detail.layerId)) {
        map.setLayoutProperty(detail.layerId, "visibility", detail.visible ? "visible" : "none");
      }
    });
  }
  const legend = document.getElementById("waikiki-legend") as HonuaLegendElement | null;
  if (legend) {
    legend.items = [
      { id: "highrise", label: "High-rise towers (90–122 m)", color: "#f6c98e" },
      { id: "midrise", label: "Mid-rise beachfront (45–89 m)", color: "#7dd3fc" },
      { id: "pavilion", label: "Coastal pavilions (14–44 m)", color: "#38bdf8" },
      { id: "leahi", label: "Lēʻahi volcanic rim (232 m)", color: "#a49a74" },
      { id: "reef", label: "Shallow coral reef shelf", color: "#14b8a6" },
    ];
  }
}
