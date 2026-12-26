import "maplibre-gl/dist/maplibre-gl.css";
import { createHonua } from "@honua/sdk";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import {
  type DoorId,
  type DoorLoadResult,
  type DoorSpec,
  type EnrichedFloodData,
  LAYER,
  type Tone,
  buildDoors,
  enrichFeatures,
  errorMessage,
  formatDoorMetrics,
  normalizeServerUrl,
  readAllPages,
  riskColorsFor,
} from "./data.js";

interface DoorStateUpdate {
  readonly id: DoorId;
  readonly badge: string;
  readonly tone: Tone;
  readonly metrics: string;
  readonly sub?: string;
}

const SERVER = normalizeServerUrl(new URLSearchParams(location.search).get("server"));
const DOORS = buildDoors(SERVER);
let activeRunId = 0;

function getLoadElements() {
  return {
    loadingOverlay: document.querySelector<HTMLElement>("[data-loading-overlay]"),
    errorOverlay: document.querySelector<HTMLElement>("[data-error-overlay]"),
    errorDetail: document.querySelector<HTMLElement>("[data-error-detail]"),
    fallbackToast: document.querySelector<HTMLElement>("[data-fallback-toast]"),
    fallbackText: document.querySelector<HTMLElement>("[data-fallback-text]"),
    refreshBtn: document.querySelector<HTMLButtonElement>("[data-refresh-btn]"),
  };
}

function setDoorState(update: DoorStateUpdate): void {
  const badgeEl = document.querySelector<HTMLElement>(`[data-door-badge="${update.id}"]`);
  const metricsEl = document.querySelector<HTMLElement>(`[data-door="${update.id}"]`);
  if (badgeEl) {
    badgeEl.textContent = update.badge;
    badgeEl.dataset.tone = update.tone;
  }
  if (!metricsEl) return;
  if (!update.sub) {
    metricsEl.textContent = update.metrics;
    return;
  }
  metricsEl.replaceChildren();
  const main = document.createElement("span");
  main.textContent = update.metrics;
  const detail = document.createElement("span");
  detail.className = "door-metrics-sub";
  detail.textContent = update.sub;
  metricsEl.append(main, detail);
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

function applyTheme(exploration: HonuaExplorationElement, btn: HTMLButtonElement, next: "light" | "dark"): void {
  const mapEl = document.querySelector("honua-map");
  const moonIcon = btn.querySelector<SVGElement>('[data-theme-icon="moon"]');
  const sunIcon = btn.querySelector<SVGElement>('[data-theme-icon="sun"]');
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
    exploration.context.setVisualization({ kind: "categorical", field: "risk", categories: riskColorsFor(next) });
  }
}

function wireThemeToggle(exploration: HonuaExplorationElement | null): void {
  const btn = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  if (!btn || !exploration) return;
  btn.addEventListener("click", () => {
    const current = exploration.getAttribute("theme") === "dark" ? "dark" : "light";
    applyTheme(exploration, btn, current === "dark" ? "light" : "dark");
  });
}

function renderDataNote(data: EnrichedFloodData): void {
  const noteEl = document.querySelector<HTMLElement>("[data-data-note]");
  if (!noteEl) return;
  const parts: string[] = [];
  if (data.bfeCount > 0 && data.bfeMin !== null && data.bfeMax !== null) {
    parts.push(`Base flood elevation ${data.bfeMin}–${data.bfeMax} ft across ${data.bfeCount.toLocaleString()} zones.`);
  }
  if (data.nullGeomCount > 0) {
    parts.push(`${data.nullGeomCount.toLocaleString()} records lack geometry and contribute 0 ac.`);
  }
  noteEl.hidden = parts.length === 0;
  if (parts.length > 0) noteEl.textContent = parts.join(" ");
}

function beginLoadingState(host: string): void {
  const els = getLoadElements();
  document.body.dataset.state = "loading";
  if (els.loadingOverlay) els.loadingOverlay.hidden = false;
  if (els.errorOverlay) els.errorOverlay.hidden = true;
  if (els.fallbackToast) els.fallbackToast.hidden = true;
  if (els.refreshBtn) els.refreshBtn.disabled = true;
  setLoadingDetail("Loading live flood zones…", `Querying OGC API Features and GeoServices REST on ${host}`);
  setVerificationState("pending", "Checking OGC API Features and GeoServices REST…");
  setDoorState({ id: "ogc", badge: "Reading", tone: "pending", metrics: "Connecting…" });
  setDoorState({ id: "geoservices", badge: "Reading", tone: "pending", metrics: "Connecting…" });
}

