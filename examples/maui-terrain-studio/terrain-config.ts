import type { BBox } from "geojson";

export type LensId = "relief" | "hypsometric" | "sunshade" | "satellite" | "aspect";
export type DoorId = "ogc" | "imageserver";
export type Tone = "pending" | "ok" | "warn" | "error";
export type ThemeMode = "light" | "dark";

export interface SunSettings {
  readonly azimuth: number;
  readonly altitude: number;
  readonly zFactor: number;
}

export interface LensSpec {
  readonly id: LensId;
  readonly label: string;
  readonly shortMeta: string;
  readonly service: "maui-hillshade" | "maui-terrain" | "maui-imagery";
  readonly ogcCollectionId: "7" | "8" | "9";
  readonly supportsOgcRender: boolean;
}

export interface TransectPreset {
  readonly id: string;
  readonly label: string;
  readonly title: string;
  readonly startLabel: string;
  readonly endLabel: string;
  readonly start: readonly [number, number];
  readonly end: readonly [number, number];
  readonly bbox: BBox;
  readonly center: [number, number];
  readonly zoom: number;
}

export interface TransectSample {
  readonly index: number;
  readonly lng: number;
  readonly lat: number;
  readonly distanceMeters: number;
  readonly elevationMeters: number;
  readonly gradePercent: number;
  readonly visible: boolean;
}

export interface TransectProfile {
  readonly title: string;
  readonly startLabel: string;
  readonly endLabel: string;
  readonly samples: readonly TransectSample[];
  readonly peakMeters: number;
  readonly minMeters: number;
  readonly totalAscentMeters: number;
  readonly maxGradePercent: number;
  readonly lengthMeters: number;
  readonly visiblePercent: number;
  readonly durationMs: number;
}

export const DEFAULT_SERVER = "https://demo.honua.io";
export const FEET_PER_METER = 3.280839895;
export const TRANSECT_SAMPLE_COUNT = 16;
export const RASTER_WIDTH = 512;
export const RASTER_HEIGHT = 384;
const MERCATOR_ORIGIN = 20037508.34;

export const HYPSOMETRIC_COLORMAP: readonly (readonly [number, number, number, number])[] = [
  [0, 24, 78, 108],
  [50, 44, 122, 104],
  [300, 92, 152, 92],
  [850, 178, 168, 96],
  [1500, 206, 134, 76],
  [2250, 172, 86, 62],
  [3050, 246, 242, 236],
];

export const LENSES: Readonly<Record<LensId, LensSpec>> = {
  relief: {
    id: "relief",
    label: "20 m Relief",
    shortMeta: "20 m Relief · OGC Maps",
    service: "maui-hillshade",
    ogcCollectionId: "7",
    supportsOgcRender: true,
  },
  hypsometric: {
    id: "hypsometric",
    label: "Hypsometric DEM",
    shortMeta: "80 m DEM · Colormap",
    service: "maui-terrain",
    ogcCollectionId: "8",
    supportsOgcRender: false,
  },
  sunshade: {
    id: "sunshade",
    label: "Live Sun Shade",
    shortMeta: "80 m DEM · Dynamic Sun",
    service: "maui-terrain",
    ogcCollectionId: "8",
    supportsOgcRender: false,
  },
  satellite: {
    id: "satellite",
    label: "20 m Satellite",
    shortMeta: "20 m RGB · OGC Maps",
    service: "maui-imagery",
    ogcCollectionId: "9",
    supportsOgcRender: true,
  },
  aspect: {
    id: "aspect",
    label: "Slope Aspect",
    shortMeta: "80 m DEM · Orientation",
    service: "maui-terrain",
    ogcCollectionId: "8",
    supportsOgcRender: false,
  },
};

