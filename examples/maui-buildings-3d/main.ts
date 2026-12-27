import "maplibre-gl/dist/maplibre-gl.css";
import { type HonuaSource, createHonua, filter } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { geodesicAreaSqMeters } from "@honua/sdk/geometry";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import type { BBox, Feature, Geometry } from "geojson";

type DoorId = "ogc" | "geoservices";
type Tone = "pending" | "ok" | "warn" | "error";
type ViewMode = "3d" | "2d";
type ColorMode = "height" | "typology";

type HeightTier = "≤ 4 m · 1 fl" | "4–8 m · 2 fl" | "8–15 m · 3–5 fl" | "15–30 m · 6–10 fl" | "30 m+ · 11+ fl";

type BuildingTypology =
  | "Residential"
  | "Hospitality"
  | "Commercial"
  | "Civic & Education"
  | "Industrial & Utility"
  | "Unclassified";

interface DistrictPreset {
  readonly id: string;
  readonly label: string;
  readonly bbox: BBox;
  readonly center: [number, number];
  readonly zoom: number;
  readonly pitch: number;
  readonly bearing: number;
}

interface BuildingProperties extends Record<string, unknown> {
  id?: string | number;
  name: string;
  building: string;
  subtype: string;
  class_label: string;
  typology: BuildingTypology;
  height: number;
  render_height: number;
  height_label: string;
  height_tier: HeightTier;
  num_floors: number | null;
  floors: string;
  height_source: string;
  source: string;
  footprint_sqft: number;
  footprint: string;
}

interface DoorSpec {
  readonly id: DoorId;
  readonly label: string;
  readonly url: string;
  readonly inspectUrl: string;
}

interface DoorLoadResult {
  readonly id: DoorId;
  readonly label: string;
  readonly features: Feature<Geometry | null, Record<string, unknown>>[];
  readonly totalCount: number | null;
  readonly durationMs: number;
  readonly requests: number;
  readonly capped: boolean;
  readonly protocol: string;
}

const DEFAULT_SERVER = "https://demo.honua.io";
const SERVER = normalizeServerUrl(new URLSearchParams(location.search).get("server"));
const LAYER_ID = "13";
const SERVICE_NAME = "maui-buildings";
const PAGE_SIZE = 1000;
const MAX_DISTRICT_FEATURES = 5500;
const SQ_FT_PER_SQ_M = 10.7639104167;
const FILTER_OWNER = "skyline-ordinal";

const HEIGHT_TIERS_ORDERED: readonly HeightTier[] = [
  "≤ 4 m · 1 fl",
  "4–8 m · 2 fl",
  "8–15 m · 3–5 fl",
  "15–30 m · 6–10 fl",
  "30 m+ · 11+ fl",
];

const TYPOLOGIES_ORDERED: readonly BuildingTypology[] = [
  "Residential",
  "Hospitality",
  "Commercial",
  "Civic & Education",
  "Industrial & Utility",
  "Unclassified",
];

const HEIGHT_COLORS_LIGHT: Record<HeightTier, string> = {
  "≤ 4 m · 1 fl": "#64748b",
  "4–8 m · 2 fl": "#0e7490",
  "8–15 m · 3–5 fl": "#2563eb",
  "15–30 m · 6–10 fl": "#d97706",
  "30 m+ · 11+ fl": "#dc2626",
};

const HEIGHT_COLORS_DARK: Record<HeightTier, string> = {
  "≤ 4 m · 1 fl": "#64748b",
  "4–8 m · 2 fl": "#22d3ee",
  "8–15 m · 3–5 fl": "#60a5fa",
  "15–30 m · 6–10 fl": "#fbbf24",
  "30 m+ · 11+ fl": "#fb7185",
};

const TYPOLOGY_COLORS_LIGHT: Record<BuildingTypology, string> = {
  Residential: "#0e7490",
  Hospitality: "#c2410c",
  Commercial: "#2563eb",
  "Civic & Education": "#7c3aed",
  "Industrial & Utility": "#475569",
  Unclassified: "#94a3b8",
};

const TYPOLOGY_COLORS_DARK: Record<BuildingTypology, string> = {
  Residential: "#22d3ee",
  Hospitality: "#fb923c",
  Commercial: "#60a5fa",
  "Civic & Education": "#c084fc",
  "Industrial & Utility": "#94a3b8",
  Unclassified: "#64748b",
};

const DISTRICTS: readonly DistrictPreset[] = [
  {
    id: "kaanapali",
    label: "Kāʻanapali",
    bbox: [-156.704, 20.905, -156.67, 20.976],
    center: [-156.688, 20.94],
    zoom: 13.6,
    pitch: 52,
    bearing: -22,
  },
  {
    id: "lahaina",
    label: "Lahaina",
    bbox: [-156.692, 20.858, -156.662, 20.902],
    center: [-156.678, 20.88],
    zoom: 14.4,
    pitch: 52,
    bearing: -18,
  },
  {
    id: "wailea",
    label: "Wailea",
    bbox: [-156.456, 20.665, -156.428, 20.712],
    center: [-156.442, 20.688],
    zoom: 14.1,
    pitch: 50,
    bearing: -16,
  },
  {
    id: "kihei",
    label: "Kīhei",
    bbox: [-156.468, 20.718, -156.438, 20.768],
    center: [-156.452, 20.742],
    zoom: 14.0,
    pitch: 50,
    bearing: -20,
  },
  {
    id: "kahului",
    label: "Kahului",
    bbox: [-156.486, 20.874, -156.454, 20.898],
    center: [-156.471, 20.886],
    zoom: 14.2,
    pitch: 50,
    bearing: -14,
  },
  {
    id: "wailuku",
    label: "Wailuku",
    bbox: [-156.516, 20.878, -156.488, 20.9],
    center: [-156.502, 20.889],
    zoom: 14.5,
    pitch: 52,
    bearing: -18,
  },
  {
    id: "haleakala",
    label: "Haleakalā",
    bbox: [-156.272, 20.698, -156.24, 20.72],
    center: [-156.256, 20.7085],
    zoom: 15.1,
    pitch: 56,
    bearing: -32,
  },
  {
    id: "lanai",
    label: "Lānaʻi",
    bbox: [-156.945, 20.818, -156.91, 20.842],
    center: [-156.924, 20.829],
    zoom: 14.6,
    pitch: 50,
    bearing: -15,
  },
];

