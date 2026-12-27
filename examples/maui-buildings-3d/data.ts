import type { HonuaSource } from "@honua/sdk";
import { geodesicAreaSqMeters } from "@honua/sdk/geometry";
import type { BBox, Feature, Geometry } from "geojson";
import {
  type BuildingProperties,
  type BuildingTypology,
  type DoorLoadResult,
  type DoorSpec,
  type HeightTier,
  MAX_DISTRICT_FEATURES,
  PAGE_SIZE,
  SQ_FT_PER_SQ_M,
} from "./config.js";

export interface ReadDistrictPagesOptions {
  readonly source: HonuaSource<Record<string, unknown>>;
  readonly door: DoorSpec;
  readonly bbox: BBox;
  readonly signal: AbortSignal;
  readonly onProgress: (loaded: number, page: number) => void;
}

type QueryPage = Awaited<ReturnType<HonuaSource<Record<string, unknown>>["query"]>>;

function classifyHeightTier(renderHeight: number): HeightTier {
  if (renderHeight > 30) return "30 m+ · 11+ fl";
  if (renderHeight > 15) return "15–30 m · 6–10 fl";
  if (renderHeight > 8) return "8–15 m · 3–5 fl";
  if (renderHeight > 4) return "4–8 m · 2 fl";
  return "≤ 4 m · 1 fl";
}

function classifyTypology(rawSubtype: unknown, rawClass: unknown): BuildingTypology {
  const sub = String(rawSubtype ?? "")
    .trim()
    .toLowerCase();
  const cls = String(rawClass ?? "")
    .trim()
    .toLowerCase();
  if (cls === "hotel" || cls === "resort" || cls === "motel") return "Hospitality";
  if (sub === "residential" || /^(house|detached|apartments|residential)$/.test(cls)) return "Residential";
  if (sub === "commercial" || sub === "entertainment" || /^(retail|office|commercial)$/.test(cls)) return "Commercial";
  if (/^(education|civic|religious|medical)$/.test(sub) || /^(school|college|church)$/.test(cls)) {
    return "Civic & Education";
  }
  if (
    /^(industrial|transportation|service|agricultural|outbuilding)$/.test(sub) ||
    /^(industrial|garage|storage_tank|parking)$/.test(cls)
  ) {
    return "Industrial & Utility";
  }
  return "Unclassified";
}

export function formatHeightSource(raw: unknown): string {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (s === "measured") return "Measured LiDAR/OSM";
  if (s === "floors_x3m") return "Estimated (floors × 3 m)";
  if (s === "default_4m") return "Default 4 m baseline";
  return s || "Unspecified";
}

