import type { VisualizationPreset } from "@honua/sdk";
import { computeGeometryCentroid, geodesicAreaSqMeters, haversineDistanceMeters } from "@honua/sdk/geometry";
import type { BBox, Feature, Geometry, Position } from "geojson";

export type DoorId = "ogc" | "geoservices";
export type Tone = "pending" | "ok" | "warn" | "error";
export type ThemeMode = "light" | "dark";

export type ScaleTier =
  | "Pocket Cove (<0.5\u00a0ac)"
  | "Beachfront (0.5–2\u00a0ac)"
  | "Coastal Reach (2–10\u00a0ac)"
  | "Basin (10–50\u00a0ac)"
  | "Major Embayment (50+\u00a0ac)";

export interface SectorSpec {
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly note: string;
  readonly bbox: BBox;
  readonly center: [number, number];
  readonly zoom: number;
}

export interface CoastalProperties extends Record<string, unknown> {
  id?: string | number;
  scenario_ft_32: number;
  zone_title: string;
  scale_tier: ScaleTier;
  area_sqm: number;
  area_acres: number;
  footprint: string;
  perimeter_ft: number;
  perimeter: string;
  datum: string;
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
}

export const DEFAULT_SERVER = "https://demo.honua.io";
export const LAYER_ID = "5";
export const SERVICE_NAME = "maui-sea-level-rise";
export const SLR_DATUM_FEET = 3.2;
export const FEET_PER_METER = 3.280839895;
export const SQM_PER_ACRE = 4046.8564224;
export const TIER_FILTER_OWNER = "coastal-scale-tier";

export const SCALE_TIERS_ORDERED: readonly ScaleTier[] = [
  "Pocket Cove (<0.5\u00a0ac)",
  "Beachfront (0.5–2\u00a0ac)",
  "Coastal Reach (2–10\u00a0ac)",
  "Basin (10–50\u00a0ac)",
  "Major Embayment (50+\u00a0ac)",
];

const TIER_COLORS_LIGHT: Record<ScaleTier, string> = {
  "Pocket Cove (<0.5\u00a0ac)": "#0891b2",
  "Beachfront (0.5–2\u00a0ac)": "#0d9488",
  "Coastal Reach (2–10\u00a0ac)": "#d97706",
  "Basin (10–50\u00a0ac)": "#dc4a2d",
  "Major Embayment (50+\u00a0ac)": "#9f1239",
};

const TIER_COLORS_DARK: Record<ScaleTier, string> = {
  "Pocket Cove (<0.5\u00a0ac)": "#22d3ee",
  "Beachfront (0.5–2\u00a0ac)": "#2dd4bf",
  "Coastal Reach (2–10\u00a0ac)": "#fbbf24",
  "Basin (10–50\u00a0ac)": "#fb7185",
  "Major Embayment (50+\u00a0ac)": "#f43f5e",
};

export const SECTORS: readonly SectorSpec[] = [
  {
    id: "kihei",
    label: "Kīhei–Mākena Coast",
    shortLabel: "Kīhei–Mākena",
    note: "Low-lying coral sandplain, Keālia wetlands, and South Kīhei Road facing 3.2 ft (0.98 m) chronic tidal rise.",
    bbox: [-156.482, 20.662, -156.418, 20.768],
    center: [-156.45, 20.715],
    zoom: 12.9,
  },
  {
    id: "west-maui",
    label: "West Maui · Lahaina to Kāʻanapali",
    shortLabel: "West Maui",
    note: "Narrow leeward beaches, Front Street seawalls, and resort shorelines along Honoapiʻilani Highway.",
    bbox: [-156.71, 20.77, -156.57, 21.03],
    center: [-156.678, 20.905],
    zoom: 12.0,
  },
  {
    id: "kahului",
    label: "Kahului Bay & Central Isthmus",
    shortLabel: "Kahului Bay",
    note: "Commercial harbor, Kanahā Pond sanctuary, and windward-to-leeward isthmus margins at Māʻalaea.",
    bbox: [-156.55, 20.78, -156.34, 20.93],
    center: [-156.462, 20.885],
    zoom: 12.1,
  },
  {
    id: "hana",
    label: "Hāna & Windward North Shore",
    shortLabel: "Hāna & North",
    note: "Pāʻia sandy coast, Hāna Bay pocket coves, and rugged windward stream mouths open to tradewind swell.",
    bbox: [-156.36, 20.62, -155.97, 20.95],
    center: [-156.135, 20.815],
    zoom: 11.2,
  },
  {
    id: "molokai",
    label: "Molokaʻi South Fringing Reef",
    shortLabel: "Molokaʻi",
    note: "Ancient Hawaiian fishponds, Kaunakakai coastal flats, and extensive south-shore reef shelves.",
    bbox: [-157.34, 21.03, -156.71, 21.24],
    center: [-157.02, 21.115],
    zoom: 11.1,
  },
  {
    id: "lanai",
    label: "Lānaʻi Shoreline",
    shortLabel: "Lānaʻi",
    note: "Shipwreck Beach windward flats, Mānele Bay harbor, and sheltered leeward coves.",
    bbox: [-157.08, 20.72, -156.78, 20.95],
    center: [-156.92, 20.835],
    zoom: 11.6,
  },
];