export const TRANSECTS: readonly TransectPreset[] = [
  {
    id: "haleakala-crater",
    label: "Haleakalā Crater",
    title: "Haleakalā Crater · Puʻu ʻUlaʻula to Kaupō Rim",
    startLabel: "Red Hill Summit",
    endLabel: "Palikū Rim",
    start: [-156.2533, 20.7097],
    end: [-156.142, 20.722],
    bbox: [-156.37, 20.64, -156.05, 20.8],
    center: [-156.21, 20.72],
    zoom: 11.4,
  },
  {
    id: "west-maui",
    label: "West Maui · ʻĪao",
    title: "Mauna Kahalawai · Olowalu to Puʻu Kukui to Wailuku",
    startLabel: "West Flank",
    endLabel: "Wailuku Ridge",
    start: [-156.655, 20.885],
    end: [-156.515, 20.892],
    bbox: [-156.72, 20.81, -156.45, 21.01],
    center: [-156.585, 20.9],
    zoom: 11.5,
  },
  {
    id: "summit-drive",
    label: "Sea to Summit",
    title: "Kahului Bay to Haleakalā Summit (0 m → 3,044 m)",
    startLabel: "Kahului Coast",
    endLabel: "Haleakalā Summit",
    start: [-156.458, 20.895],
    end: [-156.2533, 20.7097],
    bbox: [-156.52, 20.66, -156.18, 20.94],
    center: [-156.35, 20.805],
    zoom: 10.9,
  },
  {
    id: "hana-cliffs",
    label: "Hāna Coast",
    title: "East Maui Windward Flank · Koʻolau Ridge to Hāna Bay",
    startLabel: "Koʻolau Rim",
    endLabel: "Hāna Coast",
    start: [-156.165, 20.755],
    end: [-155.988, 20.757],
    bbox: [-156.24, 20.65, -155.96, 20.86],
    center: [-156.095, 20.76],
    zoom: 11.4,
  },
  {
    id: "molokai-pali",
    label: "Molokaʻi Pali",
    title: "Molokaʻi Sea Cliffs · Kalaupapa to Kamakou to South Reef",
    startLabel: "Kalaupapa",
    endLabel: "South Reef",
    start: [-156.982, 21.202],
    end: [-156.925, 21.062],
    bbox: [-157.16, 21.03, -156.76, 21.23],
    center: [-156.955, 21.13],
    zoom: 11.3,
  },
  {
    id: "lanaihale",
    label: "Lānaʻihale",
    title: "Lānaʻi Profile · Kaumalapau to Lānaʻihale Cloud Ridge",
    startLabel: "Kaumalapau",
    endLabel: "East Slope",
    start: [-156.985, 20.785],
    end: [-156.835, 20.822],
    bbox: [-157.05, 20.72, -156.79, 20.93],
    center: [-156.92, 20.825],
    zoom: 11.5,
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

export function lngToMercatorX(lng: number): number {
  return (lng * MERCATOR_ORIGIN) / 180;
}

export function latToMercatorY(lat: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  return (Math.log(Math.tan(((90 + clamped) * Math.PI) / 360)) * MERCATOR_ORIGIN) / Math.PI;
}

export function bboxToMercatorParam(bbox: BBox): string {
  const [w, s, e, n] = bbox;
  return [lngToMercatorX(w), latToMercatorY(s), lngToMercatorX(e), latToMercatorY(n)]
    .map((v) => v.toFixed(2))
    .join(",");
}

export function buildProfileCsv(profile: TransectProfile): string {
  const header = "sample,lng,lat,distance_m,elevation_m,elevation_ft,grade_pct,line_of_sight_visible";
  const rows = profile.samples.map((s) =>
    [
      s.index + 1,
      s.lng.toFixed(5),
      s.lat.toFixed(5),
      Math.round(s.distanceMeters),
      s.elevationMeters.toFixed(1),
      (s.elevationMeters * FEET_PER_METER).toFixed(1),
      s.gradePercent.toFixed(1),
      s.visible ? "true" : "false",
    ].join(","),
  );
  return [header, ...rows].join("\n");
}

export function buildProfileGeoJson(profile: TransectProfile): string {
  const fc = {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {
          title: profile.title,
          peak_m: Number(profile.peakMeters.toFixed(1)),
          ascent_m: Number(profile.totalAscentMeters.toFixed(1)),
          length_m: Math.round(profile.lengthMeters),
          visible_pct: Math.round(profile.visiblePercent),
        },
        geometry: {
          type: "LineString",
          coordinates: profile.samples.map((s) => [s.lng, s.lat, Number(s.elevationMeters.toFixed(1))]),
        },
      },
    ],
  };
  return JSON.stringify(fc, null, 2);
}
