import "maplibre-gl/dist/maplibre-gl.css";
import { type HonuaSource, createHonua } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { geodesicAreaSqMeters } from "@honua/sdk/geometry";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import type { BBox, Feature, Geometry } from "geojson";

type DoorId = "ogc" | "geoservices";
type SizeTier = "< 0.2 ac" | "0.2–0.5 ac" | "0.5–2 ac" | "2+ ac";
type Tone = "pending" | "ok" | "warn" | "error";

interface AreaPreset {
  readonly id: string;
  readonly label: string;
  readonly bbox: BBox;
}

interface ParcelProperties extends Record<string, unknown> {
  id?: string | number;
  tmk_txt: string;
  tmk_label: string;
  zone: string;
  zone_label: string;
  size_tier: SizeTier;
  gisacres: number;
  taxacres: number;
  geodesic_acres: number;
  gisacres_label: string;
  taxacres_label: string;
  geodesic_label: string;
  acre_diff_label: string;
  qpub_link?: string | null;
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
const LAYER = "maui-parcels";
const PAGE_SIZE = 1000;
const MAX_AREA_FEATURES = 3000;
const SQ_M_PER_ACRE = 4046.8564224;

const AREAS: readonly AreaPreset[] = [
  { id: "kahului", label: "Kahului Core", bbox: [-156.482, 20.876, -156.462, 20.893] },
  { id: "wailuku", label: "Wailuku Town", bbox: [-156.512, 20.882, -156.495, 20.898] },
  { id: "lahaina", label: "Lahaina Town", bbox: [-156.688, 20.865, -156.67, 20.882] },
  { id: "paia", label: "Paia", bbox: [-156.385, 20.908, -156.368, 20.922] },
  { id: "kihei", label: "Kihei Waterfront", bbox: [-156.46, 20.715, -156.442, 20.732] },
  { id: "hana", label: "Hana", bbox: [-155.998, 20.748, -155.978, 20.768] },
];

const TIER_COLORS_LIGHT: Record<SizeTier, string> = {
  "< 0.2 ac": "#0b6e8c",
  "0.2–0.5 ac": "#2c8c7c",
  "0.5–2 ac": "#c97a16",
  "2+ ac": "#a63a1e",
};

const TIER_COLORS_DARK: Record<SizeTier, string> = {
  "< 0.2 ac": "#38bdf8",
  "0.2–0.5 ac": "#34d399",
  "0.5–2 ac": "#fbbf24",
  "2+ ac": "#e8795f",
};

const DOORS: readonly DoorSpec[] = [
  {
    id: "ogc",
    label: "OGC API Features",
    url: `${SERVER}/ogc/features/collections/${LAYER}`,
    inspectUrl: `${SERVER}/ogc/features/collections/${LAYER}/items?limit=10`,
  },
  {
    id: "geoservices",
    label: "GeoServices REST",
    url: `${SERVER}/rest/services/${LAYER}/FeatureServer/1`,
    inspectUrl: `${SERVER}/rest/services/${LAYER}/FeatureServer/1?f=json`,
  },
];

let activeRunId = 0;
let hasRegisteredSource = false;
let activeAreaLabel = AREAS[0].label;
let activeBBox: BBox = AREAS[0].bbox;
let countyStatsLoaded = false;

function tierColorsFor(theme: string | null): Record<SizeTier, string> {
  return theme === "dark" ? TIER_COLORS_DARK : TIER_COLORS_LIGHT;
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
    // Fall back to default server if ?server= is malformed.
  }
  return DEFAULT_SERVER;
}

function formatTmk(raw: unknown): string {
  const value = String(raw ?? "").trim();
  if (/^\d{9}$/.test(value)) {
    return `${value[0]}-${value[1]}-${value[2]}-${value.slice(3, 6)}:${value.slice(6)}`;
  }
  return value || "—";
}