const DOORS: readonly DoorSpec[] = [
  {
    id: "ogc",
    label: "OGC API Features",
    url: `${SERVER}/ogc/features/collections/${LAYER_ID}`,
    inspectUrl: `${SERVER}/ogc/features/collections/${LAYER_ID}/items?limit=10`,
  },
  {
    id: "geoservices",
    label: "GeoServices REST",
    url: `${SERVER}/rest/services/${SERVICE_NAME}/FeatureServer/${LAYER_ID}`,
    inspectUrl: `${SERVER}/rest/services/${SERVICE_NAME}/FeatureServer/${LAYER_ID}?f=json`,
  },
];

let activeRunId = 0;
let activeController: AbortController | null = null;
let hasRegisteredSource = false;
let activeDistrict: DistrictPreset = DISTRICTS[0];
let activeDistrictLabel = DISTRICTS[0].label;
let activeBBox: BBox = DISTRICTS[0].bbox;
let activeViewMode: ViewMode = "3d";
let activeColorMode: ColorMode = "height";
let activeBarCategory: string | null = null;
let countyStatsLoaded = false;

function normalizeServerUrl(raw: string | null): string {
  if (!raw) return DEFAULT_SERVER;
  const trimmed = raw.trim().replace(/\/+$/, "");
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
    }
  } catch {
    // Ignore malformed ?server= override.
  }
  return DEFAULT_SERVER;
}

function classifyHeightTier(renderHeight: number): HeightTier {
  if (renderHeight > 30) return "30 m+ · 11+ fl";
  if (renderHeight > 15) return "15–30 m · 6–10 fl";
  if (renderHeight > 8) return "8–15 m · 3–5 fl";
  if (renderHeight > 4) return "4–8 m · 2 fl";
  return "≤ 4 m · 1 fl";
}

function classifyTypology(rawSubtype: unknown, rawClass: unknown): BuildingTypology {
  const sub = String(rawSubtype ?? "")
    .trim()
    .toLowerCase();
  const cls = String(rawClass ?? "")
    .trim()
    .toLowerCase();
  if (cls === "hotel" || cls === "resort" || cls === "motel") return "Hospitality";
  if (sub === "residential" || cls === "house" || cls === "detached" || cls === "apartments" || cls === "residential") {
    return "Residential";
  }
  if (sub === "commercial" || sub === "entertainment" || cls === "retail" || cls === "office" || cls === "commercial") {
    return "Commercial";
  }
  if (
    sub === "education" ||
    sub === "civic" ||
    sub === "religious" ||
    sub === "medical" ||
    cls === "school" ||
    cls === "college" ||
    cls === "church"
  ) {
    return "Civic & Education";
  }
  if (
    sub === "industrial" ||
    sub === "transportation" ||
    sub === "service" ||
    sub === "agricultural" ||
    sub === "outbuilding" ||
    cls === "industrial" ||
    cls === "garage" ||
    cls === "storage_tank" ||
    cls === "parking"
  ) {
    return "Industrial & Utility";
  }
  return "Unclassified";
}

function formatHeightSource(raw: unknown): string {
  const s = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (s === "measured") return "Measured LiDAR/OSM";
  if (s === "floors_x3m") return "Estimated (floors × 3 m)";
  if (s === "default_4m") return "Default 4 m baseline";
  return s || "Unspecified";
}

