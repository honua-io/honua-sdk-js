import type * as maplibregl from "maplibre-gl";

export type OfflineBasemapTheme = "light" | "dark" | "topo";

export interface OfflineBasemapOptions {
  readonly theme?: OfflineBasemapTheme;
  readonly backgroundColor?: string;
}

interface BasemapPalette {
  readonly water: string;
  readonly shelf: string;
  readonly majorGrid: string;
  readonly minorGrid: string;
  readonly landFill: string;
  readonly parkFill: string;
  readonly landOutline: string;
  readonly arterial: string;
  readonly urbanFill: string;
}

const PALETTES: Record<OfflineBasemapTheme, BasemapPalette> = {
  light: {
    water: "#d8e7f2",
    shelf: "#c8dceb",
    majorGrid: "#b6cde0",
    minorGrid: "#cde0ee",
    landFill: "#f4f2ec",
    urbanFill: "#ebe7dd",
    parkFill: "#dcead8",
    landOutline: "#7d9fb8",
    arterial: "#cbd5e1",
  },
  dark: {
    water: "#091826",
    shelf: "#0e2235",
    majorGrid: "#17324a",
    minorGrid: "#11273b",
    landFill: "#162636",
    urbanFill: "#1c3044",
    parkFill: "#15322d",
    landOutline: "#3b6e8c",
    arterial: "#2d4c66",
  },
  topo: {
    water: "#cfe2e8",
    shelf: "#bfd6de",
    majorGrid: "#a9c2cb",
    minorGrid: "#c2d6dc",
    landFill: "#efeadd",
    urbanFill: "#e4ded0",
    parkFill: "#d2e3c8",
    landOutline: "#6c8c96",
    arterial: "#b8afa0",
  },
};

type LngLat = [number, number];

/** Simplified Hawaiian archipelago + San Francisco Bay + Pacific coastal landmass rings. */
const LAND_RINGS: readonly (readonly LngLat[])[] = [
  [
    [-158.28, 21.58],
    [-158.12, 21.65],
    [-157.95, 21.71],
    [-157.84, 21.56],
    [-157.74, 21.45],
    [-157.65, 21.31],
    [-157.71, 21.26],
    [-157.82, 21.26],
    [-157.93, 21.31],
    [-158.02, 21.32],
    [-158.12, 21.31],
    [-158.19, 21.42],
    [-158.28, 21.58],
  ],
  [
    [-156.69, 20.99],
    [-156.45, 20.95],
    [-156.18, 20.89],
    [-155.98, 20.76],
    [-156.08, 20.62],
    [-156.39, 20.57],
    [-156.49, 20.72],
    [-156.67, 20.84],
    [-156.69, 20.99],
  ],
  [
    [-159.78, 22.14],
    [-159.45, 22.23],
    [-159.29, 22.09],
    [-159.35, 21.88],
    [-159.62, 21.92],
    [-159.78, 22.14],
  ],
  [
    [-156.05, 19.95],
    [-155.82, 20.26],
    [-155.34, 20.06],
    [-154.82, 19.52],
    [-155.32, 19.16],
    [-155.68, 18.92],
    [-155.94, 19.35],
    [-156.05, 19.95],
  ],
  [
    [-123.02, 38.2],
    [-122.52, 38.2],
    [-122.46, 37.84],
    [-122.52, 37.78],
    [-122.49, 37.5],
    [-122.26, 37.18],
    [-121.82, 37.0],
    [-121.5, 37.0],
    [-121.5, 38.2],
    [-122.18, 38.2],
    [-122.34, 37.98],
    [-122.27, 37.79],
    [-122.05, 37.54],
    [-122.08, 37.45],
    [-122.38, 37.72],
    [-122.48, 37.82],
    [-122.65, 37.92],
    [-123.02, 38.2],
  ],
];

const PARK_RINGS: readonly (readonly LngLat[])[] = [
  [
    [-157.84, 21.38],
    [-157.76, 21.36],
    [-157.72, 21.31],
    [-157.79, 21.29],
    [-157.84, 21.38],
  ],
  [
    [-158.14, 21.52],
    [-158.04, 21.54],
    [-158.02, 21.45],
    [-158.11, 21.44],
    [-158.14, 21.52],
  ],
  [
    [-122.51, 37.77],
    [-122.45, 37.77],
    [-122.45, 37.76],
    [-122.51, 37.76],
    [-122.51, 37.77],
  ],
];

const CORRIDOR_LINES: readonly (readonly LngLat[])[] = [
  [
    [-158.12, 21.33],
    [-157.99, 21.36],
    [-157.89, 21.33],
    [-157.85, 21.31],
    [-157.78, 21.28],
    [-157.71, 21.28],
  ],
  [
    [-158.03, 21.58],
    [-158.01, 21.47],
    [-157.97, 21.38],
    [-157.86, 21.32],
    [-157.78, 21.39],
  ],
  [
    [-122.48, 37.81],
    [-122.42, 37.78],
    [-122.39, 37.73],
    [-122.38, 37.62],
    [-122.24, 37.48],
    [-121.92, 37.33],
  ],
  [
    [-122.38, 37.79],
    [-122.3, 37.82],
    [-122.27, 37.8],
    [-122.18, 37.72],
    [-122.02, 37.55],
  ],
];

