import "maplibre-gl/dist/maplibre-gl.css";
import { type HonuaSource, createHonua, filter } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { haversineDistanceMeters } from "@honua/sdk/geometry";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import type { BBox, Feature, Geometry } from "geojson";

type DoorId = "ogc" | "geoservices";
type Tone = "pending" | "ok" | "warn" | "error";

/** Natural Hawaiian elevation order: Mauka (mountain) down to Makai (ocean) and Civic. */
type LandformFamily =
  | "Summits & Craters"
  | "Valleys & Uplands"
  | "Waters & Streams"
  | "Coasts & Bays"
  | "Islands & Channels"
  | "Civic & Settlements";

interface ChapterSpec {
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
  readonly prose: string;
  readonly bbox: BBox;
}

interface PlaceProperties extends Record<string, unknown> {
  id?: string | number;
  name: string;
  search_key: string;
  feature_class: string;
  landform_family: LandformFamily;
  county_name: string;
  lat: number | null;
  lng: number | null;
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
const LAYER_ID = "6";
const SERVICE_NAME = "maui-place-names";
const PAGE_SIZE = 1000;
const MAX_CHAPTER_FEATURES = 2600;
const FAMILY_FILTER_OWNER = "gazetteer-family";
const SEARCH_FILTER_OWNER = "gazetteer-search";
const METERS_PER_MILE = 1609.344;
const FEET_PER_METER = 3.280839895;

const MAUKA_TO_MAKAI_ORDER: readonly LandformFamily[] = [
  "Summits & Craters",
  "Valleys & Uplands",
  "Waters & Streams",
  "Coasts & Bays",
  "Islands & Channels",
  "Civic & Settlements",
];

const FAMILY_COLORS_LIGHT: Record<LandformFamily, string> = {
  "Summits & Craters": "#a83c24",
  "Valleys & Uplands": "#346b42",
  "Waters & Streams": "#0e7490",
  "Coasts & Bays": "#1d5fa7",
  "Islands & Channels": "#5b429c",
  "Civic & Settlements": "#b86b15",
};

const FAMILY_COLORS_DARK: Record<LandformFamily, string> = {
  "Summits & Craters": "#f87171",
  "Valleys & Uplands": "#4ade80",
  "Waters & Streams": "#22d3ee",
  "Coasts & Bays": "#60a5fa",
  "Islands & Channels": "#c084fc",
  "Civic & Settlements": "#fbbf24",
};

const CHAPTERS: readonly ChapterSpec[] = [
  {
    id: "haleakala",
    label: "Haleakalā & Upcountry",
    shortLabel: "Haleakalā",
    prose: "Shield volcano rising 3,055 m from coastal lava fields and dryland gulches to alpine cinder cones.",
    bbox: [-156.47, 20.61, -156.13, 20.96],
  },
  {
    id: "west-maui",
    label: "Mauna Kahalawai · West Maui",
    shortLabel: "West Maui",
    prose: "Deep radial amphitheater valleys, knife-edge ridges, and sheltered bays carved around Puʻu Kukui.",
    bbox: [-156.71, 20.77, -156.47, 21.04],
  },
  {
    id: "hana",
    label: "Hāna & Windward Coast",
    shortLabel: "Hāna Coast",
    prose: "Tradewind rainforest slopes lined with perennial streams, plunge pools, sea arches, and basalt headlands.",
    bbox: [-156.25, 20.62, -155.97, 20.92],
  },
  {
    id: "molokai",
    label: "Molokaʻi & Kalawao",
    shortLabel: "Molokaʻi",
    prose: "Towering north-shore sea cliffs, the Kalaupapa peninsula, and south-coast fringing reef flats.",
    bbox: [-157.32, 21.04, -156.7, 21.23],
  },
  {
    id: "lanai",
    label: "Lānaʻi & Kahoʻolawe",
    shortLabel: "Lānaʻi & Kahoʻolawe",
    prose: "Leeward upland basins, coastal pali cliffs, offshore stacks, and inter-island ocean channels.",
    bbox: [-157.08, 20.5, -156.52, 20.94],
  },
  {
    id: "all",
    label: "All Maui Nui",
    shortLabel: "All Maui Nui",
    prose:
      "Every official Maui County place name across four islands, ordered mauka to makai across 32 landform classes.",
    bbox: [-157.32, 20.5, -155.97, 21.23],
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
let elevationController: AbortController | null = null;
let hasRegisteredSource = false;
let hasInitialCamera = false;
let activeChapter: ChapterSpec = CHAPTERS[0];
let activeChapterTitle = CHAPTERS[0].label;
let activeBBox: BBox = CHAPTERS[0].bbox;
let activeFamily: LandformFamily | null = null;
let activeSearchText = "";
let selectedCardId: string | number | null = null;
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

/** Normalize Hawaiian diacritics (kahakō macrons & ʻokina glottal stops) for effortless ASCII search. */
function normalizeSearchText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[\u02bb\u2018\u2019'`ʻ]/g, "")
    .toLowerCase()
    .trim();
}

function classifyLandformFamily(featureClass: string): LandformFamily {
  const fc = featureClass.trim();
  if (/^(Summit|Crater|Ridge|Cliff|Pillar|Slope|Range)$/i.test(fc)) return "Summits & Craters";
  if (/^(Valley|Basin|Flat|Area|Lava|Woods|Bench)$/i.test(fc)) return "Valleys & Uplands";
  if (/^(Stream|Falls|Spring|Reservoir|Canal|Lake|Swamp)$/i.test(fc)) return "Waters & Streams";
  if (/^(Bay|Beach|Cape|Bar|Arch)$/i.test(fc)) return "Coasts & Bays";
  if (/^(Island|Channel)$/i.test(fc)) return "Islands & Channels";
  return "Civic & Settlements";
}

function extractPointCoords(geometry: Geometry | null): [number, number] | null {
  if (!geometry) return null;
  if (geometry.type === "Point" && geometry.coordinates.length >= 2) {
    return [geometry.coordinates[0], geometry.coordinates[1]];
  }
  if (geometry.type === "MultiPoint" && geometry.coordinates.length > 0 && geometry.coordinates[0].length >= 2) {
    return [geometry.coordinates[0][0], geometry.coordinates[0][1]];
  }
  return null;
}

function familyColorsFor(theme: string | null): Record<LandformFamily, string> {
  return theme === "dark" ? FAMILY_COLORS_DARK : FAMILY_COLORS_LIGHT;
}

function gazetteerVizFor(theme: string | null) {
  return {
    kind: "categorical" as const,
    field: "landform_family",
    categories: familyColorsFor(theme),
    opacity: theme === "dark" ? 0.92 : 0.94,
  };
}

function padBBox(bbox: BBox): BBox {
  const [minX, minY, maxX, maxY] = bbox;
  const w = Math.max(0.02, maxX - minX);
  const h = Math.max(0.02, maxY - minY);
  return [minX - w * 0.06, minY - h * 0.08, maxX + w * 0.06, maxY + h * 0.1];
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException ? err.name === "AbortError" : err instanceof Error && err.name === "AbortError";
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function enrichPlaces(rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[]): {
  features: Feature<Geometry | null, PlaceProperties>[];
  nullGeomCount: number;
  classCount: number;
} {
  let nullGeomCount = 0;
  const classes = new Set<string>();

  const features = rawFeatures.map((feature) => {
    const props = feature.properties ?? {};
    const coords = extractPointCoords(feature.geometry);
    if (!coords) nullGeomCount += 1;

    const name = String(props.name ?? "Unnamed landmark").trim() || "Unnamed landmark";
    const featureClass = String(props.feature_class ?? "Place").trim() || "Place";
    classes.add(featureClass);
    const countyName = String(props.county_name ?? "Maui").trim() || "Maui";
    const family = classifyLandformFamily(featureClass);

    return {
      ...feature,
      properties: {
        ...props,
        id: (props.id ?? feature.id) as string | number | undefined,
        name,
        search_key: normalizeSearchText(`${name} ${featureClass} ${family} ${countyName}`),
        feature_class: featureClass,
        landform_family: family,
        county_name: countyName,
        lng: coords ? Math.round(coords[0] * 10000) / 10000 : null,
        lat: coords ? Math.round(coords[1] * 10000) / 10000 : null,
      },
    };
  });

  return { features, nullGeomCount, classCount: classes.size };
}

async function readChapterPages(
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
  while (requests < Math.ceil(MAX_CHAPTER_FEATURES / PAGE_SIZE)) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    onProgress(features.length, requests);

    if (!page.truncated || page.features.length === 0) break;
    if (features.length >= MAX_CHAPTER_FEATURES) {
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
  const trimmed = features.length > MAX_CHAPTER_FEATURES ? features.slice(0, MAX_CHAPTER_FEATURES) : features;
  if (features.length > MAX_CHAPTER_FEATURES || (totalCount !== null && totalCount > trimmed.length)) {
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
        ? `${loaded} / ${result.totalCount.toLocaleString()} places`
        : `${loaded} of ${result.totalCount.toLocaleString()} places`
      : `${loaded} places`;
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

function renderClassSummary(
  total: number,
  groups: readonly { readonly category: string; readonly count: number }[],
): void {
  const totalEl = document.querySelector<HTMLElement>("[data-county-total]");
  const listEl = document.querySelector<HTMLUListElement>("[data-class-bars]");
  if (totalEl) totalEl.textContent = `${total.toLocaleString()} total`;
  if (!listEl) return;

  const sorted = [...groups].sort((a, b) => b.count - a.count).slice(0, 8);
  const maxCount = Math.max(1, ...sorted.map((g) => g.count));
  listEl.replaceChildren();

  for (const group of sorted) {
    const li = document.createElement("li");
    li.className = "stat-bar-row";

    const label = document.createElement("span");
    label.className = "stat-bar-label";
    label.textContent = group.category || "Unclassified";
    label.title = group.category || "Unclassified";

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
  const listEl = document.querySelector<HTMLUListElement>("[data-class-bars]");
  try {
    const provider = createSourceAggregationProvider(geoSource, { enableServerStatistics: true });
    const result = await provider.aggregate({ kind: "groupBy", field: "feature_class", stat: "count", signal });
    if (runId !== activeRunId || signal.aborted) return;
    if (result?.groups?.length) {
      countyStatsLoaded = true;
      const sum = result.groups.reduce((acc, g) => acc + g.count, 0);
      renderClassSummary(result.totalCount ?? result.count ?? sum, result.groups);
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
      li.textContent = "Server landform statistics unavailable.";
      listEl.append(li);
    }
  } catch (err) {
    if (isAbortError(err) || runId !== activeRunId) return;
    if (listEl && !countyStatsLoaded) {
      listEl.replaceChildren();
      const li = document.createElement("li");
      li.className = "stat-empty";
      li.textContent = "Could not load county-wide landform statistics.";
      listEl.append(li);
    }
  }
}

async function queryTerrainElevation(lng: number, lat: number, targetEl: HTMLElement): Promise<void> {
  elevationController?.abort();
  const controller = new AbortController();
  elevationController = controller;
  targetEl.textContent = "Querying DEM…";

  try {
    const params = new URLSearchParams({
      geometry: JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }),
      returnGeometry: "false",
      returnCatalogItems: "false",
      f: "json",
    });
    const res = await fetch(`${SERVER}/rest/services/maui-terrain/ImageServer/identify?${params}`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      if (!controller.signal.aborted) targetEl.textContent = "Unavailable";
      return;
    }
    const data = (await res.json()) as { value?: string | number; properties?: { HasData?: boolean; Band_1?: number } };
    if (controller.signal.aborted) return;
    const rawVal = data.properties?.Band_1 ?? (data.value !== undefined ? Number(data.value) : Number.NaN);
    if (!Number.isFinite(rawVal) || data.properties?.HasData === false) {
      targetEl.textContent = "Offshore / sea level";
      return;
    }
    const meters = Math.max(0, Math.round(rawVal));
    const feet = Math.round(meters * FEET_PER_METER);
    targetEl.textContent = `${feet.toLocaleString()} ft (${meters.toLocaleString()} m)`;
  } catch (err) {
    if (isAbortError(err)) return;
    targetEl.textContent = "Unavailable";
  }
}

function renderFieldCard(
  exploration: HonuaExplorationElement,
  feature: Feature<Geometry | null, Record<string, unknown>> | null,
): void {
  const card = document.querySelector<HTMLElement>("[data-field-card]");
  if (!card) return;

  if (!feature) {
    selectedCardId = null;
    elevationController?.abort();
    card.hidden = true;
    return;
  }

  const p = (feature.properties ?? {}) as Partial<PlaceProperties>;
  const id = p.id ?? feature.id ?? null;
  const family = (p.landform_family ?? "Civic & Settlements") as LandformFamily;
  const colors = familyColorsFor(exploration.getAttribute("theme"));
  const coords = extractPointCoords(feature.geometry);

  const dotEl = document.querySelector<HTMLElement>("[data-card-dot]");
  const familyLabelEl = document.querySelector<HTMLElement>("[data-card-family-label]");
  const nameEl = document.querySelector<HTMLElement>("[data-card-name]");
  const classEl = document.querySelector<HTMLElement>("[data-card-class]");
  const countyEl = document.querySelector<HTMLElement>("[data-card-county]");
  const elevEl = document.querySelector<HTMLElement>("[data-card-elevation]");
  const coordsEl = document.querySelector<HTMLElement>("[data-card-coords]");
  const nearbyList = document.querySelector<HTMLUListElement>("[data-card-nearby]");

  if (dotEl) dotEl.style.background = colors[family];
  if (familyLabelEl) familyLabelEl.textContent = family;
  if (nameEl) nameEl.textContent = String(p.name ?? "Unnamed landmark");
  if (classEl) classEl.textContent = String(p.feature_class ?? "—");
  if (countyEl) countyEl.textContent = `${String(p.county_name ?? "Maui")} County`;
  if (coordsEl) {
    coordsEl.textContent = coords ? `${coords[1].toFixed(4)}°N, ${Math.abs(coords[0]).toFixed(4)}°W` : "—";
  }

  card.hidden = false;

  if (elevEl && coords && selectedCardId !== id) {
    selectedCardId = id;
    void queryTerrainElevation(coords[0], coords[1], elevEl);
  } else if (elevEl && !coords) {
    elevEl.textContent = "—";
  }

  // Compute 3 nearest named landmarks via haversineDistanceMeters.
  if (nearbyList && coords) {
    const all = exploration.context.getSnapshot().allFeatures;
    const neighbors: Array<{ feature: Feature<Geometry | null, Record<string, unknown>>; distM: number }> = [];
    for (const candidate of all) {
      const cp = (candidate.properties ?? {}) as Partial<PlaceProperties>;
      const cid = cp.id ?? candidate.id;
      if (cid === id) continue;
      const cc = extractPointCoords(candidate.geometry);
      if (!cc) continue;
      const distM = haversineDistanceMeters(coords, cc);
      if (Number.isFinite(distM)) neighbors.push({ feature: candidate, distM });
    }
    neighbors.sort((a, b) => a.distM - b.distM);

    nearbyList.replaceChildren();
    for (const item of neighbors.slice(0, 3)) {
      const np = (item.feature.properties ?? {}) as Partial<PlaceProperties>;
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "nearby-btn";

      const nSpan = document.createElement("span");
      nSpan.className = "nearby-name";
      nSpan.textContent = `${String(np.name ?? "Landmark")} · ${String(np.feature_class ?? "")}`;

      const dSpan = document.createElement("span");
      dSpan.className = "nearby-dist";
      const miles = item.distM / METERS_PER_MILE;
      dSpan.textContent = miles < 0.1 ? `${Math.round(item.distM)} m` : `${miles.toFixed(2)} mi`;

      btn.append(nSpan, dSpan);
      btn.addEventListener("click", () => {
        exploration.context.flyToFeature(item.feature, { zoom: 13.4, duration: 480 });
        exploration.context.selectFeature(item.feature, { openDrawer: false });
      });
      li.append(btn);
      nearbyList.append(li);
    }
  }
}

function renderGazetteer(exploration: HonuaExplorationElement): void {
  const scopeEl = document.querySelector<HTMLElement>("[data-scope-summary]");
  const mapScopeChapterEl = document.querySelector<HTMLElement>("[data-map-scope-chapter]");
  const mapScopeCountEl = document.querySelector<HTMLElement>("[data-map-scope-count]");
  const mapResetBtn = document.querySelector<HTMLButtonElement>("[data-map-reset-filter]");
  const clearFamilyBtn = document.querySelector<HTMLButtonElement>("[data-clear-family-filter]");
  const barsEl = document.querySelector<HTMLElement>("[data-mauka-bars]");
  const listEl = document.querySelector<HTMLUListElement>("[data-gazetteer-list]");
  const indexCountEl = document.querySelector<HTMLElement>("[data-index-count]");

  const snapshot = exploration.context.getSnapshot();
  const total = snapshot.allFeatures.length;
  const visible = [...exploration.context.getVisibleFeatures({ followExtent: true })];
  const barScope = [
    ...exploration.context.getVisibleFeatures({ followExtent: true, excludeOwnerId: FAMILY_FILTER_OWNER }),
  ];
  const inViewCount = snapshot.extent ? snapshot.extentFeatures.length : snapshot.features.length;

  if (!snapshot.filterClauses[FAMILY_FILTER_OWNER]) {
    activeFamily = null;
  }

  const distinctClasses = new Set<string>();
  for (const feat of visible) {
    const fc = String(feat.properties?.feature_class ?? "");
    if (fc) distinctClasses.add(fc);
  }

  const hasAnyFilter = activeFamily !== null || activeSearchText.length > 0;
  const scopeText = snapshot.loading
    ? "Loading place names…"
    : (() => {
        const countPart =
          inViewCount !== total
            ? `${inViewCount.toLocaleString()} of ${total.toLocaleString()} in view`
            : `${total.toLocaleString()} loaded`;
        return `${countPart} · ${distinctClasses.size} classes`;
      })();

  if (scopeEl) scopeEl.textContent = scopeText;
  if (mapScopeChapterEl) mapScopeChapterEl.textContent = activeChapterTitle;
  if (mapScopeCountEl) mapScopeCountEl.textContent = scopeText;
  if (mapResetBtn) mapResetBtn.hidden = !hasAnyFilter;
  if (clearFamilyBtn) clearFamilyBtn.hidden = activeFamily === null;

  // Render Mauka -> Makai natural-order bars.
  if (barsEl) {
    barsEl.replaceChildren();
    if (snapshot.loading) {
      const empty = document.createElement("div");
      empty.className = "bars-empty";
      empty.textContent = "Loading landform taxonomy…";
      barsEl.append(empty);
    } else {
      const counts = new Map<LandformFamily, number>(MAUKA_TO_MAKAI_ORDER.map((f) => [f, 0]));
      for (const feat of barScope) {
        const fam = String(feat.properties?.landform_family ?? "") as LandformFamily;
        if (counts.has(fam)) counts.set(fam, (counts.get(fam) ?? 0) + 1);
      }

      const maxCount = Math.max(1, ...counts.values());
      const palette = familyColorsFor(exploration.getAttribute("theme"));

      for (const family of MAUKA_TO_MAKAI_ORDER) {
        const count = counts.get(family) ?? 0;
        const isActive = activeFamily === family;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `mauka-bar-btn${activeFamily !== null && !isActive ? " is-dimmed" : ""}`;
        btn.dataset.familyKey = family;
        btn.setAttribute("aria-pressed", String(isActive));
        btn.disabled = count === 0 && !isActive;

        const head = document.createElement("span");
        head.className = "mauka-bar-head";

        const lbl = document.createElement("span");
        lbl.className = "mauka-bar-label";
        const sw = document.createElement("span");
        sw.className = "mauka-swatch";
        sw.style.background = palette[family];
        sw.setAttribute("aria-hidden", "true");
        const txt = document.createElement("span");
        txt.textContent = family;
        lbl.append(sw, txt);

        const cnt = document.createElement("span");
        cnt.className = "mauka-bar-count";
        cnt.textContent = count.toLocaleString();
        head.append(lbl, cnt);

        const track = document.createElement("span");
        track.className = "mauka-bar-track";
        const fill = document.createElement("span");
        fill.className = "mauka-bar-fill";
        fill.style.width = count > 0 ? `${Math.max(4, Math.round((count / maxCount) * 100))}%` : "0%";
        fill.style.background = palette[family];
        track.append(fill);

        btn.append(head, track);
        btn.addEventListener("click", () => {
          const next = activeFamily === family ? null : family;
          activeFamily = next;
          exploration.context.setFilter(FAMILY_FILTER_OWNER, next ? filter.eq("landform_family", next) : null, {
            label: next ? `Landform: ${next}` : undefined,
          });
        });
        barsEl.append(btn);
      }
    }
  }

  // Render scrollable alphabetical gazetteer directory.
  if (listEl && indexCountEl) {
    indexCountEl.textContent = visible.length.toLocaleString();
    listEl.replaceChildren();

    if (snapshot.loading) {
      const li = document.createElement("li");
      li.className = "gazetteer-empty";
      li.textContent = "Loading place names…";
      listEl.append(li);
    } else if (visible.length === 0) {
      const li = document.createElement("li");
      li.className = "gazetteer-empty";
      li.textContent = "No places match the current search, landform, or map extent.";
      listEl.append(li);
    } else {
      visible.sort((a, b) => {
        const na = String(a.properties?.search_key ?? "");
        const nb = String(b.properties?.search_key ?? "");
        return na.localeCompare(nb);
      });

      const palette = familyColorsFor(exploration.getAttribute("theme"));
      const selectedId = snapshot.selectedFeature?.properties?.id ?? snapshot.selectedFeature?.id;

      for (const feature of visible.slice(0, 80)) {
        const p = (feature.properties ?? {}) as Partial<PlaceProperties>;
        const fid = p.id ?? feature.id;
        const family = (p.landform_family ?? "Civic & Settlements") as LandformFamily;

        const li = document.createElement("li");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "gazetteer-item";
        if (selectedId !== undefined && fid === selectedId) {
          btn.setAttribute("aria-current", "true");
        }

        const main = document.createElement("span");
        main.className = "gazetteer-item-main";
        const dot = document.createElement("span");
        dot.className = "mauka-swatch";
        dot.style.background = palette[family];
        dot.setAttribute("aria-hidden", "true");
        const name = document.createElement("span");
        name.className = "gazetteer-item-name";
        name.textContent = String(p.name ?? "Unnamed");
        main.append(dot, name);

        const cls = document.createElement("span");
        cls.className = "gazetteer-item-class";
        cls.textContent = String(p.feature_class ?? "—");

        btn.append(main, cls);
        btn.addEventListener("click", () => {
          exploration.context.flyToFeature(feature, { zoom: 13.4, duration: 460 });
          exploration.context.selectFeature(feature, { openDrawer: false });
        });

        li.append(btn);
        listEl.append(li);
      }
    }
  }

  renderFieldCard(exploration, snapshot.selectedFeature);
}

function setActiveChapterUI(chapter: ChapterSpec | null, customTitle?: string): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-chapter-btn]")) {
    btn.setAttribute("aria-pressed", String(chapter !== null && btn.dataset.chapterBtn === chapter.id));
  }
  const titleEl = document.querySelector<HTMLElement>("[data-chapter-title]");
  const proseEl = document.querySelector<HTMLElement>("[data-chapter-prose]");
  if (titleEl) titleEl.textContent = customTitle ?? chapter?.label ?? activeChapterTitle;
  if (proseEl) {
    proseEl.textContent =
      chapter?.prose ?? "Showing live geographic place names intersecting the current map viewport.";
  }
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

function wireSearchAndReset(exploration: HonuaExplorationElement | null): void {
  const input = document.querySelector<HTMLInputElement>("[data-gazetteer-search]");
  const clearBtn = document.querySelector<HTMLButtonElement>("[data-search-clear]");
  const clearFamilyBtn = document.querySelector<HTMLButtonElement>("[data-clear-family-filter]");
  const mapResetBtn = document.querySelector<HTMLButtonElement>("[data-map-reset-filter]");
  const cardCloseBtn = document.querySelector<HTMLButtonElement>("[data-card-close]");

  const applySearch = (raw: string) => {
    activeSearchText = normalizeSearchText(raw);
    if (clearBtn) clearBtn.hidden = raw.length === 0;
    exploration?.context.setFilter(
      SEARCH_FILTER_OWNER,
      activeSearchText ? filter.containsText("search_key", activeSearchText) : null,
      { label: activeSearchText ? `Search: ${raw.trim()}` : undefined },
    );
  };

  input?.addEventListener("input", () => applySearch(input.value));
  clearBtn?.addEventListener("click", () => {
    if (input) input.value = "";
    applySearch("");
    input?.focus();
  });

  clearFamilyBtn?.addEventListener("click", () => {
    activeFamily = null;
    exploration?.context.setFilter(FAMILY_FILTER_OWNER, null);
  });

  mapResetBtn?.addEventListener("click", () => {
    activeFamily = null;
    activeSearchText = "";
    if (input) input.value = "";
    if (clearBtn) clearBtn.hidden = true;
    exploration?.context.clearFilters();
  });

  cardCloseBtn?.addEventListener("click", () => {
    exploration?.context.selectFeature(null, { openDrawer: false });
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && selectedCardId !== null) {
      exploration?.context.selectFeature(null, { openDrawer: false });
    }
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
    if (
      currentBasemap === "paper" ||
      currentBasemap === "daylight" ||
      currentBasemap === "dark" ||
      currentBasemap === "terrain"
    ) {
      mapEl?.setAttribute("basemap", next === "dark" ? "dark" : "paper");
    }
    const isDark = next === "dark";
    btn.setAttribute("aria-pressed", String(isDark));
    btn.setAttribute("aria-label", isDark ? "Switch to light theme" : "Switch to dark theme");
    if (moonIcon) moonIcon.toggleAttribute("hidden", isDark);
    if (sunIcon) sunIcon.toggleAttribute("hidden", !isDark);
    if (exploration.context.getSnapshot().allFeatures.length > 0) {
      exploration.context.setVisualization(gazetteerVizFor(next));
    }
    renderGazetteer(exploration);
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
  classCount: number,
  nullGeomCount: number,
): void {
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  if (!noteEl) return;
  const parts: string[] = [`${classCount} distinct landform classes loaded in this chapter.`];
  if (capped) {
    const totalLabel = totalCount !== null ? ` of ${totalCount.toLocaleString()}` : "";
    parts.push(`Capped at ${loaded.toLocaleString()}${totalLabel} places.`);
  }
  if (nullGeomCount > 0) {
    parts.push(`${nullGeomCount.toLocaleString()} records lack coordinates.`);
  }
  noteEl.textContent = parts.join(" ");
  noteEl.hidden = false;
}

async function runChapterLoad(
  exploration: HonuaExplorationElement | null,
  bbox: BBox,
  title: string,
  moveCamera: boolean,
): Promise<void> {
  // Abort any in-flight request before starting the next load.
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  const runId = ++activeRunId;
  activeBBox = bbox;
  activeChapterTitle = title;

  const host = new URL(SERVER).host;
  const loadingOverlay = document.querySelector<HTMLElement>("[data-loading-overlay]");
  const errorOverlay = document.querySelector<HTMLElement>("[data-error-overlay]");
  const errorDetail = document.querySelector<HTMLElement>("[data-error-detail]");
  const fallbackToast = document.querySelector<HTMLElement>("[data-fallback-toast]");
  const fallbackText = document.querySelector<HTMLElement>("[data-fallback-text]");
  const refreshBtn = document.querySelector<HTMLButtonElement>("[data-refresh-btn]");
  const queryBtn = document.querySelector<HTMLButtonElement>("[data-query-extent-btn]");

  document.body.dataset.state = "loading";
  if (loadingOverlay) loadingOverlay.hidden = false;
  if (errorOverlay) errorOverlay.hidden = true;
  if (fallbackToast) fallbackToast.hidden = true;
  if (refreshBtn) refreshBtn.disabled = true;
  if (queryBtn) queryBtn.disabled = true;

  setLoadingDetail(`Loading ${title}…`, `Querying OGC API Features and GeoServices REST on ${host}`);
  setVerificationState("pending", `Reading ${title} via both protocols…`, "Syncing");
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
        const result = await readChapterPages(source, door, bbox, controller.signal, (loaded, page) => {
          if (runId !== activeRunId || controller.signal.aborted) return;
          setDoorState(door.id, `Page ${page}`, "pending", `${loaded.toLocaleString()} places read…`);
          if (door.id === "ogc") {
            setLoadingDetail(
              `Loading ${title}…`,
              `Read ${loaded.toLocaleString()} places from OGC API Features (page ${page})`,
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
        `OGC unreachable — showing GeoServices REST (${chosen.features.length.toLocaleString()} places).`,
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
          ? `Showing first ${chosen.features.length.toLocaleString()} of ${(chosen.totalCount ?? chosen.features.length).toLocaleString()} places.`
          : matches
            ? `Verified match: ${ogcData.features.length.toLocaleString()} places on both protocols.`
            : `Count mismatch: OGC ${ogcData.features.length.toLocaleString()} vs GeoServices ${geoData.features.length.toLocaleString()}.`,
        matches && !chosen.capped ? "Verified" : "Check",
      );
    } else {
      setVerificationState(
        "warn",
        `OGC live (${chosen.features.length.toLocaleString()} places). GeoServices REST unreachable.`,
        "Partial",
      );
    }

    const enriched = enrichPlaces(chosen.features);
    renderDataNote(
      chosen.capped,
      chosen.totalCount,
      enriched.features.length,
      enriched.classCount,
      enriched.nullGeomCount,
    );

    activeFamily = null;
    activeSearchText = "";
    const searchInput = document.querySelector<HTMLInputElement>("[data-gazetteer-search]");
    const searchClear = document.querySelector<HTMLButtonElement>("[data-search-clear]");
    if (searchInput) searchInput.value = "";
    if (searchClear) searchClear.hidden = true;

    if (!hasRegisteredSource) {
      hasRegisteredSource = true;
      registerHonuaSource(SERVICE_NAME, {
        id: LAYER_ID,
        features: enriched.features,
        colorField: "landform_family",
      });
    } else if (exploration) {
      exploration.context.clearFilters();
      exploration.context.selectFeature(null, { openDrawer: false });
      exploration.context.setFeatures(enriched.features, { sourceId: LAYER_ID, colorField: "landform_family" });
    }

    exploration?.context.setVisualization(gazetteerVizFor(exploration.getAttribute("theme")));

    if (moveCamera && exploration) {
      const duration = hasInitialCamera ? 480 : 0;
      hasInitialCamera = true;
      exploration.context.setCamera({ bounds: padBBox(bbox), duration });
    }

    document.body.dataset.state = isFallback ? "fallback" : "ready";
    if (loadingOverlay) loadingOverlay.hidden = true;
    if (exploration) renderGazetteer(exploration);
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

  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration");
  wireSearchAndReset(exploration);
  wireThemeToggle(exploration);

  if (exploration) {
    exploration.context.subscribe(() => renderGazetteer(exploration));
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-chapter-btn]")) {
    btn.addEventListener("click", () => {
      const chapter = CHAPTERS.find((c) => c.id === btn.dataset.chapterBtn);
      if (!chapter) return;
      activeChapter = chapter;
      setActiveChapterUI(chapter);
      void runChapterLoad(exploration, chapter.bbox, chapter.label, true);
    });
  }

  document.querySelector<HTMLButtonElement>("[data-query-extent-btn]")?.addEventListener("click", () => {
    const ext = exploration?.context.getSnapshot().extent;
    if (!ext) return;
    setActiveChapterUI(null, "Visible map area");
    void runChapterLoad(exploration, ext, "Visible map area", false);
  });

  const retry = () => {
    void runChapterLoad(exploration, activeBBox, activeChapterTitle, false);
  };

  document.querySelector<HTMLButtonElement>("[data-refresh-btn]")?.addEventListener("click", retry);
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-retry-btn]")) {
    btn.addEventListener("click", retry);
  }

  setActiveChapterUI(activeChapter);
  void runChapterLoad(exploration, activeChapter.bbox, activeChapter.label, true);
}

init();
