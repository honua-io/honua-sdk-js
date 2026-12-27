import { createHonua } from "@honua/sdk";
import { type HonuaExplorationElement, registerHonuaSource } from "@honua/ui";
import type { BBox } from "geojson";
import {
  CORRIDORS,
  DOORS,
  type DoorLoadResult,
  type DoorSpec,
  LAYER_ID,
  SERVER,
  SERVICE_NAME,
  jurisdictionColorsFor,
} from "./config.js";
import { enrichFeatures, errorMessage, formatDoorMetrics, frameBBoxClearOfDock, readCorridorPages } from "./data.js";
import {
  renderCappedDataNote,
  renderFullDataNote,
  setDoorState,
  setLoadingDetail,
  setVerificationState,
} from "./dom.js";
import { renderScopeAndFeatured } from "./panel.js";
import { isCountyStatsLoaded, loadCountyStats } from "./stats.js";

export interface CorridorLoadRequest {
  readonly exploration: HonuaExplorationElement | null;
  readonly bbox: BBox;
  readonly label: string;
}

interface LoadUiElements {
  readonly loadingOverlay: HTMLElement | null;
  readonly errorOverlay: HTMLElement | null;
  readonly errorDetail: HTMLElement | null;
  readonly fallbackToast: HTMLElement | null;
  readonly fallbackText: HTMLElement | null;
  readonly refreshBtn: HTMLButtonElement | null;
  readonly queryBtn: HTMLButtonElement | null;
}

let activeRunId = 0;
let activeController: AbortController | null = null;
let hasRegisteredSource = false;
let activeCorridorLabel = CORRIDORS[0].label;
let activeBBox: BBox = CORRIDORS[0].bbox;

export function getActiveCorridorState(): { readonly bbox: BBox; readonly label: string } {
  return { bbox: activeBBox, label: activeCorridorLabel };
}

export function setActiveCorridorLabel(label: string): void {
  activeCorridorLabel = label;
}

function getLoadElements(): LoadUiElements {
  return {
    loadingOverlay: document.querySelector<HTMLElement>("[data-loading-overlay]"),
    errorOverlay: document.querySelector<HTMLElement>("[data-error-overlay]"),
    errorDetail: document.querySelector<HTMLElement>("[data-error-detail]"),
    fallbackToast: document.querySelector<HTMLElement>("[data-fallback-toast]"),
    fallbackText: document.querySelector<HTMLElement>("[data-fallback-text]"),
    refreshBtn: document.querySelector<HTMLButtonElement>("[data-refresh-btn]"),
    queryBtn: document.querySelector<HTMLButtonElement>("[data-query-extent-btn]"),
  };
}

function beginLoadUi(ui: LoadUiElements, label: string): void {
  const host = new URL(SERVER).host;
  const areaLabelEl = document.querySelector<HTMLElement>("[data-area-label]");
  if (areaLabelEl) areaLabelEl.textContent = label;
  document.body.dataset.state = "loading";
  if (ui.loadingOverlay) ui.loadingOverlay.hidden = false;
  if (ui.errorOverlay) ui.errorOverlay.hidden = true;
  if (ui.fallbackToast) ui.fallbackToast.hidden = true;
  if (ui.refreshBtn) ui.refreshBtn.disabled = true;
  if (ui.queryBtn) ui.queryBtn.disabled = true;
  setLoadingDetail(`Loading ${label} roads…`, `Querying OGC API Features and GeoServices REST on ${host}`);
  setVerificationState({ tone: "pending", text: `Reading ${label} via both protocols…`, pillLabel: "Syncing" });
  setDoorState({ id: "ogc", badge: "Reading", tone: "pending", metrics: "Connecting…" });
  setDoorState({ id: "geoservices", badge: "Reading", tone: "pending", metrics: "Connecting…" });
}

interface DoorReadContext {
  readonly honua: ReturnType<typeof createHonua>;
  readonly door: DoorSpec;
  readonly request: CorridorLoadRequest;
  readonly controller: AbortController;
  readonly runId: number;
  readonly onStatsPromise: (promise: Promise<void>) => void;
}

