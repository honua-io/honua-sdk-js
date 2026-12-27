import type { HonuaSource } from "@honua/sdk";
import { geodesicAreaSqMeters } from "@honua/sdk/geometry";
import type { BBox, Feature, Geometry } from "geojson";

export type DoorId = "ogc" | "geoservices";
export type LandUseClass =
  | "Residential"
  | "Apartment & Hotel"
  | "Agriculture & Rural"
  | "Business & Industrial"
  | "Park & Open Space"
  | "Public & Historic"
  | "Interim & Road";
export type Tone = "pending" | "ok" | "warn" | "error";

export interface RegionPreset {
  readonly id: string;
  readonly label: string;
  readonly bbox: BBox;
}

export interface ZoningProperties extends Record<string, unknown> {
  id?: string | number;
  zone_code: string;
  zone_dist: string;
  land_use: LandUseClass;
  cp_area: string;
  island: string;
  area_acres: number;
  area_sq_mi: number;
  area_acres_label: string;
  area_sq_mi_label: string;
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

export interface EnrichedZoningData {
  readonly features: Feature<Geometry | null, ZoningProperties>[];
  readonly nullGeomCount: number;
  readonly districtCount: number;
}

export interface ReadRegionPagesOptions {
  readonly door: DoorSpec;
  readonly bbox: BBox;
  readonly signal: AbortSignal;
  readonly onProgress: (loaded: number, page: number) => void;
}

type QueryPage = Awaited<ReturnType<HonuaSource<Record<string, unknown>>["query"]>>;

export const DEFAULT_SERVER = "https://demo.honua.io";
export const LAYER_ID = "2";
export const SERVICE_NAME = "maui-zoning";
const PAGE_SIZE = 400;
const MAX_REGION_FEATURES = 3600;
const SQ_M_PER_ACRE = 4046.8564224;
const SQ_M_PER_SQ_MI = 2_589_988.110336;

export const REGIONS: readonly RegionPreset[] = [
  { id: "central", label: "Central Maui", bbox: [-156.54, 20.84, -156.42, 20.94] },
  { id: "kihei", label: "Kihei–Makena", bbox: [-156.48, 20.62, -156.4, 20.8] },
  { id: "west", label: "West Maui", bbox: [-156.7, 20.8, -156.55, 21.03] },
  { id: "hana", label: "Hana", bbox: [-156.15, 20.62, -155.97, 20.85] },
  { id: "molokai", label: "Molokai", bbox: [-157.32, 21.04, -156.7, 21.23] },
  { id: "lanai", label: "Lanai", bbox: [-157.08, 20.72, -156.8, 20.93] },
];

const LAND_USE_COLORS_LIGHT: Record<LandUseClass, string> = {
  Residential: "#c26d15",
  "Apartment & Hotel": "#a63a1e",
  "Agriculture & Rural": "#2f6f4e",
  "Business & Industrial": "#0b6e8c",
  "Park & Open Space": "#28927b",
  "Public & Historic": "#6d4aa3",
  "Interim & Road": "#64748b",
};

const LAND_USE_COLORS_DARK: Record<LandUseClass, string> = {
  Residential: "#f5b942",
  "Apartment & Hotel": "#f97066",
  "Agriculture & Rural": "#7cc96b",
  "Business & Industrial": "#38bdf8",
  "Park & Open Space": "#34d399",
  "Public & Historic": "#c084fc",
  "Interim & Road": "#94a3b8",
};

export function landUseColorsFor(theme: string | null): Record<LandUseClass, string> {
  return theme === "dark" ? LAND_USE_COLORS_DARK : LAND_USE_COLORS_LIGHT;
}

export function zoningVizFor(theme: string | null) {
  const isDark = theme === "dark";
  return {
    kind: "categorical" as const,
    field: "land_use",
    categories: landUseColorsFor(theme),
    // Translucent dark-mode fills keep basemap labels and ocean contrast legible.
    opacity: isDark ? 0.46 : 0.76,
  };
}

/** Expand bounds on the right/top so the subject frames cleanly in the open canvas clear of the right sheet. */
export function frameBBoxClearOfSheet(bbox: BBox): BBox {
  const [minX, minY, maxX, maxY] = bbox;
  const w = Math.max(0.005, maxX - minX);
  const h = Math.max(0.005, maxY - minY);
  if (window.innerWidth <= 900) {
    return [minX - w * 0.08, minY - h * 0.08, maxX + w * 0.08, maxY + h * 0.08];
  }
  const sheetWidth = 340;
  const rightFrac = Math.min(0.42, sheetWidth / Math.max(960, window.innerWidth));
  const extraEast = (w * (rightFrac + 0.06)) / Math.max(0.35, 1 - rightFrac);
  const padX = w * 0.08;
  const padTop = h * 0.16;
  const padBottom = h * 0.08;
  return [minX - padX, minY - padBottom, maxX + extraEast, maxY + padTop];
}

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

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException ? err.name === "AbortError" : err instanceof Error && err.name === "AbortError";
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function classifyLandUse(rawDist: string): LandUseClass {
  const upper = rawDist.trim().toUpperCase();
  if (!upper || upper === "NOT ZONED") return "Interim & Road";
  if (/^INT\b|^PR\b|\bROAD\b/.test(upper)) return "Interim & Road";
  if (/^AG\b|^R RURAL\b|^RU[- ]|^UR\b/.test(upper)) return "Agriculture & Rural";
  if (/^R-\d|^D-\d|\bRESIDENTIAL\b|^SBR\b/.test(upper) && !upper.startsWith("BUSINESS")) {
    return "Residential";
  }
  if (/^A-\d|^H(-|\b)|\bMULTI FAMILY\b/.test(upper) && !upper.startsWith("BUSINESS")) {
    return "Apartment & Hotel";
  }
  if (/^B[- ]|^BR\b|^M-?\d|\bBUSINESS\b|\bCOMMERCIAL\b|^KRTP\b|^MRTP\b|^AP\b|^WCT\b/.test(upper)) {
    return "Business & Industrial";
  }
  if (/^PK|^GC\b|^OS\b|^OS-|^OZ\b|^DRAINAGE\b|^BRW\b/.test(upper)) {
    return "Park & Open Space";
  }
  if (/^P(-|\b)|\bPUBLIC\b|^HD-\d|^CID\b|^PD\b/.test(upper)) {
    return "Public & Historic";
  }
  return "Interim & Road";
}

function formatAcres(acres: number): string {
  if (acres <= 0) return "0 ac";
  if (acres < 1) return `${acres.toFixed(2)} ac`;
  if (acres < 100) return `${acres.toFixed(1)} ac`;
  return `${Math.round(acres).toLocaleString()} ac`;
}

function formatSqMi(sqMi: number): string {
  if (sqMi <= 0) return "0 sq mi";
  if (sqMi < 0.1) return `${sqMi.toFixed(3)} sq mi`;
  return `${sqMi.toFixed(2)} sq mi`;
}

function enrichFeature(feature: Feature<Geometry | null, Record<string, unknown>>): {
  feature: Feature<Geometry | null, ZoningProperties>;
  zoneDist: string;
} {
  const props = feature.properties ?? {};
  const zoneCode = String(props.zone_code ?? "—").trim() || "—";
  const zoneDist = String(props.zone_dist ?? "Unclassified").trim() || "Unclassified";
  const cpArea = String(props.cp_area ?? "Unassigned").trim() || "Unassigned";
  const island = String(props.island ?? "Maui").trim() || "Maui";
  const areaSqM = geodesicAreaSqMeters(feature.geometry);
  const areaAcres = Math.round((areaSqM / SQ_M_PER_ACRE) * 100) / 100;
  const areaSqMi = Math.round((areaSqM / SQ_M_PER_SQ_MI) * 10000) / 10000;
  return {
    zoneDist,
    feature: {
      ...feature,
      properties: {
        ...props,
        id: (props.id ?? feature.id) as string | number | undefined,
        zone_code: zoneCode,
        zone_dist: zoneDist,
        land_use: classifyLandUse(zoneDist),
        cp_area: cpArea,
        island,
        area_acres: areaAcres,
        area_sq_mi: areaSqMi,
        area_acres_label: formatAcres(areaAcres),
        area_sq_mi_label: formatSqMi(areaSqMi),
      },
    },
  };
}

export function enrichFeatures(
  rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[],
): EnrichedZoningData {
  let nullGeomCount = 0;
  const districts = new Set<string>();
  const features = rawFeatures.map((raw) => {
    if (!raw.geometry) nullGeomCount += 1;
    const { feature, zoneDist } = enrichFeature(raw);
    districts.add(zoneDist);
    return feature;
  });
  return { features, nullGeomCount, districtCount: districts.size };
}

async function fetchNextRegionPage(
  source: HonuaSource<Record<string, unknown>>,
  page: QueryPage,
  ctx: { readonly bbox: BBox; readonly signal: AbortSignal },
): Promise<QueryPage | null> {
  if (page.nextPage) return page.nextPage();
  if (page.nextOffset !== undefined) {
    return source.query({ bbox: ctx.bbox, limit: PAGE_SIZE, offset: page.nextOffset }, { signal: ctx.signal });
  }
  return null;
}

function finalizeRegionResult(door: DoorSpec, raw: Omit<DoorLoadResult, "id" | "label">): DoorLoadResult {
  const trimmed = raw.features.length > MAX_REGION_FEATURES ? raw.features.slice(0, MAX_REGION_FEATURES) : raw.features;
  const overLimit = raw.features.length > MAX_REGION_FEATURES;
  const hasMoreOnServer = raw.totalCount !== null && raw.totalCount > trimmed.length;
  return {
    ...raw,
    id: door.id,
    label: door.label,
    features: trimmed,
    capped: raw.capped || overLimit || hasMoreOnServer,
  };
}

export async function readRegionPages(
  source: HonuaSource<Record<string, unknown>>,
  options: ReadRegionPagesOptions,
): Promise<DoorLoadResult> {
  const { door, bbox, signal, onProgress } = options;
  const features: Feature<Geometry | null, Record<string, unknown>>[] = [];
  let durationMs = 0;
  let requests = 0;
  let protocol: string = source.protocol;
  let capped = false;
  const maxPages = Math.ceil(MAX_REGION_FEATURES / PAGE_SIZE);
  const countPromise = source.count({ bbox }, { signal }).catch(() => null);
  let page: QueryPage | null = await source.query({ bbox, limit: PAGE_SIZE, offset: 0 }, { signal });
  while (page && requests < maxPages) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    onProgress(features.length, requests);
    if (!page.truncated || page.features.length === 0) break;
    if (features.length >= MAX_REGION_FEATURES) {
      capped = true;
      break;
    }
    page = await fetchNextRegionPage(source, page, { bbox, signal });
  }
  return finalizeRegionResult(door, {
    features,
    totalCount: await countPromise,
    durationMs,
    requests,
    capped,
    protocol,
  });
}

export function formatDoorMetrics(result: DoorLoadResult): [string, string] {
  const loaded = result.features.length.toLocaleString();
  const countPart =
    result.totalCount !== null
      ? result.totalCount === result.features.length
        ? `${loaded} / ${result.totalCount.toLocaleString()} polygons`
        : `${loaded} of ${result.totalCount.toLocaleString()} polygons`
      : `${loaded} polygons`;
  const pageWord = result.requests === 1 ? "page" : "pages";
  return [countPart, `${Math.round(result.durationMs).toLocaleString()} ms · ${result.requests} ${pageWord}`];
}
