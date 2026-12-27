import type { HonuaSource } from "@honua/sdk";
import { geodesicAreaSqMeters } from "@honua/sdk/geometry";
import type { Feature, Geometry } from "geojson";

export type DoorId = "ogc" | "geoservices";
export type RiskClass = "High risk" | "Moderate or low" | "Other or undetermined";
export type Tone = "pending" | "ok" | "warn" | "error";

export interface FloodProperties {
  id?: string | number;
  fld_zone?: string | null;
  zone_subty?: string | null;
  sfha_tf?: string | null;
  static_bfe?: string | number | null;
  risk: RiskClass;
  acres: number;
  high_risk_acres: number;
  sfha_label: string;
  static_bfe_label: string;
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
  readonly protocol: string;
}

export interface EnrichedFloodData {
  readonly features: Feature<Geometry | null, FloodProperties>[];
  readonly nullGeomCount: number;
  readonly bfeCount: number;
  readonly bfeMin: number | null;
  readonly bfeMax: number | null;
}

export interface ReadPagesOptions {
  readonly door: DoorSpec;
  readonly signal: AbortSignal;
  readonly onProgress: (loaded: number, page: number) => void;
}

export const DEFAULT_SERVER = "https://demo.honua.io";
export const LAYER = "maui-flood-hazard";
const PAGE_SIZE = 1000;
const MAX_PAGES = 25;
const SQ_M_PER_ACRE = 4046.8564224;

// WCAG AA >= 4.5:1 against translucent glass surfaces and crisp distinction for color-vision deficiency.
const RISK_COLORS_LIGHT: Record<RiskClass, string> = {
  "High risk": "#b9380c",
  "Moderate or low": "#0b6e8c",
  "Other or undetermined": "#64748b",
};

const RISK_COLORS_DARK: Record<RiskClass, string> = {
  "High risk": "#e05a2b",
  "Moderate or low": "#27b4d4",
  "Other or undetermined": "#94a3b8",
};

export function riskColorsFor(theme: string | null): Record<RiskClass, string> {
  return theme === "dark" ? RISK_COLORS_DARK : RISK_COLORS_LIGHT;
}

export function normalizeServerUrl(raw: string | null): string {
  if (!raw) return DEFAULT_SERVER;
  let trimmed = raw.trim();
  while (trimmed.endsWith("/")) trimmed = trimmed.slice(0, -1);
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      let path = parsed.pathname;
      while (path.endsWith("/")) path = path.slice(0, -1);
      return `${parsed.origin}${path}`;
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
      url: `${server}/rest/services/${LAYER}/FeatureServer/4`,
      inspectUrl: `${server}/rest/services/${LAYER}/FeatureServer/4?f=json`,
    },
  ];
}

function classifyRisk(zone: unknown): RiskClass {
  const code = String(zone ?? "")
    .trim()
    .toUpperCase();
  if (/^(A|V)/.test(code)) return "High risk";
  if (code.startsWith("X") || code === "B" || code === "C") return "Moderate or low";
  return "Other or undetermined";
}

function formatSubtype(raw: unknown): string {
  const value = String(raw ?? "").trim();
  if (!value) return "Standard zone";
  return value
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .replace(/\bPct\b/g, "pct");
}

function formatSfha(raw: unknown): string {
  const value = String(raw ?? "")
    .trim()
    .toUpperCase();
  if (value === "T") return "Yes (1% annual chance)";
  if (value === "F") return "No";
  return "—";
}

function parseBfe(raw: unknown): number | null {
  const text = String(raw ?? "").trim();
  if (!text || text === "-9999") return null;
  const num = Number(text);
  return Number.isFinite(num) ? num : null;
}

function formatBfeLabel(raw: unknown): string {
  const num = parseBfe(raw);
  return num === null ? "—" : `${num} ft`;
}

function enrichFeature(feature: Feature<Geometry | null, Record<string, unknown>>): {
  feature: Feature<Geometry | null, FloodProperties>;
  bfe: number | null;
} {
  const props = feature.properties ?? {};
  const acres = Math.round((geodesicAreaSqMeters(feature.geometry) / SQ_M_PER_ACRE) * 100) / 100;
  const risk = classifyRisk(props.fld_zone);
  const bfe = parseBfe(props.static_bfe);
  return {
    bfe,
    feature: {
      ...feature,
      properties: {
        ...props,
        fld_zone: String(props.fld_zone ?? "Unknown").trim() || "Unknown",
        zone_subty: formatSubtype(props.zone_subty),
        risk,
        acres,
        high_risk_acres: risk === "High risk" ? acres : 0,
        sfha_label: formatSfha(props.sfha_tf),
        static_bfe_label: formatBfeLabel(props.static_bfe),
      },
    },
  };
}

export function enrichFeatures(rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[]): EnrichedFloodData {
  let nullGeomCount = 0;
  let bfeCount = 0;
  let bfeMin = Number.POSITIVE_INFINITY;
  let bfeMax = Number.NEGATIVE_INFINITY;

  const features = rawFeatures.map((raw) => {
    if (!raw.geometry) nullGeomCount += 1;
    const { feature, bfe } = enrichFeature(raw);
    if (bfe !== null) {
      bfeCount += 1;
      bfeMin = Math.min(bfeMin, bfe);
      bfeMax = Math.max(bfeMax, bfe);
    }
    return feature;
  });

  return {
    features,
    nullGeomCount,
    bfeCount,
    bfeMin: bfeCount ? bfeMin : null,
    bfeMax: bfeCount ? bfeMax : null,
  };
}

export async function readAllPages(
  source: HonuaSource<Record<string, unknown>>,
  options: ReadPagesOptions,
): Promise<DoorLoadResult> {
  const { door, signal, onProgress } = options;
  const features: Feature<Geometry | null, Record<string, unknown>>[] = [];
  let durationMs = 0;
  let requests = 0;
  let protocol: string = source.protocol;

  const countPromise = source.count(undefined, { signal }).catch(() => null);
  let page = await source.query({ limit: PAGE_SIZE, offset: 0 }, { signal });
  while (requests < MAX_PAGES) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    onProgress(features.length, requests);
    if (!page.truncated || page.features.length === 0) break;
    if (page.nextPage) page = await page.nextPage();
    else if (page.nextOffset !== undefined) page = await source.query({ limit: PAGE_SIZE, offset: page.nextOffset }, { signal });
    else break;
  }

  return {
    id: door.id,
    label: door.label,
    features,
    totalCount: await countPromise,
    durationMs,
    requests,
    protocol,
  };
}

export function formatDoorMetrics(result: DoorLoadResult): [string, string] {
  const loaded = result.features.length.toLocaleString();
  const countPart =
    result.totalCount !== null
      ? result.totalCount === result.features.length
        ? `${loaded} / ${result.totalCount.toLocaleString()} zones`
        : `${loaded} of ${result.totalCount.toLocaleString()} zones`
      : `${loaded} zones`;
  const pageWord = result.requests === 1 ? "page" : "pages";
  return [countPart, `${Math.round(result.durationMs).toLocaleString()} ms · ${result.requests} ${pageWord}`];
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
