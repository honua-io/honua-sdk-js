import type { HonuaSource } from "@honua/sdk";
import { geodesicAreaSqMeters } from "@honua/sdk/geometry";
import type { BBox, Feature, Geometry } from "geojson";

export type DoorId = "ogc" | "geoservices";
export type SizeTier = "< 0.2 ac" | "0.2–0.5 ac" | "0.5–2 ac" | "2+ ac";
export type Tone = "pending" | "ok" | "warn" | "error";

export interface AreaPreset {
  readonly id: string;
  readonly label: string;
  readonly bbox: BBox;
}

export interface ParcelProperties extends Record<string, unknown> {
  id?: string | number;
  tmk_txt: string;
  tmk_label: string;
  zone: string;
  zone_label: string;
  size_tier: SizeTier;
  gisacres: number;
  taxacres: number;
  geodesic_acres: number;
  gisacres_label: string;
  taxacres_label: string;
  geodesic_label: string;
  acre_diff_label: string;
  qpub_link?: string | null;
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

export interface EnrichedParcelData {
  readonly features: Feature<Geometry | null, ParcelProperties>[];
  readonly nullGeomCount: number;
  readonly zeroTaxCount: number;
}

export interface ReadAreaPagesOptions {
  readonly door: DoorSpec;
  readonly bbox: BBox;
  readonly signal: AbortSignal;
  readonly onProgress: (loaded: number, page: number) => void;
}

type QueryPage = Awaited<ReturnType<HonuaSource<Record<string, unknown>>["query"]>>;

export const DEFAULT_SERVER = "https://demo.honua.io";
export const LAYER = "maui-parcels";
const PAGE_SIZE = 1000;
const MAX_AREA_FEATURES = 3000;
const SQ_M_PER_ACRE = 4046.8564224;

export const AREAS: readonly AreaPreset[] = [
  { id: "kahului", label: "Kahului Core", bbox: [-156.482, 20.876, -156.462, 20.893] },
  { id: "wailuku", label: "Wailuku Town", bbox: [-156.512, 20.882, -156.495, 20.898] },
  { id: "lahaina", label: "Lahaina Town", bbox: [-156.688, 20.865, -156.67, 20.882] },
  { id: "paia", label: "Paia", bbox: [-156.385, 20.908, -156.368, 20.922] },
  { id: "kihei", label: "Kihei Waterfront", bbox: [-156.46, 20.715, -156.442, 20.732] },
  { id: "hana", label: "Hana", bbox: [-155.998, 20.748, -155.978, 20.768] },
];

const TIER_COLORS_LIGHT: Record<SizeTier, string> = {
  "< 0.2 ac": "#0b6e8c",
  "0.2–0.5 ac": "#2c8c7c",
  "0.5–2 ac": "#c97a16",
  "2+ ac": "#a63a1e",
};

const TIER_COLORS_DARK: Record<SizeTier, string> = {
  "< 0.2 ac": "#38bdf8",
  "0.2–0.5 ac": "#34d399",
  "0.5–2 ac": "#fbbf24",
  "2+ ac": "#e8795f",
};

export function tierColorsFor(theme: string | null): Record<SizeTier, string> {
  return theme === "dark" ? TIER_COLORS_DARK : TIER_COLORS_LIGHT;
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
    // Fall back to default server if ?server= is malformed.
  }
  return DEFAULT_SERVER;
}

export function buildDoors(server: string): readonly DoorSpec[] {
  return [
    {
      id: "ogc",
      label: "OGC API Features",
      url: `${server}/ogc/features/collections/${LAYER}`,
      inspectUrl: `${server}/ogc/features/collections/${LAYER}/items?limit=10`,
    },
    {
      id: "geoservices",
      label: "GeoServices REST",
      url: `${server}/rest/services/${LAYER}/FeatureServer/1`,
      inspectUrl: `${server}/rest/services/${LAYER}/FeatureServer/1?f=json`,
    },
  ];
}

export function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

function formatTmk(raw: unknown): string {
  const value = String(raw ?? "").trim();
  if (/^\d{9}$/.test(value)) {
    return `${value[0]}-${value[1]}-${value[2]}-${value.slice(3, 6)}:${value.slice(6)}`;
  }
  return value || "—";
}

