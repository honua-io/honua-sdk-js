import "maplibre-gl/dist/maplibre-gl.css";
import { type HonuaSource, createHonua } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { haversineDistanceMeters } from "@honua/sdk/geometry";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import type { BBox, Feature, Geometry, Position } from "geojson";

type DoorId = "ogc" | "geoservices";
type Jurisdiction = "County" | "State" | "Hawaiian Home Lands" | "National Park" | "Private / HOA" | "Unlisted";
type Tone = "pending" | "ok" | "warn" | "error";

interface CorridorPreset {
  readonly id: string;
  readonly label: string;
  readonly bbox: BBox;
}

interface RoadProperties extends Record<string, unknown> {
  id?: string | number;
  fullname: string;
  streetname: string;
  jurisdiction: Jurisdiction;
  ownership_label: string;
  length_mi: number;
  length_label: string;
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
const LAYER_ID = "3";
const SERVICE_NAME = "maui-roads";
const PAGE_SIZE = 1000;
const MAX_CORRIDOR_FEATURES = 3000;
const METERS_PER_MILE = 1609.344;

const CORRIDORS: readonly CorridorPreset[] = [
  { id: "central", label: "Central Maui", bbox: [-156.54, 20.84, -156.42, 20.94] },
  { id: "kihei", label: "Kihei–Wailea", bbox: [-156.48, 20.62, -156.4, 20.8] },
  { id: "west", label: "West Maui", bbox: [-156.7, 20.8, -156.55, 21.03] },
  { id: "hana", label: "Hana Coast", bbox: [-156.2, 20.62, -155.97, 20.88] },
  { id: "molokai", label: "Molokai", bbox: [-157.32, 21.04, -156.7, 21.23] },
  { id: "lanai", label: "Lanai", bbox: [-157.08, 20.72, -156.8, 20.93] },
];

const JURISDICTION_COLORS_LIGHT: Record<Jurisdiction, string> = {
  County: "#0b6e8c",
  State: "#b42318",
  "Hawaiian Home Lands": "#6d4aa3",
  "National Park": "#1f7a4c",
  "Private / HOA": "#c97a16",
  Unlisted: "#64748b",
};

const JURISDICTION_COLORS_DARK: Record<Jurisdiction, string> = {
  County: "#38bdf8",
  State: "#f97066",
  "Hawaiian Home Lands": "#c084fc",
  "National Park": "#34d399",
  "Private / HOA": "#f5b942",
  Unlisted: "#94a3b8",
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
let activeCorridorLabel = CORRIDORS[0].label;
let activeBBox: BBox = CORRIDORS[0].bbox;
let countyStatsLoaded = false;

function jurisdictionColorsFor(theme: string | null): Record<Jurisdiction, string> {
  return theme === "dark" ? JURISDICTION_COLORS_DARK : JURISDICTION_COLORS_LIGHT;
}

/** Expand bounds south/top so the road network frames cleanly above the floating bottom dock. */
function frameBBoxClearOfDock(bbox: BBox): BBox {
  const [minX, minY, maxX, maxY] = bbox;
  const w = Math.max(0.005, maxX - minX);
  const h = Math.max(0.005, maxY - minY);
  if (window.innerWidth <= 900) {
    return [minX - w * 0.08, minY - h * 0.08, maxX + w * 0.08, maxY + h * 0.08];
  }
  const dockHeight = 256;
  const bottomFrac = Math.min(0.4, dockHeight / Math.max(640, window.innerHeight));
  const extraSouth = (h * (bottomFrac + 0.06)) / Math.max(0.4, 1 - bottomFrac);
  return [minX - w * 0.08, minY - extraSouth, maxX + w * 0.08, maxY + h * 0.14];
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

function cleanOwner(raw: unknown): string {
  return String(raw ?? "")
    .replace(/\s+/g, " ")
    .replace(/\s+\.$/, "")
    .trim();
}

function classifyJurisdiction(rawOwner: unknown): Jurisdiction {
  const upper = cleanOwner(rawOwner).toUpperCase();
  if (!upper || upper === "NO DATA" || upper === "." || upper === "UNKNOWN") return "Unlisted";
  if (upper.includes("HAWAIIAN HOME")) return "Hawaiian Home Lands";
  if (upper.includes("NATIONAL PARK")) return "National Park";
  if (upper.includes("COUNTY") || upper === "GOVERNMENT" || upper === "GOVERNMENT ROAD") return "County";
  if (upper === "STATE" || upper.startsWith("STATE ") || upper.includes("STATE OF HAWAII")) return "State";
  return "Private / HOA";
}

function lineCoordsLengthMeters(coords: readonly Position[]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i += 1) {
    const a = coords[i - 1];
    const b = coords[i];
    if (a.length >= 2 && b.length >= 2) {
      total += haversineDistanceMeters([a[0], a[1]], [b[0], b[1]]);
    }
  }
  return total;
}

function geometryLengthMeters(geometry: Geometry | null | undefined): number {
  if (!geometry) return 0;
  if (geometry.type === "LineString") return lineCoordsLengthMeters(geometry.coordinates);
  if (geometry.type === "MultiLineString") {
    return geometry.coordinates.reduce((sum, part) => sum + lineCoordsLengthMeters(part), 0);
  }
  if (geometry.type === "GeometryCollection") {
    return geometry.geometries.reduce((sum, g) => sum + geometryLengthMeters(g), 0);
  }
  return 0;
}

function formatMiles(mi: number): string {
  if (mi <= 0) return "0 mi";
  if (mi < 0.1) return `${Math.round(mi * 5280).toLocaleString()} ft`;
  return `${mi.toFixed(2)} mi`;
}

function titleCaseStreet(raw: string): string {
  const clean = raw.trim().replace(/\s+/g, " ");
  if (!clean) return "Unnamed segment";
  return clean.toLowerCase().replace(/\b([a-z])/g, (ch) => ch.toUpperCase());
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException ? err.name === "AbortError" : err instanceof Error && err.name === "AbortError";
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function enrichFeatures(rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[]): {
  features: Feature<Geometry | null, RoadProperties>[];
  nullGeomCount: number;
  unnamedCount: number;
} {
  let nullGeomCount = 0;
  let unnamedCount = 0;

  const features = rawFeatures.map((feature) => {
    const props = feature.properties ?? {};
    if (!feature.geometry) nullGeomCount += 1;

    const rawFull = String(props.fullname ?? "").trim();
    if (!rawFull) unnamedCount += 1;
    const fullname = rawFull ? titleCaseStreet(rawFull) : "Unnamed segment";
    const streetname = String(props.streetname ?? "").trim() ? titleCaseStreet(String(props.streetname)) : "—";
    const ownerClean = cleanOwner(props.ownership);
    const ownershipLabel = ownerClean || "Not listed";
    const jurisdiction = classifyJurisdiction(props.ownership);
    const lengthMeters = geometryLengthMeters(feature.geometry);
    const lengthMi = Math.round((lengthMeters / METERS_PER_MILE) * 1000) / 1000;

    return {
      ...feature,
      properties: {
        ...props,
        id: (props.id ?? feature.id) as string | number | undefined,
        fullname,
        streetname,
        jurisdiction,
        ownership_label: ownershipLabel,
        length_mi: lengthMi,
        length_label: formatMiles(lengthMi),
      },
    };
  });

  return { features, nullGeomCount, unnamedCount };
}

async function readCorridorPages(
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
  while (requests < Math.ceil(MAX_CORRIDOR_FEATURES / PAGE_SIZE)) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    onProgress(features.length, requests);

    if (!page.truncated || page.features.length === 0) break;
    if (features.length >= MAX_CORRIDOR_FEATURES) {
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
  const trimmed = features.length > MAX_CORRIDOR_FEATURES ? features.slice(0, MAX_CORRIDOR_FEATURES) : features;
  if (features.length > MAX_CORRIDOR_FEATURES || (totalCount !== null && totalCount > trimmed.length)) {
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
        ? `${loaded} / ${result.totalCount.toLocaleString()} segments`
        : `${loaded} of ${result.totalCount.toLocaleString()} segments`
      : `${loaded} segments`;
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

function renderOwnerSummary(
  total: number,
  groups: readonly { readonly category: string; readonly count: number }[],
): void {
  const totalEl = document.querySelector<HTMLElement>("[data-county-total]");
  const listEl = document.querySelector<HTMLUListElement>("[data-owner-bars]");
  if (totalEl) totalEl.textContent = `${total.toLocaleString()} total`;
  if (!listEl) return;

  const bucketTotals = new Map<Jurisdiction, number>();
  for (const g of groups) {
    const bucket = classifyJurisdiction(g.category);
    bucketTotals.set(bucket, (bucketTotals.get(bucket) ?? 0) + g.count);
  }
  const sorted = [...bucketTotals.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count);
  const maxCount = Math.max(1, ...sorted.map((g) => g.count));
  listEl.replaceChildren();

  for (const group of sorted) {
    const li = document.createElement("li");
    li.className = "stat-bar-row";

    const label = document.createElement("span");
    label.className = "stat-bar-label";
    label.textContent = group.category;
    label.title = group.category;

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
  const listEl = document.querySelector<HTMLUListElement>("[data-owner-bars]");
  try {
    const provider = createSourceAggregationProvider(geoSource, { enableServerStatistics: true });
    const result = await provider.aggregate({ kind: "groupBy", field: "ownership", stat: "count", signal });
    if (runId !== activeRunId || signal.aborted) return;
    if (result?.groups?.length) {
      countyStatsLoaded = true;
      const sum = result.groups.reduce((acc, g) => acc + g.count, 0);
      renderOwnerSummary(result.totalCount ?? result.count ?? sum, result.groups);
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
      li.textContent = "Server ownership stats unavailable.";
      listEl.append(li);
    }
  } catch (err) {
    if (isAbortError(err) || runId !== activeRunId) return;
    if (listEl && !countyStatsLoaded) {
      listEl.replaceChildren();
      const li = document.createElement("li");
      li.className = "stat-empty";
      li.textContent = "Could not load county-wide ownership statistics.";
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
      scopeEl.textContent = "Loading road segments…";
    } else {
      const totalMi = visible.reduce(
        (sum, f) => sum + Number((f.properties as Partial<RoadProperties>)?.length_mi ?? 0),
        0,
      );
      const avgMi = visible.length > 0 ? totalMi / visible.length : 0;
      const countLabel =
        inViewCount !== total
          ? `${inViewCount.toLocaleString()} of ${total.toLocaleString()} in view`
          : `${total.toLocaleString()} loaded`;
      scopeEl.textContent = visible.length > 0 ? `${countLabel} · avg ${avgMi.toFixed(2)} mi` : countLabel;
    }
  }

  visible.sort((a, b) => {
    const pa = (a.properties ?? {}) as Partial<RoadProperties>;
    const pb = (b.properties ?? {}) as Partial<RoadProperties>;
    return (pb.length_mi ?? 0) - (pa.length_mi ?? 0);
  });

  countEl.textContent = visible.length.toLocaleString();
  listEl.replaceChildren();

  if (snapshot.loading) {
    const li = document.createElement("li");
    li.className = "longest-empty";
    li.textContent = "Loading live road segments…";
    listEl.append(li);
    return;
  }

  if (visible.length === 0) {
    const li = document.createElement("li");
    li.className = "longest-empty";
    li.textContent = "No road segments match the current filters or view.";
    listEl.append(li);
    return;
  }

  const colors = jurisdictionColorsFor(exploration.getAttribute("theme"));
  const selectedId = snapshot.selectedFeature?.properties?.id;

  for (const feature of visible.slice(0, 6)) {
    const props = (feature.properties ?? {}) as Partial<RoadProperties>;
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "longest-item";
    if (selectedId !== undefined && props.id === selectedId) {
      btn.setAttribute("aria-current", "true");
    }

    const head = document.createElement("div");
    head.className = "longest-item-head";

    const swatch = document.createElement("span");
    swatch.className = "longest-swatch";
    swatch.style.background = colors[props.jurisdiction ?? "Unlisted"];
    swatch.setAttribute("aria-hidden", "true");

    const name = document.createElement("span");
    name.className = "longest-item-name";
    name.textContent = String(props.fullname ?? "Unnamed segment");

    const len = document.createElement("span");
    len.className = "longest-item-len";
    len.textContent = String(props.length_label ?? "—");

    head.append(swatch, name, len);

    const meta = document.createElement("div");
    meta.className = "longest-item-meta";
    meta.textContent = `${props.jurisdiction ?? "Unlisted"} · ${props.ownership_label ?? "Not listed"}`;

    btn.append(head, meta);
    btn.addEventListener("click", () => {
      exploration.context.flyToFeature(feature, { zoom: 14, duration: 450 });
      exploration.context.openDrawer(feature);
    });

    li.append(btn);
    listEl.append(li);
  }
}

function setActiveCorridorButton(activeId: string | null): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-area-btn]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.areaBtn === activeId));
  }
  const labelEl = document.querySelector<HTMLElement>("[data-area-label]");
  if (labelEl) labelEl.textContent = activeCorridorLabel;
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

function wireDockToggle(): void {
  const btn = document.querySelector<HTMLButtonElement>("[data-dock-toggle]");
  const dock = document.querySelector<HTMLElement>("[data-corridor-dock]");
  if (!btn || !dock) return;

  btn.addEventListener("click", () => {
    const collapsed = document.body.toggleAttribute("data-dock-collapsed");
    dock.hidden = collapsed;
    btn.setAttribute("aria-expanded", String(!collapsed));
    btn.setAttribute("aria-label", collapsed ? "Show corridor dock" : "Hide corridor dock");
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
      exploration.context.setVisualization({
        kind: "categorical",
        field: "jurisdiction",
        categories: jurisdictionColorsFor(next),
      });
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
  unnamedCount: number,
  nullGeomCount: number,
): void {
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  if (!noteEl) return;
  const parts: string[] = [];
  if (capped) {
    const totalLabel = totalCount !== null ? ` of ${totalCount.toLocaleString()}` : "";
    parts.push(`Capped at ${loaded.toLocaleString()}${totalLabel} segments. Zoom in for full coverage.`);
  }
  if (unnamedCount > 0) {
    parts.push(`${unnamedCount.toLocaleString()} unnamed segments.`);
  }
  if (nullGeomCount > 0) {
    parts.push(`${nullGeomCount.toLocaleString()} records lack geometry.`);
  }
  if (parts.length > 0) {
    noteEl.textContent = parts.join(" ");
    noteEl.hidden = false;
  } else {
    noteEl.hidden = true;
  }
}

async function runCorridorLoad(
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
  activeCorridorLabel = label;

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

  setLoadingDetail(`Loading ${label} roads…`, `Querying OGC API Features and GeoServices REST on ${host}`);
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
        const result = await readCorridorPages(source, door, bbox, controller.signal, (loaded, page) => {
          if (runId !== activeRunId || controller.signal.aborted) return;
          setDoorState(door.id, `Page ${page}`, "pending", `${loaded.toLocaleString()} segments read…`);
          if (door.id === "ogc") {
            setLoadingDetail(
              `Loading ${label} roads…`,
              `Read ${loaded.toLocaleString()} segments from OGC API Features (page ${page})`,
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
        `OGC unreachable — showing GeoServices REST (${chosen.features.length.toLocaleString()} segments).`,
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
          ? `Showing first ${chosen.features.length.toLocaleString()} of ${(chosen.totalCount ?? chosen.features.length).toLocaleString()} segments.`
          : matches
            ? `Verified match: ${ogcData.features.length.toLocaleString()} segments on both protocols.`
            : `Count mismatch: OGC ${ogcData.features.length.toLocaleString()} vs GeoServices ${geoData.features.length.toLocaleString()}.`,
        matches && !chosen.capped ? "Verified" : "Check",
      );
    } else {
      setVerificationState(
        "warn",
        `OGC live (${chosen.features.length.toLocaleString()} segments). GeoServices REST unreachable.`,
        "Partial",
      );
    }

    const enriched = enrichFeatures(chosen.features);
    renderDataNote(
      chosen.capped,
      chosen.totalCount,
      enriched.features.length,
      enriched.unnamedCount,
      enriched.nullGeomCount,
    );

    if (!hasRegisteredSource) {
      hasRegisteredSource = true;
      registerHonuaSource(SERVICE_NAME, {
        id: LAYER_ID,
        features: enriched.features,
        colorField: "jurisdiction",
      });
    } else if (exploration) {
      exploration.context.clearFilters();
      exploration.context.selectFeature(null, { openDrawer: false });
      exploration.context.setFeatures(enriched.features, { sourceId: LAYER_ID, colorField: "jurisdiction" });
    }

    exploration?.context.setVisualization({
      kind: "categorical",
      field: "jurisdiction",
      categories: jurisdictionColorsFor(exploration.getAttribute("theme")),
    });

    if (moveCamera && exploration) {
      exploration.context.setCamera({ bounds: frameBBoxClearOfDock(bbox), duration: 450 });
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
  wireDockToggle();

  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration");
  wireThemeToggle(exploration);

  if (exploration) {
    exploration.context.subscribe(() => renderScopeAndFeatured(exploration));
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-area-btn]")) {
    btn.addEventListener("click", () => {
      const preset = CORRIDORS.find((c) => c.id === btn.dataset.areaBtn);
      if (!preset) return;
      activeCorridorLabel = preset.label;
      setActiveCorridorButton(preset.id);
      void runCorridorLoad(exploration, preset.bbox, preset.label, true);
    });
  }

  document.querySelector<HTMLButtonElement>("[data-query-extent-btn]")?.addEventListener("click", () => {
    const ext = exploration?.context.getSnapshot().extent;
    if (!ext) return;
    activeCorridorLabel = "Visible map area";
    setActiveCorridorButton(null);
    void runCorridorLoad(exploration, ext, "Visible map area", false);
  });

  const retry = () => {
    void runCorridorLoad(exploration, activeBBox, activeCorridorLabel, false);
  };

  document.querySelector<HTMLButtonElement>("[data-refresh-btn]")?.addEventListener("click", retry);
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-retry-btn]")) {
    btn.addEventListener("click", retry);
  }

  void runCorridorLoad(exploration, CORRIDORS[0].bbox, CORRIDORS[0].label, true);
}

init();
