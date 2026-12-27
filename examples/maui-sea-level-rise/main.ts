import "maplibre-gl/dist/maplibre-gl.css";
import {
  type HonuaExplorationElement,
  type HonuaMapElement,
  defineHonuaElements,
  ensureHonuaTheme,
  registerHonuaSource,
} from "@honua/ui";
import type { BBox, Feature, Geometry } from "geojson";
import { renderCoastalDeck } from "./deck.js";
import { showLoadError, updateVerificationBanner, wireCoastalEvents } from "./events.js";
import { type MapLibreRuntime, syncImageryLayer } from "./imagery-layer.js";
import {
  type DualReadOutcome,
  type OrthoImageryOverlay,
  errorMessage,
  fetchCoastalOrthoImagery,
  isAbortError,
  queryCoastalElevation,
  runDualProtocolRead,
} from "./protocol.js";
import {
  applyTierFilter,
  formatDoorMetrics,
  renderCountyTotal,
  renderDataNote,
  renderProbePending,
  renderProbeResult,
  setActiveSectorHeader,
  setDoorState,
  setLoadingChrome,
  syncServerLinks,
} from "./render.js";
import {
  type CoastalProperties,
  SECTORS,
  type ScaleTier,
  type SectorSpec,
  TIER_FILTER_OWNER,
  type ThemeMode,
  buildDoors,
  coastalVizFor,
  enrichCoastalFeatures,
  normalizeServerUrl,
} from "./sectors.js";

const SERVER = normalizeServerUrl(new URLSearchParams(location.search).get("server"));
const DOORS = buildDoors(SERVER);

const state = {
  runId: 0,
  activeBBox: SECTORS[0].bbox as BBox,
  activeTitle: SECTORS[0].label,
  activeTier: null as ScaleTier | null,
  theme: "light" as ThemeMode,
  hasSource: false,
  countyLoaded: false,
  imageryMode: "off" as "on" | "off",
  imageryOpacity: 0.75,
  imageryOverlay: null as OrthoImageryOverlay | null,
  loadController: null as AbortController | null,
  probeController: null as AbortController | null,
  imageryController: null as AbortController | null,
};

const getExploration = () => document.querySelector<HonuaExplorationElement>("honua-exploration");
const getMapElement = () => document.querySelector<HonuaMapElement>("honua-map");

function syncImageryOnMap(): void {
  const map = getMapElement()?.map as MapLibreRuntime | null;
  syncImageryLayer(map, {
    enabled: state.imageryMode,
    opacity: state.imageryOpacity,
    objectUrl: state.imageryOverlay?.objectUrl ?? null,
    bbox: state.imageryOverlay?.bbox ?? null,
  });
}

async function refreshImageryOverlay(bbox: BBox): Promise<void> {
  const statusEl = document.querySelector<HTMLElement>("[data-imagery-status]");
  state.imageryController?.abort();
  if (state.imageryMode === "off") {
    if (statusEl) statusEl.textContent = "Off · Vector chart";
    syncImageryOnMap();
    return;
  }
  const controller = new AbortController();
  state.imageryController = controller;
  if (statusEl) statusEl.textContent = "Fetching 20 m satellite…";
  try {
    const nextOverlay = await fetchCoastalOrthoImagery({ server: SERVER, bbox, signal: controller.signal });
    if (controller.signal.aborted) {
      URL.revokeObjectURL(nextOverlay.objectUrl);
      return;
    }
    if (state.imageryOverlay) URL.revokeObjectURL(state.imageryOverlay.objectUrl);
    state.imageryOverlay = nextOverlay;
    if (statusEl) statusEl.textContent = `Live · ${nextOverlay.protocol} (${Math.round(nextOverlay.durationMs)} ms)`;
    syncImageryOnMap();
  } catch (err) {
    if (!isAbortError(err) && statusEl) statusEl.textContent = `Imagery error · ${errorMessage(err)}`;
  }
}

async function runElevationProbe(options: {
  readonly title: string;
  readonly acresText: string;
  readonly coords: readonly [number, number];
}): Promise<void> {
  state.probeController?.abort();
  const controller = new AbortController();
  state.probeController = controller;
  renderProbePending(options.title, options.acresText, options.coords);
  try {
    const result = await queryCoastalElevation({
      server: SERVER,
      lng: options.coords[0],
      lat: options.coords[1],
      signal: controller.signal,
    });
    if (!controller.signal.aborted) renderProbeResult(result);
  } catch (err) {
    if (!isAbortError(err)) {
      renderProbeResult({ hasData: false, meters: null, feet: null, marginFeet: null, statusLabel: "DEM unavailable" });
    }
  }
}

