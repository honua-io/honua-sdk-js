import "maplibre-gl/dist/maplibre-gl.css";
import { type HonuaSource, createHonua } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { geodesicAreaSqMeters } from "@honua/sdk/geometry";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import type { BBox, Feature, Geometry } from "geojson";

type DoorId = "ogc" | "geoservices";
type LandUseClass =
  | "Residential"
  | "Apartment & Hotel"
  | "Agriculture & Rural"
  | "Business & Industrial"
  | "Park & Open Space"
  | "Public & Historic"
  | "Interim & Road";
type Tone = "pending" | "ok" | "warn" | "error";

interface RegionPreset {
  readonly id: string;
  readonly label: string;
  readonly bbox: BBox;
}

interface ZoningProperties extends Record<string, unknown> {
  id?: string | number;
  zone_code: string;
  zone_dist: string;
  land_use: LandUseClass;
  cp_area: string;
  island: string;
  area_acres: number;
  area_sq_mi: number;
  area_acres_label: string;
  area_sq_mi_label: string;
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
const LAYER_ID = "2";
const SERVICE_NAME = "maui-zoning";
const PAGE_SIZE = 400;
const MAX_REGION_FEATURES = 3600;
const SQ_M_PER_ACRE = 4046.8564224;
const SQ_M_PER_SQ_MI = 2_589_988.110336;

const REGIONS: readonly RegionPreset[] = [
  { id: "central", label: "Central Maui", bbox: [-156.54, 20.84, -156.42, 20.94] },
  { id: "kihei", label: "Kihei–Makena", bbox: [-156.48, 20.62, -156.4, 20.8] },
  { id: "west", label: "West Maui", bbox: [-156.7, 20.8, -156.55, 21.03] },
  { id: "hana", label: "Hana", bbox: [-156.15, 20.62, -155.97, 20.85] },
  { id: "molokai", label: "Molokai", bbox: [-157.32, 21.04, -156.7, 21.23] },
  { id: "lanai", label: "Lanai", bbox: [-157.08, 20.72, -156.8, 20.93] },
];

const LAND_USE_COLORS_LIGHT: Record<LandUseClass, string> = {
  Residential: "#c26d15",
  "Apartment & Hotel": "#a63a1e",
  "Agriculture & Rural": "#2f6f4e",
  "Business & Industrial": "#0b6e8c",
  "Park & Open Space": "#28927b",
  "Public & Historic": "#6d4aa3",
  "Interim & Road": "#64748b",
};

const LAND_USE_COLORS_DARK: Record<LandUseClass, string> = {
  Residential: "#f5b942",
  "Apartment & Hotel": "#f97066",
  "Agriculture & Rural": "#7cc96b",
  "Business & Industrial": "#38bdf8",
  "Park & Open Space": "#34d399",
  "Public & Historic": "#c084fc",
  "Interim & Road": "#94a3b8",
};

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
let activeRegionLabel = REGIONS[0].label;
let activeBBox: BBox = REGIONS[0].bbox;
let countyStatsLoaded = false;

function landUseColorsFor(theme: string | null): Record<LandUseClass, string> {
  return theme === "dark" ? LAND_USE_COLORS_DARK : LAND_USE_COLORS_LIGHT;
}

function zoningVizFor(theme: string | null) {
  const isDark = theme === "dark";
  return {
    kind: "categorical" as const,
    field: "land_use",
    categories: landUseColorsFor(theme),
    // Translucent dark-mode fills keep basemap labels and ocean contrast legible.
    opacity: isDark ? 0.46 : 0.76,
  };
}

/** Expand bounds on the right/top so the subject frames cleanly in the open canvas clear of the right sheet. */
function frameBBoxClearOfSheet(bbox: BBox): BBox {
  const [minX, minY, maxX, maxY] = bbox;
  const w = Math.max(0.005, maxX - minX);
  const h = Math.max(0.005, maxY - minY);
  if (window.innerWidth <= 900) {
    return [minX - w * 0.08, minY - h * 0.08, maxX + w * 0.08, maxY + h * 0.08];
  }
  const sheetWidth = 340;
  const rightFrac = Math.min(0.42, sheetWidth / Math.max(960, window.innerWidth));
  const extraEast = (w * (rightFrac + 0.06)) / Math.max(0.35, 1 - rightFrac);
  const padX = w * 0.08;
  const padTop = h * 0.16;
  const padBottom = h * 0.08;
  return [minX - padX, minY - padBottom, maxX + extraEast, maxY + padTop];
}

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

function classifyLandUse(rawDist: string): LandUseClass {
  const upper = rawDist.trim().toUpperCase();
  if (!upper || upper === "NOT ZONED") return "Interim & Road";
  if (/^INT\b|^PR\b|\bROAD\b/.test(upper)) return "Interim & Road";
  if (/^AG\b|^R RURAL\b|^RU[- ]|^UR\b/.test(upper)) return "Agriculture & Rural";
  if (/^R-\d|^D-\d|\bRESIDENTIAL\b|^SBR\b/.test(upper) && !upper.startsWith("BUSINESS")) {
    return "Residential";
  }
  if (/^A-\d|^H(-|\b)|\bMULTI FAMILY\b/.test(upper) && !upper.startsWith("BUSINESS")) {
    return "Apartment & Hotel";
  }
  if (/^B[- ]|^BR\b|^M-?\d|\bBUSINESS\b|\bCOMMERCIAL\b|^KRTP\b|^MRTP\b|^AP\b|^WCT\b/.test(upper)) {
    return "Business & Industrial";
  }
  if (/^PK|^GC\b|^OS\b|^OS-|^OZ\b|^DRAINAGE\b|^BRW\b/.test(upper)) {
    return "Park & Open Space";
  }
  if (/^P(-|\b)|\bPUBLIC\b|^HD-\d|^CID\b|^PD\b/.test(upper)) {
    return "Public & Historic";
  }
  return "Interim & Road";
}

function formatAcres(acres: number): string {
  if (acres <= 0) return "0 ac";
  if (acres < 1) return `${acres.toFixed(2)} ac`;
  if (acres < 100) return `${acres.toFixed(1)} ac`;
  return `${Math.round(acres).toLocaleString()} ac`;
}

function formatSqMi(sqMi: number): string {
  if (sqMi <= 0) return "0 sq mi";
  if (sqMi < 0.1) return `${sqMi.toFixed(3)} sq mi`;
  return `${sqMi.toFixed(2)} sq mi`;
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException ? err.name === "AbortError" : err instanceof Error && err.name === "AbortError";
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function enrichFeatures(rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[]): {
  features: Feature<Geometry | null, ZoningProperties>[];
  nullGeomCount: number;
  districtCount: number;
} {
  let nullGeomCount = 0;
  const districts = new Set<string>();

  const features = rawFeatures.map((feature) => {
    const props = feature.properties ?? {};
    if (!feature.geometry) nullGeomCount += 1;

    const zoneCode = String(props.zone_code ?? "—").trim() || "—";
    const zoneDist = String(props.zone_dist ?? "Unclassified").trim() || "Unclassified";
    districts.add(zoneDist);
    const cpArea = String(props.cp_area ?? "Unassigned").trim() || "Unassigned";
    const island = String(props.island ?? "Maui").trim() || "Maui";
    const areaSqM = geodesicAreaSqMeters(feature.geometry);
    const areaAcres = Math.round((areaSqM / SQ_M_PER_ACRE) * 100) / 100;
    const areaSqMi = Math.round((areaSqM / SQ_M_PER_SQ_MI) * 10000) / 10000;

    return {
      ...feature,
      properties: {
        ...props,
        id: (props.id ?? feature.id) as string | number | undefined,
        zone_code: zoneCode,
        zone_dist: zoneDist,
        land_use: classifyLandUse(zoneDist),
        cp_area: cpArea,
        island,
        area_acres: areaAcres,
        area_sq_mi: areaSqMi,
        area_acres_label: formatAcres(areaAcres),
        area_sq_mi_label: formatSqMi(areaSqMi),
      },
    };
  });

  return { features, nullGeomCount, districtCount: districts.size };
}

async function readRegionPages(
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
  while (requests < Math.ceil(MAX_REGION_FEATURES / PAGE_SIZE)) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    onProgress(features.length, requests);

    if (!page.truncated || page.features.length === 0) break;
    if (features.length >= MAX_REGION_FEATURES) {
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
  const trimmed = features.length > MAX_REGION_FEATURES ? features.slice(0, MAX_REGION_FEATURES) : features;
  if (features.length > MAX_REGION_FEATURES || (totalCount !== null && totalCount > trimmed.length)) {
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
        ? `${loaded} / ${result.totalCount.toLocaleString()} polygons`
        : `${loaded} of ${result.totalCount.toLocaleString()} polygons`
      : `${loaded} polygons`;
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

function renderAreaSummary(
  total: number,
  groups: readonly { readonly category: string; readonly count: number }[],
): void {
  const totalEl = document.querySelector<HTMLElement>("[data-county-total]");
  const listEl = document.querySelector<HTMLUListElement>("[data-area-bars]");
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
    label.textContent = group.category || "Unassigned";
    label.title = group.category || "Unassigned";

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
  const listEl = document.querySelector<HTMLUListElement>("[data-area-bars]");
  try {
    const provider = createSourceAggregationProvider(geoSource, { enableServerStatistics: true });
    const result = await provider.aggregate({ kind: "groupBy", field: "cp_area", stat: "count", signal });
    if (runId !== activeRunId || signal.aborted) return;
    if (result?.groups?.length) {
      countyStatsLoaded = true;
      const sum = result.groups.reduce((acc, g) => acc + g.count, 0);
      renderAreaSummary(result.totalCount ?? result.count ?? sum, result.groups);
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
      li.textContent = "Server community-plan stats unavailable.";
      listEl.append(li);
    }
  } catch (err) {
    if (isAbortError(err) || runId !== activeRunId) return;
    if (listEl && !countyStatsLoaded) {
      listEl.replaceChildren();
      const li = document.createElement("li");
      li.className = "stat-empty";
      li.textContent = "Could not load county-wide plan statistics.";
      listEl.append(li);
    }
  }
}

function renderScopeAndFeatured(exploration: HonuaExplorationElement): void {
  const scopeEl = document.querySelector<HTMLElement>("[data-scope-summary]");
  const listEl = document.querySelector<HTMLUListElement>("[data-featured-list]");
  const countEl = document.querySelector<HTMLElement>("[data-featured-count]");
  if (!listEl || !countEl) return;

  const snapshot = exploration.context.getSnapshot();
  const total = snapshot.allFeatures.length;
  const visible = [...exploration.context.getVisibleFeatures({ followExtent: true })];
  const filteredTotal = snapshot.features.length;
  const inViewCount = snapshot.extent ? snapshot.extentFeatures.length : filteredTotal;

  if (scopeEl) {
    if (snapshot.loading) {
      scopeEl.textContent = "Loading zoning polygons…";
    } else {
      const totalSqMi = visible.reduce(
        (sum, f) => sum + Number((f.properties as Partial<ZoningProperties>)?.area_sq_mi ?? 0),
        0,
      );
      const avgSqMi = visible.length > 0 ? totalSqMi / visible.length : 0;
      const countLabel =
        inViewCount !== total
          ? `${inViewCount.toLocaleString()} of ${total.toLocaleString()} in view`
          : `${total.toLocaleString()} loaded`;
      scopeEl.textContent = visible.length > 0 ? `${countLabel} · avg ${avgSqMi.toFixed(2)} sq mi` : countLabel;
    }
  }

  visible.sort((a, b) => {
    const pa = (a.properties ?? {}) as Partial<ZoningProperties>;
    const pb = (b.properties ?? {}) as Partial<ZoningProperties>;
    return (pb.area_acres ?? 0) - (pa.area_acres ?? 0);
  });

  countEl.textContent = visible.length.toLocaleString();
  listEl.replaceChildren();

  if (snapshot.loading) {
    const li = document.createElement("li");
    li.className = "featured-empty";
    li.textContent = "Loading districts…";
    listEl.append(li);
    return;
  }

  if (visible.length === 0) {
    const li = document.createElement("li");
    li.className = "featured-empty";
    li.textContent = "No zoning districts match the current filters or view.";
    listEl.append(li);
    return;
  }

  const colors = exploration.getAttribute("theme") === "dark" ? LAND_USE_COLORS_DARK : LAND_USE_COLORS_LIGHT;
  const selectedId = snapshot.selectedFeature?.properties?.id;

  for (const feature of visible.slice(0, 8)) {
    const props = (feature.properties ?? {}) as Partial<ZoningProperties>;
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "featured-item";
    if (selectedId !== undefined && props.id === selectedId) {
      btn.setAttribute("aria-current", "true");
    }

    const head = document.createElement("div");
    head.className = "featured-item-head";

    const swatch = document.createElement("span");
    swatch.className = "featured-swatch";
    swatch.style.background = colors[props.land_use ?? "Interim & Road"];
    swatch.setAttribute("aria-hidden", "true");

    const name = document.createElement("span");
    name.className = "featured-item-name";
    name.textContent = String(props.zone_dist ?? "Unclassified");

    head.append(swatch, name);

    const meta = document.createElement("div");
    meta.className = "featured-item-meta";
    meta.textContent = `${props.area_acres_label ?? "—"} · ${props.cp_area ?? "—"}`;

    btn.append(head, meta);
    btn.addEventListener("click", () => {
      exploration.context.flyToFeature(feature, { zoom: 13.2, duration: 450 });
      exploration.context.openDrawer(feature);
    });

    li.append(btn);
    listEl.append(li);
  }
}

function setActiveRegionButton(activeId: string | null): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-area-btn]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.areaBtn === activeId));
  }
  const labelEl = document.querySelector<HTMLElement>("[data-area-label]");
  if (labelEl) labelEl.textContent = activeRegionLabel;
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

function wirePanelToggleState(exploration: HonuaExplorationElement | null): void {
  if (!exploration) return;
  const sync = () => {
    const btn = document.querySelector<HTMLButtonElement>('[data-panel-btn="right"]');
    if (btn) btn.setAttribute("aria-expanded", String(!exploration.hasAttribute("data-collapsed-right")));
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(exploration, { attributes: true, attributeFilter: ["data-collapsed-right"] });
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
      exploration.context.setVisualization(zoningVizFor(next));
    }
    renderScopeAndFeatured(exploration);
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
  districtCount: number,
  nullGeomCount: number,
): void {
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  if (!noteEl) return;
  const parts: string[] = [`${districtCount} distinct zoning designations loaded.`];
  if (capped) {
    const totalLabel = totalCount !== null ? ` of ${totalCount.toLocaleString()}` : "";
    parts.push(`Capped at ${loaded.toLocaleString()}${totalLabel} polygons.`);
  }
  if (nullGeomCount > 0) {
    parts.push(`${nullGeomCount.toLocaleString()} records lack geometry.`);
  }
  noteEl.textContent = parts.join(" ");
  noteEl.hidden = false;
}

async function runRegionLoad(
  exploration: HonuaExplorationElement | null,
  bbox: BBox,
  label: string,
  moveCamera: boolean,
): Promise<void> {
  // Abort any in-flight request before launching the next load.
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  const runId = ++activeRunId;
  activeBBox = bbox;
  activeRegionLabel = label;

  const host = new URL(SERVER).host;
  const loadingOverlay = document.querySelector<HTMLElement>("[data-loading-overlay]");
  const errorOverlay = document.querySelector<HTMLElement>("[data-error-overlay]");
  const errorDetail = document.querySelector<HTMLElement>("[data-error-detail]");
  const fallbackToast = document.querySelector<HTMLElement>("[data-fallback-toast]");
  const fallbackText = document.querySelector<HTMLElement>("[data-fallback-text]");
  const refreshBtn = document.querySelector<HTMLButtonElement>("[data-refresh-btn]");
  const queryBtn = document.querySelector<HTMLButtonElement>("[data-query-extent-btn]");
  const areaLabelEl = document.querySelector<HTMLElement>("[data-area-label]");

  if (areaLabelEl) areaLabelEl.textContent = label;
  document.body.dataset.state = "loading";
  if (loadingOverlay) loadingOverlay.hidden = false;
  if (errorOverlay) errorOverlay.hidden = true;
  if (fallbackToast) fallbackToast.hidden = true;
  if (refreshBtn) refreshBtn.disabled = true;
  if (queryBtn) queryBtn.disabled = true;

  setLoadingDetail(`Loading ${label} zoning…`, `Querying OGC API Features and GeoServices REST on ${host}`);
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
        const result = await readRegionPages(source, door, bbox, controller.signal, (loaded, page) => {
          if (runId !== activeRunId || controller.signal.aborted) return;
          setDoorState(door.id, `Page ${page}`, "pending", `${loaded.toLocaleString()} polygons read…`);
          if (door.id === "ogc") {
            setLoadingDetail(
              `Loading ${label} zoning…`,
              `Read ${loaded.toLocaleString()} polygons from OGC API Features (page ${page})`,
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

    // Wait for county-wide stats query to settle before disposing the client.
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
        `OGC unreachable — showing GeoServices REST (${chosen.features.length.toLocaleString()} polygons).`,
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
          ? `Showing first ${chosen.features.length.toLocaleString()} of ${(chosen.totalCount ?? chosen.features.length).toLocaleString()} polygons.`
          : matches
            ? `Verified match: ${ogcData.features.length.toLocaleString()} polygons on both protocols.`
            : `Count mismatch: OGC ${ogcData.features.length.toLocaleString()} vs GeoServices ${geoData.features.length.toLocaleString()}.`,
        matches && !chosen.capped ? "Verified" : "Check",
      );
    } else {
      setVerificationState(
        "warn",
        `OGC live (${chosen.features.length.toLocaleString()} polygons). GeoServices REST unreachable.`,
        "Partial",
      );
    }

    const enriched = enrichFeatures(chosen.features);
    renderDataNote(
      chosen.capped,
      chosen.totalCount,
      enriched.features.length,
      enriched.districtCount,
      enriched.nullGeomCount,
    );

    if (!hasRegisteredSource) {
      hasRegisteredSource = true;
      registerHonuaSource(SERVICE_NAME, {
        id: LAYER_ID,
        features: enriched.features,
        colorField: "land_use",
      });
    } else if (exploration) {
      exploration.context.clearFilters();
      exploration.context.selectFeature(null, { openDrawer: false });
      exploration.context.setFeatures(enriched.features, { sourceId: LAYER_ID, colorField: "land_use" });
    }

    exploration?.context.setVisualization(zoningVizFor(exploration.getAttribute("theme")));

    if (moveCamera && exploration) {
      exploration.context.setCamera({ bounds: frameBBoxClearOfSheet(bbox), duration: 450 });
    }

    document.body.dataset.state = isFallback ? "fallback" : "ready";
    if (loadingOverlay) loadingOverlay.hidden = true;
    if (exploration) renderScopeAndFeatured(exploration);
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
  wirePanelToggleState(exploration);
  wireThemeToggle(exploration);

  if (exploration) {
    exploration.context.subscribe(() => renderScopeAndFeatured(exploration));
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-area-btn]")) {
    btn.addEventListener("click", () => {
      const preset = REGIONS.find((r) => r.id === btn.dataset.areaBtn);
      if (!preset) return;
      activeRegionLabel = preset.label;
      setActiveRegionButton(preset.id);
      void runRegionLoad(exploration, preset.bbox, preset.label, true);
    });
  }

  document.querySelector<HTMLButtonElement>("[data-query-extent-btn]")?.addEventListener("click", () => {
    const ext = exploration?.context.getSnapshot().extent;
    if (!ext) return;
    activeRegionLabel = "Visible map area";
    setActiveRegionButton(null);
    void runRegionLoad(exploration, ext, "Visible map area", false);
  });

  const retry = () => {
    void runRegionLoad(exploration, activeBBox, activeRegionLabel, false);
  };

  document.querySelector<HTMLButtonElement>("[data-refresh-btn]")?.addEventListener("click", retry);
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-retry-btn]")) {
    btn.addEventListener("click", retry);
  }

  void runRegionLoad(exploration, REGIONS[0].bbox, REGIONS[0].label, true);
}

init();