function formatClassLabel(raw: unknown): string {
  const text = String(raw ?? "").trim();
  if (!text) return "Unspecified";
  return text.replaceAll("_", " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatSqFt(sqft: number): string {
  if (sqft <= 0) return "—";
  if (sqft >= 10000) return `${(sqft / 1000).toFixed(1)}k sq ft`;
  return `${Math.round(sqft).toLocaleString()} sq ft`;
}

function colorsFor(mode: ColorMode, theme: string | null): Record<string, string> {
  const isDark = theme === "dark";
  if (mode === "typology") return isDark ? TYPOLOGY_COLORS_DARK : TYPOLOGY_COLORS_LIGHT;
  return isDark ? HEIGHT_COLORS_DARK : HEIGHT_COLORS_LIGHT;
}

function visualizationFor(viewMode: ViewMode, colorMode: ColorMode, theme: string | null) {
  const isDark = theme === "dark";
  const field = colorMode === "height" ? "height_tier" : "typology";
  const categories = colorsFor(colorMode, theme);
  if (viewMode === "3d") {
    return {
      kind: "extrusion" as const,
      heightField: "render_height",
      heightScale: 2.2,
      colorField: field,
      categories,
      // Translucent architectural prism styling keeps dark-mode street labels readable.
      opacity: isDark ? 0.54 : 0.86,
    };
  }
  return {
    kind: "categorical" as const,
    field,
    categories,
    // Translucent dark-mode fills keep basemap contrast crisp.
    opacity: isDark ? 0.48 : 0.78,
  };
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException ? err.name === "AbortError" : err instanceof Error && err.name === "AbortError";
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function enrichBuildings(rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[]): {
  features: Feature<Geometry | null, BuildingProperties>[];
  nullGeomCount: number;
  namedCount: number;
  measuredCount: number;
} {
  let nullGeomCount = 0;
  let namedCount = 0;
  let measuredCount = 0;

  const features = rawFeatures.map((feature) => {
    const props = feature.properties ?? {};
    if (!feature.geometry) nullGeomCount += 1;

    const id = (props.id ?? feature.id) as string | number | undefined;
    const rawName = String(props.name ?? "").trim();
    if (rawName) namedCount += 1;

    const rawHeight = props.height != null && Number.isFinite(Number(props.height)) ? Number(props.height) : null;
    const renderHeightRaw = Number(props.render_height ?? rawHeight ?? 4);
    const renderHeight =
      Number.isFinite(renderHeightRaw) && renderHeightRaw > 0 ? Math.round(renderHeightRaw * 10) / 10 : 4;
    const numFloors =
      props.num_floors != null && Number.isFinite(Number(props.num_floors)) ? Number(props.num_floors) : null;
    const heightSource = String(props.height_source ?? "default_4m").trim() || "default_4m";
    if (heightSource === "measured") measuredCount += 1;

    const typology = classifyTypology(props.subtype, props.class);
    const classLabel = formatClassLabel(props.class);
    const areaSqM = geodesicAreaSqMeters(feature.geometry);
    const footprintSqFt = Math.round(areaSqM * SQ_FT_PER_SQ_M);

    const fallbackName =
      classLabel !== "Unspecified"
        ? `${classLabel} #${id ?? "—"}`
        : typology !== "Unclassified"
          ? `${typology} #${id ?? "—"}`
          : `Structure #${id ?? "—"}`;

    return {
      ...feature,
      properties: {
        ...props,
        id,
        name: rawName,
        building: rawName || fallbackName,
        subtype: String(props.subtype ?? "").trim() || "—",
        class_label: classLabel,
        typology,
        height: renderHeight,
        render_height: renderHeight,
        height_label: `${renderHeight.toFixed(1)} m`,
        height_tier: classifyHeightTier(renderHeight),
        num_floors: numFloors,
        floors: numFloors !== null ? `${numFloors} ${numFloors === 1 ? "floor" : "floors"}` : "—",
        height_source: heightSource,
        source: formatHeightSource(heightSource),
        footprint_sqft: footprintSqFt,
        footprint: formatSqFt(footprintSqFt),
      },
    };
  });

  return { features, nullGeomCount, namedCount, measuredCount };
}

async function readDistrictPages(
  source: HonuaSource<Record<string, unknown>>,
  door: DoorSpec,
  bbox: BBox,
  signal: AbortSignal,
  onProgress: (loaded: number, page: number) => void,
): Promise<DoorLoadResult> {
  const features: Feature<Geometry | null, Record<string, unknown>>[] = [];
  let durationMs = 0;
  let requests = 0;
  let protocol: string = source.protocol;
  let capped = false;

  const countPromise = source.count({ bbox }, { signal }).catch(() => null);

  let page = await source.query({ bbox, limit: PAGE_SIZE, offset: 0 }, { signal });
  while (requests < Math.ceil(MAX_DISTRICT_FEATURES / PAGE_SIZE)) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    onProgress(features.length, requests);

    if (!page.truncated || page.features.length === 0) break;
    if (features.length >= MAX_DISTRICT_FEATURES) {
      capped = true;
      break;
    }

    if (page.nextPage) {
      page = await page.nextPage();
    } else if (page.nextOffset !== undefined) {
      page = await source.query({ bbox, limit: PAGE_SIZE, offset: page.nextOffset }, { signal });
    } else {
      break;
    }
  }

  const totalCount = await countPromise;
  const trimmed = features.length > MAX_DISTRICT_FEATURES ? features.slice(0, MAX_DISTRICT_FEATURES) : features;
  if (features.length > MAX_DISTRICT_FEATURES || (totalCount !== null && totalCount > trimmed.length)) {
    capped = true;
  }

  return {
    id: door.id,
    label: door.label,
    features: trimmed,
    totalCount,
    durationMs,
    requests,
    capped,
    protocol,
  };
}

function setDoorState(id: DoorId, badge: string, tone: Tone, metrics: string, sub?: string): void {
  const badgeEl = document.querySelector<HTMLElement>(`[data-door-badge="${id}"]`);
  const metricsEl = document.querySelector<HTMLElement>(`[data-door="${id}"]`);
  if (badgeEl) {
    badgeEl.textContent = badge;
    badgeEl.dataset.tone = tone;
  }
  if (metricsEl) {
    metricsEl.replaceChildren();
    if (sub) {
      const main = document.createElement("span");
      main.textContent = metrics;
      const detail = document.createElement("span");
      detail.className = "door-metrics-sub";
      detail.textContent = sub;
      metricsEl.append(main, detail);
    } else {
      metricsEl.textContent = metrics;
    }
  }
}

function setVerificationState(tone: Tone, text: string, pillLabel?: string): void {
  const banner = document.querySelector<HTMLElement>("[data-verify-banner]");
  const label = document.querySelector<HTMLElement>("[data-verify-text]");
  const topDot = document.querySelector<HTMLElement>("[data-overall-dot]");
  const pill = document.querySelector<HTMLElement>("[data-provenance-label]");
  if (banner) banner.dataset.tone = tone;
  if (label) label.textContent = text;
  if (topDot) topDot.dataset.tone = tone;
  if (pill && pillLabel) pill.textContent = pillLabel;
}

function setLoadingDetail(title: string, detail: string): void {
  const titleEl = document.querySelector<HTMLElement>("[data-loading-title]");
  const detailEl = document.querySelector<HTMLElement>("[data-loading-detail]");
  if (titleEl) titleEl.textContent = title;
  if (detailEl) detailEl.textContent = detail;
}

function formatDoorMetrics(result: DoorLoadResult): [string, string] {
  const loaded = result.features.length.toLocaleString();
  const countPart =
    result.totalCount !== null
      ? result.totalCount === result.features.length
        ? `${loaded} / ${result.totalCount.toLocaleString()} footprints`
        : `${loaded} of ${result.totalCount.toLocaleString()} footprints`
      : `${loaded} footprints`;
  const pageWord = result.requests === 1 ? "page" : "pages";
  return [countPart, `${Math.round(result.durationMs).toLocaleString()} ms · ${result.requests} ${pageWord}`];
}

function syncServerLinks(): void {
  const host = new URL(SERVER).host;
  const serverLink = document.querySelector<HTMLAnchorElement>("[data-server-link]");
  if (serverLink) {
    serverLink.href = SERVER;
    serverLink.textContent = host;
  }
  for (const door of DOORS) {
    const link = document.querySelector<HTMLAnchorElement>(`[data-door-link="${door.id}"]`);
    if (link) link.href = door.inspectUrl;
  }
  const errorLink = document.querySelector<HTMLAnchorElement>("[data-error-link]");
  if (errorLink) errorLink.href = DOORS[0].inspectUrl;
}

function renderHeightSourceStats(
  total: number,
  groups: readonly { readonly category: string; readonly count: number }[],
): void {
  const totalEl = document.querySelector<HTMLElement>("[data-county-total]");
  const listEl = document.querySelector<HTMLUListElement>("[data-source-bars]");
  if (totalEl) totalEl.textContent = `${total.toLocaleString()} total`;
  if (!listEl) return;

  const sorted = [...groups].sort((a, b) => b.count - a.count);
  const maxCount = Math.max(1, ...sorted.map((g) => g.count));
  listEl.replaceChildren();

  for (const group of sorted) {
    const li = document.createElement("li");
    li.className = "stat-bar-row";

    const label = document.createElement("span");
    label.className = "stat-bar-label";
    label.textContent = formatHeightSource(group.category);
    label.title = formatHeightSource(group.category);

    const track = document.createElement("span");
    track.className = "stat-bar-track";
    const fill = document.createElement("span");
    fill.className = "stat-bar-fill";
    fill.style.width = `${Math.max(3, Math.round((group.count / maxCount) * 100))}%`;
    track.append(fill);

    const count = document.createElement("span");
    count.className = "stat-bar-count";
    count.textContent = group.count.toLocaleString();

    li.append(label, track, count);
    listEl.append(li);
  }
}

async function loadCountyStats(
  geoSource: HonuaSource<Record<string, unknown>>,
  signal: AbortSignal,
  runId: number,
): Promise<void> {
  if (countyStatsLoaded) return;
  const listEl = document.querySelector<HTMLUListElement>("[data-source-bars]");
  try {
    const provider = createSourceAggregationProvider(geoSource, { enableServerStatistics: true });
    const result = await provider.aggregate({ kind: "groupBy", field: "height_source", stat: "count", signal });
    if (runId !== activeRunId || signal.aborted) return;
    if (result?.groups?.length) {
      countyStatsLoaded = true;
      const sum = result.groups.reduce((acc, g) => acc + g.count, 0);
      renderHeightSourceStats(result.totalCount ?? result.count ?? sum, result.groups);
      return;
    }
    const count = await geoSource.count(undefined, { signal });
    if (runId !== activeRunId || signal.aborted) return;
    const totalEl = document.querySelector<HTMLElement>("[data-county-total]");
    if (totalEl) totalEl.textContent = `${count.toLocaleString()} total`;
    if (listEl) {
      listEl.replaceChildren();
      const li = document.createElement("li");
      li.className = "stat-empty";
      li.textContent = "Server height statistics unavailable.";
      listEl.append(li);
    }
  } catch (err) {
    if (isAbortError(err) || runId !== activeRunId) return;
    if (listEl && !countyStatsLoaded) {
      listEl.replaceChildren();
      const li = document.createElement("li");
      li.className = "stat-empty";
      li.textContent = "Could not load county-wide building statistics.";
      listEl.append(li);
    }
  }
}

function renderHud(exploration: HonuaExplorationElement): void {
  const scopeEl = document.querySelector<HTMLElement>("[data-scope-summary]");
  const countMetricEl = document.querySelector<HTMLElement>("[data-metric-count]");
  const maxHeightEl = document.querySelector<HTMLElement>("[data-metric-max-height]");
  const measuredEl = document.querySelector<HTMLElement>("[data-metric-measured]");
  const barsEl = document.querySelector<HTMLElement>("[data-ordinal-bars]");
  const clearBtn = document.querySelector<HTMLButtonElement>("[data-clear-bar-filter]");
  const tallestList = document.querySelector<HTMLUListElement>("[data-tallest-list]");
  const tallestCountEl = document.querySelector<HTMLElement>("[data-tallest-count]");
  const registrySummaryEl = document.querySelector<HTMLElement>("[data-registry-summary]");

  const snapshot = exploration.context.getSnapshot();
  const total = snapshot.allFeatures.length;
  const visible = [...exploration.context.getVisibleFeatures({ followExtent: true })];
  const barScope = [...exploration.context.getVisibleFeatures({ followExtent: true, excludeOwnerId: FILTER_OWNER })];
  const inViewCount = snapshot.extent ? snapshot.extentFeatures.length : snapshot.features.length;

  // Sync active filter state if cleared externally.
  if (!snapshot.filterClauses[FILTER_OWNER]) {
    activeBarCategory = null;
  }

  let maxH = 0;
  let measuredInView = 0;
  let tallCount = 0;
  for (const feat of visible) {
    const p = (feat.properties ?? {}) as Partial<BuildingProperties>;
    const h = Number(p.render_height ?? 0);
    if (h > maxH) maxH = h;
    if (p.height_source === "measured") measuredInView += 1;
    if (h > 8) tallCount += 1;
  }

  if (scopeEl) {
    if (snapshot.loading) {
      scopeEl.textContent = "Loading building footprints…";
    } else {
      const countLabel =
        inViewCount !== total
          ? `${inViewCount.toLocaleString()} of ${total.toLocaleString()} in view`
          : `${total.toLocaleString()} loaded`;
      scopeEl.textContent = visible.length > 0 ? `${countLabel} · max ${maxH.toFixed(1)} m` : countLabel;
    }
  }

  if (countMetricEl) countMetricEl.textContent = visible.length.toLocaleString();
  if (maxHeightEl) maxHeightEl.textContent = visible.length > 0 ? `${maxH.toFixed(1)} m` : "—";
  if (measuredEl) measuredEl.textContent = measuredInView.toLocaleString();

  if (registrySummaryEl) {
    if (snapshot.loading) {
      registrySummaryEl.textContent = "Loading…";
    } else {
      const countWord = `${visible.length.toLocaleString()} ${visible.length === 1 ? "structure" : "structures"}`;
      registrySummaryEl.textContent = tallCount > 0 ? `${countWord} · ${tallCount} over 8 m` : countWord;
    }
  }

  if (clearBtn) {
    clearBtn.hidden = activeBarCategory === null;
  }

  // Render natural-order height tiers or typology bars.
  if (barsEl) {
    barsEl.replaceChildren();
    if (snapshot.loading) {
      const empty = document.createElement("div");
      empty.className = "bars-empty";
      empty.textContent = "Loading building distribution…";
      barsEl.append(empty);
    } else {
      const field = activeColorMode === "height" ? "height_tier" : "typology";
      const orderedKeys: readonly string[] = activeColorMode === "height" ? HEIGHT_TIERS_ORDERED : TYPOLOGIES_ORDERED;
      const counts = new Map<string, number>(orderedKeys.map((k) => [k, 0]));
      for (const feat of barScope) {
        const key = String(feat.properties?.[field] ?? "");
        if (counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
      }

      const maxBucket = Math.max(1, ...counts.values());
      const palette = colorsFor(activeColorMode, exploration.getAttribute("theme"));
      const hasActive = activeBarCategory !== null;

      for (const key of orderedKeys) {
        const count = counts.get(key) ?? 0;
        const isActive = activeBarCategory === key;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `ordinal-bar-btn${hasActive && !isActive ? " is-dimmed" : ""}`;
        btn.dataset.tierKey = key;
        btn.setAttribute("aria-pressed", String(isActive));
        btn.disabled = count === 0 && !isActive;

        const head = document.createElement("span");
        head.className = "ordinal-bar-head";

        const labelWrap = document.createElement("span");
        labelWrap.className = "ordinal-bar-label";
        const swatch = document.createElement("span");
        swatch.className = "ordinal-swatch";
        swatch.style.background = palette[key] ?? "#64748b";
        swatch.setAttribute("aria-hidden", "true");
        const labelText = document.createElement("span");
        labelText.textContent = key;
        labelWrap.append(swatch, labelText);

        const countSpan = document.createElement("span");
        countSpan.className = "ordinal-bar-count";
        countSpan.textContent = count.toLocaleString();
        head.append(labelWrap, countSpan);

        const track = document.createElement("span");
        track.className = "ordinal-bar-track";
        const fill = document.createElement("span");
        fill.className = "ordinal-bar-fill";
        fill.style.width = count > 0 ? `${Math.max(4, Math.round((count / maxBucket) * 100))}%` : "0%";
        fill.style.background = palette[key] ?? "#64748b";
        track.append(fill);

        btn.append(head, track);
        btn.addEventListener("click", () => {
          const next = activeBarCategory === key ? null : key;
          activeBarCategory = next;
          exploration.context.setFilter(FILTER_OWNER, next ? filter.eq(field, next) : null, {
            label: next ? `${activeColorMode === "height" ? "Height" : "Typology"}: ${next}` : undefined,
          });
        });

        barsEl.append(btn);
      }
    }
  }

  // Render top 4 tallest buildings in view (preferring named landmarks on height tie).
  if (tallestList && tallestCountEl) {
    tallestCountEl.textContent = visible.length.toLocaleString();
    tallestList.replaceChildren();

    if (snapshot.loading) {
      const li = document.createElement("li");
      li.className = "tallest-empty";
      li.textContent = "Loading landmarks…";
      tallestList.append(li);
      return;
    }

    if (visible.length === 0) {
      const li = document.createElement("li");
      li.className = "tallest-empty";
      li.textContent = "No buildings match the active filter or map extent.";
      tallestList.append(li);
      return;
    }

    visible.sort((a, b) => {
      const pa = (a.properties ?? {}) as Partial<BuildingProperties>;
      const pb = (b.properties ?? {}) as Partial<BuildingProperties>;
      const dh = (pb.render_height ?? 0) - (pa.render_height ?? 0);
      if (Math.abs(dh) > 0.1) return dh;
      return (pb.name ? 1 : 0) - (pa.name ? 1 : 0) || (pb.footprint_sqft ?? 0) - (pa.footprint_sqft ?? 0);
    });

    const palette = colorsFor(activeColorMode, exploration.getAttribute("theme"));
    const colorField = activeColorMode === "height" ? "height_tier" : "typology";
    const selectedId = snapshot.selectedFeature?.properties?.id;

    for (const feature of visible.slice(0, 4)) {
      const p = (feature.properties ?? {}) as Partial<BuildingProperties>;
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tallest-item";
      if (selectedId !== undefined && p.id === selectedId) {
        btn.setAttribute("aria-current", "true");
      }

      const top = document.createElement("div");
      top.className = "tallest-item-top";

      const nameWrap = document.createElement("span");
      nameWrap.className = "tallest-item-name";
      const sw = document.createElement("span");
      sw.className = "ordinal-swatch";
      sw.style.background = palette[String(p[colorField] ?? "")] ?? "#64748b";
      sw.setAttribute("aria-hidden", "true");
      const nameSpan = document.createElement("span");
      nameSpan.textContent = String(p.building ?? "Structure");
      nameWrap.append(sw, nameSpan);

      const hSpan = document.createElement("span");
      hSpan.className = "tallest-item-height";
      hSpan.textContent = String(p.height_label ?? "—");
      top.append(nameWrap, hSpan);

      const meta = document.createElement("div");
      meta.className = "tallest-item-meta";
      const typePart =
        p.typology && p.typology !== "Unclassified"
          ? p.typology
          : p.class_label && p.class_label !== "Unspecified"
            ? p.class_label
            : null;
      const parts = [typePart, p.floors && p.floors !== "—" ? p.floors : null, p.footprint].filter(Boolean);
      meta.textContent = parts.join(" · ");

      btn.append(top, meta);
      btn.addEventListener("click", () => {
        exploration.context.flyToFeature(feature, { zoom: 16.4, duration: 480 });
        exploration.context.openDrawer(feature);
      });

      li.append(btn);
      tallestList.append(li);
    }
  }
}

function setActiveDistrictButton(activeId: string | null): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-district-btn]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.districtBtn === activeId));
  }
  const labelEl = document.querySelector<HTMLElement>("[data-district-label]");
  if (labelEl) labelEl.textContent = activeDistrictLabel;
}