async function readDoorWithProgress(ctx: DoorReadContext): Promise<DoorLoadResult> {
  const source = await ctx.honua.open<Record<string, unknown>>(ctx.door.url, { signal: ctx.controller.signal });
  if (ctx.door.id === "geoservices" && !isCountyStatsLoaded()) {
    ctx.onStatsPromise(
      loadCountyStats({
        geoSource: source,
        signal: ctx.controller.signal,
        isCurrentRun: () => ctx.runId === activeRunId,
      }),
    );
  }
  const result = await readCorridorPages({
    source,
    door: ctx.door,
    bbox: ctx.request.bbox,
    signal: ctx.controller.signal,
    onProgress: (loaded, page) => reportDoorProgress(ctx, loaded, page),
  });
  if (ctx.runId === activeRunId && !ctx.controller.signal.aborted) {
    const [countPart, timingPart] = formatDoorMetrics(result);
    setDoorState({
      id: ctx.door.id,
      badge: result.capped ? "Capped" : "Live",
      tone: result.capped ? "warn" : "ok",
      metrics: countPart,
      sub: timingPart,
    });
  }
  return result;
}

function reportDoorProgress(ctx: DoorReadContext, loaded: number, page: number): void {
  if (ctx.runId !== activeRunId || ctx.controller.signal.aborted) return;
  setDoorState({
    id: ctx.door.id,
    badge: `Page ${page}`,
    tone: "pending",
    metrics: `${loaded.toLocaleString()} segments read…`,
  });
  if (ctx.door.id === "ogc") {
    setLoadingDetail(
      `Loading ${ctx.request.label} roads…`,
      `Read ${loaded.toLocaleString()} segments from OGC API Features (page ${page})`,
    );
  }
}

function reportDoorOutcome(
  ogcResult: PromiseSettledResult<DoorLoadResult>,
  geoResult: PromiseSettledResult<DoorLoadResult>,
): { ogcData: DoorLoadResult | null; geoData: DoorLoadResult | null } {
  const ogcData = ogcResult.status === "fulfilled" ? ogcResult.value : null;
  const geoData = geoResult.status === "fulfilled" ? geoResult.value : null;
  if (!ogcData) {
    setDoorState({
      id: "ogc",
      badge: "Error",
      tone: "error",
      metrics: errorMessage(ogcResult.status === "rejected" ? ogcResult.reason : "Unreachable"),
    });
  }
  if (!geoData) {
    setDoorState({
      id: "geoservices",
      badge: "Error",
      tone: "error",
      metrics: errorMessage(geoResult.status === "rejected" ? geoResult.reason : "Unreachable"),
    });
  }
  return { ogcData, geoData };
}

function applyFallbackVerification(chosen: DoorLoadResult, ui: LoadUiElements): "fallback" {
  const [countPart, timingPart] = formatDoorMetrics(chosen);
  setDoorState({ id: "geoservices", badge: "Fallback", tone: "warn", metrics: countPart, sub: timingPart });
  setVerificationState({
    tone: "warn",
    text: `OGC unreachable — showing GeoServices REST (${chosen.features.length.toLocaleString()} segments).`,
    pillLabel: "Fallback",
  });
  if (ui.fallbackToast && ui.fallbackText) {
    ui.fallbackText.textContent = "OGC API Features was unreachable. Showing live GeoServices REST fallback.";
    ui.fallbackToast.hidden = false;
  }
  return "fallback";
}

function applyDualDoorVerification(ogcData: DoorLoadResult, geoData: DoorLoadResult): "ready" {
  const matchTotal =
    ogcData.totalCount === null || geoData.totalCount === null || ogcData.totalCount === geoData.totalCount;
  const matches = ogcData.features.length === geoData.features.length && matchTotal;
  const totalLabel = (ogcData.totalCount ?? ogcData.features.length).toLocaleString();
  const text = ogcData.capped
    ? `Showing first ${ogcData.features.length.toLocaleString()} of ${totalLabel} segments.`
    : matches
      ? `Verified match: ${ogcData.features.length.toLocaleString()} segments on both protocols.`
      : `Count mismatch: OGC ${ogcData.features.length.toLocaleString()} vs GeoServices ${geoData.features.length.toLocaleString()}.`;
  setVerificationState({
    tone: ogcData.capped || !matches ? "warn" : "ok",
    text,
    pillLabel: matches && !ogcData.capped ? "Verified" : "Check",
  });
  return "ready";
}

function applyVerificationOutcome(
  ogcData: DoorLoadResult | null,
  geoData: DoorLoadResult | null,
  ui: LoadUiElements,
): "ready" | "fallback" {
  if (!ogcData && geoData) return applyFallbackVerification(geoData, ui);
  if (ogcData && geoData) return applyDualDoorVerification(ogcData, geoData);
  const chosen = ogcData ?? geoData!;
  setVerificationState({
    tone: "warn",
    text: `OGC live (${chosen.features.length.toLocaleString()} segments). GeoServices REST unreachable.`,
    pillLabel: "Partial",
  });
  return "ready";
}

