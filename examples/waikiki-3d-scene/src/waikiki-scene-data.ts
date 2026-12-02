import type { SceneBookmark } from "@honua/app-platform/scene-workspace";
import type * as maplibregl from "maplibre-gl";
import { WAIKIKI_BUILDING_TUPLES, type WaikikiDistrict } from "./waikiki-buildings.js";

export interface WaikikiBuildingSpec {
  readonly id: string;
  readonly name: string;
  readonly district: WaikikiDistrict;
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
    center: [-157.8265, 21.2755],
    zoom: 14.35,
    pitch: 64,
    bearing: 126,
    heightM: 420,
  },
  {
    id: "diamond-head",
    label: "Diamond Head (Lēʻahi) Crater",
    center: [-157.8058, 21.2622],
    zoom: 14.2,
    pitch: 62,
    bearing: -42,
    heightM: 560,
  },
  {
    id: "ala-wai-canal",
    label: "Ala Wai Canal & Towers",
    center: [-157.8285, 21.2816],
    zoom: 14.8,
    pitch: 58,
    bearing: 138,
    heightM: 340,
  },
  {
    id: "kapiolani-reef",
    label: "Kapiʻolani Reef Overview",
    center: [-157.8185, 21.2688],
    zoom: 13.8,
    pitch: 54,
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

export function buildWaikikiBuildings(): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  return {
    type: "FeatureCollection",
    features: WAIKIKI_BUILDING_TUPLES.map(([id, name, district, lon, lat, widthM, depthM, heightM, angleDeg]) => ({
      type: "Feature",
      properties: { id, name, district, height: heightM, min_height: 0 },
      geometry: {
        type: "Polygon",
        coordinates: [rotatedFootprint({ id, name, district, lon, lat, widthM, depthM, heightM, angleDeg })],
      },
    })),
  };
}

export function buildDiamondHeadRelief(): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  const center: [number, number] = [-157.8058, 21.2618];
  const bands = [
    { id: "dh-base", rx: 0.0115, ry: 0.0092, height: 48, color: "#3d5e48" },
    { id: "dh-mid", rx: 0.0092, ry: 0.0074, height: 112, color: "#527154" },
    { id: "dh-upper", rx: 0.0072, ry: 0.0058, height: 176, color: "#768762" },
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

function pairs(flat: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i]!, flat[i + 1]!]);
  return out;
}

const REEF_RING = pairs([
  -157.848, 21.281, -157.838, 21.278, -157.828, 21.272, -157.822, 21.264, -157.816, 21.255, -157.805, 21.251, -157.809,
  21.246, -157.823, 21.252, -157.834, 21.263, -157.846, 21.273, -157.852, 21.278, -157.848, 21.281,
]);
const BEACH_RING = pairs([
  -157.84, 21.282, -157.835, 21.279, -157.826, 21.275, -157.821, 21.271, -157.82, 21.264, -157.817, 21.259, -157.819,
  21.258, -157.822, 21.264, -157.823, 21.271, -157.828, 21.274, -157.837, 21.278, -157.841, 21.281, -157.84, 21.282,
]);
const CANAL_RING = pairs([
  -157.842, 21.287, -157.834, 21.287, -157.825, 21.282, -157.816, 21.277, -157.817, 21.276, -157.826, 21.281, -157.835,
  21.286, -157.842, 21.286, -157.842, 21.287,
]);
const FLOOD_RING = pairs([
  -157.841, 21.283, -157.834, 21.28, -157.825, 21.276, -157.819, 21.271, -157.819, 21.263, -157.822, 21.264, -157.823,
  21.272, -157.829, 21.276, -157.837, 21.279, -157.842, 21.281, -157.841, 21.283,
]);

const PARK_ENTRIES = [
  {
    name: "Kapiʻolani Park",
    ring: pairs([-157.821, 21.272, -157.814, 21.274, -157.811, 21.266, -157.818, 21.263, -157.821, 21.272]),
  },
  {
    name: "Fort DeRussy Park",
    ring: pairs([-157.837, 21.281, -157.833, 21.282, -157.831, 21.279, -157.835, 21.278, -157.837, 21.281]),
  },
  {
    name: "Ala Wai Golf Course",
    ring: pairs([-157.831, 21.287, -157.818, 21.281, -157.821, 21.277, -157.833, 21.284, -157.831, 21.287]),
  },
] as const;

const ROAD_ENTRIES = [
  {
    name: "Kalākaua Ave",
    path: pairs([-157.839, 21.284, -157.832, 21.28, -157.825, 21.276, -157.818, 21.271, -157.817, 21.263]),
  },
  { name: "Kūhiō Ave", path: pairs([-157.836, 21.284, -157.829, 21.28, -157.822, 21.276, -157.818, 21.273]) },
  { name: "Ala Wai Blvd", path: pairs([-157.84, 21.286, -157.833, 21.285, -157.824, 21.281, -157.817, 21.277]) },
  { name: "Diamond Head Rd", path: pairs([-157.818, 21.263, -157.815, 21.258, -157.808, 21.255, -157.798, 21.258]) },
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