function lineFeature(coordinates: readonly LngLat[]) {
  return {
    type: "Feature" as const,
    properties: {},
    geometry: { type: "LineString" as const, coordinates: coordinates.map(([lng, lat]) => [lng, lat]) },
  };
}

function polygonFeature(ring: readonly LngLat[]) {
  return {
    type: "Feature" as const,
    properties: {},
    geometry: { type: "Polygon" as const, coordinates: [ring.map(([lng, lat]) => [lng, lat])] },
  };
}

function buildWorldGraticule() {
  const features = [];
  for (let lon = -180; lon <= 180; lon += 10) {
    features.push(
      lineFeature([
        [lon, -80],
        [lon, 80],
      ]),
    );
  }
  for (let lat = -70; lat <= 70; lat += 10) {
    features.push(
      lineFeature([
        [-180, lat],
        [180, lat],
      ]),
    );
  }
  return features;
}

function buildRegionalGraticule() {
  const features = [];
  for (let lon = -161; lon <= -154; lon += 0.25) {
    features.push(
      lineFeature([
        [lon, 18.5],
        [lon, 22.5],
      ]),
    );
  }
  for (let lat = 18.5; lat <= 22.5; lat += 0.25) {
    features.push(
      lineFeature([
        [-161, lat],
        [-154, lat],
      ]),
    );
  }
  for (let lon = -123.5; lon <= -121.0; lon += 0.25) {
    features.push(
      lineFeature([
        [lon, 36.8],
        [lon, 38.4],
      ]),
    );
  }
  for (let lat = 36.8; lat <= 38.4; lat += 0.25) {
    features.push(
      lineFeature([
        [-123.5, lat],
        [-121.0, lat],
      ]),
    );
  }
  return features;
}

function resolvePalette(options?: OfflineBasemapOptions): BasemapPalette {
  const base = PALETTES[options?.theme ?? "light"];
  return options?.backgroundColor ? { ...base, water: options.backgroundColor } : base;
}

function buildBasemapSources(): maplibregl.StyleSpecification["sources"] {
  return {
    "honua-offline-world-grid": {
      type: "geojson",
      data: { type: "FeatureCollection", features: buildWorldGraticule() },
    },
    "honua-offline-local-grid": {
      type: "geojson",
      data: { type: "FeatureCollection", features: buildRegionalGraticule() },
    },
    "honua-offline-land": {
      type: "geojson",
      data: { type: "FeatureCollection", features: LAND_RINGS.map(polygonFeature) },
    },
    "honua-offline-parks": {
      type: "geojson",
      data: { type: "FeatureCollection", features: PARK_RINGS.map(polygonFeature) },
    },
    "honua-offline-corridors": {
      type: "geojson",
      data: { type: "FeatureCollection", features: CORRIDOR_LINES.map(lineFeature) },
    },
  };
}

function buildBasemapLayers(palette: BasemapPalette): maplibregl.LayerSpecification[] {
  return [
    { id: "background", type: "background", paint: { "background-color": palette.water } },
    {
      id: "honua-offline-world-grid-line",
      type: "line",
      source: "honua-offline-world-grid",
      paint: { "line-color": palette.majorGrid, "line-width": 0.75, "line-opacity": 0.45 },
    },
    {
      id: "honua-offline-local-grid-line",
      type: "line",
      source: "honua-offline-local-grid",
      minzoom: 7,
      paint: { "line-color": palette.minorGrid, "line-width": 0.75, "line-opacity": 0.55 },
    },
    {
      id: "honua-offline-shelf-halo",
      type: "line",
      source: "honua-offline-land",
      paint: { "line-color": palette.shelf, "line-width": 10, "line-blur": 6, "line-opacity": 0.75 },
    },
    {
      id: "honua-offline-land-fill",
      type: "fill",
      source: "honua-offline-land",
      paint: { "fill-color": palette.landFill, "fill-opacity": 0.96 },
    },
    {
      id: "honua-offline-park-fill",
      type: "fill",
      source: "honua-offline-parks",
      minzoom: 8,
      paint: { "fill-color": palette.parkFill, "fill-opacity": 0.75 },
    },
    {
      id: "honua-offline-corridors-line",
      type: "line",
      source: "honua-offline-corridors",
      minzoom: 8.5,
      paint: {
        "line-color": palette.arterial,
        "line-width": ["interpolate", ["linear"], ["zoom"], 8.5, 1, 13, 2.5],
        "line-opacity": 0.85,
      },
    },
    {
      id: "honua-offline-land-outline",
      type: "line",
      source: "honua-offline-land",
      paint: { "line-color": palette.landOutline, "line-width": 1.4, "line-opacity": 0.9 },
    },
  ];
}

/** Build a rich cartographic offline-safe MapLibre style with zero external tile dependencies. */
export function createOfflineBasemapStyle(options?: OfflineBasemapOptions): maplibregl.StyleSpecification {
  const palette = resolvePalette(options);
  return {
    version: 8,
    sources: buildBasemapSources(),
    layers: buildBasemapLayers(palette),
  };
}
