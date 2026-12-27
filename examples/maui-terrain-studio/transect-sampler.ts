import { haversineDistanceMeters } from "@honua/sdk/geometry";
import { TRANSECT_SAMPLE_COUNT, type TransectProfile, type TransectSample } from "./terrain-config.js";

export interface PixelProbeReading {
  readonly lng: number;
  readonly lat: number;
  readonly elevationMeters: number | null;
  readonly reliefIntensity: number | null;
  readonly rgb: readonly [number, number, number] | null;
}

export interface HypsometryZone {
  readonly label: string;
  readonly rangeLabel: string;
  readonly percent: number;
  readonly color: string;
}

async function identifySingle(options: {
  readonly server: string;
  readonly service: string;
  readonly coords: readonly [number, number];
  readonly signal: AbortSignal;
}): Promise<{ readonly value?: string | number; readonly properties?: Record<string, unknown> } | null> {
  const params = new URLSearchParams({
    geometry: JSON.stringify({ x: options.coords[0], y: options.coords[1], spatialReference: { wkid: 4326 } }),
    returnGeometry: "false",
    returnCatalogItems: "false",
    f: "json",
  });
  const res = await fetch(`${options.server}/rest/services/${options.service}/ImageServer/identify?${params}`, {
    signal: options.signal,
  });
  if (!res.ok) return null;
  return (await res.json()) as { value?: string | number; properties?: Record<string, unknown> };
}

function computeSightline(
  samples: readonly { readonly distanceMeters: number; readonly elevationMeters: number }[],
): boolean[] {
  if (samples.length === 0) return [];
  const observerElev = samples[0].elevationMeters + 2;
  let maxSlopeAngle = Number.NEGATIVE_INFINITY;
  return samples.map((sample, idx) => {
    if (idx === 0) return true;
    const dist = Math.max(1, sample.distanceMeters);
    const slopeAngle = (sample.elevationMeters - observerElev) / dist;
    if (slopeAngle >= maxSlopeAngle) {
      maxSlopeAngle = slopeAngle;
      return true;
    }
    return false;
  });
}

interface RawSamplePoint {
  readonly idx: number;
  readonly lng: number;
  readonly lat: number;
  readonly distanceMeters: number;
  readonly elevationMeters: number;
}

function summarizeTransectMetrics(rawSamples: readonly RawSamplePoint[], visibility: readonly boolean[]) {
  let peakMeters = 0;
  let minMeters = Number.POSITIVE_INFINITY;
  let totalAscentMeters = 0;
  let maxGradePercent = 0;
  let visibleCount = 0;

  const samples: TransectSample[] = rawSamples.map((cur, idx) => {
    let gradePercent = 0;
    if (idx > 0) {
      const prev = rawSamples[idx - 1];
      const deltaZ = cur.elevationMeters - prev.elevationMeters;
      const deltaD = Math.max(1, cur.distanceMeters - prev.distanceMeters);
      gradePercent = (deltaZ / deltaD) * 100;
      if (deltaZ > 0) totalAscentMeters += deltaZ;
      if (Math.abs(gradePercent) > maxGradePercent) maxGradePercent = Math.abs(gradePercent);
    }
    if (cur.elevationMeters > peakMeters) peakMeters = cur.elevationMeters;
    if (cur.elevationMeters < minMeters) minMeters = cur.elevationMeters;
    if (visibility[idx]) visibleCount += 1;
    return { ...cur, index: idx, gradePercent, visible: visibility[idx] };
  });

  return {
    samples,
    peakMeters,
    minMeters: Number.isFinite(minMeters) ? minMeters : 0,
    totalAscentMeters,
    maxGradePercent,
    lengthMeters: rawSamples[rawSamples.length - 1]?.distanceMeters ?? 0,
    visiblePercent: (visibleCount / samples.length) * 100,
  };
}

