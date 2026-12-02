import "maplibre-gl/dist/maplibre-gl.css";
import "../../shared/maplibre-vite-worker.js";
import "@honua/app-platform/web-components";
import * as maplibregl from "maplibre-gl";
import { mountHonuaMapControls } from "../../shared/honua-controls.js";
import {
  OPEN_DATA_ATTRIBUTION,
  attachOpenTerrain,
  installOfflineFallbackOnStyleError,
  isOfflineDemoMode,
  resolveDemoMapStyle,
} from "../../shared/live-open-basemap.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { type MapCameraSnapshot, bindViewportQuery, readCamera } from "../../shared/viewport-query.js";
import { bindWaikikiStudioWidgets } from "./scene-controls.js";
import {
  WAIKIKI_VIEWS,
  buildDiamondHeadRelief,
  buildWaikikiBuildings,
  buildWaikikiLandscape,
} from "./waikiki-scene-data.js";

interface WaikikiSceneState {
  ready: boolean;
  buildingCount: number;
  sunTime: string;
  activeView: string;
  viewportQueryCount: number;
  selectedBuilding?: string;
  error?: string;
  getCamera?: () => MapCameraSnapshot;
  flyToView?: (viewId: string) => void;
}

declare global {
  interface Window {
    __HONUA_WAIKIKI_3D__?: WaikikiSceneState;
  }
}

function patchState(next: Partial<WaikikiSceneState>): void {
  window.__HONUA_WAIKIKI_3D__ = {
    ready: false,
    buildingCount: 46,
    sunTime: "16:45",
    activeView: "waikiki-skyline",
    viewportQueryCount: 0,
    ...(window.__HONUA_WAIKIKI_3D__ ?? {}),
    ...next,
  };
}

function addOfflinePolygons(map: maplibregl.Map): void {
  const land = buildWaikikiLandscape();
  if (map.getSource("waikiki-reef")) return;
  map.addSource("waikiki-reef", { type: "geojson", data: land.reef });
  map.addSource("waikiki-beach", { type: "geojson", data: land.beach });
  map.addSource("waikiki-canal", { type: "geojson", data: land.canal });
  map.addSource("waikiki-parks", { type: "geojson", data: land.parks });
  map.addSource("waikiki-roads", { type: "geojson", data: land.roads });
  const fills: readonly [string, string, string, number][] = [
    ["waikiki-reef-fill", "waikiki-reef", "#14b8a6", 0.42],
    ["waikiki-beach-fill", "waikiki-beach", "#f3d5a5", 0.92],
    ["waikiki-parks-fill", "waikiki-parks", "#1f6f50", 0.85],
    ["waikiki-canal-fill", "waikiki-canal", "#0ea5e9", 0.88],
  ];
  for (const [id, source, color, opacity] of fills) {
    map.addLayer({ id, type: "fill", source, paint: { "fill-color": color, "fill-opacity": opacity } });
  }
  map.addLayer({
    id: "waikiki-roads-line",
    type: "line",
    source: "waikiki-roads",
    paint: { "line-color": "#94a3b8", "line-width": 2.5, "line-opacity": 0.82 },
  });
}

function addOfflineContextLayers(map: maplibregl.Map): void {
  addOfflinePolygons(map);
  if (map.getSource("diamond-head-relief")) return;
  map.addSource("diamond-head-relief", { type: "geojson", data: buildDiamondHeadRelief() });
  map.addLayer({
    id: "diamond-head-3d",
    type: "fill-extrusion",
    source: "diamond-head-relief",
    paint: {
      "fill-extrusion-color": ["get", "color"],
      "fill-extrusion-height": ["get", "height"],
      "fill-extrusion-base": 0,
      "fill-extrusion-opacity": 0.96,
    },
  });
}

