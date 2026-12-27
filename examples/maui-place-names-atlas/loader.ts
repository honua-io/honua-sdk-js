import { createHonua } from "@honua/sdk";
import { type HonuaExplorationElement, registerHonuaSource } from "@honua/ui";
import type { BBox } from "geojson";
import {
  CHAPTERS,
  DOORS,
  type DoorLoadResult,
  type DoorSpec,
  LAYER_ID,
  SERVER,
  SERVICE_NAME,
  gazetteerVizFor,
} from "./config.js";
import { enrichPlaces, errorMessage, formatDoorMetrics, padBBox, readChapterPages } from "./data.js";
import {
  renderCappedDataNote,
  renderFullDataNote,
  setDoorState,
  setLoadingDetail,
  setVerificationState,
} from "./dom.js";
import { renderGazetteer, resetGazetteerFilters, setActiveChapterTitle } from "./panel.js";
import { isCountyStatsLoaded, loadCountyStats } from "./stats.js";

export interface ChapterLoadRequest {
  readonly exploration: HonuaExplorationElement | null;
  readonly bbox: BBox;
  readonly title: string;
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
let hasInitialCamera = false;
let activeBBox: BBox = CHAPTERS[0].bbox;

export function getActiveBBox(): BBox {
  return activeBBox;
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

function beginLoadUi(ui: LoadUiElements, title: string): void {
  const host = new URL(SERVER).host;
  document.body.dataset.state = "loading";
  if (ui.loadingOverlay) ui.loadingOverlay.hidden = false;
  if (ui.errorOverlay) ui.errorOverlay.hidden = true;
  if (ui.fallbackToast) ui.fallbackToast.hidden = true;
  if (ui.refreshBtn) ui.refreshBtn.disabled = true;
  if (ui.queryBtn) ui.queryBtn.disabled = true;
  setLoadingDetail(`Loading ${title}…`, `Querying OGC API Features and GeoServices REST on ${host}`);
  setVerificationState({ tone: "pending", text: `Reading ${title} via both protocols…`, pillLabel: "Syncing" });
  setDoorState({ id: "ogc", badge: "Reading", tone: "pending", metrics: "Connecting…" });
  setDoorState({ id: "geoservices", badge: "Reading", tone: "pending", metrics: "Connecting…" });
}

interface DoorReadContext {
  readonly honua: ReturnType<typeof createHonua>;
  readonly door: DoorSpec;
  readonly request: ChapterLoadRequest;
  readonly controller: AbortController;
  readonly runId: number;
  readonly onStatsPromise: (promise: Promise<void>) => void;
}

function reportDoorProgress(ctx: DoorReadContext, loaded: number, page: number): void {
  if (ctx.runId !== activeRunId || ctx.controller.signal.aborted) return;
  setDoorState({
    id: ctx.door.id,
    badge: `Page ${page}`,
    tone: "pending",
    metrics: `${loaded.toLocaleString()} places read…`,
  });
  if (ctx.door.id === "ogc") {
    setLoadingDetail(
      `Loading ${ctx.request.title}…`,
      `Read ${loaded.toLocaleString()} places from OGC API Features (page ${page})`,
    );
  }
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
  const result = await readChapterPages({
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
    text: `OGC unreachable — showing GeoServices REST (${chosen.features.length.toLocaleString()} places).`,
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
    ? `Showing first ${ogcData.features.length.toLocaleString()} of ${totalLabel} places.`
    : matches
      ? `Verified match: ${ogcData.features.length.toLocaleString()} places on both protocols.`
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
    text: `OGC live (${chosen.features.length.toLocaleString()} places). GeoServices REST unreachable.`,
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
  const enriched = enrichPlaces(chosen.features);
  if (chosen.capped) {
    renderCappedDataNote({
      totalCount: chosen.totalCount,
      loaded: enriched.features.length,
      classCount: enriched.classCount,
      nullGeomCount: enriched.nullGeomCount,
    });
  } else {
    renderFullDataNote({ classCount: enriched.classCount, nullGeomCount: enriched.nullGeomCount });
  }
  resetGazetteerFilters();
  if (!hasRegisteredSource) {
    hasRegisteredSource = true;
    registerHonuaSource(SERVICE_NAME, { id: LAYER_ID, features: enriched.features, colorField: "landform_family" });
  } else if (exploration) {
    exploration.context.clearFilters();
    exploration.context.selectFeature(null, { openDrawer: false });
    exploration.context.setFeatures(enriched.features, { sourceId: LAYER_ID, colorField: "landform_family" });
  }
  exploration?.context.setVisualization(gazetteerVizFor(exploration.getAttribute("theme")));
}

function finishChapterLoad(
  request: ChapterLoadRequest,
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

async function executeChapterLoad(request: ChapterLoadRequest, onReady?: () => void): Promise<void> {
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  const runId = ++activeRunId;
  activeBBox = request.bbox;
  setActiveChapterTitle(request.title);

  const ui = getLoadElements();
  beginLoadUi(ui, request.title);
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

    const state = finishChapterLoad(request, ui, settled);
    if (state === "error") return;
    onReady?.();
    document.body.dataset.state = state;
    if (ui.loadingOverlay) ui.loadingOverlay.hidden = true;
    if (request.exploration) renderGazetteer(request.exploration);
  } finally {
    await statsPromise.catch(() => {});
    releaseLoadControls(runId, ui);
    await honua.dispose();
  }
}

export async function loadChapterAndFrame(request: ChapterLoadRequest): Promise<void> {
  await executeChapterLoad(request, () => {
    if (!request.exploration) return;
    const duration = hasInitialCamera ? 480 : 0;
    hasInitialCamera = true;
    request.exploration.context.setCamera({ bounds: padBBox(request.bbox), duration });
  });
}

export async function reloadChapter(request: ChapterLoadRequest): Promise<void> {
  await executeChapterLoad(request);
}