function toFiniteNumber(raw: unknown): number {
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

function classifySizeTier(acres: number): SizeTier {
  if (acres < 0.2) return "< 0.2 ac";
  if (acres < 0.5) return "0.2–0.5 ac";
  if (acres < 2) return "0.5–2 ac";
  return "2+ ac";
}

function formatAcres(acres: number): string {
  if (acres <= 0) return "0 ac";
  if (acres < 0.1) return `${acres.toFixed(3)} ac`;
  if (acres < 10) return `${acres.toFixed(2)} ac`;
  return `${acres.toLocaleString(undefined, { maximumFractionDigits: 1 })} ac`;
}

function formatAcreDiff(gis: number, tax: number): string {
  if (tax <= 0) return "No tax acreage";
  const pct = ((gis - tax) / tax) * 100;
  if (Math.abs(pct) < 1) return "Matches (< 1%)";
  return `${pct > 0 ? "+" : ""}${pct.toFixed(1)}% vs tax`;
}

function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

function enrichFeatures(rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[]): {
  features: Feature<Geometry | null, ParcelProperties>[];
  nullGeomCount: number;
  zeroTaxCount: number;
} {
  let nullGeomCount = 0;
  let zeroTaxCount = 0;

  const features = rawFeatures.map((feature) => {
    const props = feature.properties ?? {};
    if (!feature.geometry) nullGeomCount += 1;
    const tmkTxt = String(props.tmk_txt ?? "").trim();
    const zone = String(props.zone ?? "").trim() || "—";
    const gisacres = Math.round(toFiniteNumber(props.gisacres) * 1000) / 1000;
    const taxacres = Math.round(toFiniteNumber(props.taxacres) * 1000) / 1000;
    if (taxacres <= 0) zeroTaxCount += 1;
    const geoAcres = Math.round((geodesicAreaSqMeters(feature.geometry) / SQ_M_PER_ACRE) * 1000) / 1000;

    return {
      ...feature,
      properties: {
        ...props,
        id: (props.id ?? feature.id) as string | number | undefined,
        tmk_txt: tmkTxt,
        tmk_label: formatTmk(tmkTxt),
        zone,
        zone_label: zone === "—" ? "Unknown" : `Zone ${zone}`,
        size_tier: classifySizeTier(gisacres),
        gisacres,
        taxacres,
        geodesic_acres: geoAcres,
        gisacres_label: formatAcres(gisacres),
        taxacres_label: taxacres > 0 ? formatAcres(taxacres) : "— (not listed)",
        geodesic_label: formatAcres(geoAcres),
        acre_diff_label: formatAcreDiff(gisacres, taxacres),
        qpub_link: safeHttpsUrl(props.qpub_link),
      },
    };
  });

  return { features, nullGeomCount, zeroTaxCount };
}

async function readAreaPages(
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
  while (requests < Math.ceil(MAX_AREA_FEATURES / PAGE_SIZE)) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    onProgress(features.length, requests);

    if (!page.truncated || page.features.length === 0) break;
    if (features.length >= MAX_AREA_FEATURES) {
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
  const trimmed = features.length > MAX_AREA_FEATURES ? features.slice(0, MAX_AREA_FEATURES) : features;
  if (features.length > MAX_AREA_FEATURES || (totalCount !== null && totalCount > trimmed.length)) {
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

function setVerificationState(tone: Tone, text: string): void {
  const banner = document.querySelector<HTMLElement>("[data-verify-banner]");
  const label = document.querySelector<HTMLElement>("[data-verify-text]");
  const topDot = document.querySelector<HTMLElement>("[data-overall-dot]");
  if (banner) banner.dataset.tone = tone;
  if (label) label.textContent = text;
  if (topDot) topDot.dataset.tone = tone;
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
        ? `${loaded} / ${result.totalCount.toLocaleString()} parcels`
        : `${loaded} of ${result.totalCount.toLocaleString()} parcels`
      : `${loaded} parcels`;
  const pageWord = result.requests === 1 ? "page" : "pages";
  return [countPart, `${Math.round(result.durationMs).toLocaleString()} ms · ${result.requests} ${pageWord}`];
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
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

function renderZoneSummary(
  total: number,
  groups: readonly { readonly category: string; readonly count: number }[],
): void {
  const totalEl = document.querySelector<HTMLElement>("[data-county-total]");
  const listEl = document.querySelector<HTMLUListElement>("[data-zone-bars]");
  if (totalEl) totalEl.textContent = `${total.toLocaleString()} total`;
  if (!listEl) return;

  const sorted = [...groups].sort((a, b) => a.category.localeCompare(b.category, undefined, { numeric: true }));
  const maxCount = Math.max(1, ...sorted.map((g) => g.count));
  listEl.replaceChildren();

  for (const group of sorted) {
    const li = document.createElement("li");
    li.className = "zone-bar-row";

    const label = document.createElement("span");
    label.className = "zone-bar-label";
    label.textContent = group.category ? `Zone ${group.category}` : "Unassigned";

    const track = document.createElement("span");
    track.className = "zone-bar-track";
    const fill = document.createElement("span");
    fill.className = "zone-bar-fill";
    fill.style.width = `${Math.max(2, Math.round((group.count / maxCount) * 100))}%`;
    track.append(fill);

    const count = document.createElement("span");
    count.className = "zone-bar-count";
    count.textContent = group.count.toLocaleString();

    li.append(label, track, count);
    listEl.append(li);
  }
}

async function loadCountyStats(geoSource: HonuaSource<Record<string, unknown>>, signal: AbortSignal): Promise<void> {
  if (countyStatsLoaded) return;
  const listEl = document.querySelector<HTMLUListElement>("[data-zone-bars]");
  try {
    const provider = createSourceAggregationProvider(geoSource, { enableServerStatistics: true });
    const result = await provider.aggregate({ kind: "groupBy", field: "zone", stat: "count", signal });
    if (result?.groups?.length) {
      countyStatsLoaded = true;
      renderZoneSummary(result.totalCount ?? result.count ?? 0, result.groups);
      return;
    }
    const count = await geoSource.count(undefined, { signal });
    const totalEl = document.querySelector<HTMLElement>("[data-county-total]");
    if (totalEl) totalEl.textContent = `${count.toLocaleString()} total`;
    if (listEl) {
      listEl.replaceChildren();
      const li = document.createElement("li");
      li.className = "zone-empty";
      li.textContent = "Server zone breakdown unavailable.";
      listEl.append(li);
    }
  } catch {
    if (listEl && !countyStatsLoaded) {
      listEl.replaceChildren();
      const li = document.createElement("li");
      li.className = "zone-empty";
      li.textContent = "Could not load county-wide zone statistics.";
      listEl.append(li);
    }
  }
}

function updateSelectedParcelCard(exploration: HonuaExplorationElement): void {
  const card = document.querySelector<HTMLElement>("[data-selected-card]");
  const tmkEl = document.querySelector<HTMLElement>("[data-selected-tmk]");
  const detailEl = document.querySelector<HTMLElement>("[data-selected-detail]");
  const linkEl = document.querySelector<HTMLAnchorElement>("[data-selected-link]");
  if (!card || !tmkEl || !detailEl || !linkEl) return;

  const feature = exploration.context.getSnapshot().selectedFeature;
  if (!feature) {
    card.hidden = true;
    return;
  }

  const props = (feature.properties ?? {}) as Partial<ParcelProperties>;
  tmkEl.textContent = `TMK ${props.tmk_label ?? "—"}`;
  detailEl.textContent = `${props.gisacres_label ?? "—"} · ${props.zone_label ?? "—"}`;
  const url = safeHttpsUrl(props.qpub_link);
  if (url) {
    linkEl.href = url;
    linkEl.hidden = false;
  } else {
    linkEl.hidden = true;
  }
  card.hidden = false;
}

function setActiveAreaButton(activeId: string | null): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-area-btn]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.areaBtn === activeId));
  }
  const labelEl = document.querySelector<HTMLElement>("[data-area-label]");
  if (labelEl) labelEl.textContent = activeAreaLabel;
}

