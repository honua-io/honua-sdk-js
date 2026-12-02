import * as maplibregl from "maplibre-gl";
import {
  OPEN_DATA_ATTRIBUTION,
  SENTINEL2_CLOUDLESS_TILES,
  type Sentinel2Year,
  attachOpenTerrain,
  createSentinel2ImageryStyle,
  isOfflineDemoMode,
} from "../../shared/live-open-basemap.js";
import { LAHAINA_CENTER, LAHAINA_LANDMARKS } from "./lahaina-imagery.js";

export type { Sentinel2Year };

export const SENTINEL2_ATTRIBUTION = `${OPEN_DATA_ATTRIBUTION.sentinel2} · ${OPEN_DATA_ATTRIBUTION.terrain}`;

export const LIVE_S2_LAYER_IDS: Readonly<Record<Sentinel2Year, string>> = Object.freeze({
  "2021": "lahaina-s2-2021",
  "2023": "lahaina-s2-2023",
  "2024": "lahaina-s2-2024",
});

export function isOfflineStoryMode(): boolean {
  return isOfflineDemoMode();
}

export function attachWestMauiTerrain(map: maplibregl.Map): void {
  attachOpenTerrain(map, { exaggeration: 1.35, skyColor: "#0e4370", horizonColor: "#c5dff0" });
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
      tiles: [SENTINEL2_CLOUDLESS_TILES[year]],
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

export function createSyncedBeforeMap(
  primaryMap: maplibregl.Map,
  container: HTMLElement,
): { readonly sync: () => void; readonly resize: () => void } | undefined {
  if (isOfflineDemoMode()) return undefined;
  const beforeMap = new maplibregl.Map({
    container,
    style: createSentinel2ImageryStyle("2021"),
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
