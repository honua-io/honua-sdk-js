import "maplibre-gl/dist/maplibre-gl.css";
import { type HonuaSource, createHonua } from "@honua/sdk";
import { geodesicAreaSqMeters } from "@honua/sdk/geometry";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import type { Feature, Geometry } from "geojson";

type DoorId = "ogc" | "geoservices";
type RiskClass = "High risk" | "Moderate or low" | "Other or undetermined";
type Tone = "pending" | "ok" | "warn" | "error";

interface FloodProperties {
  id?: string | number;
  fld_zone?: string | null;
  zone_subty?: string | null;
  sfha_tf?: string | null;
  static_bfe?: string | number | null;
  risk: RiskClass;
  acres: number;
  high_risk_acres: number;
  sfha_label: string;
  static_bfe_label: string;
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
  readonly protocol: string;
}

const DEFAULT_SERVER = "https://demo.honua.io";
const SERVER = normalizeServerUrl(new URLSearchParams(location.search).get("server"));
const LAYER = "maui-flood-hazard";
const PAGE_SIZE = 1000;
const MAX_PAGES = 25;
const SQ_M_PER_ACRE = 4046.8564224;

// WCAG AA >= 4.5:1 against translucent glass surfaces and crisp distinction for color-vision deficiency.
const RISK_COLORS_LIGHT: Record<RiskClass, string> = {
  "High risk": "#b9380c",
  "Moderate or low": "#0b6e8c",
  "Other or undetermined": "#64748b",
};

const RISK_COLORS_DARK: Record<RiskClass, string> = {
  "High risk": "#e05a2b",
  "Moderate or low": "#27b4d4",
  "Other or undetermined": "#94a3b8",
};

function riskColorsFor(theme: string | null): Record<RiskClass, string> {
  return theme === "dark" ? RISK_COLORS_DARK : RISK_COLORS_LIGHT;
}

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
    url: `${SERVER}/rest/services/${LAYER}/FeatureServer/4`,
    inspectUrl: `${SERVER}/rest/services/${LAYER}/FeatureServer/4?f=json`,
  },
];

let activeRunId = 0;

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

function classifyRisk(zone: unknown): RiskClass {
  const code = String(zone ?? "")
    .trim()
    .toUpperCase();
  if (/^(A|V)/.test(code)) return "High risk";
  if (code.startsWith("X") || code === "B" || code === "C") return "Moderate or low";
  return "Other or undetermined";
}

function formatSubtype(raw: unknown): string {
  const value = String(raw ?? "").trim();
  if (!value) return "Standard zone";
  return value
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .replace(/\bPct\b/g, "pct");
}

function formatSfha(raw: unknown): string {
  const value = String(raw ?? "")
    .trim()
    .toUpperCase();
  if (value === "T") return "Yes (1% annual chance)";
  if (value === "F") return "No";
  return "—";
}

function parseBfe(raw: unknown): number | null {
  const text = String(raw ?? "").trim();
  if (!text || text === "-9999") return null;
  const num = Number(text);
  return Number.isFinite(num) ? num : null;
}

function formatBfeLabel(raw: unknown): string {
  const num = parseBfe(raw);
  return num === null ? "—" : `${num} ft`;
}

function enrichFeatures(rawFeatures: readonly Feature<Geometry | null, Record<string, unknown>>[]): {
  features: Feature<Geometry | null, FloodProperties>[];
  nullGeomCount: number;
  bfeCount: number;
  bfeMin: number | null;
  bfeMax: number | null;
} {
  let nullGeomCount = 0;
  let bfeCount = 0;
  let bfeMin = Number.POSITIVE_INFINITY;
  let bfeMax = Number.NEGATIVE_INFINITY;

  const features = rawFeatures.map((feature) => {
    const props = feature.properties ?? {};
    if (!feature.geometry) nullGeomCount += 1;
    const rawAcres = geodesicAreaSqMeters(feature.geometry) / SQ_M_PER_ACRE;
    const acres = Math.round(rawAcres * 100) / 100;
    const risk = classifyRisk(props.fld_zone);
    const bfe = parseBfe(props.static_bfe);
    if (bfe !== null) {
      bfeCount += 1;
      bfeMin = Math.min(bfeMin, bfe);
      bfeMax = Math.max(bfeMax, bfe);
    }

    return {
      ...feature,
      properties: {
        ...props,
        fld_zone: String(props.fld_zone ?? "Unknown").trim() || "Unknown",
        zone_subty: formatSubtype(props.zone_subty),
        risk,
        acres,
        high_risk_acres: risk === "High risk" ? acres : 0,
        sfha_label: formatSfha(props.sfha_tf),
        static_bfe_label: formatBfeLabel(props.static_bfe),
      },
    };
  });

  return {
    features,
    nullGeomCount,
    bfeCount,
    bfeMin: bfeCount ? bfeMin : null,
    bfeMax: bfeCount ? bfeMax : null,
  };
}

