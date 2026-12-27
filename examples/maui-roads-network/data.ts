import type { HonuaSource } from "@honua/sdk";
import { haversineDistanceMeters } from "@honua/sdk/geometry";
import type { BBox, Feature, Geometry, Position } from "geojson";
import {
  type DoorLoadResult,
  type DoorSpec,
  type Jurisdiction,
  MAX_CORRIDOR_FEATURES,
  METERS_PER_MILE,
  PAGE_SIZE,
  type RoadProperties,
} from "./config.js";

export interface ReadCorridorPagesOptions {
  readonly source: HonuaSource<Record<string, unknown>>;
  readonly door: DoorSpec;
  readonly bbox: BBox;
  readonly signal: AbortSignal;
  readonly onProgress: (loaded: number, page: number) => void;
}

interface PageResult {
  readonly features: Feature<Geometry | null, Record<string, unknown>>[];
  readonly receipt: { readonly durationMs: number; readonly protocol: string };
  readonly truncated: boolean;
  readonly nextPage?: () => Promise<PageResult>;
  readonly nextOffset?: number;
}

/** Expand bounds south/top so the road network frames cleanly above the floating bottom dock. */
export function frameBBoxClearOfDock(bbox: BBox): BBox {
  const [minX, minY, maxX, maxY] = bbox;
  const w = Math.max(0.005, maxX - minX);
  const h = Math.max(0.005, maxY - minY);
  if (window.innerWidth <= 900) {
    return [minX - w * 0.08, minY - h * 0.08, maxX + w * 0.08, maxY + h * 0.08];
  }
  const dockHeight = 256;
  const bottomFrac = Math.min(0.4, dockHeight / Math.max(640, window.innerHeight));
  const extraSouth = (h * (bottomFrac + 0.06)) / Math.max(0.4, 1 - bottomFrac);
  return [minX - w * 0.08, minY - extraSouth, maxX + w * 0.08, maxY + h * 0.14];
}

export function cleanOwner(raw: unknown): string {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .replace(/\s+\.$/, "")
    .trim();
}

export function classifyJurisdiction(rawOwner: unknown): Jurisdiction {
  const upper = cleanOwner(rawOwner).toUpperCase();
  if (!upper || upper === "NO DATA" || upper === "." || upper === "UNKNOWN") return "Unlisted";
  if (upper.includes("HAWAIIAN HOME")) return "Hawaiian Home Lands";
  if (upper.includes("NATIONAL PARK")) return "National Park";
  if (upper.includes("COUNTY") || upper === "GOVERNMENT" || upper === "GOVERNMENT ROAD") return "County";
  if (upper === "STATE" || upper.startsWith("STATE ") || upper.includes("STATE OF HAWAII")) return "State";
  return "Private / HOA";
}

function lineCoordsLengthMeters(coords: readonly Position[]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i += 1) {
    const a = coords[i - 1];
    const b = coords[i];
    if (a.length >= 2 && b.length >= 2) {
      total += haversineDistanceMeters([a[0], a[1]], [b[0], b[1]]);
    }
  }
  return total;
}

function geometryLengthMeters(geometry: Geometry | null | undefined): number {
  if (!geometry) return 0;
  if (geometry.type === "LineString") return lineCoordsLengthMeters(geometry.coordinates);
  if (geometry.type === "MultiLineString") {
    return geometry.coordinates.reduce((sum, part) => sum + lineCoordsLengthMeters(part), 0);
  }
  if (geometry.type === "GeometryCollection") {
    return geometry.geometries.reduce((sum, g) => sum + geometryLengthMeters(g), 0);
  }
  return 0;
}

function formatMiles(mi: number): string {
  if (mi <= 0) return "0 mi";
  if (mi < 0.1) return `${Math.round(mi * 5280).toLocaleString()} ft`;
  return `${mi.toFixed(2)} mi`;
}

function titleCaseStreet(raw: string): string {
  const clean = raw.trim().replace(/\s+/g, " ");
  if (!clean) return "Unnamed segment";
  return clean.toLowerCase().replace(/\b([a-z])/g, (ch) => ch.toUpperCase());
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException ? err.name === "AbortError" : err instanceof Error && err.name === "AbortError";
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function enrichRoadFeature(
  feature: Feature<Geometry | null, Record<string, unknown>>,
): Feature<Geometry | null, RoadProperties> {
  const props = feature.properties ?? {};
  const rawFull = String(props.fullname ?? "").trim();
  const fullname = rawFull ? titleCaseStreet(rawFull) : "Unnamed segment";
  const rawStreet = String(props.streetname ?? "").trim();
  const streetname = rawStreet ? titleCaseStreet(rawStreet) : "—";
  const ownershipLabel = cleanOwner(props.ownership) || "Not listed";
  const jurisdiction = classifyJurisdiction(props.ownership);
  const lengthMi = Math.round((geometryLengthMeters(feature.geometry) / METERS_PER_MILE) * 1000) / 1000;

  return {
    ...feature,
    properties: {
      ...props,
      id: (props.id ?? feature.id) as string | number | undefined,
      fullname,
      streetname,
      jurisdiction,
      ownership_label: ownershipLabel,
      length_mi: lengthMi,
      length_label: formatMiles(lengthMi),
    },
  };
}

export function enrichFeatures(rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[]): {
  features: Feature<Geometry | null, RoadProperties>[];
  nullGeomCount: number;
  unnamedCount: number;
} {
  let nullGeomCount = 0;
  let unnamedCount = 0;
  const features = rawFeatures.map((feature) => {
    if (!feature.geometry) nullGeomCount += 1;
    if (!String(feature.properties?.fullname ?? "").trim()) unnamedCount += 1;
    return enrichRoadFeature(feature);
  });
  return { features, nullGeomCount, unnamedCount };
}

async function fetchNextPage(
  page: PageResult,
  options: Pick<ReadCorridorPagesOptions, "source" | "bbox" | "signal">,
): Promise<PageResult | null> {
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
  const overLimit = collected.features.length > MAX_CORRIDOR_FEATURES;
  const trimmed = overLimit ? collected.features.slice(0, MAX_CORRIDOR_FEATURES) : collected.features;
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

export async function readCorridorPages(options: ReadCorridorPagesOptions): Promise<DoorLoadResult> {
  const features: Feature<Geometry | null, Record<string, unknown>>[] = [];
  let durationMs = 0;
  let requests = 0;
  let protocol: string = options.source.protocol;
  let capped = false;
  const countPromise = options.source.count({ bbox: options.bbox }, { signal: options.signal }).catch(() => null);
  let page: PageResult | null = await options.source.query(
    { bbox: options.bbox, limit: PAGE_SIZE, offset: 0 },
    { signal: options.signal },
  );
  while (page && requests < Math.ceil(MAX_CORRIDOR_FEATURES / PAGE_SIZE)) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    options.onProgress(features.length, requests);
    if (!page.truncated || page.features.length === 0) break;
    if (features.length >= MAX_CORRIDOR_FEATURES) {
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
        ? `${loaded} / ${result.totalCount.toLocaleString()} segments`
        : `${loaded} of ${result.totalCount.toLocaleString()} segments`
      : `${loaded} segments`;
  const pageWord = result.requests === 1 ? "page" : "pages";
  return [countPart, `${Math.round(result.durationMs).toLocaleString()} ms · ${result.requests} ${pageWord}`];
}
