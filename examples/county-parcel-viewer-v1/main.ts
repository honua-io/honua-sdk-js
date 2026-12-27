import "maplibre-gl/dist/maplibre-gl.css";
import { type HonuaSource, createHonua } from "@honua/sdk";
import { createSourceAggregationProvider } from "@honua/sdk/analytics";
import { type HonuaExplorationElement, defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import type { BBox } from "geojson";
import {
  AREAS,
  type DoorId,
  type DoorLoadResult,
  type DoorSpec,
  type EnrichedParcelData,
  LAYER,
  buildDoors,
  enrichFeatures,
  errorMessage,
  formatDoorMetrics,
  normalizeServerUrl,
  readAreaPages,
  tierColorsFor,
} from "./data.js";
import {
  getLoadElements,
  renderCappedParcelDataNote,
  renderParcelDataNote,
  renderZoneEmptyMessage,
  renderZoneSummary,
  setActiveAreaButton,
  setDoorState,
  setLoadingDetail,
  setVerificationState,
  syncServerLinks,
  updateSelectedParcelCard,
  wirePanelToggleState,
  wireThemeToggle,
} from "./ui.js";

interface AreaLoadRequest {
  readonly exploration: HonuaExplorationElement | null;
  readonly bbox: BBox;
  readonly label: string;
}

interface AreaLoadContext extends AreaLoadRequest {
  readonly onApplied?: () => void;
}

const SERVER = normalizeServerUrl(new URLSearchParams(location.search).get("server"));
const DOORS = buildDoors(SERVER);
let activeRunId = 0;
let hasRegisteredSource = false;
let activeAreaLabel = AREAS[0].label;
let activeBBox: BBox = AREAS[0].bbox;
let countyStatsLoaded = false;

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
    if (listEl) renderZoneEmptyMessage(listEl, "Server zone breakdown unavailable.");
  } catch {
    if (listEl && !countyStatsLoaded) renderZoneEmptyMessage(listEl, "Could not load county-wide zone statistics.");
  }
}

function beginAreaLoading(label: string, host: string): void {
  const els = getLoadElements();
  if (els.areaLabelEl) els.areaLabelEl.textContent = label;
  document.body.dataset.state = "loading";
  if (els.loadingOverlay) els.loadingOverlay.hidden = false;
  if (els.errorOverlay) els.errorOverlay.hidden = true;
  if (els.fallbackToast) els.fallbackToast.hidden = true;
  if (els.refreshBtn) els.refreshBtn.disabled = true;
  if (els.queryBtn) els.queryBtn.disabled = true;

  setLoadingDetail(`Loading ${label} parcels…`, `Querying bbox over OGC API Features and GeoServices on ${host}`);
  setVerificationState("pending", `Reading ${label} via both protocols…`);
  setDoorState({ id: "ogc", badge: "Reading", tone: "pending", metrics: "Connecting…" });
  setDoorState({ id: "geoservices", badge: "Reading", tone: "pending", metrics: "Connecting…" });
}

function updateDoorProgress(opts: {
  readonly door: DoorSpec;
  readonly label: string;
  readonly runId: number;
  readonly loaded: number;
  readonly page: number;
}): void {
  if (opts.runId !== activeRunId) return;
  setDoorState({
    id: opts.door.id,
    badge: `Page ${opts.page}`,
    tone: "pending",
    metrics: `${opts.loaded.toLocaleString()} parcels read…`,
  });
  if (opts.door.id === "ogc") {
    setLoadingDetail(
      `Loading ${opts.label} parcels…`,
      `Read ${opts.loaded.toLocaleString()} parcels from OGC API Features (page ${opts.page})`,
    );
  }
}