function wireProvenancePopover(): void {
  const trigger = document.querySelector<HTMLButtonElement>("[data-provenance-btn]");
  const popover = document.querySelector<HTMLElement>("[data-provenance-popover]");
  const closeBtn = document.querySelector<HTMLButtonElement>("[data-provenance-close]");
  if (!trigger || !popover) return;

  const setOpen = (open: boolean) => {
    popover.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
  };

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(popover.hidden);
  });
  closeBtn?.addEventListener("click", () => setOpen(false));
  document.addEventListener("click", (e) => {
    if (!popover.hidden && !popover.contains(e.target as Node) && !trigger.contains(e.target as Node)) {
      setOpen(false);
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !popover.hidden) {
      setOpen(false);
      trigger.focus();
    }
  });
}

function wireHudAndRegistryToggles(): void {
  const hud = document.querySelector<HTMLElement>("[data-structural-hud]");
  const hudBody = document.querySelector<HTMLElement>("[data-hud-body]");
  const hudBtn = document.querySelector<HTMLButtonElement>("[data-hud-collapse]");
  if (hud && hudBody && hudBtn) {
    hudBtn.addEventListener("click", () => {
      const nextCollapsed = hud.dataset.collapsed !== "true";
      hud.dataset.collapsed = String(nextCollapsed);
      hudBody.hidden = nextCollapsed;
      hudBtn.setAttribute("aria-expanded", String(!nextCollapsed));
      hudBtn.setAttribute("aria-label", nextCollapsed ? "Expand structural lens" : "Collapse structural lens");
    });
  }

  const drawer = document.querySelector<HTMLElement>("[data-registry-drawer]");
  const body = document.querySelector<HTMLElement>("[data-registry-body]");
  const toggleBtn = document.querySelector<HTMLButtonElement>("[data-registry-toggle]");
  if (drawer && body && toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      const nextExpanded = drawer.dataset.expanded !== "true";
      drawer.dataset.expanded = String(nextExpanded);
      body.hidden = !nextExpanded;
      toggleBtn.setAttribute("aria-expanded", String(nextExpanded));
    });
  }
}

