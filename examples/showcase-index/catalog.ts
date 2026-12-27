import type { BBox, Feature, Geometry } from "geojson";

export type DemoGroup = "all" | "atlas" | "land" | "civic";
export type RenderKind = "extrusion" | "points" | "polygons" | "lines";

export interface PreviewCamera {
  readonly center: readonly [number, number];
  readonly zoom: number;
  readonly pitch: number;
  readonly bearing: number;
}

export interface DemoSpec {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly group: Exclude<DemoGroup, "all">;
  readonly hook: string;
  readonly story: string;
  readonly regionLabel: string;
  readonly techniqueLabel: string;
  readonly renderKind: RenderKind;
  readonly serviceName: string;
  readonly layerId: string;
  readonly accentLight: string;
  readonly accentDark: string;
  readonly previewBBox: BBox;
  readonly previewLimit: number;
  readonly camera: PreviewCamera;
  readonly categoriesLight: Readonly<Record<string, string>>;
  readonly categoriesDark: Readonly<Record<string, string>>;
  readonly classify: (props: Record<string, unknown>) => {
    readonly cls: string;
    readonly label: string;
    readonly height?: number;
  };
}

export interface DoorUrls {
  readonly ogcUrl: string;
  readonly ogcInspectUrl: string;
  readonly geoUrl: string;
  readonly geoInspectUrl: string;
}

export const DEFAULT_SERVER = "https://demo.honua.io";

export function normalizeServerUrl(raw: string | null): string {
  if (!raw) return DEFAULT_SERVER;
  const trimmed = raw.trim().replace(/\/+$/, "");
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
    }
  } catch {
    return DEFAULT_SERVER;
  }
  return DEFAULT_SERVER;
}

export function buildDoorUrls(server: string, demo: DemoSpec): DoorUrls {
  return {
    ogcUrl: `${server}/ogc/features/collections/${demo.serviceName}`,
    ogcInspectUrl: `${server}/ogc/features/collections/${demo.serviceName}/items?limit=10`,
    geoUrl: `${server}/rest/services/${demo.serviceName}/FeatureServer/${demo.layerId}`,
    geoInspectUrl: `${server}/rest/services/${demo.serviceName}/FeatureServer/${demo.layerId}?f=json`,
  };
}

export function buildLaunchHref(demo: DemoSpec, server: string): string {
  const base = `../${demo.slug}/`;
  if (server === DEFAULT_SERVER) return base;
  return `${base}?server=${encodeURIComponent(server)}`;
}

function asText(value: unknown, fallback = ""): string {
  const text = String(value ?? "").trim();
  return text || fallback;
}

function asPositiveNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : fallback;
}

function classifyBuilding(props: Record<string, unknown>) {
  const height = asPositiveNumber(props.render_height ?? props.height, 4);
  const name = asText(props.name) || `Structure #${asText(props.id, "0")}`;
  if (height >= 30) return { cls: "30 m+", label: name, height };
  if (height >= 15) return { cls: "15–30 m", label: name, height };
  if (height >= 8) return { cls: "8–15 m", label: name, height };
  if (height > 4) return { cls: "4–8 m", label: name, height };
  return { cls: "≤ 4 m", label: name, height };
}

function classifyPlace(props: Record<string, unknown>) {
  const fc = asText(props.feature_class, "Civic").toLowerCase();
  const label = asText(props.name, "Unnamed landmark");
  if (/(summit|crater|pillar|ridge|cliff|bench|lava|gap|slope)/.test(fc)) {
    return { cls: "Summits & Craters", label };
  }
  if (/(valley|flat|plain|basin|woods|forest|park|reserve|range|area)/.test(fc)) {
    return { cls: "Valleys & Uplands", label };
  }
  if (/(stream|spring|falls|lake|reservoir|canal|swamp|well|arroyo)/.test(fc)) {
    return { cls: "Waters & Streams", label };
  }
  if (/(bay|beach|cape|harbor|bar|sea|gut|channel|island|arch)/.test(fc)) {
    return { cls: "Coasts & Bays", label };
  }
  return { cls: "Civic & Settlements", label };
}