function redrawDeck(): void {
  const exploration = getExploration();
  if (!exploration) return;
  if (!exploration.context.getSnapshot().filterClauses[TIER_FILTER_OWNER]) state.activeTier = null;
  renderCoastalDeck({
    exploration,
    activeTier: state.activeTier,
    theme: state.theme,
    onToggleTier: (tier) => {
      state.activeTier = state.activeTier === tier ? null : tier;
      applyTierFilter(exploration, state.activeTier);
    },
    onSelectReach: (feat) => {
      exploration.context.flyToFeature(feat, { zoom: 14.2, duration: 480 });
      exploration.context.selectFeature(feat, { openDrawer: false });
      const { lng, lat, zone_title, footprint } = feat.properties;
      if (lng !== null && lat !== null) {
        void runElevationProbe({ title: zone_title, acresText: footprint, coords: [lng, lat] });
      }
    },
  });
}

function reportDoorErrors(outcome: DualReadOutcome): void {
  if (outcome.ogc.status !== "fulfilled") {
    const err = outcome.ogc.status === "rejected" ? errorMessage(outcome.ogc.reason) : "Unreachable";
    setDoorState({ id: "ogc", badge: "Error", tone: "error", metrics: err });
  }
  if (outcome.geo.status !== "fulfilled") {
    const err = outcome.geo.status === "rejected" ? errorMessage(outcome.geo.reason) : "Unreachable";
    setDoorState({ id: "geoservices", badge: "Error", tone: "error", metrics: err });
  }
}

function mountSectorFeatures(options: {
  readonly exploration: HonuaExplorationElement;
  readonly features: Feature<Geometry | null, CoastalProperties>[];
  readonly bbox: BBox;
  readonly cameraMode: "fit" | "keep";
}): void {
  const { exploration, features, bbox, cameraMode } = options;
  state.activeTier = null;
  exploration.context.clearFilters();
  if (!state.hasSource) {
    registerHonuaSource("maui-sea-level-rise", { id: "5", features, colorField: "scale_tier" });
    state.hasSource = true;
  } else {
    exploration.context.selectFeature(null, { openDrawer: false });
    exploration.context.setFeatures(features, { sourceId: "5", colorField: "scale_tier" });
  }
  exploration.context.setVisualization(coastalVizFor(state.theme));
  if (cameraMode === "fit") exploration.context.setCamera({ bounds: bbox, duration: 520 });
  document.body.dataset.state = "ready";
  const loadingOverlay = document.querySelector<HTMLElement>("[data-loading-overlay]");
  if (loadingOverlay) loadingOverlay.hidden = true;
  redrawDeck();
  if (state.imageryMode === "on") void refreshImageryOverlay(bbox);
}

function applyDualOutcome(options: {
  readonly exploration: HonuaExplorationElement;
  readonly outcome: DualReadOutcome;
  readonly bbox: BBox;
  readonly cameraMode: "fit" | "keep";
}): void {
  const { exploration, outcome, bbox, cameraMode } = options;
  if (outcome.countyTotal !== null) {
    state.countyLoaded = true;
    renderCountyTotal(outcome.countyTotal);
  }
  const ogcData = outcome.ogc.status === "fulfilled" ? outcome.ogc.value : null;
  const geoData = outcome.geo.status === "fulfilled" ? outcome.geo.value : null;
  reportDoorErrors(outcome);
  const chosen = ogcData ?? geoData;
  if (!chosen) {
    showLoadError(
      outcome.ogc.status === "rejected" ? errorMessage(outcome.ogc.reason) : "Unreachable",
      outcome.geo.status === "rejected" ? errorMessage(outcome.geo.reason) : "Unreachable",
    );
    return;
  }
  if (!ogcData && geoData) {
    const [main, sub] = formatDoorMetrics(geoData);
    setDoorState({ id: "geoservices", badge: "Fallback", tone: "warn", metrics: main, sub });
  }
  updateVerificationBanner(ogcData?.features.length ?? null, geoData?.features.length ?? null, chosen.features.length);
  const { features, nullGeomCount } = enrichCoastalFeatures(chosen.features);
  renderDataNote({ loaded: features.length, totalCount: chosen.totalCount, nullGeomCount, capped: chosen.capped });
  mountSectorFeatures({ exploration, features, bbox, cameraMode });
}

function createDoorCallbacks(runId: number, signal: AbortSignal) {
  return {
    onDoorProgress: (door: { readonly id: "ogc" | "geoservices" }, loaded: number, page: number) => {
      if (runId !== state.runId || signal.aborted) return;
      setDoorState({
        id: door.id,
        badge: `Page ${page}`,
        tone: "pending",
        metrics: `${loaded.toLocaleString()} zones…`,
      });
    },
    onDoorDone: (
      result: Parameters<typeof formatDoorMetrics>[0] & {
        readonly id: "ogc" | "geoservices";
        readonly capped: boolean;
      },
    ) => {
      if (runId !== state.runId || signal.aborted) return;
      const [main, sub] = formatDoorMetrics(result);
      setDoorState({
        id: result.id,
        badge: result.capped ? "Capped" : "Live",
        tone: result.capped ? "warn" : "ok",
        metrics: main,
        sub,
      });
    },
  };
}