function wireViewAndColorControls(exploration: HonuaExplorationElement | null): void {
  if (!exploration) return;

  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-view-mode]")) {
    btn.addEventListener("click", () => {
      const next = btn.dataset.viewMode === "2d" ? "2d" : "3d";
      if (next === activeViewMode) return;
      activeViewMode = next;
      for (const sibling of document.querySelectorAll<HTMLButtonElement>("[data-view-mode]")) {
        sibling.setAttribute("aria-pressed", String(sibling.dataset.viewMode === next));
      }
      exploration.context.setVisualization(
        visualizationFor(activeViewMode, activeColorMode, exploration.getAttribute("theme")),
      );
      exploration.context.setCamera(
        next === "3d"
          ? { pitch: activeDistrict.pitch, bearing: activeDistrict.bearing, duration: 480 }
          : { pitch: 0, bearing: 0, duration: 420 },
      );
    });
  }

  for (const tab of document.querySelectorAll<HTMLButtonElement>("[data-color-mode]")) {
    tab.addEventListener("click", () => {
      const next = tab.dataset.colorMode === "typology" ? "typology" : "height";
      if (next === activeColorMode) return;
      activeColorMode = next;
      activeBarCategory = null;
      exploration.context.setFilter(FILTER_OWNER, null);
      for (const sibling of document.querySelectorAll<HTMLButtonElement>("[data-color-mode]")) {
        sibling.setAttribute("aria-selected", String(sibling.dataset.colorMode === next));
      }
      const colorField = next === "height" ? "height_tier" : "typology";
      exploration.setAttribute("color-field", colorField);
      exploration.context.setVisualization(
        visualizationFor(activeViewMode, activeColorMode, exploration.getAttribute("theme")),
      );
      renderHud(exploration);
    });
  }

  document.querySelector<HTMLButtonElement>("[data-clear-bar-filter]")?.addEventListener("click", () => {
    activeBarCategory = null;
    exploration.context.setFilter(FILTER_OWNER, null);
    renderHud(exploration);
  });
}

