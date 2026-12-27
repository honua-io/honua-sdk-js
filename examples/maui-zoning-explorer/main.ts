import "maplibre-gl/dist/maplibre-gl.css";
import { type HonuaSource, createHonua } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import type { BBox } from "geojson";
import {
  type DoorId,
  type DoorLoadResult,
  type DoorSpec,
  type EnrichedZoningData,
  LAYER_ID,
  REGIONS,
  SERVICE_NAME,
  buildDoors,
  enrichFeatures,
  errorMessage,
  formatDoorMetrics,
  frameBBoxClearOfSheet,
  isAbortError,
  normalizeServerUrl,
  readRegionPages,
  zoningVizFor,
} from "./data.js";
import { renderScopeAndFeatured } from "./featured.js";
import {
  applyRegionDataNote,
  getLoadElements,
  renderAreaEmptyMessage,
  renderAreaSummary,
  setActiveRegionButton,
  setDoorState,
  setLoadingDetail,
  setVerificationState,
  showRegionVerification,
  syncServerLinks,
  wirePanelToggleState,
  wireProvenancePopover,
  wireThemeToggle,
} from "./ui.js";

interface RegionLoadRequest {
  readonly exploration: HonuaExplorationElement | null;
  readonly bbox: BBox;
  readonly label: string;
}

interface RegionLoadContext extends RegionLoadRequest {
  readonly onApplied?: () => void;
}

const SERVER = normalizeServerUrl(new URLSearchParams(location.search).get("server"));
const DOORS = buildDoors(SERVER);
let activeRunId = 0;
let activeController: AbortController | null = null;
let hasRegisteredSource = false;
let activeRegionLabel = REGIONS[0].label;
let activeBBox: BBox = REGIONS[0].bbox;
let countyStatsLoaded = false;

async function loadCountyStats(
  geoSource: HonuaSource<Record<string, unknown>>,
  ctx: { readonly signal: AbortSignal; readonly runId: number },
): Promise<void> {
  if (countyStatsLoaded) return;
  const listEl = document.querySelector<HTMLUListElement>("[data-area-bars]");
  try {
    const provider = createSourceAggregationProvider(geoSource, { enableServerStatistics: true });
    const result = await provider.aggregate({ kind: "groupBy", field: "cp_area", stat: "count", signal: ctx.signal });
    if (ctx.runId !== activeRunId || ctx.signal.aborted) return;
    if (result?.groups?.length) {
      countyStatsLoaded = true;
      const sum = result.groups.reduce((acc, g) => acc + g.count, 0);
      renderAreaSummary(result.totalCount ?? result.count ?? sum, result.groups);
      return;
    }
    const count = await geoSource.count(undefined, { signal: ctx.signal });
    if (ctx.runId !== activeRunId || ctx.signal.aborted) return;
    const totalEl = document.querySelector<HTMLElement>("[data-county-total]");
    if (totalEl) totalEl.textContent = `${count.toLocaleString()} total`;
    if (listEl) renderAreaEmptyMessage(listEl, "Server community-plan stats unavailable.");
  } catch (err) {
    if (isAbortError(err) || ctx.runId !== activeRunId) return;
    if (listEl && !countyStatsLoaded) renderAreaEmptyMessage(listEl, "Could not load county-wide plan statistics.");
  }
}

function beginRegionLoading(label: string, host: string): void {
  const els = getLoadElements();
  if (els.areaLabelEl) els.areaLabelEl.textContent = label;
  document.body.dataset.state = "loading";
  if (els.loadingOverlay) els.loadingOverlay.hidden = false;
  if (els.errorOverlay) els.errorOverlay.hidden = true;
  if (els.fallbackToast) els.fallbackToast.hidden = true;
  if (els.refreshBtn) els.refreshBtn.disabled = true;
  if (els.queryBtn) els.queryBtn.disabled = true;

  setLoadingDetail(`Loading ${label} zoning…`, `Querying OGC API Features and GeoServices REST on ${host}`);
  setVerificationState({ tone: "pending", text: `Reading ${label} via both protocols…`, pillLabel: "Syncing" });
  setDoorState({ id: "ogc", badge: "Reading", tone: "pending", metrics: "Connecting…" });
  setDoorState({ id: "geoservices", badge: "Reading", tone: "pending", metrics: "Connecting…" });
}

interface DoorRunState {
  readonly bbox: BBox;
  readonly label: string;
  readonly signal: AbortSignal;
  readonly runId: number;
  readonly onGeoSource: (source: HonuaSource<Record<string, unknown>>) => void;
}

function updateRegionProgress(opts: {
  readonly door: DoorSpec;
  readonly state: DoorRunState;
  readonly loaded: number;
  readonly page: number;
}): void {
  if (opts.state.runId !== activeRunId || opts.state.signal.aborted) return;
  setDoorState({
    id: opts.door.id,
    badge: `Page ${opts.page}`,
    tone: "pending",
    metrics: `${opts.loaded.toLocaleString()} polygons read…`,
  });
  if (opts.door.id === "ogc") {
    setLoadingDetail(
      `Loading ${opts.state.label} zoning…`,
      `Read ${opts.loaded.toLocaleString()} polygons from OGC API Features (page ${opts.page})`,
    );
  }
}