async function readAllPages(
  source: HonuaSource<Record<string, unknown>>,
  door: DoorSpec,
  signal: AbortSignal,
  onProgress: (loaded: number, page: number) => void,
): Promise<DoorLoadResult> {
  const features: Feature<Geometry | null, Record<string, unknown>>[] = [];
  let durationMs = 0;
  let requests = 0;
  let protocol: string = source.protocol;

  const countPromise = source.count(undefined, { signal }).catch(() => null);

  let page = await source.query({ limit: PAGE_SIZE, offset: 0 }, { signal });
  while (requests < MAX_PAGES) {
    requests += 1;
    features.push(...page.features);
    durationMs += page.receipt.durationMs;
    protocol = page.receipt.protocol;
    onProgress(features.length, requests);

    if (!page.truncated || page.features.length === 0) break;
    if (page.nextPage) {
      page = await page.nextPage();
    } else if (page.nextOffset !== undefined) {
      page = await source.query({ limit: PAGE_SIZE, offset: page.nextOffset }, { signal });
    } else {
      break;
    }
  }

  const totalCount = await countPromise;
  return {
    id: door.id,
    label: door.label,
    features,
    totalCount,
    durationMs,
    requests,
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
    if (sub) {
      metricsEl.replaceChildren();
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
        ? `${loaded} / ${result.totalCount.toLocaleString()} zones`
        : `${loaded} of ${result.totalCount.toLocaleString()} zones`
      : `${loaded} zones`;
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
        field: "risk",
        categories: riskColorsFor(next),
      });
    }
  };

  btn.addEventListener("click", () => {
    const current = exploration.getAttribute("theme") === "dark" ? "dark" : "light";
    applyTheme(current === "dark" ? "light" : "dark");
  });
}

function renderDataNote(nullGeomCount: number, bfeCount: number, bfeMin: number | null, bfeMax: number | null): void {
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  if (!noteEl) return;
  const parts: string[] = [];
  if (bfeCount > 0 && bfeMin !== null && bfeMax !== null) {
    parts.push(`Base flood elevation ${bfeMin}–${bfeMax} ft across ${bfeCount.toLocaleString()} zones.`);
  }
  if (nullGeomCount > 0) {
    parts.push(`${nullGeomCount.toLocaleString()} records lack geometry and contribute 0 ac.`);
  }
  if (parts.length > 0) {
    noteEl.textContent = parts.join(" ");
    noteEl.hidden = false;
  } else {
    noteEl.hidden = true;
  }
}

async function runLiveLoad(exploration: HonuaExplorationElement | null): Promise<void> {
  const runId = ++activeRunId;
  const controller = new AbortController();
  const host = new URL(SERVER).host;

  const loadingOverlay = document.querySelector<HTMLElement>("[data-loading-overlay]");
  const errorOverlay = document.querySelector<HTMLElement>("[data-error-overlay]");
  const errorDetail = document.querySelector<HTMLElement>("[data-error-detail]");
  const fallbackToast = document.querySelector<HTMLElement>("[data-fallback-toast]");
  const fallbackText = document.querySelector<HTMLElement>("[data-fallback-text]");
  const refreshBtn = document.querySelector<HTMLButtonElement>("[data-refresh-btn]");

  document.body.dataset.state = "loading";
  if (loadingOverlay) loadingOverlay.hidden = false;
  if (errorOverlay) errorOverlay.hidden = true;
  if (fallbackToast) fallbackToast.hidden = true;
  if (refreshBtn) refreshBtn.disabled = true;

  setLoadingDetail("Loading live flood zones…", `Querying OGC API Features and GeoServices REST on ${host}`);
  setVerificationState("pending", "Checking OGC API Features and GeoServices REST…");
  setDoorState("ogc", "Reading", "pending", "Connecting…");
  setDoorState("geoservices", "Reading", "pending", "Connecting…");

  const honua = createHonua({ baseUrl: SERVER });

  try {
    const settled = await Promise.allSettled(
      DOORS.map(async (door) => {
        const source = await honua.open<Record<string, unknown>>(door.url, { signal: controller.signal });
        const result = await readAllPages(source, door, controller.signal, (loaded, page) => {
          if (runId !== activeRunId) return;
          setDoorState(door.id, `Page ${page}`, "pending", `${loaded.toLocaleString()} zones read…`);
          if (door.id === "ogc") {
            setLoadingDetail(
              "Loading live flood zones…",
              `Read ${loaded.toLocaleString()} zones from OGC API Features (page ${page})`,
            );
          }
        });
        if (runId === activeRunId) {
          const [countPart, timingPart] = formatDoorMetrics(result);
          setDoorState(door.id, "Live", "ok", countPart, timingPart);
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
        `OGC unreachable — showing GeoServices REST (${chosen.features.length.toLocaleString()} zones).`,
      );
      if (fallbackToast && fallbackText) {
        fallbackText.textContent = "OGC API Features was unreachable. Showing live GeoServices REST fallback.";
        fallbackToast.hidden = false;
      }
    } else if (ogcData && geoData) {
      const matches = ogcData.features.length === geoData.features.length;
      setVerificationState(
        matches ? "ok" : "warn",
        matches
          ? `Verified match: ${ogcData.features.length.toLocaleString()} zones on both protocols.`
          : `Count mismatch: OGC ${ogcData.features.length.toLocaleString()} vs GeoServices ${geoData.features.length.toLocaleString()}.`,
      );
    } else {
      setVerificationState(
        "warn",
        `OGC live (${chosen.features.length.toLocaleString()} zones). GeoServices REST unreachable.`,
      );
    }

    const enriched = enrichFeatures(chosen.features);
    renderDataNote(enriched.nullGeomCount, enriched.bfeCount, enriched.bfeMin, enriched.bfeMax);

    registerHonuaSource("maui-flood", {
      id: LAYER,
      features: enriched.features,
      colorField: "risk",
    });

    exploration?.context.setVisualization({
      kind: "categorical",
      field: "risk",
      categories: riskColorsFor(exploration.getAttribute("theme")),
    });

    document.body.dataset.state = isFallback ? "fallback" : "ready";
    if (loadingOverlay) loadingOverlay.hidden = true;
  } finally {
    if (runId === activeRunId && refreshBtn) refreshBtn.disabled = false;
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

  const retry = () => {
    void runLiveLoad(exploration);
  };

  document.querySelector<HTMLButtonElement>("[data-refresh-btn]")?.addEventListener("click", retry);
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-retry-btn]")) {
    btn.addEventListener("click", retry);
  }

  void runLiveLoad(exploration);
}

init();