function wireThemeToggle(exploration: HonuaExplorationElement | null): void {
  const btn = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  const mapEl = document.querySelector("honua-map");
  const moonIcon = btn?.querySelector<SVGElement>('[data-theme-icon="moon"]');
  const sunIcon = btn?.querySelector<SVGElement>('[data-theme-icon="sun"]');
  if (!btn || !exploration) return;

  const applyTheme = (next: "light" | "dark") => {
    exploration.setAttribute("theme", next);
    document.documentElement.setAttribute("data-honua-theme", next);
    const currentBasemap = mapEl?.getAttribute("basemap");
    if (currentBasemap === "paper" || currentBasemap === "daylight" || currentBasemap === "dark") {
      mapEl?.setAttribute("basemap", next === "dark" ? "dark" : "paper");
    }
    const isDark = next === "dark";
    btn.setAttribute("aria-pressed", String(isDark));
    btn.setAttribute("aria-label", isDark ? "Switch to light theme" : "Switch to dark theme");
    if (moonIcon) moonIcon.toggleAttribute("hidden", isDark);
    if (sunIcon) sunIcon.toggleAttribute("hidden", !isDark);
    if (exploration.context.getSnapshot().allFeatures.length > 0) {
      exploration.context.setVisualization(visualizationFor(activeViewMode, activeColorMode, next));
    }
    renderHud(exploration);
  };

  btn.addEventListener("click", () => {
    const current = exploration.getAttribute("theme") === "dark" ? "dark" : "light";
    applyTheme(current === "dark" ? "light" : "dark");
  });
}

