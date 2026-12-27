import { type HonuaSource, createHonua } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import type { BBox, Feature, Geometry } from "geojson";
import { type DoorLoadResult, type DoorSpec, FEET_PER_METER, SLR_DATUM_FEET } from "./sectors.js";

const PAGE_SIZE = 1000;
const MAX_SECTOR_FEATURES = 2000;
const MERCATOR_ORIGIN = 20037508.34;

export interface DoorPageOptions {
  readonly source: HonuaSource<Record<string, unknown>>;
  readonly door: DoorSpec;
  readonly bbox: BBox;
  readonly signal: AbortSignal;
  readonly onProgress: (loaded: number, page: number) => void;
}

export interface ElevationProbeResult {
  readonly hasData: boolean;
  readonly meters: number | null;
  readonly feet: number | null;
  readonly marginFeet: number | null;
  readonly statusLabel: string;
}

export interface OrthoImageryOverlay {
  readonly objectUrl: string;
  readonly bbox: BBox;
  readonly protocol: "ImageServer" | "OGC Maps";
  readonly durationMs: number;
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === "AbortError" || err.name === "HonuaAbortError");
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err ?? "Unknown error");
}

export function lngToMercatorX(lng: number): number {
  return (lng * MERCATOR_ORIGIN) / 180;
}

export function latToMercatorY(lat: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  return (Math.log(Math.tan(((90 + clamped) * Math.PI) / 360)) * MERCATOR_ORIGIN) / Math.PI;
}

export async function readSectorPages(options: DoorPageOptions): Promise<DoorLoadResult> {
  const { source, door, bbox, signal, onProgress } = options;
  const start = performance.now();
  const countPromise = source.count({ bbox }, { signal }).catch(() => null);
  const features: Feature<Geometry | null, Record<string, unknown>>[] = [];
  let page = 1;
  let result = await source.query({ bbox, limit: PAGE_SIZE, offset: 0 }, { signal });
  let capped = false;

  while (true) {
    for (const feat of result.features) features.push(feat);
    onProgress(features.length, page);
    if (!result.truncated || result.features.length === 0) break;
    if (features.length >= MAX_SECTOR_FEATURES) {
      capped = true;
      break;
    }
    page += 1;
    result = result.nextPage
      ? await result.nextPage()
      : await source.query({ bbox, limit: PAGE_SIZE, offset: features.length }, { signal });
  }

  const totalCount = await countPromise;
  return {
    id: door.id,
    label: door.label,
    features,
    totalCount,
    durationMs: performance.now() - start,
    requests: page,
    capped,
  };
}

export async function fetchCountyTotal(
  source: HonuaSource<Record<string, unknown>>,
  signal: AbortSignal,
): Promise<number | null> {
  try {
    const provider = createSourceAggregationProvider(source, { enableServerStatistics: true });
    const agg = await provider.aggregate({ kind: "count", signal });
    if (typeof agg?.count === "number") return agg.count;
  } catch (err) {
    if (isAbortError(err)) throw err;
  }
  try {
    return await source.count(undefined, { signal });
  } catch (err) {
    if (isAbortError(err)) throw err;
    return null;
  }
}

export interface DualReadOptions {
  readonly server: string;
  readonly doors: readonly DoorSpec[];
  readonly bbox: BBox;
  readonly signal: AbortSignal;
  readonly fetchCounty: "yes" | "no";
  readonly onDoorProgress: (door: DoorSpec, loaded: number, page: number) => void;
  readonly onDoorDone: (result: DoorLoadResult) => void;
}

export interface DualReadOutcome {
  readonly ogc: PromiseSettledResult<DoorLoadResult>;
  readonly geo: PromiseSettledResult<DoorLoadResult>;
  readonly countyTotal: number | null;
}

export async function runDualProtocolRead(options: DualReadOptions): Promise<DualReadOutcome> {
  const honua = createHonua({ baseUrl: options.server });
  let countyPromise: Promise<number | null> = Promise.resolve(null);

  try {
    const settled = await Promise.allSettled(
      options.doors.map(async (door) => {
        const source = await honua.open<Record<string, unknown>>(door.url, { signal: options.signal });
        if (door.id === "geoservices" && options.fetchCounty === "yes") {
          countyPromise = fetchCountyTotal(source, options.signal);
        }
        const loaded = await readSectorPages({
          source,
          door,
          bbox: options.bbox,
          signal: options.signal,
          onProgress: (count, page) => options.onDoorProgress(door, count, page),
        });
        options.onDoorDone(loaded);
        return loaded;
      }),
    );

    const countyTotal = await countyPromise.catch(() => null);
    return { ogc: settled[0], geo: settled[1], countyTotal };
  } finally {
    honua.dispose();
  }
}

