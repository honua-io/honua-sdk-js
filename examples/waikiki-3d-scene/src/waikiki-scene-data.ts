import type { SceneBookmark } from "@honua/app-platform/scene-workspace";
import type * as maplibregl from "maplibre-gl";

export interface WaikikiBuildingSpec {
  readonly id: string;
  readonly name: string;
  readonly district: "Beachfront" | "Kalakaua" | "Kuhio" | "Ala Wai" | "Kapiolani";
  readonly lon: number;
  readonly lat: number;
  readonly widthM: number;
  readonly depthM: number;
  readonly heightM: number;
  readonly angleDeg: number;
}

export interface WaikikiCameraView {
  readonly id: string;
  readonly label: string;
  readonly center: readonly [number, number];
  readonly zoom: number;
  readonly pitch: number;
  readonly bearing: number;
  readonly heightM: number;
}

export const WAIKIKI_VIEWS: readonly WaikikiCameraView[] = [
  {
    id: "waikiki-skyline",
    label: "Waikīkī Beachfront Skyline",
    center: [-157.8268, 21.2768],
    zoom: 14.55,
    pitch: 62,
    bearing: 122,
    heightM: 420,
  },
  {
    id: "diamond-head",
    label: "Diamond Head (Lēʻahi) Crater",
    center: [-157.8058, 21.2622],
    zoom: 14.3,
    pitch: 58,
    bearing: -42,
    heightM: 560,
  },
  {
    id: "ala-wai-canal",
    label: "Ala Wai Canal & Towers",
    center: [-157.8285, 21.2816],
    zoom: 14.9,
    pitch: 56,
    bearing: 138,
    heightM: 340,
  },
  {
    id: "kapiolani-reef",
    label: "Kapiʻolani Reef Overview",
    center: [-157.8185, 21.2688],
    zoom: 13.8,
    pitch: 52,
    bearing: 28,
    heightM: 780,
  },
];

export const WAIKIKI_BOOKMARKS: readonly SceneBookmark[] = WAIKIKI_VIEWS.map((view) => ({
  id: view.id,
  label: view.label,
  projection: "EPSG:4326",
  verticalDatum: "EGM96",
  camera: {
    longitude: view.center[0],
    latitude: view.center[1],
    height: view.heightM,
    heading: ((view.bearing % 360) + 360) % 360,
    pitch: -Math.max(15, 90 - view.pitch),
    roll: 0,
  },
}));

const METERS_PER_DEG_LAT = 111_320;
const COS_WAIKIKI_LAT = Math.cos((21.276 * Math.PI) / 180);

function rotatedFootprint(spec: WaikikiBuildingSpec): [number, number][] {
  const rad = (spec.angleDeg * Math.PI) / 180;
  const hw = spec.widthM / 2;
  const hd = spec.depthM / 2;
  const corners: readonly (readonly [number, number])[] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
    [-hw, -hd],
  ];
  return corners.map(([dx, dy]) => {
    const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
    return [
      Number((spec.lon + rx / (METERS_PER_DEG_LAT * COS_WAIKIKI_LAT)).toFixed(6)),
      Number((spec.lat + ry / METERS_PER_DEG_LAT).toFixed(6)),
    ];
  });
}

function ellipseRing(
  center: readonly [number, number],
  radii: readonly [number, number],
  segments = 32,
): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= segments; i += 1) {
    const theta = (i / segments) * Math.PI * 2;
    const wobble = 1 + 0.06 * Math.sin(theta * 3) + 0.04 * Math.cos(theta * 5);
    ring.push([
      Number((center[0] + Math.cos(theta) * radii[0] * wobble).toFixed(6)),
      Number((center[1] + Math.sin(theta) * radii[1] * wobble).toFixed(6)),
    ]);
  }
  return ring;
}

