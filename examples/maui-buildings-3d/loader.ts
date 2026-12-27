import { createHonua } from "@honua/sdk";
import { type HonuaExplorationElement, registerHonuaSource } from "@honua/ui";
import type { BBox } from "geojson";
import {
  DISTRICTS,
  DOORS,
  type DistrictPreset,
  type DoorLoadResult,
  type DoorSpec,
  LAYER_ID,
  SERVER,
  SERVICE_NAME,
  visualizationFor,
} from "./config.js";
import { enrichBuildings, errorMessage, formatDoorMetrics, readDistrictPages } from "./data.js";
import {
  renderCappedDataNote,
  renderFullDataNote,
  setDoorState,
  setLoadingDetail,
  setVerificationState,
} from "./dom.js";
import { clearActiveBarCategory, getPanelViewState, renderHud, setActiveDistrictState } from "./panel.js";
import { isCountyStatsLoaded, loadCountyStats } from "./stats.js";

export interface DistrictLoadRequest {
  readonly exploration: HonuaExplorationElement | null;
  readonly bbox: BBox;
  readonly label: string;
  readonly preset: DistrictPreset | null;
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
let activeBBox: BBox = DISTRICTS[0].bbox;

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

function beginLoadUi(ui: LoadUiElements, label: string): void {
  const host = new URL(SERVER).host;
  const districtLabelEl = document.querySelector<HTMLElement>("[data-district-label]");
  if (districtLabelEl) districtLabelEl.textContent = label;
  document.body.dataset.state = "loading";
  if (ui.loadingOverlay) ui.loadingOverlay.hidden = false;
  if (ui.errorOverlay) ui.errorOverlay.hidden = true;
  if (ui.fallbackToast) ui.fallbackToast.hidden = true;
  if (ui.refreshBtn) ui.refreshBtn.disabled = true;
  if (ui.queryBtn) ui.queryBtn.disabled = true;
  setLoadingDetail(`Loading ${label} skyline…`, `Querying OGC API Features and GeoServices REST on ${host}`);
  setVerificationState({ tone: "pending", text: `Reading ${label} via both protocols…`, pillLabel: "Syncing" });
  setDoorState({ id: "ogc", badge: "Reading", tone: "pending", metrics: "Connecting…" });
  setDoorState({ id: "geoservices", badge: "Reading", tone: "pending", metrics: "Connecting…" });
}

interface DoorReadContext {
  readonly honua: ReturnType<typeof createHonua>;
  readonly door: DoorSpec;
  readonly request: DistrictLoadRequest;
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
    metrics: `${loaded.toLocaleString()} footprints read…`,
  });
  if (ctx.door.id === "ogc") {
    setLoadingDetail(
      `Loading ${ctx.request.label} skyline…`,
      `Read ${loaded.toLocaleString()} footprints from OGC API Features (page ${page})`,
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
  const result = await readDistrictPages({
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

function unwrapDoor(id: "ogc" | "geoservices", result: PromiseSettledResult<DoorLoadResult>): DoorLoadResult | null {
  if (result.status === "fulfilled") return result.value;
  setDoorState({ id, badge: "Error", tone: "error", metrics: errorMessage(result.reason) });
  return null;
}

interface SkylineVerdict {
  readonly mode: "ready" | "fallback";
  readonly tone: "ok" | "warn";
  readonly pillLabel: string;
  readonly text: string;
}

function compareDualSkyline(primary: DoorLoadResult, geo: DoorLoadResult): SkylineVerdict {
  if (primary.capped) {
    const total = (primary.totalCount ?? primary.features.length).toLocaleString();
    const text = `Showing first ${primary.features.length.toLocaleString()} of ${total} footprints.`;
    return { mode: "ready", tone: "warn", pillLabel: "Check", text };
  }
  const countsMatch = primary.features.length === geo.features.length;
  const totalsMatch = primary.totalCount === null || geo.totalCount === null || primary.totalCount === geo.totalCount;
  if (countsMatch && totalsMatch) {
    const text = `Verified match: ${primary.features.length.toLocaleString()} footprints on both protocols.`;
    return { mode: "ready", tone: "ok", pillLabel: "Verified", text };
  }
  const text = `Count mismatch: OGC ${primary.features.length.toLocaleString()} vs GeoServices ${geo.features.length.toLocaleString()}.`;
  return { mode: "ready", tone: "warn", pillLabel: "Check", text };
}

function describeSkylineVerification(ogc: DoorLoadResult | null, geo: DoorLoadResult | null): SkylineVerdict {
  if (!ogc && geo) {
    const text = `OGC unreachable — showing GeoServices REST (${geo.features.length.toLocaleString()} footprints).`;
    return { mode: "fallback", tone: "warn", pillLabel: "Fallback", text };
  }
  if (!geo) {
    const count = (ogc as DoorLoadResult).features.length.toLocaleString();
    return {
      mode: "ready",
      tone: "warn",
      pillLabel: "Partial",
      text: `OGC live (${count} footprints). GeoServices REST unreachable.`,
    };
  }
  return compareDualSkyline(ogc as DoorLoadResult, geo);
}

function applySkylineOutcome(
  ogc: DoorLoadResult | null,
  geo: DoorLoadResult | null,
  ui: LoadUiElements,
): "ready" | "fallback" {
  const verdict = describeSkylineVerification(ogc, geo);
  if (verdict.mode === "fallback" && geo) {
    const [countPart, timingPart] = formatDoorMetrics(geo);
    setDoorState({ id: "geoservices", badge: "Fallback", tone: "warn", metrics: countPart, sub: timingPart });
    if (ui.fallbackToast && ui.fallbackText) {
      ui.fallbackText.textContent = "OGC API Features was unreachable. Showing live GeoServices REST fallback.";
      ui.fallbackToast.hidden = false;
    }
  }
  setVerificationState({ tone: verdict.tone, text: verdict.text, pillLabel: verdict.pillLabel });
  return verdict.mode;
}

function renderBothDoorsError(ui: LoadUiElements, settled: readonly PromiseSettledResult<DoorLoadResult>[]): void {
  const [ogcErr, geoErr] = settled.map((item) =>
    item.status === "rejected" ? errorMessage(item.reason) : "Unknown error",
  );
  document.body.dataset.state = "error";
  if (ui.loadingOverlay) ui.loadingOverlay.hidden = true;
  if (ui.errorOverlay) ui.errorOverlay.hidden = false;
  if (ui.errorDetail) ui.errorDetail.textContent = `OGC API Features: ${ogcErr}. GeoServices REST: ${geoErr}.`;
  setVerificationState({ tone: "error", text: "Both live endpoints failed to respond.", pillLabel: "Offline" });
}

function applyChosenFeatures(exploration: HonuaExplorationElement | null, chosen: DoorLoadResult): void {
  const enriched = enrichBuildings(chosen.features);
  const noteMeta = {
    namedCount: enriched.namedCount,
    measuredCount: enriched.measuredCount,
    nullGeomCount: enriched.nullGeomCount,
  };
  if (chosen.capped)
    renderCappedDataNote({ ...noteMeta, totalCount: chosen.totalCount, loaded: enriched.features.length });
  else renderFullDataNote(noteMeta);
  clearActiveBarCategory();
  const { viewMode, colorMode } = getPanelViewState();
  const colorField = colorMode === "height" ? "height_tier" : "typology";
  if (!hasRegisteredSource) {
    hasRegisteredSource = true;
    registerHonuaSource(SERVICE_NAME, { id: LAYER_ID, features: enriched.features, colorField });
  } else if (exploration) {
    exploration.context.clearFilters();
    exploration.context.selectFeature(null, { openDrawer: false });
    exploration.context.setFeatures(enriched.features, { sourceId: LAYER_ID, colorField });
  }
  exploration?.context.setVisualization(visualizationFor(viewMode, colorMode, exploration.getAttribute("theme")));
}

function finishDistrictLoad(
  request: DistrictLoadRequest,
  ui: LoadUiElements,
  settled: PromiseSettledResult<DoorLoadResult>[],
): "ready" | "fallback" | "error" {
  const ogc = unwrapDoor("ogc", settled[0]);
  const geo = unwrapDoor("geoservices", settled[1]);
  const primary = ogc ?? geo;
  if (!primary) {
    renderBothDoorsError(ui, settled);
    return "error";
  }
  const mode = applySkylineOutcome(ogc, geo, ui);
  applyChosenFeatures(request.exploration, primary);
  return mode;
}

function releaseLoadControls(runId: number, ui: LoadUiElements): void {
  if (runId !== activeRunId) return;
  activeController = null;
  if (ui.refreshBtn) ui.refreshBtn.disabled = false;
  if (ui.queryBtn) ui.queryBtn.disabled = false;
}

async function executeDistrictLoad(request: DistrictLoadRequest, onReady?: () => void): Promise<void> {
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  const runId = ++activeRunId;
  activeBBox = request.bbox;
  setActiveDistrictState(request.label, request.preset ?? undefined);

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

    const state = finishDistrictLoad(request, ui, settled);
    if (state === "error") return;
    onReady?.();
    document.body.dataset.state = state;
    if (ui.loadingOverlay) ui.loadingOverlay.hidden = true;
    if (request.exploration) renderHud(request.exploration);
  } finally {
    await statsPromise.catch(() => {});
    releaseLoadControls(runId, ui);
    await honua.dispose();
  }
}

export async function loadDistrictAndFrame(request: DistrictLoadRequest): Promise<void> {
  await executeDistrictLoad(request, () => {
    const { viewMode } = getPanelViewState();
    const preset = request.preset;
    if (!request.exploration || !preset) return;
    request.exploration.context.setCamera({
      center: preset.center,
      zoom: preset.zoom,
      pitch: viewMode === "3d" ? preset.pitch : 0,
      bearing: viewMode === "3d" ? preset.bearing : 0,
      duration: 520,
    });
  });
}

export async function reloadDistrict(request: DistrictLoadRequest): Promise<void> {
  await executeDistrictLoad(request);
}