function addBuildingsExtrusion(map: maplibregl.Map, buildings: GeoJSON.FeatureCollection<GeoJSON.Polygon>): void {
  if (map.getSource("waikiki-buildings")) return;
  map.addSource("waikiki-buildings", { type: "geojson", data: buildings });
  map.addLayer({
    id: "waikiki-buildings-3d",
    type: "fill-extrusion",
    source: "waikiki-buildings",
    paint: {
      "fill-extrusion-color": [
        "interpolate",
        ["linear"],
        ["get", "height"],
        16,
        "#38bdf8",
        55,
        "#7dd3fc",
        85,
        "#e0f2fe",
        118,
        "#f6c98e",
      ],
      "fill-extrusion-height": ["get", "height"],
      "fill-extrusion-base": ["get", "min_height"],
      "fill-extrusion-opacity": 0.92,
    },
  });
}

function hideBusStopClutter(map: maplibregl.Map): void {
  const layers = map.getStyle()?.layers ?? [];
  for (const layer of layers) {
    if (layer.id.startsWith("poi_transit") || layer.id === "poi_r20") {
      map.setLayoutProperty(layer.id, "visibility", "none");
    }
  }
}

function addWaikiki3dOverlays(map: maplibregl.Map, buildings: GeoJSON.FeatureCollection<GeoJSON.Polygon>): void {
  if (isOfflineDemoMode()) {
    addOfflineContextLayers(map);
  } else {
    hideBusStopClutter(map);
    attachOpenTerrain(map, { exaggeration: 1.5, skyColor: "#0e4d82", horizonColor: "#f3c78d" });
  }
  if (!map.getSource("waikiki-flood")) {
    map.addSource("waikiki-flood", { type: "geojson", data: buildWaikikiLandscape().flood });
    map.addLayer({
      id: "waikiki-flood-fill",
      type: "fill",
      source: "waikiki-flood",
      layout: { visibility: "none" },
      paint: { "fill-color": "#38bdf8", "fill-opacity": 0.48, "fill-outline-color": "#e0f2fe" },
    });
  }
  addBuildingsExtrusion(map, buildings);
}

function applySolarLighting(map: maplibregl.Map, minutes: number): void {
  const hour = minutes / 60;
  const isEvening = hour >= 16.5;
  const isMorning = hour <= 9.5;
  const skyColor = isEvening ? "#1b365d" : isMorning ? "#2563a6" : "#0b66b2";
  const horizonColor = isEvening ? "#f4b179" : isMorning ? "#fde6c4" : "#d9eefc";
  if (typeof map.setSky === "function" && !isOfflineDemoMode()) {
    map.setSky({
      "sky-color": skyColor,
      "sky-horizon-blend": 0.45,
      "horizon-color": horizonColor,
      "horizon-fog-blend": 0.5,
    });
  }
  if (typeof map.setLight === "function") {
    const azimuth = 90 + ((minutes - 360) / 720) * 180;
    map.setLight({
      anchor: "map",
      color: isEvening ? "#ffd8a8" : "#ffffff",
      intensity: isEvening ? 0.55 : 0.4,
      position: [1.5, Math.max(0, Math.min(359, azimuth)), isEvening ? 68 : 38],
    });
  }
}

function createBuildingPopupNode(name: string, district: string, height: number): HTMLElement {
  const card = document.createElement("div");
  card.className = "honua-popup-card";
  const title = document.createElement("strong");
  title.textContent = name;
  const meta = document.createElement("p");
  meta.textContent = `${district} · ${height} m elevation`;
  card.append(title, meta);
  return card;
}

function wireBuildingPick(map: maplibregl.Map): void {
  let popup: maplibregl.Popup | undefined;
  map.on("click", "waikiki-buildings-3d", (event: maplibregl.MapLayerMouseEvent) => {
    const feature = event.features?.[0];
    if (!feature?.properties) return;
    const name = String(feature.properties.name ?? "Waikīkī Tower");
    const district = String(feature.properties.district ?? "Waikīkī");
    const height = Number(feature.properties.height ?? 0);
    const readout = document.getElementById("selection-readout");
    if (readout) readout.textContent = `${name} · ${height}m`;
    patchState({ selectedBuilding: name });
    popup?.remove();
    popup = new maplibregl.Popup({ closeButton: true, maxWidth: "240px" })
      .setLngLat(event.lngLat)
      .setDOMContent(createBuildingPopupNode(name, district, height))
      .addTo(map);
  });
  map.on("mouseenter", "waikiki-buildings-3d", () => {
    map.getCanvas().style.cursor = "pointer";
  });
  map.on("mouseleave", "waikiki-buildings-3d", () => {
    map.getCanvas().style.cursor = "";
  });
}