const BUILDING_SPECS: readonly WaikikiBuildingSpec[] = [
  {
    id: "b01",
    name: "Kahanamoku Lagoon Tower",
    district: "Beachfront",
    lon: -157.8378,
    lat: 21.2819,
    widthM: 64,
    depthM: 34,
    heightM: 108,
    angleDeg: -36,
  },
  {
    id: "b02",
    name: "Duke Kahanamoku Pavilion",
    district: "Beachfront",
    lon: -157.8364,
    lat: 21.2809,
    widthM: 52,
    depthM: 30,
    heightM: 86,
    angleDeg: -36,
  },
  {
    id: "b03",
    name: "Fort DeRussy Hale Tower",
    district: "Beachfront",
    lon: -157.8342,
    lat: 21.2799,
    widthM: 56,
    depthM: 32,
    heightM: 94,
    angleDeg: -36,
  },
  {
    id: "b04",
    name: "Lewers Reef Resort",
    district: "Beachfront",
    lon: -157.8318,
    lat: 21.2784,
    widthM: 66,
    depthM: 36,
    heightM: 112,
    angleDeg: -38,
  },
  {
    id: "b05",
    name: "Helumoa Oceanfront Wing",
    district: "Beachfront",
    lon: -157.8299,
    lat: 21.2775,
    widthM: 74,
    depthM: 34,
    heightM: 98,
    angleDeg: -38,
  },
  {
    id: "b06",
    name: "Royal Grove Heritage Hotel",
    district: "Beachfront",
    lon: -157.8286,
    lat: 21.2768,
    widthM: 58,
    depthM: 42,
    heightM: 54,
    angleDeg: -38,
  },
  {
    id: "b07",
    name: "Moana Banyan Courtyard",
    district: "Beachfront",
    lon: -157.8266,
    lat: 21.2762,
    widthM: 68,
    depthM: 34,
    heightM: 66,
    angleDeg: -40,
  },
  {
    id: "b08",
    name: "Uluniu Surf Tower",
    district: "Beachfront",
    lon: -157.8251,
    lat: 21.2753,
    widthM: 52,
    depthM: 32,
    heightM: 118,
    angleDeg: -40,
  },
  {
    id: "b09",
    name: "Kaiulani Ocean Terrace",
    district: "Beachfront",
    lon: -157.8235,
    lat: 21.2744,
    widthM: 60,
    depthM: 34,
    heightM: 104,
    angleDeg: -40,
  },
  {
    id: "b10",
    name: "Kūhiō Beach Promenade",
    district: "Beachfront",
    lon: -157.8218,
    lat: 21.2735,
    widthM: 54,
    depthM: 30,
    heightM: 88,
    angleDeg: -42,
  },
  {
    id: "b11",
    name: "Kapahulu Breakwater Suites",
    district: "Beachfront",
    lon: -157.8202,
    lat: 21.2726,
    widthM: 48,
    depthM: 28,
    heightM: 74,
    angleDeg: -42,
  },
  {
    id: "b12",
    name: "Kalākaua Gateway Plaza",
    district: "Kalakaua",
    lon: -157.8352,
    lat: 21.2826,
    widthM: 58,
    depthM: 36,
    heightM: 96,
    angleDeg: -36,
  },
  {
    id: "b13",
    name: "Saratoga Trade Winds",
    district: "Kalakaua",
    lon: -157.8331,
    lat: 21.2814,
    widthM: 54,
    depthM: 34,
    heightM: 106,
    angleDeg: -38,
  },
  {
    id: "b14",
    name: "Beach Walk Galleria",
    district: "Kalakaua",
    lon: -157.8312,
    lat: 21.2803,
    widthM: 62,
    depthM: 34,
    heightM: 92,
    angleDeg: -38,
  },
  {
    id: "b15",
    name: "Royal Hawaiian Center",
    district: "Kalakaua",
    lon: -157.8292,
    lat: 21.2791,
    widthM: 78,
    depthM: 30,
    heightM: 44,
    angleDeg: -38,
  },
  {
    id: "b16",
    name: "Seaside Trade Tower",
    district: "Kalakaua",
    lon: -157.8277,
    lat: 21.2784,
    widthM: 48,
    depthM: 36,
    heightM: 122,
    angleDeg: -38,
  },
  {
    id: "b17",
    name: "International Marketplace",
    district: "Kalakaua",
    lon: -157.8261,
    lat: 21.2776,
    widthM: 72,
    depthM: 40,
    heightM: 58,
    angleDeg: -40,
  },
  {
    id: "b18",
    name: "Koa Avenue Residences",
    district: "Kalakaua",
    lon: -157.8244,
    lat: 21.2766,
    widthM: 50,
    depthM: 34,
    heightM: 114,
    angleDeg: -40,
  },
  {
    id: "b19",
    name: "Liliʻuokalani Twin Spire",
    district: "Kalakaua",
    lon: -157.8229,
    lat: 21.2757,
    widthM: 56,
    depthM: 34,
    heightM: 110,
    angleDeg: -40,
  },
  {
    id: "b20",
    name: "Ohua Coastal Tower",
    district: "Kalakaua",
    lon: -157.8213,
    lat: 21.2749,
    widthM: 52,
    depthM: 32,
    heightM: 96,
    angleDeg: -42,
  },
  {
    id: "b21",
    name: "Paoakalani Grand",
    district: "Kalakaua",
    lon: -157.8199,
    lat: 21.2741,
    widthM: 48,
    depthM: 32,
    heightM: 84,
    angleDeg: -42,
  },
  {
    id: "b22",
    name: "Kūhiō West Commons",
    district: "Kuhio",
    lon: -157.8337,
    lat: 21.2836,
    widthM: 56,
    depthM: 30,
    heightM: 82,
    angleDeg: -36,
  },
  {
    id: "b23",
    name: "Olohana Terrace",
    district: "Kuhio",
    lon: -157.8318,
    lat: 21.2825,
    widthM: 50,
    depthM: 30,
    heightM: 90,
    angleDeg: -38,
  },
  {
    id: "b24",
    name: "Nāhua Civic Lofts",
    district: "Kuhio",
    lon: -157.8297,
    lat: 21.2812,
    widthM: 52,
    depthM: 32,
    heightM: 102,
    angleDeg: -38,
  },
  {
    id: "b25",
    name: "Walina Sky Suites",
    district: "Kuhio",
    lon: -157.8279,
    lat: 21.2802,
    widthM: 50,
    depthM: 30,
    heightM: 108,
    angleDeg: -38,
  },
  {
    id: "b26",
    name: "Kānekapōlei Heights",
    district: "Kuhio",
    lon: -157.8262,
    lat: 21.2793,
    widthM: 54,
    depthM: 32,
    heightM: 94,
    angleDeg: -40,
  },
  {
    id: "b27",
    name: "Cleghorn Palms",
    district: "Kuhio",
    lon: -157.8245,
    lat: 21.2783,
    widthM: 48,
    depthM: 30,
    heightM: 86,
    angleDeg: -40,
  },
  {
    id: "b28",
    name: "Tusitala Banyan Court",
    district: "Kuhio",
    lon: -157.8227,
    lat: 21.2774,
    widthM: 52,
    depthM: 30,
    heightM: 98,
    angleDeg: -40,
  },
  {
    id: "b29",
    name: "Kūhiō East Pavilion",
    district: "Kuhio",
    lon: -157.8208,
    lat: 21.2764,
    widthM: 50,
    depthM: 28,
    heightM: 78,
    angleDeg: -42,
  },
  {
    id: "b30",
    name: "Ala Wai Harbor View",
    district: "Ala Wai",
    lon: -157.8355,
    lat: 21.2852,
    widthM: 58,
    depthM: 28,
    heightM: 92,
    angleDeg: -35,
  },
  {
    id: "b31",
    name: "McCully Canal Tower",
    district: "Ala Wai",
    lon: -157.8332,
    lat: 21.2845,
    widthM: 54,
    depthM: 28,
    heightM: 104,
    angleDeg: -36,
  },
  {
    id: "b32",
    name: "Niu Canal Residences",
    district: "Ala Wai",
    lon: -157.8309,
    lat: 21.2835,
    widthM: 56,
    depthM: 28,
    heightM: 112,
    angleDeg: -37,
  },
  {
    id: "b33",
    name: "Seaside Canal Pointe",
    district: "Ala Wai",
    lon: -157.8286,
    lat: 21.2823,
    widthM: 54,
    depthM: 28,
    heightM: 100,
    angleDeg: -38,
  },
  {
    id: "b34",
    name: "Aloha Kai Canal",
    district: "Ala Wai",
    lon: -157.8264,
    lat: 21.2812,
    widthM: 58,
    depthM: 28,
    heightM: 96,
    angleDeg: -39,
  },
  {
    id: "b35",
    name: "Liliʻuokalani Canal View",
    district: "Ala Wai",
    lon: -157.8241,
    lat: 21.28,
    widthM: 54,
    depthM: 28,
    heightM: 88,
    angleDeg: -40,
  },
  {
    id: "b36",
    name: "Ala Wai Promenade East",
    district: "Ala Wai",
    lon: -157.8218,
    lat: 21.2788,
    widthM: 52,
    depthM: 28,
    heightM: 80,
    angleDeg: -41,
  },
  {
    id: "b37",
    name: "Kapahulu Canal Landing",
    district: "Ala Wai",
    lon: -157.8194,
    lat: 21.2775,
    widthM: 50,
    depthM: 28,
    heightM: 72,
    angleDeg: -42,
  },
  {
    id: "b38",
    name: "Honolulu Zoo Entry Pavilion",
    district: "Kapiolani",
    lon: -157.8186,
    lat: 21.2715,
    widthM: 46,
    depthM: 28,
    heightM: 18,
    angleDeg: -35,
  },
  {
    id: "b39",
    name: "Waikīkī Shell Amphitheater",
    district: "Kapiolani",
    lon: -157.8172,
    lat: 21.2686,
    widthM: 56,
    depthM: 44,
    heightM: 24,
    angleDeg: -22,
  },
  {
    id: "b40",
    name: "Waikīkī Aquarium Hall",
    district: "Kapiolani",
    lon: -157.8215,
    lat: 21.2659,
    widthM: 44,
    depthM: 24,
    heightM: 16,
    angleDeg: -48,
  },
  {
    id: "b41",
    name: "Sans Souci Coastal Suites",
    district: "Kapiolani",
    lon: -157.8206,
    lat: 21.2643,
    widthM: 42,
    depthM: 26,
    heightM: 56,
    angleDeg: -46,
  },
  {
    id: "b42",
    name: "Gold Coast Reef Tower",
    district: "Kapiolani",
    lon: -157.8195,
    lat: 21.2625,
    widthM: 40,
    depthM: 26,
    heightM: 64,
    angleDeg: -45,
  },
  {
    id: "b43",
    name: "Kaimana Oceanfront",
    district: "Kapiolani",
    lon: -157.8184,
    lat: 21.2608,
    widthM: 38,
    depthM: 24,
    heightM: 52,
    angleDeg: -44,
  },
  {
    id: "b44",
    name: "Diamond Head Lighthouse",
    district: "Kapiolani",
    lon: -157.8099,
    lat: 21.2554,
    widthM: 16,
    depthM: 16,
    heightM: 28,
    angleDeg: 0,
  },
  {
    id: "b45",
    name: "Lēʻahi Summit Overlook",
    district: "Kapiolani",
    lon: -157.8112,
    lat: 21.2618,
    widthM: 20,
    depthM: 16,
    heightM: 14,
    angleDeg: 18,
  },
  {
    id: "b46",
    name: "Ala Moana Yacht Basin Club",
    district: "Beachfront",
    lon: -157.8404,
    lat: 21.2843,
    widthM: 52,
    depthM: 28,
    heightM: 46,
    angleDeg: -30,
  },
];

