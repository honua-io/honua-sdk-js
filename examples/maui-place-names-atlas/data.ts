import type { HonuaSource } from "@honua/sdk";
import type { BBox, Feature, Geometry } from "geojson";
import {
  type DoorLoadResult,
  type DoorSpec,
  type LandformFamily,
  MAX_CHAPTER_FEATURES,
  PAGE_SIZE,
  type PlaceProperties,
} from "./config.js";

export interface ReadChapterPagesOptions {
  readonly source: HonuaSource<Record<string, unknown>>;
  readonly door: DoorSpec;
  readonly bbox: BBox;
  readonly signal: AbortSignal;
  readonly onProgress: (loaded: number, page: number) => void;
}

type QueryPage = Awaited<ReturnType<HonuaSource<Record<string, unknown>>["query"]>>;

/** Normalize Hawaiian diacritics (kahakō macrons & ʻokina glottal stops) for effortless ASCII search. */
export function normalizeSearchText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[\u02bb\u2018\u2019'`ʻ]/g, "")
    .toLowerCase()
    .trim();
}

function classifyLandformFamily(featureClass: string): LandformFamily {
  const fc = featureClass.trim();
  if (/^(Summit|Crater|Ridge|Cliff|Pillar|Slope|Range)$/i.test(fc)) return "Summits & Craters";
  if (/^(Valley|Basin|Flat|Area|Lava|Woods|Bench)$/i.test(fc)) return "Valleys & Uplands";
  if (/^(Stream|Falls|Spring|Reservoir|Canal|Lake|Swamp)$/i.test(fc)) return "Waters & Streams";
  if (/^(Bay|Beach|Cape|Bar|Arch)$/i.test(fc)) return "Coasts & Bays";
  if (/^(Island|Channel)$/i.test(fc)) return "Islands & Channels";
  return "Civic & Settlements";
}

export function extractPointCoords(geometry: Geometry | null): [number, number] | null {
  if (!geometry) return null;
  if (geometry.type === "Point" && geometry.coordinates.length >= 2) {
    return [geometry.coordinates[0], geometry.coordinates[1]];
  }
  if (geometry.type === "MultiPoint" && geometry.coordinates.length > 0 && geometry.coordinates[0].length >= 2) {
    return [geometry.coordinates[0][0], geometry.coordinates[0][1]];
  }
  return null;
}

export function padBBox(bbox: BBox): BBox {
  const [minX, minY, maxX, maxY] = bbox;
  const w = Math.max(0.02, maxX - minX);
  const h = Math.max(0.02, maxY - minY);
  return [minX - w * 0.06, minY - h * 0.08, maxX + w * 0.06, maxY + h * 0.1];
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException ? err.name === "AbortError" : err instanceof Error && err.name === "AbortError";
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function enrichPlace(feature: Feature<Geometry | null, Record<string, unknown>>): {
  feature: Feature<Geometry | null, PlaceProperties>;
  featureClass: string;
  hasCoords: boolean;
} {
  const props = feature.properties ?? {};
  const coords = extractPointCoords(feature.geometry);
  const name = String(props.name ?? "Unnamed landmark").trim() || "Unnamed landmark";
  const featureClass = String(props.feature_class ?? "Place").trim() || "Place";
  const countyName = String(props.county_name ?? "Maui").trim() || "Maui";
  const family = classifyLandformFamily(featureClass);

  return {
    featureClass,
    hasCoords: coords !== null,
    feature: {
      ...feature,
      properties: {
        ...props,
        id: (props.id ?? feature.id) as string | number | undefined,
        name,
        search_key: normalizeSearchText(`${name} ${featureClass} ${family} ${countyName}`),
        feature_class: featureClass,
        landform_family: family,
        county_name: countyName,
        lng: coords ? Math.round(coords[0] * 10000) / 10000 : null,
        lat: coords ? Math.round(coords[1] * 10000) / 10000 : null,
      },
    },
  };
}

export function enrichPlaces(rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[]): {
  features: Feature<Geometry | null, PlaceProperties>[];
  nullGeomCount: number;
  classCount: number;
} {
  let nullGeomCount = 0;
  const classes = new Set<string>();
  const features = rawFeatures.map((raw) => {
    const enriched = enrichPlace(raw);
    if (!enriched.hasCoords) nullGeomCount += 1;
    classes.add(enriched.featureClass);
    return enriched.feature;
  });
  return { features, nullGeomCount, classCount: classes.size };
}

async function fetchNextPage(
  page: QueryPage,
  options: Pick<ReadChapterPagesOptions, "source" | "bbox" | "signal">,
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
  const overLimit = collected.features.length > MAX_CHAPTER_FEATURES;
  const trimmed = overLimit ? collected.features.slice(0, MAX_CHAPTER_FEATURES) : collected.features;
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

export async function readChapterPages(options: ReadChapterPagesOptions): Promise<DoorLoadResult> {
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
  while (page && requests < Math.ceil(MAX_CHAPTER_FEATURES / PAGE_SIZE)) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    options.onProgress(features.length, requests);
    if (!page.truncated || page.features.length === 0) break;
    if (features.length >= MAX_CHAPTER_FEATURES) {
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
        ? `${loaded} / ${result.totalCount.toLocaleString()} places`
        : `${loaded} of ${result.totalCount.toLocaleString()} places`
      : `${loaded} places`;
  const pageWord = result.requests === 1 ? "page" : "pages";
  return [countPart, `${Math.round(result.durationMs).toLocaleString()} ms · ${result.requests} ${pageWord}`];
}