function wirePanelToggleState(exploration: HonuaExplorationElement | null): void {
  if (!exploration) return;
  const sync = () => {
    for (const side of ["left", "right"] as const) {
      const btn = document.querySelector<HTMLButtonElement>(`[data-panel-btn="${side}"]`);
      if (btn) btn.setAttribute("aria-expanded", String(!exploration.hasAttribute(`data-collapsed-${side}`)));
    }
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(exploration, { attributes: true, attributeFilter: ["data-collapsed-left", "data-collapsed-right"] });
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
        field: "size_tier",
        categories: tierColorsFor(next),
      });
    }
  };

  btn.addEventListener("click", () => {
    const current = exploration.getAttribute("theme") === "dark" ? "dark" : "light";
    applyTheme(current === "dark" ? "light" : "dark");
  });
}

function renderDataNote(capped: boolean, totalCount: number | null, loaded: number, zeroTax: number, nullGeom: number) {
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  if (!noteEl) return;
  const parts: string[] = [];
  if (capped) {
    const totalLabel = totalCount !== null ? ` of ${totalCount.toLocaleString()}` : "";
    parts.push(`Capped at ${loaded.toLocaleString()}${totalLabel} parcels. Zoom in for full coverage.`);
  }
  if (zeroTax > 0) {
    parts.push(`${zeroTax.toLocaleString()} parcels have no tax acreage recorded.`);
  }
  if (nullGeom > 0) {
    parts.push(`${nullGeom.toLocaleString()} records lack geometry.`);
  }
  if (parts.length > 0) {
    noteEl.textContent = parts.join(" ");
    noteEl.hidden = false;
  } else {
    noteEl.hidden = true;
  }
}