export function buildWaikikiBuildings(): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  return {
    type: "FeatureCollection",
    features: BUILDING_SPECS.map((spec) => ({
      type: "Feature",
      properties: {
        id: spec.id,
        name: spec.name,
        district: spec.district,
        height: spec.heightM,
        min_height: 0,
      },
      geometry: { type: "Polygon", coordinates: [rotatedFootprint(spec)] },
    })),
  };
}

export function buildDiamondHeadRelief(): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  const center: readonly [number, number] = [-157.8058, 21.2618];
  const bands: readonly {
    readonly id: string;
    readonly rx: number;
    readonly ry: number;
    readonly height: number;
    readonly color: string;
  }[] = [
    { id: "dh-apron", rx: 0.0112, ry: 0.0094, height: 38, color: "#3d6b52" },
    { id: "dh-slope-1", rx: 0.0094, ry: 0.0079, height: 84, color: "#527557" },
    { id: "dh-slope-2", rx: 0.0079, ry: 0.0066, height: 138, color: "#6d805c" },
    { id: "dh-slope-3", rx: 0.0066, ry: 0.0055, height: 188, color: "#888c66" },
    { id: "dh-rim", rx: 0.0057, ry: 0.0047, height: 232, color: "#a49a74" },
    { id: "dh-crater", rx: 0.0041, ry: 0.0034, height: 64, color: "#4e6d4d" },
  ];
  return {
    type: "FeatureCollection",
    features: bands.map((band) => ({
      type: "Feature",
      properties: { id: band.id, height: band.height, min_height: 0, color: band.color },
      geometry: { type: "Polygon", coordinates: [ellipseRing(center, [band.rx, band.ry], 36)] },
    })),
  };
}

