const OFM = "https://tiles.openfreemap.org/";
const GLYPHS = `${OFM}fonts/{fontstack}/{range}.pbf`;
const BASEMAP_URLS: Record<string, string> = {
  light: `${OFM}styles/positron`,
  daylight: `${OFM}styles/positron`,
  dark: `${OFM}styles/dark`,
  terrain: `${OFM}styles/liberty`,
};

function buildSatelliteBasemapStyle(): Record<string, unknown> {
  return {
    version: 8,
    name: "honua-satellite",
    glyphs: GLYPHS,
    sources: {
      "honua-satellite-imagery": {
        type: "raster",
        tiles: [
          "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2021_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg",
        ],
        tileSize: 256,
        maxzoom: 14,
        attribution: "Sentinel-2 cloudless by EOX",
      },
    },
    layers: [
      { id: "honua-bg", type: "background", paint: { "background-color": "#0b1926" } },
      { id: "honua-satellite-imagery", type: "raster", source: "honua-satellite-imagery" },
    ],
  };
}

function paperLayer(
  meta: readonly [id: string, type: string, sl: string],
  paint: Record<string, unknown>,
  extra?: Record<string, unknown>,
): Record<string, unknown> {
  return { id: `paper-${meta[0]}`, type: meta[1], source: "openmaptiles", "source-layer": meta[2], ...extra, paint };
}

function buildPaperBasemapLayers(): readonly Record<string, unknown>[] {
  return [
    { id: "paper-bg", type: "background", paint: { "background-color": "#f3efe6" } },
    paperLayer(["park", "fill", "park"], { "fill-color": "#eae4d6", "fill-opacity": 0.6 }),
    paperLayer(["water", "fill", "water"], { "fill-color": "#dde4e7" }),
    paperLayer(["waterway", "line", "waterway"], { "line-color": "#cfd8dc", "line-width": 0.8 }),
    paperLayer(
      ["roads-minor", "line", "transportation"],
      { "line-color": "#ded8ca", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.4, 15, 1.2] },
      { filter: ["!in", "class", "motorway", "trunk", "primary", "rail"] },
    ),
    paperLayer(
      ["roads-major", "line", "transportation"],
      { "line-color": "#cfc7b6", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.5, 12, 1.4, 16, 2.4] },
      { filter: ["in", "class", "motorway", "trunk", "primary"] },
    ),
    paperLayer(
      ["boundary", "line", "boundary"],
      { "line-color": "#bfb6a4", "line-width": 0.9, "line-dasharray": [3, 2] },
      { filter: ["in", "admin_level", 2, 4] },
    ),
    paperLayer(
      ["place-labels", "symbol", "place"],
      { "text-color": "#2b261f", "text-halo-color": "#f3efe6", "text-halo-width": 1.4 },
      {
        layout: {
          "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
          "text-font": ["Noto Sans Regular"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 4, 10, 12, 13],
        },
      },
    ),
  ];
}

function buildPaperBasemapStyle(): Record<string, unknown> {
  return {
    version: 8,
    name: "honua-paper",
    glyphs: GLYPHS,
    sources: { openmaptiles: { type: "vector", url: `${OFM}planet` } },
    layers: buildPaperBasemapLayers(),
  };
}

export const DEFAULT_TERRAIN_DEM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

export interface ResolveBasemapOptions {
  readonly terrain?: boolean | string;
  readonly exaggeration?: number;
  readonly hillshade?: boolean;
}

export function buildTerrainDemSource(url?: string): Record<string, unknown> {
  const trimmed = url?.trim();
  if (trimmed && !/\{[zxy]\}/i.test(trimmed)) return { type: "raster-dem", url: trimmed };
  return {
    type: "raster-dem",
    tiles: [trimmed || DEFAULT_TERRAIN_DEM_URL],
    tileSize: 256,
    encoding: "terrarium",
    maxzoom: 15,
  };
}

export function buildTerrainHillshadeLayer(sourceId = "honua-terrain-dem"): Record<string, unknown> {
  return {
    id: "honua-terrain-hillshade",
    type: "hillshade",
    source: sourceId,
    paint: {
      "hillshade-exaggeration": 0.35,
      "hillshade-shadow-color": "#475569",
      "hillshade-highlight-color": "#ffffff",
    },
  };
}

const SKY_BLEND = { "sky-horizon-blend": 0.5, "horizon-fog-blend": 0.4, "fog-ground-blend": 0.2 } as const;

export function buildLightSkySpec(): Record<string, unknown> {
  return { "sky-color": "#7cb4e2", "horizon-color": "#dce9f5", "fog-color": "#e8eff5", ...SKY_BLEND };
}

export function buildDarkSkySpec(): Record<string, unknown> {
  return { "sky-color": "#0f172a", "horizon-color": "#1e293b", "fog-color": "#0f172a", ...SKY_BLEND };
}

export function buildSkySpec(theme: "light" | "dark" | boolean = "light"): Record<string, unknown> {
  return theme === true || theme === "dark" ? buildDarkSkySpec() : buildLightSkySpec();
}

function buildTerrainBasemapStyle(options?: ResolveBasemapOptions): Record<string, unknown> {
  const base = buildPaperBasemapStyle();
  const demUrl = typeof options?.terrain === "string" ? options.terrain : undefined;
  const sources = {
    ...(base.sources as Record<string, unknown>),
    "honua-terrain-dem": buildTerrainDemSource(demUrl),
  };
  const layers = [...(base.layers as Record<string, unknown>[])];
  layers.splice(1, 0, buildTerrainHillshadeLayer());
  return {
    ...base,
    name: "honua-terrain",
    sources,
    layers,
    ...(options?.terrain
      ? { terrain: { source: "honua-terrain-dem", exaggeration: options.exaggeration ?? 1.2 } }
      : {}),
  };
}

export function resolveBasemapStyle(
  basemap?: string,
  options?: ResolveBasemapOptions,
): string | Record<string, unknown> {
  if (!basemap || basemap === "none") {
    return { version: 8, sources: {}, layers: [] };
  }
  const key = basemap.toLowerCase();
  if (key === "satellite") {
    return buildSatelliteBasemapStyle();
  }
  if (key === "paper") {
    return buildPaperBasemapStyle();
  }
  if (key === "terrain" && (options?.hillshade || options?.terrain)) {
    return buildTerrainBasemapStyle(options);
  }
  if (Object.hasOwn(BASEMAP_URLS, key)) {
    return BASEMAP_URLS[key];
  }
  return basemap;
}
