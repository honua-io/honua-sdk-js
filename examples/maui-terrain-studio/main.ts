import "maplibre-gl/dist/maplibre-gl.css";
import {
  type HonuaExplorationElement,
  type HonuaMapElement,
  defineHonuaElements,
  ensureHonuaTheme,
  registerHonuaSource,
} from "@honua/ui";
import type { BBox } from "geojson";
import { type TerrainUiActions, bindServerLinks, syncCurtainDom, wireTerrainControls } from "./controls.js";
import {
  type MapLibreStage,
  drawCompositeCanvas,
  syncHoverMarker,
  syncRasterCanvasOnMap,
  syncTransectOverlays,
} from "./map-stage.js";
import { renderHypsometry, renderPixelProbe, renderProfileChart, renderProfileSummary } from "./profile-ui.js";
import { setVerificationState, showDualError, updateRasterProvenance } from "./provenance-ui.js";
import { type LoadedRasterLayer, errorMessage, fetchDualRaster, isAbortError } from "./raster-client.js";
import {
  LENSES,
  type LensId,
  type SunSettings,
  TRANSECTS,
  type ThemeMode,
  type TransectPreset,
  type TransectProfile,
  normalizeServerUrl,
} from "./terrain-config.js";
import { fetchIslandHypsometry, probeMultiRasterPoint, sampleElevationTransect } from "./transect-sampler.js";

const SERVER = normalizeServerUrl(new URLSearchParams(location.search).get("server"));

const state = {
  runId: 0,
  lens: "relief" as LensId,
  theme: "light" as ThemeMode,
  opacity: 0.88,
  splitMode: "off" as "on" | "off",
  splitPercent: 50,
  losMode: "off" as "on" | "off",
  sun: { azimuth: 315, altitude: 40, zFactor: 2 } as SunSettings,
  activePreset: TRANSECTS[0] as TransectPreset | null,
  activeBBox: TRANSECTS[0].bbox as BBox,
  activeProfile: null as TransectProfile | null,
  leftRaster: null as LoadedRasterLayer | null,
  rightRaster: null as LoadedRasterLayer | null,
  drawState: "idle" as "idle" | "start" | "end",
  drawStart: null as readonly [number, number] | null,
  rasterController: null as AbortController | null,
  profileController: null as AbortController | null,
  probeController: null as AbortController | null,
  mapBound: false,
  sunTimer: null as ReturnType<typeof setTimeout> | null,
};

const getExploration = () => document.querySelector<HonuaExplorationElement>("honua-exploration");
const getMapEl = () => document.querySelector<HonuaMapElement>("honua-map");
const getStageMap = () => (getMapEl()?.map as MapLibreStage | null) ?? null;
const getCompositeCanvas = () => document.querySelector<HTMLCanvasElement>("#honua-raster-composite");

function revokeLayer(layer: LoadedRasterLayer | null): void {
  if (layer) URL.revokeObjectURL(layer.objectUrl);
}

function syncFooterStatus(): void {
  const statusEl = document.querySelector<HTMLElement>(".honua-map-status");
  if (!statusEl) return;
  const splitTag = state.splitMode === "on" ? ` · Split ${Math.round(state.splitPercent)}%` : "";
  const samples = state.activeProfile?.samples.length ?? 16;
  statusEl.textContent = `${LENSES[state.lens].label}${splitTag} · ${samples} DEM samples · MapLibre GL`;
}

function redrawRasterComposite(): void {
  const canvas = getCompositeCanvas();
  if (!canvas || !state.leftRaster) return;
  drawCompositeCanvas(canvas, {
    leftImage: state.leftRaster.image,
    rightImage: state.rightRaster?.image ?? null,
    splitPercent: state.splitPercent,
    splitMode: state.splitMode,
  });
  syncRasterCanvasOnMap({ map: getStageMap(), canvas, bbox: state.leftRaster.bbox, opacity: state.opacity });
  syncFooterStatus();
}

function redrawProfile(): void {
  if (!state.activeProfile) return;
  renderProfileSummary(state.activeProfile, state.losMode);
  renderProfileChart({
    profile: state.activeProfile,
    losMode: state.losMode,
    theme: state.theme,
    onHoverSample: (sample) => syncHoverMarker(getStageMap(), sample, state.theme),
  });
  syncTransectOverlays({
    map: getStageMap(),
    profile: state.activeProfile,
    pendingStart: state.drawStart,
    losMode: state.losMode,
    theme: state.theme,
  });
  syncFooterStatus();
}

function syncCurtainUi(): void {
  syncCurtainDom({
    splitMode: state.splitMode,
    splitPercent: state.splitPercent,
    lensLabel: LENSES[state.lens].label,
  });
}