async function loadRegionDoor(
  honua: ReturnType<typeof createHonua>,
  door: DoorSpec,
  state: DoorRunState,
): Promise<DoorLoadResult> {
  const source = await honua.open<Record<string, unknown>>(door.url, { signal: state.signal });
  if (door.id === "geoservices" && !countyStatsLoaded) {
    state.onGeoSource(source);
  }
  const result = await readRegionPages(source, {
    door,
    bbox: state.bbox,
    signal: state.signal,
    onProgress: (loaded, page) => updateRegionProgress({ door, state, loaded, page }),
  });
  if (state.runId === activeRunId && !state.signal.aborted) {
    const [countPart, timingPart] = formatDoorMetrics(result);
    setDoorState({
      id: door.id,
      badge: result.capped ? "Capped" : "Live",
      tone: result.capped ? "warn" : "ok",
      metrics: countPart,
      sub: timingPart,
    });
  }
  return result;
}

function reportDoorFailure(id: DoorId, result: PromiseSettledResult<DoorLoadResult>): string {
  const reason = result.status === "rejected" ? errorMessage(result.reason) : "Unknown error";
  setDoorState({ id, badge: "Error", tone: "error", metrics: reason });
  return reason;
}

function syncRegionFeatures(exploration: HonuaExplorationElement | null, enriched: EnrichedZoningData): void {
  if (!hasRegisteredSource) {
    hasRegisteredSource = true;
    registerHonuaSource(SERVICE_NAME, { id: LAYER_ID, features: enriched.features, colorField: "land_use" });
  } else if (exploration) {
    exploration.context.clearFilters();
    exploration.context.selectFeature(null, { openDrawer: false });
    exploration.context.setFeatures(enriched.features, { sourceId: LAYER_ID, colorField: "land_use" });
  }
  exploration?.context.setVisualization(zoningVizFor(exploration.getAttribute("theme")));
}

function applySettledRegion(settled: readonly PromiseSettledResult<DoorLoadResult>[], ctx: RegionLoadContext): void {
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
    setVerificationState({ tone: "error", text: "Both live endpoints failed to respond.", pillLabel: "Offline" });
    return;
  }
  const isFallback = showRegionVerification(ogcData, geoData);
  const enriched = enrichFeatures(chosen.features);
  applyRegionDataNote(chosen, enriched);
  syncRegionFeatures(ctx.exploration, enriched);
  ctx.onApplied?.();
  document.body.dataset.state = isFallback ? "fallback" : "ready";
  if (els.loadingOverlay) els.loadingOverlay.hidden = true;
  if (ctx.exploration) renderScopeAndFeatured(ctx.exploration);
}

function finishRegionLoad(runId: number): void {
  if (runId !== activeRunId) return;
  activeController = null;
  const els = getLoadElements();
  if (els.refreshBtn) els.refreshBtn.disabled = false;
  if (els.queryBtn) els.queryBtn.disabled = false;
}

async function executeRegionLoad(ctx: RegionLoadContext): Promise<void> {
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  const runId = ++activeRunId;
  activeBBox = ctx.bbox;
  activeRegionLabel = ctx.label;
  beginRegionLoading(ctx.label, new URL(SERVER).host);

  const honua = createHonua({ baseUrl: SERVER });
  let statsPromise: Promise<void> = Promise.resolve();
  const onGeoSource = (source: HonuaSource<Record<string, unknown>>) => {
    statsPromise = loadCountyStats(source, { signal: controller.signal, runId });
  };
  try {
    const state: DoorRunState = { bbox: ctx.bbox, label: ctx.label, signal: controller.signal, runId, onGeoSource };
    const settled = await Promise.allSettled(DOORS.map((door) => loadRegionDoor(honua, door, state)));
    await statsPromise;
    if (runId !== activeRunId || controller.signal.aborted) return;
    applySettledRegion(settled, ctx);
  } finally {
    await statsPromise.catch(() => {});
    finishRegionLoad(runId);
    await honua.dispose();
  }
}

function loadRegionAndFocus(req: RegionLoadRequest): Promise<void> {
  return executeRegionLoad({
    ...req,
    onApplied: () => req.exploration?.context.setCamera({ bounds: frameBBoxClearOfSheet(req.bbox), duration: 450 }),
  });
}

function loadRegionInPlace(req: RegionLoadRequest): Promise<void> {
  return executeRegionLoad(req);
}

function bindRegionControls(exploration: HonuaExplorationElement | null): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-area-btn]")) {
    btn.addEventListener("click", () => {
      const preset = REGIONS.find((r) => r.id === btn.dataset.areaBtn);
      if (!preset) return;
      activeRegionLabel = preset.label;
      setActiveRegionButton(preset.id, preset.label);
      void loadRegionAndFocus({ exploration, bbox: preset.bbox, label: preset.label });
    });
  }
  document.querySelector<HTMLButtonElement>("[data-query-extent-btn]")?.addEventListener("click", () => {
    const ext = exploration?.context.getSnapshot().extent;
    if (!ext) return;
    activeRegionLabel = "Visible map area";
    setActiveRegionButton(null, activeRegionLabel);
    void loadRegionInPlace({ exploration, bbox: ext, label: "Visible map area" });
  });
  const retry = () => {
    void loadRegionInPlace({ exploration, bbox: activeBBox, label: activeRegionLabel });
  };
  document.querySelector<HTMLButtonElement>("[data-refresh-btn]")?.addEventListener("click", retry);
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-retry-btn]")) {
    btn.addEventListener("click", retry);
  }
}

function init(): void {
  ensureHonuaTheme();
  defineHonuaElements();
  syncServerLinks(SERVER, DOORS);
  wireProvenancePopover();

  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration");
  wirePanelToggleState(exploration);
  wireThemeToggle(exploration);
  if (exploration) {
    exploration.context.subscribe(() => renderScopeAndFeatured(exploration));
  }
  bindRegionControls(exploration);
  void loadRegionAndFocus({ exploration, bbox: REGIONS[0].bbox, label: REGIONS[0].label });
}

init();