async function loadDoor(
  honua: ReturnType<typeof createHonua>,
  door: DoorSpec,
  ctx: { readonly signal: AbortSignal; readonly runId: number },
): Promise<DoorLoadResult> {
  const source = await honua.open<Record<string, unknown>>(door.url, { signal: ctx.signal });
  const result = await readAllPages(source, {
    door,
    signal: ctx.signal,
    onProgress: (loaded, page) => {
      if (ctx.runId !== activeRunId) return;
      setDoorState({ id: door.id, badge: `Page ${page}`, tone: "pending", metrics: `${loaded.toLocaleString()} zones read…` });
      if (door.id === "ogc") {
        setLoadingDetail("Loading live flood zones…", `Read ${loaded.toLocaleString()} zones from OGC API Features (page ${page})`);
      }
    },
  });
  if (ctx.runId === activeRunId) {
    const [countPart, timingPart] = formatDoorMetrics(result);
    setDoorState({ id: door.id, badge: "Live", tone: "ok", metrics: countPart, sub: timingPart });
  }
  return result;
}

function reportDoorFailure(id: DoorId, result: PromiseSettledResult<DoorLoadResult>): string {
  const reason = result.status === "rejected" ? errorMessage(result.reason) : "Unknown error";
  setDoorState({ id, badge: "Error", tone: "error", metrics: reason });
  return reason;
}

function showVerificationBanner(ogcData: DoorLoadResult | null, geoData: DoorLoadResult | null): boolean {
  const chosen = ogcData ?? geoData;
  if (!chosen) return false;
  const isFallback = !ogcData && Boolean(geoData);
  const { fallbackToast, fallbackText } = getLoadElements();
  if (isFallback) {
    const [countPart, timingPart] = formatDoorMetrics(chosen);
    setDoorState({ id: "geoservices", badge: "Fallback", tone: "warn", metrics: countPart, sub: timingPart });
    setVerificationState("warn", `OGC unreachable — showing GeoServices REST (${chosen.features.length.toLocaleString()} zones).`);
    if (fallbackToast && fallbackText) {
      fallbackText.textContent = "OGC API Features was unreachable. Showing live GeoServices REST fallback.";
      fallbackToast.hidden = false;
    }
    return true;
  }
  if (ogcData && geoData) {
    const matches = ogcData.features.length === geoData.features.length;
    setVerificationState(
      matches ? "ok" : "warn",
      matches
        ? `Verified match: ${ogcData.features.length.toLocaleString()} zones on both protocols.`
        : `Count mismatch: OGC ${ogcData.features.length.toLocaleString()} vs GeoServices ${geoData.features.length.toLocaleString()}.`,
    );
    return false;
  }
  setVerificationState("warn", `OGC live (${chosen.features.length.toLocaleString()} zones). GeoServices REST unreachable.`);
  return false;
}

function applySettledDoors(
  settled: readonly PromiseSettledResult<DoorLoadResult>[],
  exploration: HonuaExplorationElement | null,
): void {
  const [ogcResult, geoResult] = settled;
  const ogcData = ogcResult.status === "fulfilled" ? ogcResult.value : null;
  const geoData = geoResult.status === "fulfilled" ? geoResult.value : null;
  const ogcErr = ogcData ? "" : reportDoorFailure("ogc", ogcResult);
  const geoErr = geoData ? "" : reportDoorFailure("geoservices", geoResult);
  const chosen = ogcData ?? geoData;
  const els = getLoadElements();
  if (!chosen) {
    document.body.dataset.state = "error";
    if (els.loadingOverlay) els.loadingOverlay.hidden = true;
    if (els.errorOverlay) els.errorOverlay.hidden = false;
    if (els.errorDetail) els.errorDetail.textContent = `OGC API Features: ${ogcErr}. GeoServices REST: ${geoErr}.`;
    setVerificationState("error", "Both live endpoints failed to respond.");
    return;
  }
  const isFallback = showVerificationBanner(ogcData, geoData);
  const enriched = enrichFeatures(chosen.features);
  renderDataNote(enriched);
  registerHonuaSource("maui-flood", { id: LAYER, features: enriched.features, colorField: "risk" });
  exploration?.context.setVisualization({
    kind: "categorical",
    field: "risk",
    categories: riskColorsFor(exploration.getAttribute("theme")),
  });
  document.body.dataset.state = isFallback ? "fallback" : "ready";
  if (els.loadingOverlay) els.loadingOverlay.hidden = true;
}

async function runLiveLoad(exploration: HonuaExplorationElement | null): Promise<void> {
  const runId = ++activeRunId;
  const controller = new AbortController();
  const honua = createHonua({ baseUrl: SERVER });
  beginLoadingState(new URL(SERVER).host);
  try {
    const settled = await Promise.allSettled(DOORS.map((door) => loadDoor(honua, door, { signal: controller.signal, runId })));
    if (runId !== activeRunId) return;
    applySettledDoors(settled, exploration);
  } finally {
    const { refreshBtn } = getLoadElements();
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