function classifyZoning(props: Record<string, unknown>) {
  const dist = `${asText(props.zone_code)} ${asText(props.zone_dist)}`.toUpperCase();
  const label = asText(props.zone_dist) || asText(props.zone_code, "Zone");
  if (/^(R-|R\d|RES|RU-|RR)/.test(dist) || dist.includes("RESID")) return { cls: "Residential", label };
  if (/^(B-|M-|SBR|CMX|BUS|IND)/.test(dist) || dist.includes("BUSIN") || dist.includes("INDUS")) {
    return { cls: "Business & Industrial", label };
  }
  if (/^(AG|RURAL|CONSERV)/.test(dist) || dist.includes("AGRIC")) return { cls: "Agriculture & Rural", label };
  if (/^(A-|H-|HTL|APT|HOTEL)/.test(dist) || dist.includes("APART") || dist.includes("HOTEL")) {
    return { cls: "Apartment & Hotel", label };
  }
  if (/^(PK|OS|PARK|OPEN)/.test(dist) || dist.includes("PARK")) return { cls: "Park & Open Space", label };
  if (/^(P-|HD|PUB|HIST)/.test(dist) || dist.includes("PUBLIC") || dist.includes("HIST")) {
    return { cls: "Public & Historic", label };
  }
  return { cls: "Interim & Road", label };
}

function classifyRoad(props: Record<string, unknown>) {
  const owner = asText(props.ownership).toUpperCase();
  const label = asText(props.fullname) || asText(props.streetname, "Unnamed road");
  if (!owner || owner === "NO DATA" || owner === "." || owner === "UNKNOWN") return { cls: "Unlisted", label };
  if (owner.includes("HAWAIIAN HOME")) return { cls: "Hawaiian Home Lands", label };
  if (owner.includes("COUNTY") || owner === "GOVERNMENT" || owner === "GOVERNMENT ROAD") {
    return { cls: "County", label };
  }
  if (owner === "STATE" || owner.startsWith("STATE ") || owner.includes("STATE OF HAWAII")) {
    return { cls: "State", label };
  }
  return { cls: "Private / HOA", label };
}

function classifyParcel(props: Record<string, unknown>) {
  const acres = asPositiveNumber(props.gisacres ?? props.taxacres, 0);
  const rawTmk = asText(props.tmk_txt);
  const label = /^\d{9}$/.test(rawTmk)
    ? `TMK ${rawTmk[0]}-${rawTmk[1]}-${rawTmk[2]}-${rawTmk.slice(3, 6)}:${rawTmk.slice(6)}`
    : rawTmk || `Parcel #${asText(props.id, "0")}`;
  if (acres >= 2) return { cls: "2+ ac", label };
  if (acres >= 0.5) return { cls: "0.5–2 ac", label };
  if (acres >= 0.2) return { cls: "0.2–0.5 ac", label };
  return { cls: "< 0.2 ac", label };
}

function classifyInspection(props: Record<string, unknown>) {
  const status = asText(props.status).toLowerCase();
  const label = asText(props.name, "Inspection site");
  if (status.includes("urgent") || status.includes("crit") || status.includes("high")) {
    return { cls: "Urgent", label };
  }
  if (status.includes("attention") || status.includes("warn") || status.includes("open") || status.includes("sched")) {
    return { cls: "Needs attention", label };
  }
  return { cls: "OK", label };
}

function classifyFlood(props: Record<string, unknown>) {
  const code = asText(props.fld_zone, "X").toUpperCase();
  const label = `Zone ${code}`;
  if (code.startsWith("V")) return { cls: "Coastal Wave (VE/V)", label };
  if (code.startsWith("A")) return { cls: "1% Floodplain (AE/A)", label };
  if (code.startsWith("X") || code === "B" || code === "C") return { cls: "Minimal (X)", label };
  return { cls: "Undetermined (D)", label };
}

export function normalizePreviewFeatures(
  demo: DemoSpec,
  rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[],
): Feature<Geometry, Record<string, unknown>>[] {
  const out: Feature<Geometry, Record<string, unknown>>[] = [];
  for (const feature of rawFeatures) {
    if (!feature.geometry) continue;
    const props = feature.properties ?? {};
    const classified = demo.classify(props);
    out.push({
      type: "Feature",
      id: feature.id ?? (props.id as string | number | undefined),
      geometry: feature.geometry,
      properties: {
        ...props,
        preview_class: classified.cls,
        preview_label: classified.label,
        render_height: classified.height ?? asPositiveNumber(props.render_height ?? props.height, 4),
      },
    });
  }
  return out;
}