function renderDataNote(
  capped: boolean,
  totalCount: number | null,
  loaded: number,
  namedCount: number,
  measuredCount: number,
  nullGeomCount: number,
): void {
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  if (!noteEl) return;
  const parts: string[] = [
    `${measuredCount.toLocaleString()} measured heights and ${namedCount.toLocaleString()} named structures in this view.`,
  ];
  if (capped) {
    const totalLabel = totalCount !== null ? ` of ${totalCount.toLocaleString()}` : "";
    parts.push(`Capped at ${loaded.toLocaleString()}${totalLabel} footprints.`);
  }
  if (nullGeomCount > 0) {
    parts.push(`${nullGeomCount.toLocaleString()} records lack geometry.`);
  }
  noteEl.textContent = parts.join(" ");
  noteEl.hidden = false;
}

async function runDistrictLoad(
  exploration: HonuaExplorationElement | null,
  bbox: BBox,
  label: string,
  preset: DistrictPreset | null,
  moveCamera: boolean,
): Promise<void> {
  // Abort any in-flight load immediately before starting the next request.
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  const runId = ++activeRunId;
  activeBBox = bbox;
  activeDistrictLabel = label;
  if (preset) activeDistrict = preset;

  const host = new URL(SERVER).host;
  const loadingOverlay = document.querySelector<HTMLElement>("[data-loading-overlay]");
  const errorOverlay = document.querySelector<HTMLElement>("[data-error-overlay]");
  const errorDetail = document.querySelector<HTMLElement>("[data-error-detail]");
  const fallbackToast = document.querySelector<HTMLElement>("[data-fallback-toast]");
  const fallbackText = document.querySelector<HTMLElement>("[data-fallback-text]");
  const refreshBtn = document.querySelector<HTMLButtonElement>("[data-refresh-btn]");
  const queryBtn = document.querySelector<HTMLButtonElement>("[data-query-extent-btn]");
  const districtLabelEl = document.querySelector<HTMLElement>("[data-district-label]");

  if (districtLabelEl) districtLabelEl.textContent = label;
  document.body.dataset.state = "loading";
  if (loadingOverlay) loadingOverlay.hidden = false;
  if (errorOverlay) errorOverlay.hidden = true;
  if (fallbackToast) fallbackToast.hidden = true;
  if (refreshBtn) refreshBtn.disabled = true;
  if (queryBtn) queryBtn.disabled = true;

  setLoadingDetail(`Loading ${label} skyline…`, `Querying OGC API Features and GeoServices REST on ${host}`);
  setVerificationState("pending", `Reading ${label} via both protocols…`, "Syncing");
  setDoorState("ogc", "Reading", "pending", "Connecting…");
  setDoorState("geoservices", "Reading", "pending", "Connecting…");

  const honua = createHonua({ baseUrl: SERVER });
  let statsPromise: Promise<void> = Promise.resolve();

  try {
    const settled = await Promise.allSettled(
      DOORS.map(async (door) => {
        const source = await honua.open<Record<string, unknown>>(door.url, { signal: controller.signal });
        if (door.id === "geoservices" && !countyStatsLoaded) {
          statsPromise = loadCountyStats(source, controller.signal, runId);
        }
        const result = await readDistrictPages(source, door, bbox, controller.signal, (loaded, page) => {
          if (runId !== activeRunId || controller.signal.aborted) return;
          setDoorState(door.id, `Page ${page}`, "pending", `${loaded.toLocaleString()} footprints read…`);
          if (door.id === "ogc") {
            setLoadingDetail(
              `Loading ${label} skyline…`,
              `Read ${loaded.toLocaleString()} footprints from OGC API Features (page ${page})`,
            );
          }
        });
        if (runId === activeRunId && !controller.signal.aborted) {
          const [countPart, timingPart] = formatDoorMetrics(result);
          setDoorState(
            door.id,
            result.capped ? "Capped" : "Live",
            result.capped ? "warn" : "ok",
            countPart,
            timingPart,
          );
        }
        return result;
      }),
    );

    await statsPromise;
    if (runId !== activeRunId || controller.signal.aborted) return;

    const [ogcResult, geoResult] = settled;
    const ogcData = ogcResult.status === "fulfilled" ? ogcResult.value : null;
    const geoData = geoResult.status === "fulfilled" ? geoResult.value : null;

    if (!ogcData) {
      setDoorState(
        "ogc",
        "Error",
        "error",
        errorMessage(ogcResult.status === "rejected" ? ogcResult.reason : "Unreachable"),
      );
    }
    if (!geoData) {
      setDoorState(
        "geoservices",
        "Error",
        "error",
        errorMessage(geoResult.status === "rejected" ? geoResult.reason : "Unreachable"),
      );
    }

    const chosen = ogcData ?? geoData;
    if (!chosen) {
      const ogcErr = ogcResult.status === "rejected" ? errorMessage(ogcResult.reason) : "Unknown error";
      const geoErr = geoResult.status === "rejected" ? errorMessage(geoResult.reason) : "Unknown error";
      document.body.dataset.state = "error";
      if (loadingOverlay) loadingOverlay.hidden = true;
      if (errorOverlay) errorOverlay.hidden = false;
      if (errorDetail) {
        errorDetail.textContent = `OGC API Features: ${ogcErr}. GeoServices REST: ${geoErr}.`;
      }
      setVerificationState("error", "Both live endpoints failed to respond.", "Offline");
      return;
    }

    const isFallback = !ogcData && Boolean(geoData);
    if (isFallback) {
      const [countPart, timingPart] = formatDoorMetrics(chosen);
      setDoorState("geoservices", "Fallback", "warn", countPart, timingPart);
      setVerificationState(
        "warn",
        `OGC unreachable — showing GeoServices REST (${chosen.features.length.toLocaleString()} footprints).`,
        "Fallback",
      );
      if (fallbackToast && fallbackText) {
        fallbackText.textContent = "OGC API Features was unreachable. Showing live GeoServices REST fallback.";
        fallbackToast.hidden = false;
      }
    } else if (ogcData && geoData) {
      const matchLoaded = ogcData.features.length === geoData.features.length;
      const matchTotal =
        ogcData.totalCount === null || geoData.totalCount === null || ogcData.totalCount === geoData.totalCount;
      const matches = matchLoaded && matchTotal;
      setVerificationState(
        chosen.capped ? "warn" : matches ? "ok" : "warn",
        chosen.capped
          ? `Showing first ${chosen.features.length.toLocaleString()} of ${(chosen.totalCount ?? chosen.features.length).toLocaleString()} footprints.`
          : matches
            ? `Verified match: ${ogcData.features.length.toLocaleString()} footprints on both protocols.`
            : `Count mismatch: OGC ${ogcData.features.length.toLocaleString()} vs GeoServices ${geoData.features.length.toLocaleString()}.`,
        matches && !chosen.capped ? "Verified" : "Check",
      );
    } else {
      setVerificationState(
        "warn",
        `OGC live (${chosen.features.length.toLocaleString()} footprints). GeoServices REST unreachable.`,
        "Partial",
      );
    }

    const enriched = enrichBuildings(chosen.features);
    renderDataNote(
      chosen.capped,
      chosen.totalCount,
      enriched.features.length,
      enriched.namedCount,
      enriched.measuredCount,
      enriched.nullGeomCount,
    );

    activeBarCategory = null;
    const colorField = activeColorMode === "height" ? "height_tier" : "typology";

    if (!hasRegisteredSource) {
      hasRegisteredSource = true;
      registerHonuaSource(SERVICE_NAME, {
        id: LAYER_ID,
        features: enriched.features,
        colorField,
      });
    } else if (exploration) {
      exploration.context.clearFilters();
      exploration.context.selectFeature(null, { openDrawer: false });
      exploration.context.setFeatures(enriched.features, { sourceId: LAYER_ID, colorField });
    }

    exploration?.context.setVisualization(
      visualizationFor(activeViewMode, activeColorMode, exploration.getAttribute("theme")),
    );

    if (moveCamera && exploration && preset) {
      exploration.context.setCamera({
        center: preset.center,
        zoom: preset.zoom,
        pitch: activeViewMode === "3d" ? preset.pitch : 0,
        bearing: activeViewMode === "3d" ? preset.bearing : 0,
        duration: 520,
      });
    }

    document.body.dataset.state = isFallback ? "fallback" : "ready";
    if (loadingOverlay) loadingOverlay.hidden = true;
    if (exploration) renderHud(exploration);
  } finally {
    await statsPromise.catch(() => {});
    if (runId === activeRunId) {
      activeController = null;
      if (refreshBtn) refreshBtn.disabled = false;
      if (queryBtn) queryBtn.disabled = false;
    }
    await honua.dispose();
  }
}