async function runAreaLoad(
  exploration: HonuaExplorationElement | null,
  bbox: BBox,
  label: string,
  moveCamera: boolean,
): Promise<void> {
  const runId = ++activeRunId;
  activeBBox = bbox;
  activeAreaLabel = label;

  const controller = new AbortController();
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

  setLoadingDetail(`Loading ${label} parcels…`, `Querying bbox over OGC API Features and GeoServices on ${host}`);
  setVerificationState("pending", `Reading ${label} via both protocols…`);
  setDoorState("ogc", "Reading", "pending", "Connecting…");
  setDoorState("geoservices", "Reading", "pending", "Connecting…");

  const honua = createHonua({ baseUrl: SERVER });

  try {
    const settled = await Promise.allSettled(
      DOORS.map(async (door) => {
        const source = await honua.open<Record<string, unknown>>(door.url, { signal: controller.signal });
        if (door.id === "geoservices") {
          void loadCountyStats(source, controller.signal);
        }
        const result = await readAreaPages(source, door, bbox, controller.signal, (loaded, page) => {
          if (runId !== activeRunId) return;
          setDoorState(door.id, `Page ${page}`, "pending", `${loaded.toLocaleString()} parcels read…`);
          if (door.id === "ogc") {
            setLoadingDetail(
              `Loading ${label} parcels…`,
              `Read ${loaded.toLocaleString()} parcels from OGC API Features (page ${page})`,
            );
          }
        });
        if (runId === activeRunId) {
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

    if (runId !== activeRunId) return;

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
      setVerificationState("error", "Both live endpoints failed to respond.");
      return;
    }

    const isFallback = !ogcData && Boolean(geoData);
    if (isFallback) {
      const [countPart, timingPart] = formatDoorMetrics(chosen);
      setDoorState("geoservices", "Fallback", "warn", countPart, timingPart);
      setVerificationState(
        "warn",
        `OGC unreachable — showing GeoServices REST (${chosen.features.length.toLocaleString()} parcels).`,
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
          ? `Showing first ${chosen.features.length.toLocaleString()} of ${(chosen.totalCount ?? chosen.features.length).toLocaleString()} parcels.`
          : matches
            ? `Verified match: ${ogcData.features.length.toLocaleString()} parcels on both protocols.`
            : `Count mismatch: OGC ${ogcData.features.length.toLocaleString()} vs GeoServices ${geoData.features.length.toLocaleString()}.`,
      );
    } else {
      setVerificationState(
        "warn",
        `OGC live (${chosen.features.length.toLocaleString()} parcels). GeoServices REST unreachable.`,
      );
    }

    const enriched = enrichFeatures(chosen.features);
    renderDataNote(
      chosen.capped,
      chosen.totalCount,
      enriched.features.length,
      enriched.zeroTaxCount,
      enriched.nullGeomCount,
    );

    if (!hasRegisteredSource) {
      hasRegisteredSource = true;
      registerHonuaSource("maui-parcels", {
        id: LAYER,
        features: enriched.features,
        colorField: "size_tier",
      });
    } else if (exploration) {
      exploration.context.clearFilters();
      exploration.context.selectFeature(null, { openDrawer: false });
      exploration.context.setFeatures(enriched.features, { sourceId: LAYER, colorField: "size_tier" });
    }

    exploration?.context.setVisualization({
      kind: "categorical",
      field: "size_tier",
      categories: tierColorsFor(exploration.getAttribute("theme")),
    });

    if (moveCamera && exploration) {
      exploration.context.setCamera({ bounds: bbox, duration: 450 });
    }

    document.body.dataset.state = isFallback ? "fallback" : "ready";
    if (loadingOverlay) loadingOverlay.hidden = true;
  } finally {
    if (runId === activeRunId) {
      if (refreshBtn) refreshBtn.disabled = false;
      if (queryBtn) queryBtn.disabled = false;
    }
    void honua.dispose();
  }
}

function init(): void {
  ensureHonuaTheme();
  defineHonuaElements();
  syncServerLinks();

  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration");
  wirePanelToggleState(exploration);
  wireThemeToggle(exploration);

  if (exploration) {
    exploration.context.subscribe(() => updateSelectedParcelCard(exploration));
  }

  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-area-btn]")) {
    btn.addEventListener("click", () => {
      const preset = AREAS.find((a) => a.id === btn.dataset.areaBtn);
      if (!preset) return;
      setActiveAreaButton(preset.id);
      void runAreaLoad(exploration, preset.bbox, preset.label, true);
    });
  }

  document.querySelector<HTMLButtonElement>("[data-query-extent-btn]")?.addEventListener("click", () => {
    const ext = exploration?.context.getSnapshot().extent;
    if (!ext) return;
    setActiveAreaButton(null);
    void runAreaLoad(exploration, ext, "Visible map area", false);
  });

  const retry = () => {
    void runAreaLoad(exploration, activeBBox, activeAreaLabel, false);
  };

  document.querySelector<HTMLButtonElement>("[data-refresh-btn]")?.addEventListener("click", retry);
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-retry-btn]")) {
    btn.addEventListener("click", retry);
  }

  void runAreaLoad(exploration, AREAS[0].bbox, AREAS[0].label, false);
}

init();
