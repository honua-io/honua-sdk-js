import "maplibre-gl/dist/maplibre-gl.css";
import { createHonua } from "@honua/sdk";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import {
  type DoorId,
  type DoorLoadResult,
  type DoorSpec,
  LAYER,
  buildDoors,
  enrichFeatures,
  errorMessage,
  formatDoorMetrics,
  normalizeServerUrl,
  readAllPages,
  statusColorsFor,
} from "./data.js";
import {
  getLoadElements,
  renderDataNote,
  renderPriorityQueue,
  setDoorState,
  setLoadingDetail,
  setVerificationState,
  syncServerLinks,
  wirePanelToggleState,
  wireThemeToggle,
} from "./ui.js";

const SERVER = normalizeServerUrl(new URLSearchParams(location.search).get("server"));
const DOORS = buildDoors(SERVER);
let activeRunId = 0;

function beginLoadingState(host: string): void {
  const els = getLoadElements();
  document.body.dataset.state = "loading";
  if (els.loadingOverlay) els.loadingOverlay.hidden = false;
  if (els.errorOverlay) els.errorOverlay.hidden = true;
  if (els.fallbackToast) els.fallbackToast.hidden = true;
  if (els.refreshBtn) els.refreshBtn.disabled = true;

  setLoadingDetail("Loading live inspections…", `Querying OGC API Features and GeoServices REST on ${host}`);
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
      setDoorState({
        id: door.id,
        badge: `Page ${page}`,
        tone: "pending",
        metrics: `${loaded.toLocaleString()} reports read…`,
      });
      if (door.id === "ogc") {
        setLoadingDetail(
          "Loading live inspections…",
          `Read ${loaded.toLocaleString()} reports from OGC API Features (page ${page})`,
        );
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
  const { fallbackToast, fallbackText } = getLoadElements();
  if (!ogcData && geoData) {
    const [countPart, timingPart] = formatDoorMetrics(chosen);
    setDoorState({ id: "geoservices", badge: "Fallback", tone: "warn", metrics: countPart, sub: timingPart });
    setVerificationState(
      "warn",
      `OGC unreachable — showing GeoServices REST (${chosen.features.length.toLocaleString()} reports).`,
    );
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
        ? `Verified match: ${ogcData.features.length.toLocaleString()} reports on both protocols.`
        : `Count mismatch: OGC ${ogcData.features.length.toLocaleString()} vs GeoServices ${geoData.features.length.toLocaleString()}.`,
    );
    return false;
  }
  setVerificationState(
    "warn",
    `OGC live (${chosen.features.length.toLocaleString()} reports). GeoServices REST unreachable.`,
  );
  return false;
}

function showLoadFailure(ogcErr: string, geoErr: string): void {
  const { loadingOverlay, errorOverlay, errorDetail } = getLoadElements();
  document.body.dataset.state = "error";
  if (loadingOverlay) loadingOverlay.hidden = true;
  if (errorOverlay) errorOverlay.hidden = false;
  if (errorDetail) errorDetail.textContent = `OGC API Features: ${ogcErr}. GeoServices REST: ${geoErr}.`;
  setVerificationState("error", "Both live endpoints failed to respond.");
}

function mountInspectionSource(
  features: ReturnType<typeof enrichFeatures>,
  exploration: HonuaExplorationElement | null,
  fallback: "fallback" | "ready",
): void {
  renderDataNote(features);
  registerHonuaSource("maui-inspections", { id: LAYER, features: features.features, colorField: "status_label" });
  exploration?.context.setVisualization({
    kind: "categorical",
    field: "status_label",
    categories: statusColorsFor(exploration.getAttribute("theme")),
  });
  document.body.dataset.state = fallback;
  const { loadingOverlay } = getLoadElements();
  if (loadingOverlay) loadingOverlay.hidden = true;
  if (exploration) renderPriorityQueue(exploration);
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
  if (!chosen) {
    showLoadFailure(ogcErr, geoErr);
    return;
  }
  const isFallback = showVerificationBanner(ogcData, geoData);
  mountInspectionSource(enrichFeatures(chosen.features), exploration, isFallback ? "fallback" : "ready");
}

async function runLiveLoad(exploration: HonuaExplorationElement | null): Promise<void> {
  const runId = ++activeRunId;
  const controller = new AbortController();
  const honua = createHonua({ baseUrl: SERVER });
  beginLoadingState(new URL(SERVER).host);
  try {
    const settled = await Promise.allSettled(
      DOORS.map((door) => loadDoor(honua, door, { signal: controller.signal, runId })),
    );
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
  syncServerLinks(SERVER, DOORS);

  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration");
  wirePanelToggleState(exploration);
  wireThemeToggle(exploration);
  if (exploration) {
    exploration.context.subscribe(() => renderPriorityQueue(exploration));
  }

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