async function runSectorLoad(options: {
  readonly bbox: BBox;
  readonly title: string;
  readonly cameraMode: "fit" | "keep";
}): Promise<void> {
  const exploration = getExploration();
  if (!exploration) return;
  state.loadController?.abort();
  const controller = new AbortController();
  state.loadController = controller;
  const runId = ++state.runId;
  state.activeBBox = options.bbox;
  state.activeTitle = options.title;
  setLoadingChrome(options.title, "loading", new URL(SERVER).host);

  try {
    const outcome = await runDualProtocolRead({
      server: SERVER,
      doors: DOORS,
      bbox: options.bbox,
      signal: controller.signal,
      fetchCounty: state.countyLoaded ? "no" : "yes",
      ...createDoorCallbacks(runId, controller.signal),
    });
    if (runId !== state.runId || controller.signal.aborted) return;
    applyDualOutcome({ exploration, outcome, bbox: options.bbox, cameraMode: options.cameraMode });
  } catch (err) {
    if (!isAbortError(err) && runId === state.runId) showLoadError(errorMessage(err), errorMessage(err));
  } finally {
    if (runId === state.runId) setLoadingChrome(options.title, "idle", new URL(SERVER).host);
  }
}

function toggleImageryOverlay(exploration: HonuaExplorationElement): void {
  state.imageryMode = state.imageryMode === "on" ? "off" : "on";
  const toggleBtn = document.querySelector<HTMLButtonElement>("[data-imagery-toggle]");
  const opacityWrap = document.querySelector<HTMLElement>("[data-imagery-opacity-wrap]");
  toggleBtn?.setAttribute("aria-pressed", String(state.imageryMode === "on"));
  if (toggleBtn) toggleBtn.textContent = state.imageryMode === "on" ? "Hide imagery" : "Show imagery";
  if (opacityWrap) opacityWrap.hidden = state.imageryMode === "off";
  void refreshImageryOverlay(exploration.context.getSnapshot().extent ?? state.activeBBox);
}

function handleThemeChange(exploration: HonuaExplorationElement, next: ThemeMode): void {
  state.theme = next;
  if (exploration.context.getSnapshot().allFeatures.length > 0) {
    exploration.context.setVisualization(coastalVizFor(next));
  }
  redrawDeck();
}

function handleMapClick(
  coords: readonly [number, number],
  selected: Feature<Geometry | null, CoastalProperties> | null,
): void {
  void runElevationProbe({
    title: selected?.properties?.zone_title ?? "Coastal Point Sample",
    acresText: selected?.properties?.footprint ?? "Point probe",
    coords,
  });
}

function handleSelectSector(sector: SectorSpec): void {
  setActiveSectorHeader(sector);
  void runSectorLoad({ bbox: sector.bbox, title: sector.label, cameraMode: "fit" });
}

function handleQueryExtent(bbox: BBox): void {
  setActiveSectorHeader(null, "Current Map Viewport");
  void runSectorLoad({ bbox, title: "Current Map Viewport", cameraMode: "keep" });
}

function bindCoastalUi(exploration: HonuaExplorationElement): void {
  wireCoastalEvents({
    exploration,
    mapEl: getMapElement(),
    getTheme: () => state.theme,
    onThemeChange: (next) => handleThemeChange(exploration, next),
    onImageryToggle: () => toggleImageryOverlay(exploration),
    onImageryOpacity: (opacity) => {
      state.imageryOpacity = opacity;
      syncImageryOnMap();
    },
    onSelectSector: handleSelectSector,
    onQueryExtent: handleQueryExtent,
    onClearTier: () => {
      state.activeTier = null;
      applyTierFilter(exploration, null);
    },
    onRetry: () => void runSectorLoad({ bbox: state.activeBBox, title: state.activeTitle, cameraMode: "keep" }),
    onMapClick: handleMapClick,
    onCustomLayerSync: () => {
      syncImageryOnMap();
      redrawDeck();
    },
  });
}

function bootstrap(): void {
  ensureHonuaTheme();
  defineHonuaElements();
  syncServerLinks(SERVER, DOORS);
  const exploration = getExploration();
  if (!exploration) return;

  bindCoastalUi(exploration);
  setActiveSectorHeader(SECTORS[0]);
  let lastSelectedId: string | number | null = null;
  exploration.context.subscribe((snapshot) => {
    redrawDeck();
    const feat = snapshot.selectedFeature as Feature<Geometry | null, CoastalProperties> | null;
    const nextId = (feat?.id ?? null) as string | number | null;
    if (feat && nextId !== lastSelectedId) {
      lastSelectedId = nextId;
      const { lng, lat, zone_title, footprint } = feat.properties;
      if (lng !== null && lat !== null) {
        void runElevationProbe({ title: zone_title, acresText: footprint, coords: [lng, lat] });
      }
    }
  });
  void runSectorLoad({ bbox: SECTORS[0].bbox, title: SECTORS[0].label, cameraMode: "fit" });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
} else {
  bootstrap();
}