function init(): void {
  ensureHonuaTheme();
  defineHonuaElements();
  syncServerLinks();
  wireProvenancePopover();
  wireHudAndRegistryToggles();

  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration");
  wireViewAndColorControls(exploration);
  wireThemeToggle(exploration);

  if (exploration) {
    exploration.context.subscribe(() => renderHud(exploration));
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-district-btn]")) {
    btn.addEventListener("click", () => {
      const preset = DISTRICTS.find((d) => d.id === btn.dataset.districtBtn);
      if (!preset) return;
      activeDistrictLabel = preset.label;
      setActiveDistrictButton(preset.id);
      void runDistrictLoad(exploration, preset.bbox, preset.label, preset, true);
    });
  }

  document.querySelector<HTMLButtonElement>("[data-query-extent-btn]")?.addEventListener("click", () => {
    const ext = exploration?.context.getSnapshot().extent;
    if (!ext) return;
    activeDistrictLabel = "Visible map area";
    setActiveDistrictButton(null);
    void runDistrictLoad(exploration, ext, "Visible map area", null, false);
  });

  const retry = () => {
    void runDistrictLoad(exploration, activeBBox, activeDistrictLabel, null, false);
  };

  document.querySelector<HTMLButtonElement>("[data-refresh-btn]")?.addEventListener("click", retry);
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-retry-btn]")) {
    btn.addEventListener("click", retry);
  }

  void runDistrictLoad(exploration, DISTRICTS[0].bbox, DISTRICTS[0].label, DISTRICTS[0], true);
}

init();