function prepareRasterLoad(showSpinner: "show" | "silent"): void {
  const loadingOverlay = document.querySelector<HTMLElement>("[data-loading-overlay]");
  const errorOverlay = document.querySelector<HTMLElement>("[data-error-overlay]");
  if (showSpinner === "show") {
    document.body.dataset.state = "loading";
    if (loadingOverlay) loadingOverlay.hidden = false;
  }
  if (errorOverlay) errorOverlay.hidden = true;
  setVerificationState("pending", `Rendering ${LENSES[state.lens].label} on ${new URL(SERVER).host}…`, "Syncing");
}

function commitLoadedRasters(leftNext: LoadedRasterLayer, rightNext: LoadedRasterLayer | null): void {
  revokeLayer(state.leftRaster);
  revokeLayer(state.rightRaster);
  state.leftRaster = leftNext;
  state.rightRaster = rightNext;
  updateRasterProvenance({ primary: leftNext, lensLabel: LENSES[state.lens].label, splitMode: state.splitMode });
  redrawRasterComposite();
  document.body.dataset.state = "ready";
  const loadingOverlay = document.querySelector<HTMLElement>("[data-loading-overlay]");
  if (loadingOverlay) loadingOverlay.hidden = true;
}

async function loadRasterForBBox(bbox: BBox, showSpinner: "show" | "silent"): Promise<void> {
  state.rasterController?.abort();
  const controller = new AbortController();
  state.rasterController = controller;
  const runId = ++state.runId;
  state.activeBBox = bbox;
  prepareRasterLoad(showSpinner);

  try {
    const leftPromise = fetchDualRaster({
      server: SERVER,
      lens: state.lens,
      bbox,
      sun: state.sun,
      signal: controller.signal,
    });
    const rightPromise =
      state.splitMode === "on"
        ? fetchDualRaster({ server: SERVER, lens: "satellite", bbox, sun: state.sun, signal: controller.signal }).catch(
            () => null,
          )
        : Promise.resolve(null);
    const [leftNext, rightNext] = await Promise.all([leftPromise, rightPromise]);
    if (runId !== state.runId || controller.signal.aborted) {
      revokeLayer(leftNext);
      revokeLayer(rightNext);
      return;
    }
    commitLoadedRasters(leftNext, rightNext);
  } catch (err) {
    if (!isAbortError(err) && runId === state.runId) showDualError(errorMessage(err));
  }
}

async function runTransectSample(options: {
  readonly title: string;
  readonly startLabel: string;
  readonly endLabel: string;
  readonly start: readonly [number, number];
  readonly end: readonly [number, number];
}): Promise<void> {
  state.profileController?.abort();
  const controller = new AbortController();
  state.profileController = controller;
  const subEl = document.querySelector<HTMLElement>("[data-profile-subtitle]");
  if (subEl) subEl.textContent = "Sampling 16 live Float32 DEM points…";
  try {
    const profile = await sampleElevationTransect({ server: SERVER, ...options, signal: controller.signal });
    if (controller.signal.aborted) return;
    state.activeProfile = profile;
    redrawProfile();
  } catch (err) {
    if (!isAbortError(err) && subEl) subEl.textContent = `DEM sampling unavailable (${errorMessage(err)})`;
  }
}

async function runPointProbe(coords: readonly [number, number]): Promise<void> {
  state.probeController?.abort();
  const controller = new AbortController();
  state.probeController = controller;
  try {
    const reading = await probeMultiRasterPoint({ server: SERVER, coords, signal: controller.signal });
    if (!controller.signal.aborted) renderPixelProbe(reading);
  } catch (err) {
    if (isAbortError(err)) return;
  }
}

function resetDrawMode(): void {
  state.drawState = "idle";
  state.drawStart = null;
  const drawBanner = document.querySelector<HTMLElement>("[data-draw-banner]");
  const drawBtn = document.querySelector<HTMLButtonElement>("[data-draw-transect-btn]");
  if (drawBanner) drawBanner.hidden = true;
  drawBtn?.setAttribute("aria-pressed", "false");
  redrawProfile();
}