function polygonCollection(
  entries: readonly { readonly name: string; readonly ring: readonly (readonly [number, number])[] }[],
): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: entries.map((entry) => ({
      type: "Feature",
      properties: { name: entry.name },
      geometry: { type: "Polygon", coordinates: [entry.ring.map(([lon, lat]) => [lon, lat])] },
    })),
  };
}

function lineCollection(
  entries: readonly { readonly name: string; readonly path: readonly (readonly [number, number])[] }[],
): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: entries.map((entry) => ({
      type: "Feature",
      properties: { name: entry.name },
      geometry: { type: "LineString", coordinates: entry.path.map(([lon, lat]) => [lon, lat]) },
    })),
  };
}

const REEF_RING: readonly (readonly [number, number])[] = [
  [-157.848, 21.281],
  [-157.838, 21.278],
  [-157.828, 21.272],
  [-157.822, 21.264],
  [-157.816, 21.255],
  [-157.805, 21.251],
  [-157.809, 21.246],
  [-157.823, 21.252],
  [-157.834, 21.263],
  [-157.846, 21.273],
  [-157.852, 21.278],
  [-157.848, 21.281],
];
const BEACH_RING: readonly (readonly [number, number])[] = [
  [-157.84, 21.282],
  [-157.835, 21.279],
  [-157.826, 21.275],
  [-157.821, 21.271],
  [-157.82, 21.264],
  [-157.817, 21.259],
  [-157.819, 21.258],
  [-157.822, 21.264],
  [-157.823, 21.271],
  [-157.828, 21.274],
  [-157.837, 21.278],
  [-157.841, 21.281],
  [-157.84, 21.282],
];
const CANAL_RING: readonly (readonly [number, number])[] = [
  [-157.842, 21.287],
  [-157.834, 21.287],
  [-157.825, 21.282],
  [-157.816, 21.277],
  [-157.817, 21.276],
  [-157.826, 21.281],
  [-157.835, 21.286],
  [-157.842, 21.286],
  [-157.842, 21.287],
];
const FLOOD_RING: readonly (readonly [number, number])[] = [
  [-157.841, 21.283],
  [-157.834, 21.28],
  [-157.825, 21.276],
  [-157.819, 21.271],
  [-157.819, 21.263],
  [-157.822, 21.264],
  [-157.823, 21.272],
  [-157.829, 21.276],
  [-157.837, 21.279],
  [-157.842, 21.281],
  [-157.841, 21.283],
];
const PARK_ENTRIES = [
  {
    name: "Kapiʻolani Park",
    ring: [
      [-157.821, 21.272],
      [-157.814, 21.274],
      [-157.811, 21.266],
      [-157.818, 21.263],
      [-157.821, 21.272],
    ],
  },
  {
    name: "Fort DeRussy Park",
    ring: [
      [-157.837, 21.281],
      [-157.833, 21.282],
      [-157.831, 21.279],
      [-157.835, 21.278],
      [-157.837, 21.281],
    ],
  },
  {
    name: "Ala Wai Golf Course",
    ring: [
      [-157.831, 21.287],
      [-157.818, 21.281],
      [-157.821, 21.277],
      [-157.833, 21.284],
      [-157.831, 21.287],
    ],
  },
] as const;
const ROAD_ENTRIES = [
  {
    name: "Kalākaua Ave",
    path: [
      [-157.839, 21.284],
      [-157.832, 21.28],
      [-157.825, 21.276],
      [-157.818, 21.271],
      [-157.817, 21.263],
    ],
  },
  {
    name: "Kūhiō Ave",
    path: [
      [-157.836, 21.284],
      [-157.829, 21.28],
      [-157.822, 21.276],
      [-157.818, 21.273],
    ],
  },
  {
    name: "Ala Wai Blvd",
    path: [
      [-157.84, 21.286],
      [-157.833, 21.285],
      [-157.824, 21.281],
      [-157.817, 21.277],
    ],
  },
  {
    name: "Diamond Head Rd",
    path: [
      [-157.818, 21.263],
      [-157.815, 21.258],
      [-157.808, 21.255],
      [-157.798, 21.258],
    ],
  },
] as const;

