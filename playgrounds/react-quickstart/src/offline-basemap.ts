import type * as maplibregl from "maplibre-gl";

export type OfflineBasemapTheme = "light" | "dark";

export interface OfflineBasemapOptions {
  readonly theme?: OfflineBasemapTheme;
  readonly backgroundColor?: string;
}

interface ThemePalette {
  readonly background: string;
  readonly majorGrid: string;
  readonly minorGrid: string;
  readonly landFill: string;
  readonly landOutline: string;
}

const LIGHT_PALETTE: ThemePalette = {
  background: "#eef3f1",
  majorGrid: "#b8cbc6",
  minorGrid: "#d5e2df",
  landFill: "#f7f8f5",
  landOutline: "#93aca6",
};

const DARK_PALETTE: ThemePalette = {
  background: "#0f1722",
  majorGrid: "#2b4258",
  minorGrid: "#1c2d3e",
  landFill: "#1a2836",
  landOutline: "#3b5872",
};

const LAND_RINGS: readonly (readonly (readonly [number, number])[])[] = [
  [[-158.28, 21.58], [-157.95, 21.71], [-157.71, 21.42], [-157.65, 21.31], [-157.86, 21.29], [-158.13, 21.34], [-158.28, 21.58]],
  [[-156.69, 20.99], [-156.25, 20.91], [-155.98, 20.76], [-156.15, 20.6], [-156.53, 20.79], [-156.69, 20.99]],
];

function buildGraticuleFeatures(step: number, bounds: readonly [number, number, number, number]) {
  const [minLon, minLat, maxLon, maxLat] = bounds;
  const features: Array<{
    readonly type: "Feature";
    readonly properties: Record<string, never>;
    readonly geometry: { readonly type: "LineString"; readonly coordinates: [number, number][] };
  }> = [];
  for (let lon = minLon; lon <= maxLon; lon = Math.round((lon + step) * 1e3) / 1e3) {
    features.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[lon, minLat], [lon, maxLat]] } });
  }
  for (let lat = minLat; lat <= maxLat; lat = Math.round((lat + step) * 1e3) / 1e3) {
    features.push({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [[minLon, lat], [maxLon, lat]] } });
  }
  return { type: "FeatureCollection" as const, features };
}

function buildContextLandGeoJson() {
  return {
    type: "FeatureCollection" as const,
    features: LAND_RINGS.map((ring) => ({
      type: "Feature" as const,
      properties: {},
      geometry: { type: "Polygon" as const, coordinates: [ring.map(([lon, lat]) => [lon, lat])] },
    })),
  };
}

function resolvePalette(options: OfflineBasemapOptions): ThemePalette {
  const base = options.theme === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
  if (!options.backgroundColor) return base;
  return { ...base, background: options.backgroundColor };
}

/** Build a zero-network MapLibre style with graticule and regional land context. */
export function createOfflineBasemapStyle(options: OfflineBasemapOptions = {}): maplibregl.StyleSpecification {
  const palette = resolvePalette(options);
  return {
    version: 8,
    sources: {
      "honua-offline-world-grid": { type: "geojson", data: buildGraticuleFeatures(10, [-180, -80, 180, 80]) },
      "honua-offline-local-grid": { type: "geojson", data: buildGraticuleFeatures(0.1, [-160.5, 18.5, -154.5, 22.5]) },
      "honua-offline-land": { type: "geojson", data: buildContextLandGeoJson() },
    },
    layers: [
      { id: "background", type: "background", paint: { "background-color": palette.background } },
      {
        id: "honua-offline-world-grid-line",
        type: "line",
        source: "honua-offline-world-grid",
        paint: { "line-color": palette.majorGrid, "line-width": 1, "line-opacity": 0.55 },
      },
      {
        id: "honua-offline-local-grid-line",
        type: "line",
        source: "honua-offline-local-grid",
        minzoom: 7,
        paint: { "line-color": palette.minorGrid, "line-width": 1, "line-opacity": 0.65 },
      },
      {
        id: "honua-offline-land-fill",
        type: "fill",
        source: "honua-offline-land",
        paint: { "fill-color": palette.landFill, "fill-opacity": 0.85 },
      },
      {
        id: "honua-offline-land-outline",
        type: "line",
        source: "honua-offline-land",
        paint: { "line-color": palette.landOutline, "line-width": 1.25, "line-opacity": 0.8 },
      },
    ],
  };
}

/** Update offline fallback basemap layer paint tokens when the page theme changes. */
export function applyOfflineBasemapTheme(map: maplibregl.Map, theme: OfflineBasemapTheme): void {
  const palette = resolvePalette({ theme });
  if (map.getLayer("background")) {
    map.setPaintProperty("background", "background-color", palette.background);
  }
  if (map.getLayer("honua-offline-world-grid-line")) {
    map.setPaintProperty("honua-offline-world-grid-line", "line-color", palette.majorGrid);
  }
  if (map.getLayer("honua-offline-local-grid-line")) {
    map.setPaintProperty("honua-offline-local-grid-line", "line-color", palette.minorGrid);
  }
  if (map.getLayer("honua-offline-land-fill")) {
    map.setPaintProperty("honua-offline-land-fill", "fill-color", palette.landFill);
  }
  if (map.getLayer("honua-offline-land-outline")) {
    map.setPaintProperty("honua-offline-land-outline", "line-color", palette.landOutline);
  }
}
