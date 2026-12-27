import type { BBox, Feature, Geometry } from "geojson";

export type DoorId = "ogc" | "geoservices";
export type Tone = "pending" | "ok" | "warn" | "error";
export type ViewMode = "3d" | "2d";
export type ColorMode = "height" | "typology";

export type HeightTier = "≤ 4 m · 1 fl" | "4–8 m · 2 fl" | "8–15 m · 3–5 fl" | "15–30 m · 6–10 fl" | "30 m+ · 11+ fl";

export type BuildingTypology =
  | "Residential"
  | "Hospitality"
  | "Commercial"
  | "Civic & Education"
  | "Industrial & Utility"
  | "Unclassified";

export interface DistrictPreset {
  readonly id: string;
  readonly label: string;
  readonly bbox: BBox;
  readonly center: [number, number];
  readonly zoom: number;
  readonly pitch: number;
  readonly bearing: number;
}

export interface BuildingProperties extends Record<string, unknown> {
  id?: string | number;
  name: string;
  building: string;
  subtype: string;
  class_label: string;
  typology: BuildingTypology;
  height: number;
  render_height: number;
  height_label: string;
  height_tier: HeightTier;
  num_floors: number | null;
  floors: string;
  height_source: string;
  source: string;
  footprint_sqft: number;
  footprint: string;
}

export interface DoorSpec {
  readonly id: DoorId;
  readonly label: string;
  readonly url: string;
  readonly inspectUrl: string;
}

export interface DoorLoadResult {
  readonly id: DoorId;
  readonly label: string;
  readonly features: Feature<Geometry | null, Record<string, unknown>>[];
  readonly totalCount: number | null;
  readonly durationMs: number;
  readonly requests: number;
  readonly capped: boolean;
  readonly protocol: string;
}

export const DEFAULT_SERVER = "https://demo.honua.io";
export const LAYER_ID = "13";
export const SERVICE_NAME = "maui-buildings";
export const PAGE_SIZE = 1000;
export const MAX_DISTRICT_FEATURES = 5500;
export const SQ_FT_PER_SQ_M = 10.7639104167;
export const FILTER_OWNER = "skyline-ordinal";

export const HEIGHT_TIERS_ORDERED: readonly HeightTier[] = [
  "≤ 4 m · 1 fl",
  "4–8 m · 2 fl",
  "8–15 m · 3–5 fl",
  "15–30 m · 6–10 fl",
  "30 m+ · 11+ fl",
];

export const TYPOLOGIES_ORDERED: readonly BuildingTypology[] = [
  "Residential",
  "Hospitality",
  "Commercial",
  "Civic & Education",
  "Industrial & Utility",
  "Unclassified",
];

const HEIGHT_COLORS_LIGHT: Record<HeightTier, string> = {
  "≤ 4 m · 1 fl": "#64748b",
  "4–8 m · 2 fl": "#0e7490",
  "8–15 m · 3–5 fl": "#2563eb",
  "15–30 m · 6–10 fl": "#d97706",
  "30 m+ · 11+ fl": "#dc2626",
};

const HEIGHT_COLORS_DARK: Record<HeightTier, string> = {
  "≤ 4 m · 1 fl": "#64748b",
  "4–8 m · 2 fl": "#22d3ee",
  "8–15 m · 3–5 fl": "#60a5fa",
  "15–30 m · 6–10 fl": "#fbbf24",
  "30 m+ · 11+ fl": "#fb7185",
};

const TYPOLOGY_COLORS_LIGHT: Record<BuildingTypology, string> = {
  Residential: "#0e7490",
  Hospitality: "#c2410c",
  Commercial: "#2563eb",
  "Civic & Education": "#7c3aed",
  "Industrial & Utility": "#475569",
  Unclassified: "#94a3b8",
};

const TYPOLOGY_COLORS_DARK: Record<BuildingTypology, string> = {
  Residential: "#22d3ee",
  Hospitality: "#fb923c",
  Commercial: "#60a5fa",
  "Civic & Education": "#c084fc",
  "Industrial & Utility": "#94a3b8",
  Unclassified: "#64748b",
};

