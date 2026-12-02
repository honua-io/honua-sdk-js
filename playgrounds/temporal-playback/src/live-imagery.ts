import * as maplibregl from "maplibre-gl";
import { LAHAINA_CENTER, LAHAINA_LANDMARKS } from "./lahaina-imagery.js";

export type Sentinel2Year = "2021" | "2023" | "2024";

export const SENTINEL2_ATTRIBUTION =
  "Sentinel-2 cloudless by EOX (Copernicus Sentinel data) · Open Terrain Tiles (USGS 3DEP / SRTM)";

const SENTINEL2_TILES: Readonly<Record<Sentinel2Year, string>> = Object.freeze({
  "2021": "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/g/{z}/{y}/{x}.jpg",
  "2023": "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/{z}/{y}/{x}.jpg",
  "2024": "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg",
});

const TERRARIUM_DEM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

export const LIVE_S2_LAYER_IDS: Readonly<Record<Sentinel2Year, string>> = Object.freeze({
  "2021": "lahaina-s2-2021",
  "2023": "lahaina-s2-2023",
  "2024": "lahaina-s2-2024",
});

export function isOfflineStoryMode(): boolean {
  const env = (import.meta as ImportMeta & { readonly env?: Record<string, string | undefined> }).env;
  if (env?.VITE_HONUA_OFFLINE_FIXTURE === "1" || env?.VITE_HONUA_OFFLINE === "1") return true;
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  return params.get("offline") === "1" || params.get("offline") === "true";
}

export function attachWestMauiTerrain(map: maplibregl.Map): void {
  if (isOfflineStoryMode()) return;
  if (!map.getSource("open-terrain-dem")) {
    map.addSource("open-terrain-dem", {
      type: "raster-dem",
      tiles: [TERRARIUM_DEM_URL],
      tileSize: 256,
      maxzoom: 15,
      encoding: "terrarium",
      attribution: "Open Terrain Tiles (USGS 3DEP / SRTM)",
    });
  }
  map.setTerrain({ source: "open-terrain-dem", exaggeration: 1.35 });
  if (typeof map.setSky === "function") {
    map.setSky({ "sky-color": "#0e4370", "sky-horizon-blend": 0.45, "horizon-color": "#c5dff0" });
  }
}

export function milestoneToSentinel2Year(dateIso: string): Sentinel2Year {
  if (dateIso.startsWith("2023-07")) return "2021";
  if (dateIso.startsWith("2023-")) return "2023";
  return "2024";
}

export function createLahainaLiveSentinel2Style(): maplibregl.StyleSpecification {
  const years: readonly Sentinel2Year[] = ["2021", "2023", "2024"];
  const sources: Record<string, maplibregl.RasterSourceSpecification> = {};
  const layers: maplibregl.LayerSpecification[] = [
    { id: "background", type: "background", paint: { "background-color": "#061522" } },
  ];
  for (const year of years) {
    sources[`s2-${year}`] = {
      type: "raster",
      tiles: [SENTINEL2_TILES[year]],
      tileSize: 256,
      maxzoom: 14,
      attribution: SENTINEL2_ATTRIBUTION,
    };
    layers.push({
      id: LIVE_S2_LAYER_IDS[year],
      type: "raster",
      source: `s2-${year}`,
      paint: { "raster-opacity": year === "2021" ? 1 : 0, "raster-fade-duration": 220 },
    });
  }
  return { version: 8, sources, layers };
}

export function setActiveSentinel2Year(map: maplibregl.Map, activeYear: Sentinel2Year, opacity = 1): void {
  const years: readonly Sentinel2Year[] = ["2021", "2023", "2024"];
  for (const year of years) {
    const id = LIVE_S2_LAYER_IDS[year];
    if (map.getLayer(id)) map.setPaintProperty(id, "raster-opacity", year === activeYear ? opacity : 0);
  }
}

function createBeforeSentinelStyle(): maplibregl.StyleSpecification {
  return {
    version: 8,
    sources: { s2: { type: "raster", tiles: [SENTINEL2_TILES["2021"]], tileSize: 256, maxzoom: 14 } },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#061522" } },
      { id: "s2-base", type: "raster", source: "s2", paint: { "raster-opacity": 1 } },
    ],
  };
}

export function createSyncedBeforeMap(
  primaryMap: maplibregl.Map,
  container: HTMLElement,
): { readonly sync: () => void; readonly resize: () => void } | undefined {
  if (isOfflineStoryMode()) return undefined;
  const beforeMap = new maplibregl.Map({
    container,
    style: createBeforeSentinelStyle(),
    center: LAHAINA_CENTER,
    zoom: primaryMap.getZoom(),
    pitch: primaryMap.getPitch(),
    bearing: primaryMap.getBearing(),
    interactive: false,
    attributionControl: false,
  });
  beforeMap.once("load", () => attachWestMauiTerrain(beforeMap));
  const sync = () => {
    const c = primaryMap.getCenter();
    beforeMap.jumpTo({
      center: [c.lng, c.lat],
      zoom: primaryMap.getZoom(),
      bearing: primaryMap.getBearing(),
      pitch: primaryMap.getPitch(),
    });
  };
  primaryMap.on("move", sync);
  primaryMap.on("resize", () => {
    beforeMap.resize();
    sync();
  });
  return { sync, resize: () => beforeMap.resize() };
}

export function bindOverlayLandmarks(map: maplibregl.Map, host: HTMLElement): () => void {
  const nodes = LAHAINA_LANDMARKS.map((landmark) => {
    const pill = document.createElement("span");
    pill.className = "landmark-tag landmark-tag--overlay";
    pill.textContent = landmark.name;
    host.append(pill);
    return { landmark, pill };
  });
  const reposition = () => {
    for (const { landmark, pill } of nodes) {
      const pt = map.project([landmark.lon, landmark.lat]);
      pill.style.transform = `translate(${pt.x.toFixed(1)}px, ${pt.y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  };
  map.on("move", reposition);
  map.on("resize", reposition);
  reposition();
  return () => {
    map.off("move", reposition);
    map.off("resize", reposition);
  };
}
