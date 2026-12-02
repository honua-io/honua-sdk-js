import type * as maplibregl from "maplibre-gl";
import { createOfflineBasemapStyle } from "./offline-basemap.js";

export type OpenBasemapTheme = "liberty" | "positron" | "dark";
export type Sentinel2Year = "2021" | "2023" | "2024";

export const OPEN_BASEMAP_STYLES: Readonly<Record<OpenBasemapTheme, string>> = Object.freeze({
  liberty: "https://tiles.openfreemap.org/styles/liberty",
  positron: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
});

export const SENTINEL2_CLOUDLESS_TILES: Readonly<Record<Sentinel2Year, string>> = Object.freeze({
  "2021": "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/g/{z}/{y}/{x}.jpg",
  "2023": "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2023_3857/default/g/{z}/{y}/{x}.jpg",
  "2024": "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg",
});

export const OPEN_TERRAIN_TERRARIUM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

export const OPEN_DATA_ATTRIBUTION = Object.freeze({
  openFreeMap: "OpenFreeMap © OpenMapTiles · OpenStreetMap",
  sentinel2: "Sentinel-2 cloudless by EOX (Copernicus Sentinel data)",
  terrain: "Open Terrain Tiles (USGS 3DEP / SRTM)",
});

/** Returns true only when offline/deterministic CI mode is explicitly requested. */
export function isOfflineDemoMode(): boolean {
  const env = (import.meta as ImportMeta & { readonly env?: Record<string, string | undefined> }).env;
  if (env?.VITE_HONUA_OFFLINE_FIXTURE === "1" || env?.VITE_HONUA_OFFLINE === "1") return true;
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  return params.get("offline") === "1" || params.get("offline") === "true";
}

/**
 * Resolve a real live OpenFreeMap vector style by default, falling back to
 * the deterministic offline basemap only when offline CI mode is active.
 */
export function resolveDemoMapStyle(options: {
  readonly theme: OpenBasemapTheme;
  readonly fallbackBackground?: string;
}): string | maplibregl.StyleSpecification {
  if (isOfflineDemoMode()) {
    return createOfflineBasemapStyle({
      theme: options.theme === "dark" ? "dark" : "light",
      backgroundColor: options.fallbackBackground,
    });
  }
  return OPEN_BASEMAP_STYLES[options.theme];
}

/** Build a MapLibre raster style backed by real Copernicus Sentinel-2 Cloudless WMTS imagery. */
export function createSentinel2ImageryStyle(year: Sentinel2Year): maplibregl.StyleSpecification {
  return {
    version: 8,
    sources: {
      "sentinel2-cloudless": {
        type: "raster",
        tiles: [SENTINEL2_CLOUDLESS_TILES[year]],
        tileSize: 256,
        maxzoom: 14,
        attribution: OPEN_DATA_ATTRIBUTION.sentinel2,
      },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": "#061522" } },
      {
        id: "sentinel2-raster",
        type: "raster",
        source: "sentinel2-cloudless",
        paint: { "raster-opacity": 1, "raster-fade-duration": 180 },
      },
    ],
  };
}

/** Attach real USGS 3DEP / SRTM Terrarium 3D terrain elevation + sky atmosphere when online. */
export function attachOpenTerrain(
  map: maplibregl.Map,
  options: {
    readonly exaggeration?: number;
    readonly skyColor?: string;
    readonly horizonColor?: string;
  } = {},
): void {
  if (isOfflineDemoMode()) return;
  if (!map.getSource("open-terrain-dem")) {
    map.addSource("open-terrain-dem", {
      type: "raster-dem",
      tiles: [OPEN_TERRAIN_TERRARIUM_URL],
      tileSize: 256,
      maxzoom: 15,
      encoding: "terrarium",
      attribution: OPEN_DATA_ATTRIBUTION.terrain,
    });
  }
  map.setTerrain({ source: "open-terrain-dem", exaggeration: options.exaggeration ?? 1.4 });
  if (typeof map.setSky === "function") {
    map.setSky({
      "sky-color": options.skyColor ?? "#0d4a7a",
      "sky-horizon-blend": 0.45,
      "horizon-color": options.horizonColor ?? "#e8c49a",
      "horizon-fog-blend": 0.55,
      "fog-color": "#c9dce8",
      "fog-ground-blend": 0.45,
    });
  }
}

/** Safely install a fallback offline style if an online style fails to load in a restricted network. */
export function installOfflineFallbackOnStyleError(
  map: maplibregl.Map,
  theme: "dark" | "light",
  onFallbackApplied?: () => void,
): () => void {
  if (isOfflineDemoMode()) return () => {};
  let applied = false;
  const onError = (event: maplibregl.ErrorEvent) => {
    const sourceId = "sourceId" in event ? (event as { sourceId?: string }).sourceId : undefined;
    if (applied || sourceId || map.isStyleLoaded()) return;
    applied = true;
    map.setStyle(createOfflineBasemapStyle({ theme }));
    if (onFallbackApplied) map.once("style.load", onFallbackApplied);
  };
  map.on("error", onError);
  return () => {
    map.off("error", onError);
  };
}
