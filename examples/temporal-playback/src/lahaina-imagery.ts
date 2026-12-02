export interface LahainaMilestone {
  readonly id: string;
  readonly dateIso: string;
  readonly label: string;
  readonly subtitle: string;
  readonly ndviIndex: number;
  readonly corridorRecoveryPct: number;
  readonly vegFactor: number;
  readonly scarFactor: number;
}

export const LAHAINA_CENTER: [number, number] = [-156.6825, 20.8783];

/** West Maui / Lahaina satellite orthophoto corner coordinates [TL, TR, BR, BL] filling the entire channel-to-ridge viewport. */
export const LAHAINA_IMAGE_COORDS: [[number, number], [number, number], [number, number], [number, number]] = [
  [-156.785, 20.965],
  [-156.575, 20.965],
  [-156.575, 20.795],
  [-156.785, 20.795],
];

export interface LahainaLandmark {
  readonly name: string;
  readonly lon: number;
  readonly lat: number;
  readonly kind: "coastal" | "corridor" | "upland";
}

export const LAHAINA_LANDMARKS: readonly LahainaLandmark[] = [
  { name: "Lahaina Harbor", lon: -156.6788, lat: 20.8719, kind: "coastal" },
  { name: "Front Street", lon: -156.6822, lat: 20.8808, kind: "corridor" },
  { name: "Kahoma Stream", lon: -156.6865, lat: 20.8884, kind: "corridor" },
  { name: "Puʻu Kukui Slopes", lon: -156.632, lat: 20.892, kind: "upland" },
  { name: "Auʻau Channel", lon: -156.718, lat: 20.869, kind: "coastal" },
];

export const LAHAINA_MILESTONES: readonly LahainaMilestone[] = [
  {
    id: "baseline-2023-07",
    dateIso: "2023-07-15",
    label: "Jul 2023 · Baseline",
    subtitle: "Pre-event West Maui coastal canopy & Front Street corridor (illustrative Sentinel-2 L2A)",
    ndviIndex: 0.68,
    corridorRecoveryPct: 100,
    vegFactor: 1.0,
    scarFactor: 0.0,
  },
  {
    id: "assess-2023-09",
    dateIso: "2023-09-10",
    label: "Sep 2023 · Assessment",
    subtitle: "Initial post-event coastal corridor mapping & harbor infrastructure baseline",
    ndviIndex: 0.24,
    corridorRecoveryPct: 14,
    vegFactor: 0.18,
    scarFactor: 0.92,
  },
  {
    id: "stabilize-2024-03",
    dateIso: "2024-03-15",
    label: "Mar 2024 · Stabilization",
    subtitle: "Honoapiʻilani access restoration, watershed stabilization & coastal clearing",
    ndviIndex: 0.36,
    corridorRecoveryPct: 38,
    vegFactor: 0.42,
    scarFactor: 0.62,
  },
  {
    id: "regrowth-2024-11",
    dateIso: "2024-11-01",
    label: "Nov 2024 · Regrowth",
    subtitle: "Upland stream valley regrowth & shoreline greenbelt revegetation",
    ndviIndex: 0.49,
    corridorRecoveryPct: 62,
    vegFactor: 0.68,
    scarFactor: 0.34,
  },
  {
    id: "recovery-2025-08",
    dateIso: "2025-08-15",
    label: "Aug 2025 · Recovery",
    subtitle: "Sustained canopy recovery, harbor rebuild & West Maui corridor milestones",
    ndviIndex: 0.61,
    corridorRecoveryPct: 84,
    vegFactor: 0.88,
    scarFactor: 0.14,
  },
];

function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shorelineX(uY: number): number {
  return 0.43 + 0.065 * Math.sin(uY * 4.2 + 0.6) + 0.028 * Math.cos(uY * 11.0);
}

function drawOceanAndReef(ctx: CanvasRenderingContext2D, size: number): void {
  const ocean = ctx.createLinearGradient(0, 0, size * 0.55, size * 0.4);
  ocean.addColorStop(0, "#082940");
  ocean.addColorStop(0.55, "#0d4a6b");
  ocean.addColorStop(0.84, "#157a8c");
  ocean.addColorStop(1, "#2cb3b0");
  ctx.fillStyle = ocean;
  ctx.fillRect(0, 0, size, size);

  ctx.beginPath();
  ctx.moveTo(0, 0);
  for (let y = 0; y <= size; y += 8) {
    const sx = shorelineX(y / size) * size;
    ctx.lineTo(sx - 26, y);
  }
  ctx.lineTo(0, size);
  ctx.closePath();
  ctx.fillStyle = "rgba(7, 36, 58, 0.45)";
  ctx.fill();
}