function wireStudioDrawer(): void {
  const drawer = document.getElementById("studio-drawer");
  const toggleBtn = document.getElementById("toggle-studio");
  const closeBtn = document.getElementById("close-studio");
  const setOpen = (mode: "open" | "closed") => {
    const open = mode === "open";
    if (drawer) drawer.hidden = !open;
    toggleBtn?.setAttribute("aria-expanded", String(open));
  };
  toggleBtn?.addEventListener("click", () => setOpen(drawer?.hidden ? "open" : "closed"));
  closeBtn?.addEventListener("click", () => setOpen("closed"));
}

function wireQuickButtons(
  studio: { readonly flyToView: (viewId: string) => void; readonly setSunTime: (time: string) => void },
  defaultViewId: string,
): void {
  for (const chip of document.querySelectorAll<HTMLButtonElement>(".preset-chip")) {
    chip.addEventListener("click", () => {
      studio.setSunTime(chip.dataset.sunTime ?? "16:45");
      for (const peer of document.querySelectorAll<HTMLButtonElement>(".preset-chip")) {
        peer.setAttribute("aria-pressed", String(peer === chip));
      }
    });
  }
  for (const pill of document.querySelectorAll<HTMLButtonElement>(".view-pill")) {
    pill.addEventListener("click", () => {
      const viewId = pill.dataset.viewId ?? defaultViewId;
      studio.flyToView(viewId);
      patchState({ activeView: viewId });
    });
  }
}

function createWaikikiMap(): maplibregl.Map {
  const initial = WAIKIKI_VIEWS[0]!;
  const map = new maplibregl.Map({
    container: "map",
    style: resolveDemoMapStyle({ theme: "liberty", fallbackBackground: "#082035" }),
    center: [initial.center[0], initial.center[1]],
    zoom: initial.zoom,
    pitch: initial.pitch,
    bearing: initial.bearing,
    maxPitch: 78,
    attributionControl: false,
  });
  mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: `${OPEN_DATA_ATTRIBUTION.openFreeMap} · ${OPEN_DATA_ATTRIBUTION.terrain}`,
    initialCenter: initial.center,
    initialZoom: initial.zoom,
    theme: "dark",
    onMapError: (targetMap) => attachMapErrorStatus(targetMap),
  });
  const viewport = bindViewportQuery(map, {
    debounceMs: 220,
    onViewport: () => patchState({ viewportQueryCount: viewport.queryCount() }),
  });
  return map;
}

async function main(): Promise<void> {
  const initial = WAIKIKI_VIEWS[0]!;
  const buildings = buildWaikikiBuildings();
  const map = createWaikikiMap();
  const reapply = () => addWaikiki3dOverlays(map, buildings);
  installOfflineFallbackOnStyleError(map, "dark", reapply);
  await map.once("load");
  reapply();
  wireBuildingPick(map);
  wireStudioDrawer();
  const studio = bindWaikikiStudioWidgets(map, {
    buildings,
    reapplyOverlays: reapply,
    onSunChange: (detail) => {
      const label = `${String(Math.floor(detail.minutes / 60)).padStart(2, "0")}:${String(detail.minutes % 60).padStart(2, "0")}`;
      const readout = document.getElementById("sun-readout");
      if (readout) readout.textContent = `${label} HST · ${detail.shadowCount} shadows · Lēʻahi 232m`;
      applySolarLighting(map, detail.minutes);
      patchState({ sunTime: label });
    },
  });
  wireQuickButtons(studio, initial.id);
  applySolarLighting(map, 16 * 60 + 45);
  patchState({
    ready: true,
    buildingCount: buildings.features.length,
    getCamera: () => readCamera(map),
    flyToView: (viewId) => {
      studio.flyToView(viewId);
      patchState({ activeView: viewId });
    },
  });
}

void main().catch((error: unknown) => {
  patchState({ ready: true, error: error instanceof Error ? error.message : String(error) });
});