export const SHOWCASE_DEMOS: readonly DemoSpec[] = [
  {
    id: "buildings-3d",
    slug: "maui-buildings-3d",
    title: "Maui Skyline 3D",
    group: "atlas",
    hook: "Extruded coastal footprints, height tiers & building registry",
    story:
      "Pitched 3D extrusions along the Kāʻanapali shoreline paired with instant 2D/3D switching, typology cross-filtering, and a sortable footprint registry.",
    regionLabel: "Kāʻanapali Coast",
    techniqueLabel: "3D Extrusion",
    renderKind: "extrusion",
    serviceName: "maui-buildings",
    layerId: "13",
    accentLight: "#1d5fa7",
    accentDark: "#38bdf8",
    previewBBox: [-156.704, 20.908, -156.67, 20.968],
    previewLimit: 600,
    camera: { center: [-156.69, 20.934], zoom: 13.7, pitch: 54, bearing: -22 },
    categoriesLight: {
      "≤ 4 m": "#64748b",
      "4–8 m": "#0d7c86",
      "8–15 m": "#2563eb",
      "15–30 m": "#d97706",
      "30 m+": "#dc2626",
    },
    categoriesDark: {
      "≤ 4 m": "#7c8fa6",
      "4–8 m": "#2dd4bf",
      "8–15 m": "#60a5fa",
      "15–30 m": "#fbbf24",
      "30 m+": "#fb7185",
    },
    classify: classifyBuilding,
  },
  {
    id: "place-names",
    slug: "maui-place-names-atlas",
    title: "Maui Nui Gazetteer",
    group: "atlas",
    hook: "Editorial monograph of Hawaiian landforms & live DEM elevation",
    story:
      "Guided Maui Nui geographic chapters ordered mauka-to-makai with diacritic-smart search, live terrain elevation lookups, and nearest landmarks.",
    regionLabel: "Haleakalā & Upcountry",
    techniqueLabel: "Editorial Split + DEM",
    renderKind: "points",
    serviceName: "maui-place-names",
    layerId: "6",
    accentLight: "#8f3d2e",
    accentDark: "#e08a58",
    previewBBox: [-156.47, 20.61, -156.13, 20.96],
    previewLimit: 450,
    camera: { center: [-156.29, 20.77], zoom: 10.2, pitch: 0, bearing: 0 },
    categoriesLight: {
      "Summits & Craters": "#a83c24",
      "Valleys & Uplands": "#346b42",
      "Waters & Streams": "#0e7490",
      "Coasts & Bays": "#1d5fa7",
      "Civic & Settlements": "#b86b15",
    },
    categoriesDark: {
      "Summits & Craters": "#e07a5f",
      "Valleys & Uplands": "#6eb887",
      "Waters & Streams": "#4ca9c6",
      "Coasts & Bays": "#6495dc",
      "Civic & Settlements": "#dfa556",
    },
    classify: classifyPlace,
  },
  {
    id: "zoning",
    slug: "maui-zoning-explorer",
    title: "Maui Zoning Atlas",
    group: "land",
    hook: "Municipal land-use polygons & geodesic acreage across 6 districts",
    story:
      "Crisp white-cased zoning boundaries across Central Maui, Kīhei, West Maui, Hāna, Molokaʻi, and Lānaʻi with interactive plan-area filtering.",
    regionLabel: "Central Maui",
    techniqueLabel: "Polygon Atlas",
    renderKind: "polygons",
    serviceName: "maui-zoning",
    layerId: "2",
    accentLight: "#2f7d4d",
    accentDark: "#4ade80",
    previewBBox: [-156.535, 20.84, -156.415, 20.925],
    previewLimit: 420,
    camera: { center: [-156.478, 20.882], zoom: 11.4, pitch: 0, bearing: 0 },
    categoriesLight: {
      Residential: "#c97a16",
      "Business & Industrial": "#0b6e8c",
      "Agriculture & Rural": "#346b42",
      "Public & Historic": "#6d48a8",
      "Apartment & Hotel": "#a83c24",
      "Park & Open Space": "#1f8a6e",
      "Interim & Road": "#64748b",
    },
    categoriesDark: {
      Residential: "#f5b942",
      "Business & Industrial": "#38bdf8",
      "Agriculture & Rural": "#5db373",
      "Public & Historic": "#a78bfa",
      "Apartment & Hotel": "#f87171",
      "Park & Open Space": "#34d399",
      "Interim & Road": "#94a3b8",
    },
    classify: classifyZoning,
  },
  {
    id: "roads",
    slug: "maui-roads-network",
    title: "Maui Roads Studio",
    group: "land",
    hook: "Public road centerlines colored by ownership & corridor length",
    story:
      "Bottom-docked transportation studio mapping County, State, Hawaiian Home Lands, and private road arteries with in-browser geodesic mileage.",
    regionLabel: "Wailuku–Kahului",
    techniqueLabel: "Centerline Studio",
    renderKind: "lines",
    serviceName: "maui-roads",
    layerId: "3",
    accentLight: "#0b6e8c",
    accentDark: "#38bdf8",
    previewBBox: [-156.525, 20.848, -156.425, 20.918],
    previewLimit: 750,
    camera: { center: [-156.476, 20.883], zoom: 12.1, pitch: 0, bearing: 0 },
    categoriesLight: {
      County: "#0b6e8c",
      State: "#b42318",
      "Private / HOA": "#c97a16",
      "Hawaiian Home Lands": "#6d48a8",
      Unlisted: "#64748b",
    },
    categoriesDark: {
      County: "#38bdf8",
      State: "#fb7185",
      "Private / HOA": "#fbbf24",
      "Hawaiian Home Lands": "#c084fc",
      Unlisted: "#94a3b8",
    },
    classify: classifyRoad,
  },
  {
    id: "parcels",
    slug: "county-parcel-viewer-v1",
    title: "Maui Parcel Viewer",
    group: "land",
    hook: "Tax Map Key cadastral mosaic with GIS vs. tax acreage checks",
    story:
      "High-density Kahului, Wailuku, Lahaina, Pāʻia, Kīhei, and Hāna parcels linking directly to Maui County qPublic assessment records.",
    regionLabel: "Kahului Core",
    techniqueLabel: "Cadastral Choropleth",
    renderKind: "polygons",
    serviceName: "maui-parcels",
    layerId: "1",
    accentLight: "#2c8c7c",
    accentDark: "#34d399",
    previewBBox: [-156.482, 20.876, -156.462, 20.893],
    previewLimit: 650,
    camera: { center: [-156.472, 20.885], zoom: 14.1, pitch: 0, bearing: 0 },
    categoriesLight: {
      "< 0.2 ac": "#0b6e8c",
      "0.2–0.5 ac": "#2c8c7c",
      "0.5–2 ac": "#c97a16",
      "2+ ac": "#a63a1e",
    },
    categoriesDark: {
      "< 0.2 ac": "#38bdf8",
      "0.2–0.5 ac": "#34d399",
      "0.5–2 ac": "#fbbf24",
      "2+ ac": "#e8795f",
    },
    classify: classifyParcel,
  },
  {
    id: "inspections",
    slug: "maui-311-live",
    title: "Maui Field Inspections",
    group: "civic",
    hook: "Live civic site triage across parks, trails, harbors & facilities",
    story:
      "Island-wide field inspection queue triaging urgent access hazards, scheduled maintenance, and clear sites across Maui County public lands.",
    regionLabel: "Maui Island-Wide",
    techniqueLabel: "Triage Feed",
    renderKind: "points",
    serviceName: "maui-inspections",
    layerId: "12",
    accentLight: "#b42318",
    accentDark: "#f97066",
    previewBBox: [-156.72, 20.58, -155.97, 21.05],
    previewLimit: 100,
    camera: { center: [-156.33, 20.8], zoom: 9.8, pitch: 0, bearing: 0 },
    categoriesLight: {
      Urgent: "#b42318",
      "Needs attention": "#b45309",
      OK: "#157347",
    },
    categoriesDark: {
      Urgent: "#f97066",
      "Needs attention": "#f5b942",
      OK: "#34d399",
    },
    classify: classifyInspection,
  },
  {
    id: "flood-exposure",
    slug: "maui-flood-exposure",
    title: "Maui Flood Exposure",
    group: "civic",
    hook: "FEMA coastal wave (VE) & 100-year floodplain hazard exposure",
    story:
      "Live FEMA Flood Insurance Rate Map polygons highlighting coastal high-velocity wave action (VE) and 1% annual floodplains (AE/A) along Kīhei.",
    regionLabel: "Kīhei–Māʻalaea Coast",
    techniqueLabel: "FEMA Hazard Zones",
    renderKind: "polygons",
    serviceName: "maui-flood-hazard",
    layerId: "4",
    accentLight: "#9f2d18",
    accentDark: "#f87171",
    previewBBox: [-156.505, 20.695, -156.425, 20.815],
    previewLimit: 350,
    camera: { center: [-156.462, 20.752], zoom: 11.6, pitch: 0, bearing: 0 },
    categoriesLight: {
      "Coastal Wave (VE/V)": "#8f1d14",
      "1% Floodplain (AE/A)": "#d95f02",
      "Minimal (X)": "#94a8b3",
      "Undetermined (D)": "#cbd5e1",
    },
    categoriesDark: {
      "Coastal Wave (VE/V)": "#fb7185",
      "1% Floodplain (AE/A)": "#fb923c",
      "Minimal (X)": "#475569",
      "Undetermined (D)": "#64748b",
    },
    classify: classifyFlood,
  },
];
