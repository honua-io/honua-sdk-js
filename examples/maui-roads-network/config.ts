import type { BBox, Feature, Geometry } from "geojson";

export type DoorId = "ogc" | "geoservices";
export type Jurisdiction = "County" | "State" | "Hawaiian Home Lands" | "National Park" | "Private / HOA" | "Unlisted";
export type Tone = "pending" | "ok" | "warn" | "error";

export interface CorridorPreset {
  readonly id: string;
  readonly label: string;
  readonly bbox: BBox;
}

export interface RoadProperties extends Record<string, unknown> {
  id?: string | number;
  fullname: string;
  streetname: string;
  jurisdiction: Jurisdiction;
  ownership_label: string;
  length_mi: number;
  length_label: string;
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
export const LAYER_ID = "3";
export const SERVICE_NAME = "maui-roads";
export const PAGE_SIZE = 1000;
export const MAX_CORRIDOR_FEATURES = 3000;
export const METERS_PER_MILE = 1609.344;

export const CORRIDORS: readonly CorridorPreset[] = [
  { id: "central", label: "Central Maui", bbox: [-156.54, 20.84, -156.42, 20.94] },
  { id: "kihei", label: "Kihei–Wailea", bbox: [-156.48, 20.62, -156.4, 20.8] },
  { id: "west", label: "West Maui", bbox: [-156.7, 20.8, -156.55, 21.03] },
  { id: "hana", label: "Hana Coast", bbox: [-156.2, 20.62, -155.97, 20.88] },
  { id: "molokai", label: "Molokai", bbox: [-157.32, 21.04, -156.7, 21.23] },
  { id: "lanai", label: "Lanai", bbox: [-157.08, 20.72, -156.8, 20.93] },
];

export const JURISDICTION_COLORS_LIGHT: Record<Jurisdiction, string> = {
  County: "#0b6e8c",
  State: "#b42318",
  "Hawaiian Home Lands": "#6d4aa3",
  "National Park": "#1f7a4c",
  "Private / HOA": "#c97a16",
  Unlisted: "#64748b",
};

export const JURISDICTION_COLORS_DARK: Record<Jurisdiction, string> = {
  County: "#38bdf8",
  State: "#f97066",
  "Hawaiian Home Lands": "#c084fc",
  "National Park": "#34d399",
  "Private / HOA": "#f5b942",
  Unlisted: "#94a3b8",
};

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

export function jurisdictionColorsFor(theme: string | null): Record<Jurisdiction, string> {
  return theme === "dark" ? JURISDICTION_COLORS_DARK : JURISDICTION_COLORS_LIGHT;
}