function toFiniteNumber(raw: unknown): number {
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

function classifySizeTier(acres: number): SizeTier {
  if (acres < 0.2) return "< 0.2 ac";
  if (acres < 0.5) return "0.2–0.5 ac";
  if (acres < 2) return "0.5–2 ac";
  return "2+ ac";
}

function formatAcres(acres: number): string {
  if (acres <= 0) return "0 ac";
  if (acres < 0.1) return `${acres.toFixed(3)} ac`;
  if (acres < 10) return `${acres.toFixed(2)} ac`;
  return `${acres.toLocaleString(undefined, { maximumFractionDigits: 1 })} ac`;
}

function formatAcreDiff(gis: number, tax: number): string {
  if (tax <= 0) return "No tax acreage";
  const pct = ((gis - tax) / tax) * 100;
  if (Math.abs(pct) < 1) return "Matches (< 1%)";
  return `${pct > 0 ? "+" : ""}${pct.toFixed(1)}% vs tax`;
}

function enrichFeature(feature: Feature<Geometry | null, Record<string, unknown>>): {
  feature: Feature<Geometry | null, ParcelProperties>;
  hasZeroTax: boolean;
} {
  const props = feature.properties ?? {};
  const tmkTxt = String(props.tmk_txt ?? "").trim();
  const zone = String(props.zone ?? "").trim() || "—";
  const gisacres = Math.round(toFiniteNumber(props.gisacres) * 1000) / 1000;
  const taxacres = Math.round(toFiniteNumber(props.taxacres) * 1000) / 1000;
  const geoAcres = Math.round((geodesicAreaSqMeters(feature.geometry) / SQ_M_PER_ACRE) * 1000) / 1000;
  return {
    hasZeroTax: taxacres <= 0,
    feature: {
      ...feature,
      properties: {
        ...props,
        id: (props.id ?? feature.id) as string | number | undefined,
        tmk_txt: tmkTxt,
        tmk_label: formatTmk(tmkTxt),
        zone,
        zone_label: zone === "—" ? "Unknown" : `Zone ${zone}`,
        size_tier: classifySizeTier(gisacres),
        gisacres,
        taxacres,
        geodesic_acres: geoAcres,
        gisacres_label: formatAcres(gisacres),
        taxacres_label: taxacres > 0 ? formatAcres(taxacres) : "— (not listed)",
        geodesic_label: formatAcres(geoAcres),
        acre_diff_label: formatAcreDiff(gisacres, taxacres),
        qpub_link: safeHttpsUrl(props.qpub_link),
      },
    },
  };
}

export function enrichFeatures(
  rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[],
): EnrichedParcelData {
  let nullGeomCount = 0;
  let zeroTaxCount = 0;
  const features = rawFeatures.map((raw) => {
    if (!raw.geometry) nullGeomCount += 1;
    const { feature, hasZeroTax } = enrichFeature(raw);
    if (hasZeroTax) zeroTaxCount += 1;
    return feature;
  });
  return { features, nullGeomCount, zeroTaxCount };
}

async function fetchNextAreaPage(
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

function finalizeAreaResult(door: DoorSpec, raw: Omit<DoorLoadResult, "id" | "label">): DoorLoadResult {
  const trimmed = raw.features.length > MAX_AREA_FEATURES ? raw.features.slice(0, MAX_AREA_FEATURES) : raw.features;
  const overLimit = raw.features.length > MAX_AREA_FEATURES;
  const hasMoreOnServer = raw.totalCount !== null && raw.totalCount > trimmed.length;
  return {
    ...raw,
    id: door.id,
    label: door.label,
    features: trimmed,
    capped: raw.capped || overLimit || hasMoreOnServer,
  };
}

export async function readAreaPages(
  source: HonuaSource<Record<string, unknown>>,
  options: ReadAreaPagesOptions,
): Promise<DoorLoadResult> {
  const { door, bbox, signal, onProgress } = options;
  const features: Feature<Geometry | null, Record<string, unknown>>[] = [];
  let durationMs = 0;
  let requests = 0;
  let protocol: string = source.protocol;
  let capped = false;
  const maxPages = Math.ceil(MAX_AREA_FEATURES / PAGE_SIZE);
  const countPromise = source.count({ bbox }, { signal }).catch(() => null);
  let page: QueryPage | null = await source.query({ bbox, limit: PAGE_SIZE, offset: 0 }, { signal });
  while (page && requests < maxPages) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    onProgress(features.length, requests);
    if (!page.truncated || page.features.length === 0) break;
    if (features.length >= MAX_AREA_FEATURES) {
      capped = true;
      break;
    }
    page = await fetchNextAreaPage(source, page, { bbox, signal });
  }
  return finalizeAreaResult(door, { features, totalCount: await countPromise, durationMs, requests, capped, protocol });
}

export function formatDoorMetrics(result: DoorLoadResult): [string, string] {
  const loaded = result.features.length.toLocaleString();
  const countPart =
    result.totalCount !== null
      ? result.totalCount === result.features.length
        ? `${loaded} / ${result.totalCount.toLocaleString()} parcels`
        : `${loaded} of ${result.totalCount.toLocaleString()} parcels`
      : `${loaded} parcels`;
  const pageWord = result.requests === 1 ? "page" : "pages";
  return [countPart, `${Math.round(result.durationMs).toLocaleString()} ms · ${result.requests} ${pageWord}`];
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