export async function queryCoastalElevation(options: {
  readonly server: string;
  readonly lng: number;
  readonly lat: number;
  readonly signal: AbortSignal;
}): Promise<ElevationProbeResult> {
  const params = new URLSearchParams({
    geometry: JSON.stringify({ x: options.lng, y: options.lat, spatialReference: { wkid: 4326 } }),
    returnGeometry: "false",
    returnCatalogItems: "false",
    f: "json",
  });
  const res = await fetch(`${options.server}/rest/services/maui-terrain/ImageServer/identify?${params}`, {
    signal: options.signal,
  });
  if (!res.ok) throw new Error(`DEM HTTP ${res.status}`);

  const data = (await res.json()) as {
    value?: string | number;
    properties?: { HasData?: boolean; Band_1?: number };
  };
  const rawVal = data.properties?.Band_1 ?? (data.value !== undefined ? Number(data.value) : Number.NaN);
  if (!Number.isFinite(rawVal) || data.properties?.HasData === false) {
    return { hasData: false, meters: null, feet: null, marginFeet: null, statusLabel: "Open water / reef" };
  }

  const meters = Math.max(0, rawVal);
  const feet = meters * FEET_PER_METER;
  const marginFeet = feet - SLR_DATUM_FEET;
  const statusLabel = marginFeet <= 0 ? "Exposed below 3.2 ft" : marginFeet <= 3 ? "Nearshore buffer" : "Above 3.2 ft";
  return { hasData: true, meters, feet, marginFeet, statusLabel };
}

function clampImageryBBox(bbox: BBox): BBox {
  const [rawW, rawS, rawE, rawN] = bbox;
  const cx = (rawW + rawE) / 2;
  const cy = (rawS + rawN) / 2;
  const halfW = Math.min(0.065, Math.max(0.012, (rawE - rawW) / 2));
  const halfH = Math.min(0.055, Math.max(0.01, (rawN - rawS) / 2));
  return [cx - halfW, cy - halfH, cx + halfW, cy + halfH];
}

async function tryFetchImageServerOverlay(options: {
  readonly server: string;
  readonly bbox: BBox;
  readonly signal: AbortSignal;
  readonly startMs: number;
}): Promise<OrthoImageryOverlay | null> {
  const [w, s, e, n] = options.bbox;
  const bbox3857 = [lngToMercatorX(w), latToMercatorY(s), lngToMercatorX(e), latToMercatorY(n)]
    .map((v) => v.toFixed(2))
    .join(",");
  const imageParams = new URLSearchParams({
    bbox: bbox3857,
    bboxSR: "3857",
    imageSR: "3857",
    size: "512,384",
    format: "png",
    f: "image",
  });
  const url = `${options.server}/rest/services/maui-imagery/ImageServer/exportImage?${imageParams}`;
  try {
    const res = await fetch(url, { signal: options.signal });
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("image")) return null;
    const blob = await res.blob();
    return {
      objectUrl: URL.createObjectURL(blob),
      bbox: options.bbox,
      protocol: "ImageServer",
      durationMs: performance.now() - options.startMs,
    };
  } catch (err) {
    if (isAbortError(err)) throw err;
    return null;
  }
}

export async function fetchCoastalOrthoImagery(options: {
  readonly server: string;
  readonly bbox: BBox;
  readonly signal: AbortSignal;
}): Promise<OrthoImageryOverlay> {
  const startMs = performance.now();
  const clampedBBox = clampImageryBBox(options.bbox);
  const primary = await tryFetchImageServerOverlay({
    server: options.server,
    bbox: clampedBBox,
    signal: options.signal,
    startMs,
  });
  if (primary) return primary;

  const [w, s, e, n] = clampedBBox;
  const ogcParams = new URLSearchParams({
    bbox: `${w.toFixed(5)},${s.toFixed(5)},${e.toFixed(5)},${n.toFixed(5)}`,
    width: "512",
    height: "384",
  });
  const fallbackRes = await fetch(`${options.server}/ogc/maps/collections/9/map?${ogcParams}`, {
    signal: options.signal,
  });
  if (!fallbackRes.ok) throw new Error(`Imagery HTTP ${fallbackRes.status}`);
  const fallbackBlob = await fallbackRes.blob();
  return {
    objectUrl: URL.createObjectURL(fallbackBlob),
    bbox: clampedBBox,
    protocol: "OGC Maps",
    durationMs: performance.now() - startMs,
  };
}