function selectPreset(preset: TransectPreset): void {
  state.activePreset = preset;
  resetDrawMode();
  for (const btn of document.querySelectorAll<HTMLButtonElement>("[data-transect-btn]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.transectBtn === preset.id));
  }
  getExploration()?.context.setCamera({ bounds: preset.bbox, duration: 480 });
  void loadRasterForBBox(preset.bbox, "show");
  void runTransectSample({
    title: preset.title,
    startLabel: preset.startLabel,
    endLabel: preset.endLabel,
    start: preset.start,
    end: preset.end,
  });
}

function handleMapClick(pt: readonly [number, number]): void {
  void runPointProbe(pt);
  if (state.drawState === "start") {
    state.drawStart = pt;
    state.drawState = "end";
    const status = document.querySelector<HTMLElement>("[data-draw-status]");
    if (status) status.textContent = "Click destination point to sample elevation profile…";
    redrawProfile();
    return;
  }
  if (state.drawState === "end" && state.drawStart) {
    const start = state.drawStart;
    resetDrawMode();
    void runTransectSample({
      title: "Custom Terrain Transect",
      startLabel: `${start[1].toFixed(3)}°N`,
      endLabel: `${pt[1].toFixed(3)}°N`,
      start,
      end: pt,
    });
  }
}

function toggleDrawMode(): void {
  if (state.drawState !== "idle") {
    resetDrawMode();
    return;
  }
  state.drawState = "start";
  state.drawStart = null;
  const drawBanner = document.querySelector<HTMLElement>("[data-draw-banner]");
  const drawStatus = document.querySelector<HTMLElement>("[data-draw-status]");
  if (drawBanner) drawBanner.hidden = false;
  if (drawStatus) drawStatus.textContent = "Click start point on the terrain…";
  document.querySelector<HTMLButtonElement>("[data-draw-transect-btn]")?.setAttribute("aria-pressed", "true");
}

function retryActiveView(): void {
  void loadRasterForBBox(state.activeBBox, "show");
  const preset = state.activePreset ?? TRANSECTS[0];
  void runTransectSample({
    title: preset.title,
    startLabel: preset.startLabel,
    endLabel: preset.endLabel,
    start: preset.start,
    end: preset.end,
  });
}

function handleSunChange(sun: SunSettings): void {
  state.sun = sun;
  if (state.sunTimer) clearTimeout(state.sunTimer);
  state.sunTimer = setTimeout(() => void loadRasterForBBox(state.activeBBox, "silent"), 240);
}

function toggleLosMode(): void {
  state.losMode = state.losMode === "on" ? "off" : "on";
  document
    .querySelector<HTMLButtonElement>("[data-los-toggle]")
    ?.setAttribute("aria-pressed", String(state.losMode === "on"));
  redrawProfile();
}

function refreshActiveViewport(): void {
  const b = getStageMap()?.getBounds?.();
  const bbox: BBox = b ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : state.activeBBox;
  void loadRasterForBBox(bbox, "silent");
}

function createTerrainActions(): TerrainUiActions {
  return {
    getSun: () => state.sun,
    getSplitPercent: () => state.splitPercent,
    getTheme: () => state.theme,
    getProfile: () => state.activeProfile,
    onLensChange: (lens) => {
      state.lens = lens;
      syncCurtainUi();
      void loadRasterForBBox(state.activeBBox, "silent");
    },
    onSunChange: handleSunChange,
    onOpacityChange: (opacity) => {
      state.opacity = opacity;
      redrawRasterComposite();
    },
    onSplitToggle: () => {
      state.splitMode = state.splitMode === "on" ? "off" : "on";
      syncCurtainUi();
      void loadRasterForBBox(state.activeBBox, "silent");
    },
    onSplitPercent: (pct) => {
      state.splitPercent = pct;
      syncCurtainUi();
      redrawRasterComposite();
    },
    onLosToggle: toggleLosMode,
    onSelectPreset: selectPreset,
    onToggleDraw: toggleDrawMode,
    onCancelDraw: resetDrawMode,
    onRefreshView: refreshActiveViewport,
    onRetryAll: retryActiveView,
    onThemeChange: (next) => {
      state.theme = next;
      redrawProfile();
    },
  };
}

function bootstrap(): void {
  ensureHonuaTheme();
  defineHonuaElements();
  registerHonuaSource("maui-terrain-transects", { id: "terrain", features: [] });
  bindServerLinks(SERVER);
  wireTerrainControls(createTerrainActions());

  getMapEl()?.registerCustomLayers((rawMap) => {
    const map = rawMap as unknown as MapLibreStage;
    redrawRasterComposite();
    redrawProfile();
    if (state.mapBound || !map.on) return;
    state.mapBound = true;
    map.on("click", (ev) => {
      if (ev?.lngLat) handleMapClick([ev.lngLat.lng, ev.lngLat.lat]);
    });
  });

  void fetchIslandHypsometry(SERVER, new AbortController().signal)
    .then(renderHypsometry)
    .catch(() => {
      const bars = document.querySelector<HTMLElement>("[data-hist-bars]");
      if (bars) bars.textContent = "DEM histogram unavailable.";
    });

  void runPointProbe(TRANSECTS[0].start);
  selectPreset(TRANSECTS[0]);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
} else {
  bootstrap();
}