export const DISTRICTS: readonly DistrictPreset[] = [
  {
    id: "kaanapali",
    label: "Kāʻanapali",
    bbox: [-156.704, 20.905, -156.67, 20.976],
    center: [-156.688, 20.94],
    zoom: 13.6,
    pitch: 52,
    bearing: -22,
  },
  {
    id: "lahaina",
    label: "Lahaina",
    bbox: [-156.692, 20.858, -156.662, 20.902],
    center: [-156.678, 20.88],
    zoom: 14.4,
    pitch: 52,
    bearing: -18,
  },
  {
    id: "wailea",
    label: "Wailea",
    bbox: [-156.456, 20.665, -156.428, 20.712],
    center: [-156.442, 20.688],
    zoom: 14.1,
    pitch: 50,
    bearing: -16,
  },
  {
    id: "kihei",
    label: "Kīhei",
    bbox: [-156.468, 20.718, -156.438, 20.768],
    center: [-156.452, 20.742],
    zoom: 14.0,
    pitch: 50,
    bearing: -20,
  },
  {
    id: "kahului",
    label: "Kahului",
    bbox: [-156.486, 20.874, -156.454, 20.898],
    center: [-156.471, 20.886],
    zoom: 14.2,
    pitch: 50,
    bearing: -14,
  },
  {
    id: "wailuku",
    label: "Wailuku",
    bbox: [-156.516, 20.878, -156.488, 20.9],
    center: [-156.502, 20.889],
    zoom: 14.5,
    pitch: 52,
    bearing: -18,
  },
  {
    id: "haleakala",
    label: "Haleakalā",
    bbox: [-156.272, 20.698, -156.24, 20.72],
    center: [-156.256, 20.7085],
    zoom: 15.1,
    pitch: 56,
    bearing: -32,
  },
  {
    id: "lanai",
    label: "Lānaʻi",
    bbox: [-156.945, 20.818, -156.91, 20.842],
    center: [-156.924, 20.829],
    zoom: 14.6,
    pitch: 50,
    bearing: -15,
  },
];

export function normalizeServerUrl(raw: string | null): string {
  if (!raw) return DEFAULT_SERVER;
  const trimmed = raw.trim().replace(/\/+$/, "");
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
    }
  } catch {
    // Ignore malformed ?server= override.
  }
  return DEFAULT_SERVER;
}

export const SERVER = normalizeServerUrl(new URLSearchParams(location.search).get("server"));

export const DOORS: readonly DoorSpec[] = [
  {
    id: "ogc",
    label: "OGC API Features",
    url: `${SERVER}/ogc/features/collections/${LAYER_ID}`,
    inspectUrl: `${SERVER}/ogc/features/collections/${LAYER_ID}/items?limit=10`,
  },
  {
    id: "geoservices",
    label: "GeoServices REST",
    url: `${SERVER}/rest/services/${SERVICE_NAME}/FeatureServer/${LAYER_ID}`,
    inspectUrl: `${SERVER}/rest/services/${SERVICE_NAME}/FeatureServer/${LAYER_ID}?f=json`,
  },
];

export function colorsFor(mode: ColorMode, theme: string | null): Record<string, string> {
  const isDark = theme === "dark";
  if (mode === "typology") return isDark ? TYPOLOGY_COLORS_DARK : TYPOLOGY_COLORS_LIGHT;
  return isDark ? HEIGHT_COLORS_DARK : HEIGHT_COLORS_LIGHT;
}

export function visualizationFor(viewMode: ViewMode, colorMode: ColorMode, theme: string | null) {
  const isDark = theme === "dark";
  const field = colorMode === "height" ? "height_tier" : "typology";
  const categories = colorsFor(colorMode, theme);
  if (viewMode === "3d") {
    return {
      kind: "extrusion" as const,
      heightField: "render_height",
      heightScale: 2.2,
      colorField: field,
      categories,
      opacity: isDark ? 0.54 : 0.86,
    };
  }
  return {
    kind: "categorical" as const,
    field,
    categories,
    opacity: isDark ? 0.48 : 0.78,
  };
}