function showAllFailed(
  ui: LoadUiElements,
  ogcResult: PromiseSettledResult<DoorLoadResult>,
  geoResult: PromiseSettledResult<DoorLoadResult>,
): void {
  const ogcErr = ogcResult.status === "rejected" ? errorMessage(ogcResult.reason) : "Unknown error";
  const geoErr = geoResult.status === "rejected" ? errorMessage(geoResult.reason) : "Unknown error";
  document.body.dataset.state = "error";
  if (ui.loadingOverlay) ui.loadingOverlay.hidden = true;
  if (ui.errorOverlay) ui.errorOverlay.hidden = false;
  if (ui.errorDetail) ui.errorDetail.textContent = `OGC API Features: ${ogcErr}. GeoServices REST: ${geoErr}.`;
  setVerificationState({ tone: "error", text: "Both live endpoints failed to respond.", pillLabel: "Offline" });
}

function applyChosenFeatures(exploration: HonuaExplorationElement | null, chosen: DoorLoadResult): void {
  const enriched = enrichFeatures(chosen.features);
  if (chosen.capped) {
    renderCappedDataNote({
      totalCount: chosen.totalCount,
      loaded: enriched.features.length,
      unnamedCount: enriched.unnamedCount,
      nullGeomCount: enriched.nullGeomCount,
    });
  } else {
    renderFullDataNote({ unnamedCount: enriched.unnamedCount, nullGeomCount: enriched.nullGeomCount });
  }
  if (!hasRegisteredSource) {
    hasRegisteredSource = true;
    registerHonuaSource(SERVICE_NAME, { id: LAYER_ID, features: enriched.features, colorField: "jurisdiction" });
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
}

function finishCorridorLoad(
  request: CorridorLoadRequest,
  ui: LoadUiElements,
  settled: PromiseSettledResult<DoorLoadResult>[],
): "ready" | "fallback" | "error" {
  const [ogcResult, geoResult] = settled;
  const { ogcData, geoData } = reportDoorOutcome(ogcResult, geoResult);
  const chosen = ogcData ?? geoData;
  if (!chosen) {
    showAllFailed(ui, ogcResult, geoResult);
    return "error";
  }
  const state = applyVerificationOutcome(ogcData, geoData, ui);
  applyChosenFeatures(request.exploration, chosen);
  return state;
}

function releaseLoadControls(runId: number, ui: LoadUiElements): void {
  if (runId !== activeRunId) return;
  activeController = null;
  if (ui.refreshBtn) ui.refreshBtn.disabled = false;
  if (ui.queryBtn) ui.queryBtn.disabled = false;
}

async function executeCorridorLoad(request: CorridorLoadRequest, onReady?: () => void): Promise<void> {
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  const runId = ++activeRunId;
  activeBBox = request.bbox;
  activeCorridorLabel = request.label;

  const ui = getLoadElements();
  beginLoadUi(ui, request.label);
  const honua = createHonua({ baseUrl: SERVER });
  let statsPromise: Promise<void> = Promise.resolve();
  const onStatsPromise = (promise: Promise<void>) => {
    statsPromise = promise;
  };
  try {
    const settled = await Promise.allSettled(
      DOORS.map((door) => readDoorWithProgress({ honua, door, request, controller, runId, onStatsPromise })),
    );
    await statsPromise;
    if (runId !== activeRunId || controller.signal.aborted) return;

    const state = finishCorridorLoad(request, ui, settled);
    if (state === "error") return;
    onReady?.();
    document.body.dataset.state = state;
    if (ui.loadingOverlay) ui.loadingOverlay.hidden = true;
    if (request.exploration) renderScopeAndFeatured(request.exploration);
  } finally {
    await statsPromise.catch(() => {});
    releaseLoadControls(runId, ui);
    await honua.dispose();
  }
}

export async function loadCorridorAndFrame(request: CorridorLoadRequest): Promise<void> {
  await executeCorridorLoad(request, () => {
    request.exploration?.context.setCamera({ bounds: frameBBoxClearOfDock(request.bbox), duration: 450 });
  });
}

export async function reloadCorridor(request: CorridorLoadRequest): Promise<void> {
  await executeCorridorLoad(request);
}