export async function sampleElevationTransect(options: {
  readonly server: string;
  readonly title: string;
  readonly startLabel: string;
  readonly endLabel: string;
  readonly start: readonly [number, number];
  readonly end: readonly [number, number];
  readonly signal: AbortSignal;
}): Promise<TransectProfile> {
  const t0 = performance.now();
  const points = Array.from({ length: TRANSECT_SAMPLE_COUNT }, (_, idx) => {
    const t = idx / (TRANSECT_SAMPLE_COUNT - 1);
    return [
      options.start[0] + (options.end[0] - options.start[0]) * t,
      options.start[1] + (options.end[1] - options.start[1]) * t,
    ] as const;
  });

  const responses = await Promise.all(
    points.map((coords) =>
      identifySingle({ server: options.server, service: "maui-terrain", coords, signal: options.signal }),
    ),
  );
  const rawSamples: RawSamplePoint[] = points.map((pt, idx) => {
    const res = responses[idx];
    const band = Number(res?.properties?.Band_1 ?? res?.value ?? 0);
    const elevationMeters = Number.isFinite(band) && res?.properties?.HasData !== false ? Math.max(0, band) : 0;
    const distanceMeters = idx === 0 ? 0 : haversineDistanceMeters(options.start, pt);
    return { idx, lng: pt[0], lat: pt[1], distanceMeters, elevationMeters };
  });

  const metrics = summarizeTransectMetrics(rawSamples, computeSightline(rawSamples));
  return {
    title: options.title,
    startLabel: options.startLabel,
    endLabel: options.endLabel,
    ...metrics,
    durationMs: performance.now() - t0,
  };
}

export async function probeMultiRasterPoint(options: {
  readonly server: string;
  readonly coords: readonly [number, number];
  readonly signal: AbortSignal;
}): Promise<PixelProbeReading> {
  const [dem, relief, imagery] = await Promise.all([
    identifySingle({
      server: options.server,
      service: "maui-terrain",
      coords: options.coords,
      signal: options.signal,
    }).catch(() => null),
    identifySingle({
      server: options.server,
      service: "maui-hillshade",
      coords: options.coords,
      signal: options.signal,
    }).catch(() => null),
    identifySingle({
      server: options.server,
      service: "maui-imagery",
      coords: options.coords,
      signal: options.signal,
    }).catch(() => null),
  ]);

  const demVal = Number(dem?.properties?.Band_1 ?? dem?.value);
  const elevationMeters = Number.isFinite(demVal) && dem?.properties?.HasData !== false ? Math.max(0, demVal) : null;
  const relVal = Number(relief?.properties?.Band_1 ?? relief?.value);
  const reliefIntensity = Number.isFinite(relVal) && relief?.properties?.HasData !== false ? Math.round(relVal) : null;

  let rgb: readonly [number, number, number] | null = null;
  if (imagery?.value && typeof imagery.value === "string") {
    const parts = imagery.value.split(",").map((s) => Number(s.trim()));
    if (parts.length >= 3 && parts.every((v) => Number.isFinite(v))) {
      rgb = [Math.round(parts[0]), Math.round(parts[1]), Math.round(parts[2])];
    }
  }
  return { lng: options.coords[0], lat: options.coords[1], elevationMeters, reliefIntensity, rgb };
}

export async function fetchIslandHypsometry(server: string, signal: AbortSignal): Promise<readonly HypsometryZone[]> {
  const res = await fetch(`${server}/rest/services/maui-terrain/ImageServer/histograms?f=json`, { signal });
  if (!res.ok) throw new Error(`Histogram HTTP ${res.status}`);
  const payload = (await res.json()) as {
    histograms?: Array<{ min?: number; max?: number; counts?: number[] }>;
  };
  const hist = payload.histograms?.[0];
  const counts = hist?.counts ?? [];
  const minVal = hist?.min ?? 0;
  const maxVal = hist?.max ?? 3047;
  const binSpan = counts.length > 0 ? (maxVal - minVal) / counts.length : 12;

  const zones = [
    { label: "Coastal Lowland", rangeLabel: "1–150 m", maxM: 150, color: "#1d8a6e", total: 0 },
    { label: "Foothills", rangeLabel: "150–600 m", maxM: 600, color: "#68a357", total: 0 },
    { label: "Montane Slope", rangeLabel: "600–1,200 m", maxM: 1200, color: "#c2a83e", total: 0 },
    { label: "Subalpine", rangeLabel: "1,200–2,200 m", maxM: 2200, color: "#c96f3b", total: 0 },
    { label: "Alpine Summit", rangeLabel: "2,200–3,047 m", maxM: 3200, color: "#9c4230", total: 0 },
  ];

  let landPixels = 0;
  for (let i = 1; i < counts.length; i += 1) {
    const elev = minVal + (i + 0.5) * binSpan;
    const count = counts[i] ?? 0;
    landPixels += count;
    const bucket = zones.find((z) => elev <= z.maxM) ?? zones[zones.length - 1];
    bucket.total += count;
  }
  const denom = Math.max(1, landPixels);
  return zones.map((z) => ({
    label: z.label,
    rangeLabel: z.rangeLabel,
    percent: (z.total / denom) * 100,
    color: z.color,
  }));
}