export function buildWaikikiLandscape(): Readonly<Record<string, GeoJSON.FeatureCollection>> {
  return {
    reef: polygonCollection([{ name: "Waikīkī Fringing Reef", ring: REEF_RING }]),
    beach: polygonCollection([{ name: "Waikīkī Beach", ring: BEACH_RING }]),
    canal: polygonCollection([{ name: "Ala Wai Canal", ring: CANAL_RING }]),
    parks: polygonCollection(PARK_ENTRIES),
    roads: lineCollection(ROAD_ENTRIES),
    flood: polygonCollection([{ name: "1m King-Tide Surge Envelope", ring: FLOOD_RING }]),
  };
}

export type SceneAtmosphereId = "twilight" | "daylight" | "topo";

export function applyAtmosphere(map: maplibregl.Map, atmosphere: SceneAtmosphereId): void {
  const palettes: Record<SceneAtmosphereId, { readonly ocean: string; readonly land: string; readonly reef: string }> =
    {
      twilight: { ocean: "#082035", land: "#162d3d", reef: "#14b8a6" },
      daylight: { ocean: "#0f4c75", land: "#d9d4c4", reef: "#2dd4bf" },
      topo: { ocean: "#0c3547", land: "#253b34", reef: "#38bdf8" },
    };
  const colors = palettes[atmosphere];
  if (map.getLayer("background")) map.setPaintProperty("background", "background-color", colors.ocean);
  if (map.getLayer("honua-offline-land-fill"))
    map.setPaintProperty("honua-offline-land-fill", "fill-color", colors.land);
  if (map.getLayer("waikiki-reef-fill")) map.setPaintProperty("waikiki-reef-fill", "fill-color", colors.reef);
}