function formatClassLabel(raw: unknown): string {
  const text = String(raw ?? "").trim();
  if (!text) return "Unspecified";
  return text.replaceAll("_", " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatSqFt(sqft: number): string {
  if (sqft <= 0) return "—";
  if (sqft >= 10000) return `${(sqft / 1000).toFixed(1)}k sq ft`;
  return `${Math.round(sqft).toLocaleString()} sq ft`;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException ? err.name === "AbortError" : err instanceof Error && err.name === "AbortError";
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function resolveFallbackName(classLabel: string, typology: BuildingTypology, id: string | number | undefined): string {
  const suffix = id ?? "—";
  if (classLabel !== "Unspecified") return `${classLabel} #${suffix}`;
  if (typology !== "Unclassified") return `${typology} #${suffix}`;
  return `Structure #${suffix}`;
}

function parseRenderHeight(props: Record<string, unknown>): number {
  const rawHeight = props.height != null && Number.isFinite(Number(props.height)) ? Number(props.height) : null;
  const renderHeightRaw = Number(props.render_height ?? rawHeight ?? 4);
  return Number.isFinite(renderHeightRaw) && renderHeightRaw > 0 ? Math.round(renderHeightRaw * 10) / 10 : 4;
}

function buildBuildingProperties(feature: Feature<Geometry | null, Record<string, unknown>>): BuildingProperties {
  const props = feature.properties ?? {};
  const id = (props.id ?? feature.id) as string | number | undefined;
  const rawName = String(props.name ?? "").trim();
  const renderHeight = parseRenderHeight(props);
  const rawFloors = props.num_floors;
  const numFloors = rawFloors != null && Number.isFinite(Number(rawFloors)) ? Number(rawFloors) : null;
  const heightSource = String(props.height_source ?? "default_4m").trim() || "default_4m";
  const typology = classifyTypology(props.subtype, props.class);
  const classLabel = formatClassLabel(props.class);
  const footprintSqFt = Math.round(geodesicAreaSqMeters(feature.geometry) * SQ_FT_PER_SQ_M);
  const floors = numFloors !== null ? `${numFloors} ${numFloors === 1 ? "floor" : "floors"}` : "—";
  return {
    ...props,
    id,
    name: rawName,
    building: rawName || resolveFallbackName(classLabel, typology, id),
    subtype: String(props.subtype ?? "").trim() || "—",
    class_label: classLabel,
    typology,
    height: renderHeight,
    render_height: renderHeight,
    height_label: `${renderHeight.toFixed(1)} m`,
    height_tier: classifyHeightTier(renderHeight),
    num_floors: numFloors,
    floors,
    height_source: heightSource,
    source: formatHeightSource(heightSource),
    footprint_sqft: footprintSqFt,
    footprint: formatSqFt(footprintSqFt),
  };
}

function enrichBuilding(
  feature: Feature<Geometry | null, Record<string, unknown>>,
): Feature<Geometry | null, BuildingProperties> {
  return { ...feature, properties: buildBuildingProperties(feature) };
}

export function enrichBuildings(rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[]): {
  features: Feature<Geometry | null, BuildingProperties>[];
  nullGeomCount: number;
  namedCount: number;
  measuredCount: number;
} {
  let nullGeomCount = 0;
  let namedCount = 0;
  let measuredCount = 0;
  const features = rawFeatures.map((feature) => {
    const props = feature.properties ?? {};
    if (!feature.geometry) nullGeomCount += 1;
    if (String(props.name ?? "").trim()) namedCount += 1;
    if ((String(props.height_source ?? "default_4m").trim() || "default_4m") === "measured") measuredCount += 1;
    return enrichBuilding(feature);
  });
  return { features, nullGeomCount, namedCount, measuredCount };
}

async function fetchNextPage(
  page: QueryPage,
  options: Pick<ReadDistrictPagesOptions, "source" | "bbox" | "signal">,
): Promise<QueryPage | null> {
  if (page.nextPage) return await page.nextPage();
  if (page.nextOffset !== undefined) {
    return await options.source.query(
      { bbox: options.bbox, limit: PAGE_SIZE, offset: page.nextOffset },
      { signal: options.signal },
    );
  }
  return null;
}

interface CollectedPages {
  readonly features: Feature<Geometry | null, Record<string, unknown>>[];
  readonly durationMs: number;
  readonly requests: number;
  readonly protocol: string;
  readonly capped: boolean;
}

function finalizeDoorResult(door: DoorSpec, collected: CollectedPages, totalCount: number | null): DoorLoadResult {
  const overLimit = collected.features.length > MAX_DISTRICT_FEATURES;
  const trimmed = overLimit ? collected.features.slice(0, MAX_DISTRICT_FEATURES) : collected.features;
  const capped = collected.capped || overLimit || (totalCount !== null && totalCount > trimmed.length);
  return {
    id: door.id,
    label: door.label,
    features: trimmed,
    totalCount,
    durationMs: collected.durationMs,
    requests: collected.requests,
    capped,
    protocol: collected.protocol,
  };
}

export async function readDistrictPages(options: ReadDistrictPagesOptions): Promise<DoorLoadResult> {
  const features: Feature<Geometry | null, Record<string, unknown>>[] = [];
  let durationMs = 0;
  let requests = 0;
  let protocol: string = options.source.protocol;
  let capped = false;
  const countPromise = options.source.count({ bbox: options.bbox }, { signal: options.signal }).catch(() => null);
  let page: QueryPage | null = await options.source.query(
    { bbox: options.bbox, limit: PAGE_SIZE, offset: 0 },
    { signal: options.signal },
  );
  while (page && requests < Math.ceil(MAX_DISTRICT_FEATURES / PAGE_SIZE)) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    options.onProgress(features.length, requests);
    if (!page.truncated || page.features.length === 0) break;
    if (features.length >= MAX_DISTRICT_FEATURES) {
      capped = true;
      break;
    }
    page = await fetchNextPage(page, options);
  }
  return finalizeDoorResult(options.door, { features, durationMs, requests, protocol, capped }, await countPromise);
}

export function formatDoorMetrics(result: DoorLoadResult): [string, string] {
  const loaded = result.features.length.toLocaleString();
  const countPart =
    result.totalCount !== null
      ? result.totalCount === result.features.length
        ? `${loaded} / ${result.totalCount.toLocaleString()} footprints`
        : `${loaded} of ${result.totalCount.toLocaleString()} footprints`
      : `${loaded} footprints`;
  const pageWord = result.requests === 1 ? "page" : "pages";
  return [countPart, `${Math.round(result.durationMs).toLocaleString()} ms · ${result.requests} ${pageWord}`];
}
