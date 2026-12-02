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

const HEX_RADIUS_DEG = 0.0115;
const HEX_LON_SCALE = 1.07;
const ORIGIN_LON = -157.86;
const ORIGIN_LAT = 21.305;

function latticeCenter(q: number, r: number): readonly [number, number] {
  const dx = HEX_RADIUS_DEG * Math.sqrt(3) * HEX_LON_SCALE;
  const dy = HEX_RADIUS_DEG * 1.5;
  const lon = ORIGIN_LON + dx * (q + r * 0.5);
  const lat = ORIGIN_LAT + dy * r;
  return [Number(lon.toFixed(5)), Number(lat.toFixed(5))];
}

type HexSpec = readonly [string, string, number, number, number, number, number];

const HEX_SPECS: readonly HexSpec[] = [
  ["874811220ffffff", "Downtown Honolulu", 0, 0, 56, 66, 1],
  ["874811221ffffff", "Kakaʻako Waterfront", 1, -1, 49, 61, 2],
  ["874811222ffffff", "Ala Moana Reef", 2, -1, 44, 54, 3],
  ["874811223ffffff", "Waikīkī Shoreline", 3, -2, 62, 74, 4],
  ["874811224ffffff", "Diamond Head (Lēʻahi)", 4, -3, 35, 48, 5],
  ["874811225ffffff", "Kaimukī Ridge", 3, -1, 31, 39, 6],
  ["874811226ffffff", "Mānoa Valley", 2, 0, 26, 33, 7],
  ["874811227ffffff", "Makiki Heights", 1, 0, 38, 46, 8],
  ["874811228ffffff", "Nuʻuanu Corridor", 0, 1, 29, 36, 9],
  ["874811229ffffff", "Kalihi Harbor", -1, 1, 41, 49, 10],
  ["87481122affffff", "Sand Island Channel", -1, 0, 47, 58, 11],
  ["87481122bffffff", "Mapunapuna Basin", -2, 2, 33, 42, 12],
  ["87481122cffffff", "Pearl Harbor East", -3, 2, 45, 57, 2],
  ["87481122dffffff", "Hickam Approach", -3, 1, 28, 34, 4],
  ["87481122effffff", "Pālolo Valley", 3, 0, 24, 31, 6],
  ["87481122fffffff", "Kāhala Coast", 4, -2, 37, 45, 8],
  ["874811230ffffff", "Aina Haina", 5, -2, 29, 38, 10],
  ["874811231ffffff", "Niu Valley", 6, -2, 25, 34, 12],
  ["874811232ffffff", "Hawaii Kai Marina", 7, -2, 42, 53, 5],
  ["874811233ffffff", "Kailua Bay", 4, 4, 51, 64, 7],
  ["874811234ffffff", "Lanikai Reef", 5, 4, 36, 47, 9],
  ["874811235ffffff", "Kāneʻohe Bay", 2, 5, 39, 49, 11],
  ["874811236ffffff", "Pali Lookout", 2, 3, 22, 29, 3],
  ["874811237ffffff", "Kailua Town", 4, 3, 43, 52, 6],
];

export const OAHU_HEX_CELLS: readonly OahuHexCell[] = HEX_SPECS.map(([h3Index, sector, q, r, def, br, day]) => {
  const [lon, lat] = latticeCenter(q, r);
  return {
    h3Index,
    sector,
    lon,
    lat,
    defaultCount: def,
    branchCount: br,
    observedAtMs: SHOWCASE_EXTENT_START + day * DAY_MS,
  };
});

const BUOY_CSV = [
  "id,name,lat,lon,wave_m,temp_c",
  "B-01,Waikīkī Outer Reef,21.268,-157.835,1.4,26.1",
  "B-02,Honolulu Harbor Entrance,21.298,-157.874,1.1,25.9",
  "B-03,Diamond Head Buoy,21.248,-157.808,1.7,25.7",
  "B-04,Pearl Harbor Channel,21.318,-157.968,0.8,26.3",
  "B-05,Kailua Bay Buoy,21.416,-157.721,1.3,25.8",
  "B-06,Kāneʻohe Sandbar,21.454,-157.804,0.9,26.4",
  "B-07,Hanauma Outer Shelf,21.262,-157.685,1.8,25.5",
  "B-08,Barbers Point West,21.301,-158.112,1.6,25.8",
].join("\n");

function hexRing(lon: number, lat: number, radiusDeg = HEX_RADIUS_DEG * 0.96): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= 6; i += 1) {
    const angle = (Math.PI / 3) * i + Math.PI / 6;
    ring.push([
      Number((lon + Math.cos(angle) * radiusDeg * HEX_LON_SCALE).toFixed(5)),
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
