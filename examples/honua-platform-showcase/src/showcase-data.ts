import { readCsvFeatures } from "@honua/sdk-js/cloud-native";

export interface OahuHexCell {
  readonly h3Index: string;
  readonly sector: string;
  readonly lon: number;
  readonly lat: number;
  readonly defaultCount: number;
  readonly branchCount: number;
  readonly observedAtMs: number;
}

const DAY_MS = 86_400_000;
export const SHOWCASE_EXTENT_START = Date.UTC(2026, 6, 1);
export const SHOWCASE_EXTENT_END = Date.UTC(2026, 6, 15);

export const OAHU_HEX_CELLS: readonly OahuHexCell[] = [
  {
    h3Index: "874811220ffffff",
    sector: "Waikīkī",
    lon: -157.829,
    lat: 21.277,
    defaultCount: 48,
    branchCount: 62,
    observedAtMs: SHOWCASE_EXTENT_START + 1 * DAY_MS,
  },
  {
    h3Index: "874811221ffffff",
    sector: "Ala Moana",
    lon: -157.848,
    lat: 21.291,
    defaultCount: 39,
    branchCount: 47,
    observedAtMs: SHOWCASE_EXTENT_START + 2 * DAY_MS,
  },
  {
    h3Index: "874811222ffffff",
    sector: "Downtown Honolulu",
    lon: -157.861,
    lat: 21.309,
    defaultCount: 54,
    branchCount: 61,
    observedAtMs: SHOWCASE_EXTENT_START + 3 * DAY_MS,
  },
  {
    h3Index: "874811223ffffff",
    sector: "Diamond Head",
    lon: -157.806,
    lat: 21.262,
    defaultCount: 31,
    branchCount: 44,
    observedAtMs: SHOWCASE_EXTENT_START + 4 * DAY_MS,
  },
  {
    h3Index: "874811224ffffff",
    sector: "Kaimukī",
    lon: -157.801,
    lat: 21.284,
    defaultCount: 27,
    branchCount: 35,
    observedAtMs: SHOWCASE_EXTENT_START + 5 * DAY_MS,
  },
  {
    h3Index: "874811225ffffff",
    sector: "Mānoa Valley",
    lon: -157.812,
    lat: 21.312,
    defaultCount: 22,
    branchCount: 29,
    observedAtMs: SHOWCASE_EXTENT_START + 6 * DAY_MS,
  },
  {
    h3Index: "874811226ffffff",
    sector: "Kalihi Harbor",
    lon: -157.882,
    lat: 21.324,
    defaultCount: 34,
    branchCount: 41,
    observedAtMs: SHOWCASE_EXTENT_START + 7 * DAY_MS,
  },
  {
    h3Index: "874811227ffffff",
    sector: "Pearl Harbor East",
    lon: -157.934,
    lat: 21.348,
    defaultCount: 43,
    branchCount: 55,
    observedAtMs: SHOWCASE_EXTENT_START + 8 * DAY_MS,
  },
  {
    h3Index: "874811228ffffff",
    sector: "Kailua Bay",
    lon: -157.734,
    lat: 21.401,
    defaultCount: 36,
    branchCount: 49,
    observedAtMs: SHOWCASE_EXTENT_START + 9 * DAY_MS,
  },
  {
    h3Index: "874811229ffffff",
    sector: "Kāneʻohe Bay",
    lon: -157.798,
    lat: 21.425,
    defaultCount: 45,
    branchCount: 58,
    observedAtMs: SHOWCASE_EXTENT_START + 10 * DAY_MS,
  },
  {
    h3Index: "87481122affffff",
    sector: "Hanauma Bay",
    lon: -157.694,
    lat: 21.271,
    defaultCount: 29,
    branchCount: 38,
    observedAtMs: SHOWCASE_EXTENT_START + 11 * DAY_MS,
  },
  {
    h3Index: "87481122bffffff",
    sector: "Hawaii Kai",
    lon: -157.716,
    lat: 21.294,
    defaultCount: 33,
    branchCount: 42,
    observedAtMs: SHOWCASE_EXTENT_START + 12 * DAY_MS,
  },
];

const BUOY_CSV = [
  "station,sector,lat,lon,wave_m,temp_c",
  "B-01,Waikīkī Reef,21.268,-157.835,1.2,26.1",
  "B-02,Diamond Head Channel,21.251,-157.808,1.5,25.9",
  "B-03,Honolulu Harbor Bar,21.298,-157.872,1.1,26.2",
  "B-04,Pearl Harbor Approach,21.318,-157.962,1.3,26.0",
  "B-05,Kailua Outer Reef,21.412,-157.718,1.7,25.6",
  "B-06,Kāneʻohe Sandbar,21.454,-157.804,0.9,26.4",
  "B-07,Hanauma Outer Shelf,21.262,-157.685,1.8,25.5",
  "B-08,Barbers Point West,21.301,-158.112,1.6,25.8",
].join("\n");

function hexRing(lon: number, lat: number, radiusDeg = 0.017): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= 6; i += 1) {
    const angle = (Math.PI / 3) * i + Math.PI / 6;
    ring.push([
      Number((lon + Math.cos(angle) * radiusDeg * 1.07).toFixed(5)),
      Number((lat + Math.sin(angle) * radiusDeg).toFixed(5)),
    ]);
  }
  return ring;
}

export function buildOahuH3GeoJson(branch: "default" | "coastal"): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  return {
    type: "FeatureCollection",
    features: OAHU_HEX_CELLS.map((cell) => {
      const count = branch === "coastal" ? cell.branchCount : cell.defaultCount;
      return {
        type: "Feature",
        properties: {
          h3Index: cell.h3Index,
          sector: cell.sector,
          count,
          time: cell.observedAtMs,
          branch: branch === "coastal" ? "coastal-2026-q4" : "sde.DEFAULT",
        },
        geometry: { type: "Polygon", coordinates: [hexRing(cell.lon, cell.lat)] },
      };
    }),
  };
}

export function parseOahuBuoyCsv(): GeoJSON.FeatureCollection {
  const parsed = readCsvFeatures(BUOY_CSV);
  return {
    type: "FeatureCollection",
    features: parsed.features
      .filter((feature) => feature.geometry !== null)
      .map((feature) => ({
        type: "Feature",
        properties: { ...feature.properties },
        geometry: feature.geometry as GeoJSON.Geometry,
      })),
  };
}