async function loadAreaDoor(
  honua: ReturnType<typeof createHonua>,
  door: DoorSpec,
  ctx: { readonly bbox: BBox; readonly label: string; readonly signal: AbortSignal; readonly runId: number },
): Promise<DoorLoadResult> {
  const source = await honua.open<Record<string, unknown>>(door.url, { signal: ctx.signal });
  if (door.id === "geoservices") {
    void loadCountyStats(source, ctx.signal);
  }
  const result = await readAreaPages(source, {
    door,
    bbox: ctx.bbox,
    signal: ctx.signal,
    onProgress: (loaded, page) => updateDoorProgress({ door, label: ctx.label, runId: ctx.runId, loaded, page }),
  });
  if (ctx.runId === activeRunId) {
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

function showFallbackVerification(chosen: DoorLoadResult): void {
  const { fallbackToast, fallbackText } = getLoadElements();
  const [countPart, timingPart] = formatDoorMetrics(chosen);
  setDoorState({ id: "geoservices", badge: "Fallback", tone: "warn", metrics: countPart, sub: timingPart });
  setVerificationState(
    "warn",
    `OGC unreachable — showing GeoServices REST (${chosen.features.length.toLocaleString()} parcels).`,
  );
  if (fallbackToast && fallbackText) {
    fallbackText.textContent = "OGC API Features was unreachable. Showing live GeoServices REST fallback.";
    fallbackToast.hidden = false;
  }
}

function showBothDoorsVerification(ogcData: DoorLoadResult, geoData: DoorLoadResult): void {
  const matchLoaded = ogcData.features.length === geoData.features.length;
  const matchTotal =
    ogcData.totalCount === null || geoData.totalCount === null || ogcData.totalCount === geoData.totalCount;
  const matches = matchLoaded && matchTotal;
  const total = (ogcData.totalCount ?? ogcData.features.length).toLocaleString();
  const message = ogcData.capped
    ? `Showing first ${ogcData.features.length.toLocaleString()} of ${total} parcels.`
    : matches
      ? `Verified match: ${ogcData.features.length.toLocaleString()} parcels on both protocols.`
      : `Count mismatch: OGC ${ogcData.features.length.toLocaleString()} vs GeoServices ${geoData.features.length.toLocaleString()}.`;
  setVerificationState(ogcData.capped ? "warn" : matches ? "ok" : "warn", message);
}

function showAreaVerification(ogcData: DoorLoadResult | null, geoData: DoorLoadResult | null): boolean {
  const chosen = ogcData ?? geoData;
  if (!chosen) return false;
  if (!ogcData && geoData) {
    showFallbackVerification(chosen);
    return true;
  }
  if (ogcData && geoData) {
    showBothDoorsVerification(ogcData, geoData);
    return false;
  }
  setVerificationState(
    "warn",
    `OGC live (${chosen.features.length.toLocaleString()} parcels). GeoServices REST unreachable.`,
  );
  return false;
}

function applyAreaDataNote(chosen: DoorLoadResult, enriched: EnrichedParcelData): void {
  const opts = {
    totalCount: chosen.totalCount,
    loaded: enriched.features.length,
    zeroTax: enriched.zeroTaxCount,
    nullGeom: enriched.nullGeomCount,
  };
  if (chosen.capped) renderCappedParcelDataNote(opts);
  else renderParcelDataNote(opts);
}

function syncAreaFeatures(exploration: HonuaExplorationElement | null, enriched: EnrichedParcelData): void {
  if (!hasRegisteredSource) {
    hasRegisteredSource = true;
    registerHonuaSource("maui-parcels", { id: LAYER, features: enriched.features, colorField: "size_tier" });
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
}

function applySettledArea(settled: readonly PromiseSettledResult<DoorLoadResult>[], ctx: AreaLoadContext): void {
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
  const isFallback = showAreaVerification(ogcData, geoData);
  const enriched = enrichFeatures(chosen.features);
  applyAreaDataNote(chosen, enriched);
  syncAreaFeatures(ctx.exploration, enriched);
  ctx.onApplied?.();
  document.body.dataset.state = isFallback ? "fallback" : "ready";
  if (els.loadingOverlay) els.loadingOverlay.hidden = true;
}

async function executeAreaLoad(ctx: AreaLoadContext): Promise<void> {
  const runId = ++activeRunId;
  activeBBox = ctx.bbox;
  activeAreaLabel = ctx.label;
  const controller = new AbortController();
  const honua = createHonua({ baseUrl: SERVER });
  beginAreaLoading(ctx.label, new URL(SERVER).host);
  try {
    const settled = await Promise.allSettled(
      DOORS.map((door) =>
        loadAreaDoor(honua, door, { bbox: ctx.bbox, label: ctx.label, signal: controller.signal, runId }),
      ),
    );
    if (runId !== activeRunId) return;
    applySettledArea(settled, ctx);
  } finally {
    if (runId === activeRunId) {
      const els = getLoadElements();
      if (els.refreshBtn) els.refreshBtn.disabled = false;
      if (els.queryBtn) els.queryBtn.disabled = false;
    }
    void honua.dispose();
  }
}

function loadAreaAndFocus(req: AreaLoadRequest): Promise<void> {
  return executeAreaLoad({
    ...req,
    onApplied: () => req.exploration?.context.setCamera({ bounds: req.bbox, duration: 450 }),
  });
}

function loadAreaInPlace(req: AreaLoadRequest): Promise<void> {
  return executeAreaLoad(req);
}

function bindAreaControls(exploration: HonuaExplorationElement | null): void {
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-area-btn]")) {
    btn.addEventListener("click", () => {
      const preset = AREAS.find((a) => a.id === btn.dataset.areaBtn);
      if (!preset) return;
      activeAreaLabel = preset.label;
      setActiveAreaButton(preset.id, preset.label);
      void loadAreaAndFocus({ exploration, bbox: preset.bbox, label: preset.label });
    });
  }
  document.querySelector<HTMLButtonElement>("[data-query-extent-btn]")?.addEventListener("click", () => {
    const ext = exploration?.context.getSnapshot().extent;
    if (!ext) return;
    activeAreaLabel = "Visible map area";
    setActiveAreaButton(null, activeAreaLabel);
    void loadAreaInPlace({ exploration, bbox: ext, label: "Visible map area" });
  });
  const retry = () => {
    void loadAreaInPlace({ exploration, bbox: activeBBox, label: activeAreaLabel });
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

  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration");
  wirePanelToggleState(exploration);
  wireThemeToggle(exploration);
  if (exploration) {
    exploration.context.subscribe(() => updateSelectedParcelCard(exploration));
  }
  bindAreaControls(exploration);
  void loadAreaInPlace({ exploration, bbox: AREAS[0].bbox, label: AREAS[0].label });
}

init();