export function normalizeServerUrl(raw: string | null): string {
  if (!raw) return DEFAULT_SERVER;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return DEFAULT_SERVER;
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return DEFAULT_SERVER;
  }
}

export function buildDoors(server: string): readonly DoorSpec[] {
  return [
    {
      id: "ogc",
      label: "OGC API Features",
      url: `${server}/ogc/features/collections/${LAYER_ID}`,
      inspectUrl: `${server}/ogc/features/collections/${LAYER_ID}/items?limit=10`,
    },
    {
      id: "geoservices",
      label: "GeoServices REST",
      url: `${server}/rest/services/${SERVICE_NAME}/FeatureServer/${LAYER_ID}`,
      inspectUrl: `${server}/rest/services/${SERVICE_NAME}/FeatureServer/${LAYER_ID}?f=json`,
    },
  ];
}

export function tierColorsFor(theme: ThemeMode): Record<ScaleTier, string> {
  return theme === "dark" ? TIER_COLORS_DARK : TIER_COLORS_LIGHT;
}

export function coastalVizFor(theme: ThemeMode): VisualizationPreset {
  return {
    kind: "categorical",
    field: "scale_tier",
    categories: tierColorsFor(theme),
    opacity: theme === "dark" ? 0.84 : 0.78,
  };
}

function classifyScaleTier(acres: number): ScaleTier {
  if (acres >= 50) return "Major Embayment (50+\u00a0ac)";
  if (acres >= 10) return "Basin (10–50\u00a0ac)";
  if (acres >= 2) return "Coastal Reach (2–10\u00a0ac)";
  if (acres >= 0.5) return "Beachfront (0.5–2\u00a0ac)";
  return "Pocket Cove (<0.5\u00a0ac)";
}

function ringPerimeterMeters(ring: readonly Position[]): number {
  let total = 0;
  for (let i = 1; i < ring.length; i += 1) {
    const a = ring[i - 1];
    const b = ring[i];
    total += haversineDistanceMeters([a[0], a[1]], [b[0], b[1]]);
  }
  return total;
}

function geometryPerimeterMeters(geometry: Geometry | null): number {
  if (!geometry) return 0;
  if (geometry.type === "Polygon") {
    return geometry.coordinates.reduce((sum, ring) => sum + ringPerimeterMeters(ring), 0);
  }
  if (geometry.type === "MultiPolygon") {
    return geometry.coordinates.reduce(
      (sum, poly) => sum + poly.reduce((inner, ring) => inner + ringPerimeterMeters(ring), 0),
      0,
    );
  }
  return 0;
}

export function formatAcres(acres: number): string {
  if (acres >= 100) return `${Math.round(acres).toLocaleString()} ac`;
  if (acres >= 10) return `${acres.toFixed(1)} ac`;
  if (acres >= 0.1) return `${acres.toFixed(2)} ac`;
  return `${Math.round(acres * 43560).toLocaleString()} sq ft`;
}

function buildEnrichedFeature(
  feat: Feature<Geometry, Record<string, unknown>>,
  fallbackId: number,
): Feature<Geometry, CoastalProperties> {
  const rawId = feat.properties?.id ?? feat.id ?? fallbackId;
  const areaSqm = geodesicAreaSqMeters(feat.geometry);
  const areaAcres = areaSqm / SQM_PER_ACRE;
  const perimFt = Math.round(geometryPerimeterMeters(feat.geometry) * FEET_PER_METER);
  const centroid = computeGeometryCentroid(feat.geometry);
  return {
    type: "Feature",
    id: rawId as string | number,
    geometry: feat.geometry,
    properties: {
      id: rawId as string | number,
      scenario_ft_32: Number(feat.properties?.scenario_ft_32 ?? 32),
      zone_title: `Exposure Zone #${rawId}`,
      scale_tier: classifyScaleTier(areaAcres),
      area_sqm: Math.round(areaSqm),
      area_acres: Number(areaAcres.toFixed(3)),
      footprint: formatAcres(areaAcres),
      perimeter_ft: perimFt,
      perimeter: `${perimFt.toLocaleString()} ft`,
      datum: "3.2 ft (0.98 m) SLR",
      lat: centroid ? Number(centroid[1].toFixed(5)) : null,
      lng: centroid ? Number(centroid[0].toFixed(5)) : null,
    },
  };
}

export function enrichCoastalFeatures(rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[]): {
  readonly features: Feature<Geometry | null, CoastalProperties>[];
  readonly nullGeomCount: number;
} {
  const features: Feature<Geometry | null, CoastalProperties>[] = [];
  let nullGeomCount = 0;

  for (const feat of rawFeatures) {
    if (!feat.geometry) {
      nullGeomCount += 1;
      continue;
    }
    features.push(buildEnrichedFeature(feat as Feature<Geometry, Record<string, unknown>>, features.length + 1));
  }

  return { features, nullGeomCount };
}