function drawLandTerrain(ctx: CanvasRenderingContext2D, size: number, milestone: LahainaMilestone): void {
  ctx.beginPath();
  ctx.moveTo(size, 0);
  for (let y = 0; y <= size; y += 6) {
    ctx.lineTo(shorelineX(y / size) * size, y);
  }
  ctx.lineTo(size, size);
  ctx.closePath();

  const land = ctx.createLinearGradient(size * 0.42, 0, size, 0);
  const lushG = Math.round(78 + milestone.vegFactor * 44);
  const lushR = Math.round(68 - milestone.vegFactor * 26);
  land.addColorStop(0, "#d8c7a3");
  land.addColorStop(0.05, "#a8987b");
  land.addColorStop(0.24, `rgb(${lushR + 28}, ${lushG - 6}, 54)`);
  land.addColorStop(0.62, `rgb(${lushR}, ${lushG}, 46)`);
  land.addColorStop(1, "#1e4229");
  ctx.fillStyle = land;
  ctx.fill();
}

function drawCoastalLine(
  ctx: CanvasRenderingContext2D,
  size: number,
  style: { readonly offsetPx: number; readonly stepPx: number; readonly stroke: string; readonly width: number },
): void {
  ctx.beginPath();
  for (let y = 0; y <= size; y += style.stepPx) {
    const sx = shorelineX(y / size) * size + style.offsetPx;
    if (y === 0) ctx.moveTo(sx, y);
    else ctx.lineTo(sx, y);
  }
  ctx.strokeStyle = style.stroke;
  ctx.lineWidth = style.width;
  ctx.stroke();
}

function drawRidgesAndCorridor(ctx: CanvasRenderingContext2D, size: number, milestone: LahainaMilestone): void {
  const rand = mulberry32(808);
  for (let i = 0; i < 18; i += 1) {
    const startY = (i / 18) * size;
    ctx.beginPath();
    ctx.moveTo(size * (0.58 + rand() * 0.08), startY);
    ctx.quadraticCurveTo(size * 0.78, startY + (rand() - 0.5) * 48, size, startY + (rand() - 0.5) * 90);
    ctx.strokeStyle = i % 2 === 0 ? "rgba(12, 30, 18, 0.28)" : "rgba(182, 224, 174, 0.14)";
    ctx.lineWidth = 6 + rand() * 14;
    ctx.stroke();
  }
  if (milestone.scarFactor > 0.05) {
    const zone = ctx.createRadialGradient(size * 0.49, size * 0.53, 8, size * 0.49, size * 0.53, size * 0.16);
    zone.addColorStop(0, `rgba(110, 96, 84, ${0.72 * milestone.scarFactor})`);
    zone.addColorStop(0.6, `rgba(138, 122, 102, ${0.46 * milestone.scarFactor})`);
    zone.addColorStop(1, "rgba(138, 122, 102, 0)");
    ctx.fillStyle = zone;
    ctx.fillRect(size * 0.34, size * 0.32, size * 0.34, size * 0.42);
  }
  drawCoastalLine(ctx, size, { offsetPx: 1, stepPx: 8, stroke: "rgba(241, 249, 252, 0.65)", width: 2.2 });
  drawCoastalLine(ctx, size, { offsetPx: 24, stepPx: 10, stroke: "rgba(226, 232, 240, 0.42)", width: 2 });
}

const sceneCache = new Map<string, string>();

/** Synthesize a deterministic multi-date West Maui satellite-style orthophoto data URL. */
export function renderLahainaSceneDataUrl(milestone: LahainaMilestone): string {
  const cached = sceneCache.get(milestone.id);
  if (cached) return cached;
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  drawOceanAndReef(ctx, size);
  drawLandTerrain(ctx, size, milestone);
  drawRidgesAndCorridor(ctx, size, milestone);
  const url = canvas.toDataURL("image/png");
  sceneCache.set(milestone.id, url);
  return url;
}

export interface RecoveryPointFeature {
  readonly type: "Feature";
  readonly id: number;
  readonly properties: {
    readonly id: number;
    readonly time: number;
    readonly ndvi: number;
    readonly zone: string;
  };
  readonly geometry: { readonly type: "Point"; readonly coordinates: [number, number] };
}

/** Deterministic West Maui temporal corridor monitoring observations aligned to the 5 milestones. */
export function buildLahainaMonitoringFixture(): {
  readonly type: "FeatureCollection";
  readonly features: RecoveryPointFeature[];
} {
  const rand = mulberry32(2025);
  const zones = ["Front Street", "Lahaina Harbor", "Kahoma Stream", "Wahikuli Terrace", "Kauaʻula Valley"];
  const features: RecoveryPointFeature[] = [];
  let id = 1;
  for (const milestone of LAHAINA_MILESTONES) {
    const ts = Date.parse(`${milestone.dateIso}T12:00:00Z`);
    for (let i = 0; i < 36; i += 1) {
      const lat = 20.858 + rand() * 0.044;
      const shoreLng = -156.685 + Math.sin((lat - 20.85) * 40) * 0.004;
      const lng = shoreLng + 0.002 + rand() * 0.022;
      const ndvi = Math.max(0.08, Math.min(0.88, Number((milestone.ndviIndex + (rand() - 0.5) * 0.22).toFixed(2))));
      features.push({
        type: "Feature",
        id,
        properties: { id, time: ts, ndvi, zone: zones[i % zones.length] ?? "West Maui" },
        geometry: { type: "Point", coordinates: [Number(lng.toFixed(5)), Number(lat.toFixed(5))] },
      });
      id += 1;
    }
  }
  return { type: "FeatureCollection", features };
}
