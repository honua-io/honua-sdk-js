import type { BBox, Feature, Geometry } from "geojson";

export type DoorId = "ogc" | "geoservices";
export type Tone = "pending" | "ok" | "warn" | "error";

/** Natural Hawaiian elevation order: Mauka (mountain) down to Makai (ocean) and Civic. */
export type LandformFamily =
  | "Summits & Craters"
  | "Valleys & Uplands"
  | "Waters & Streams"
  | "Coasts & Bays"
  | "Islands & Channels"
  | "Civic & Settlements";

export interface ChapterSpec {
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly prose: string;
  readonly bbox: BBox;
}

export interface PlaceProperties extends Record<string, unknown> {
  id?: string | number;
  name: string;
  search_key: string;
  feature_class: string;
  landform_family: LandformFamily;
  county_name: string;
  lat: number | null;
  lng: number | null;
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
export const LAYER_ID = "6";
export const SERVICE_NAME = "maui-place-names";
export const PAGE_SIZE = 1000;
export const MAX_CHAPTER_FEATURES = 2600;
export const FAMILY_FILTER_OWNER = "gazetteer-family";
export const SEARCH_FILTER_OWNER = "gazetteer-search";
export const METERS_PER_MILE = 1609.344;
export const FEET_PER_METER = 3.280839895;

export const MAUKA_TO_MAKAI_ORDER: readonly LandformFamily[] = [
  "Summits & Craters",
  "Valleys & Uplands",
  "Waters & Streams",
  "Coasts & Bays",
  "Islands & Channels",
  "Civic & Settlements",
];

const FAMILY_COLORS_LIGHT: Record<LandformFamily, string> = {
  "Summits & Craters": "#a83c24",
  "Valleys & Uplands": "#346b42",
  "Waters & Streams": "#0e7490",
  "Coasts & Bays": "#1d5fa7",
  "Islands & Channels": "#5b429c",
  "Civic & Settlements": "#b86b15",
};

const FAMILY_COLORS_DARK: Record<LandformFamily, string> = {
  "Summits & Craters": "#f87171",
  "Valleys & Uplands": "#4ade80",
  "Waters & Streams": "#22d3ee",
  "Coasts & Bays": "#60a5fa",
  "Islands & Channels": "#c084fc",
  "Civic & Settlements": "#fbbf24",
};

export const CHAPTERS: readonly ChapterSpec[] = [
  {
    id: "haleakala",
    label: "Haleakalā & Upcountry",
    shortLabel: "Haleakalā",
    prose: "Shield volcano rising 3,055 m from coastal lava fields and dryland gulches to alpine cinder cones.",
    bbox: [-156.47, 20.61, -156.13, 20.96],
  },
  {
    id: "west-maui",
    label: "Mauna Kahalawai · West Maui",
    shortLabel: "West Maui",
    prose: "Deep radial amphitheater valleys, knife-edge ridges, and sheltered bays carved around Puʻu Kukui.",
    bbox: [-156.71, 20.77, -156.47, 21.04],
  },
  {
    id: "hana",
    label: "Hāna & Windward Coast",
    shortLabel: "Hāna Coast",
    prose: "Tradewind rainforest slopes lined with perennial streams, plunge pools, sea arches, and basalt headlands.",
    bbox: [-156.25, 20.62, -155.97, 20.92],
  },
  {
    id: "molokai",
    label: "Molokaʻi & Kalawao",
    shortLabel: "Molokaʻi",
    prose: "Towering north-shore sea cliffs, the Kalaupapa peninsula, and south-coast fringing reef flats.",
    bbox: [-157.32, 21.04, -156.7, 21.23],
  },
  {
    id: "lanai",
    label: "Lānaʻi & Kahoʻolawe",
    shortLabel: "Lānaʻi & Kahoʻolawe",
    prose: "Leeward upland basins, coastal pali cliffs, offshore stacks, and inter-island ocean channels.",
    bbox: [-157.08, 20.5, -156.52, 20.94],
  },
  {
    id: "all",
    label: "All Maui Nui",
    shortLabel: "All Maui Nui",
    prose:
      "Every official Maui County place name across four islands, ordered mauka to makai across 32 landform classes.",
    bbox: [-157.32, 20.5, -155.97, 21.23],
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

export function familyColorsFor(theme: string | null): Record<LandformFamily, string> {
  return theme === "dark" ? FAMILY_COLORS_DARK : FAMILY_COLORS_LIGHT;
}

export function gazetteerVizFor(theme: string | null) {
  return {
    kind: "categorical" as const,
    field: "landform_family",
    categories: familyColorsFor(theme),
    opacity: theme === "dark" ? 0.92 : 0.94,
  };
}
