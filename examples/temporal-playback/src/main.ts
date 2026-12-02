import "maplibre-gl/dist/maplibre-gl.css";
import "../../shared/maplibre-vite-worker.js";
import "@honua/app-platform/web-components";

import type {
  HonuaBasemapControlElement,
  HonuaChartElement,
  HonuaIndicatorElement,
  HonuaIndicatorStatistic,
  HonuaLayerListElement,
  HonuaLegendElement,
  HonuaTimeSliderElement,
  HonuaWebComponentController,
} from "@honua/app-platform/web-components";
import { createTemporalPlayback } from "@honua/sdk-js/map";
import type { TemporalPlayback, TemporalPlaybackTick } from "@honua/sdk-js/map";
import { classBreaksRenderer } from "@honua/sdk-js/style";
import * as maplibregl from "maplibre-gl";

import { bindLayerListToMap, mountHonuaMapControls } from "../../shared/honua-controls.js";
import { isOfflineDemoMode } from "../../shared/live-open-basemap.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { createOfflineBasemapStyle } from "../../shared/offline-basemap.js";
import { type MapCameraSnapshot, bindViewportQuery, readCamera } from "../../shared/viewport-query.js";
import {
  LAHAINA_CENTER,
  LAHAINA_IMAGE_COORDS,
  LAHAINA_MILESTONES,
  type LahainaMilestone,
  buildLahainaMonitoringFixture,
  renderLahainaSceneDataUrl,
} from "./lahaina-imagery.js";
import {
  SENTINEL2_ATTRIBUTION,
  attachWestMauiTerrain,
  bindOverlayLandmarks,
  createLahainaLiveSentinel2Style,
  createSyncedBeforeMap,
  milestoneToSentinel2Year,
  setActiveSentinel2Year,
} from "./live-imagery.js";
import { LAHAINA_STORY_CHAPTERS, type StoryChapter } from "./story-chapters.js";
import "./styles.css";

const DAY = 24 * 60 * 60 * 1000;
const EXTENT_START = Date.parse(`${LAHAINA_MILESTONES[0]?.dateIso}T00:00:00Z`) - 30 * DAY;
const EXTENT_END = Date.parse(`${LAHAINA_MILESTONES[LAHAINA_MILESTONES.length - 1]?.dateIso}T23:59:59Z`) + 30 * DAY;
const IMAGERY_SOURCE_ID = "lahaina-satellite-scene";
const IMAGERY_LAYER_ID = "lahaina-satellite-raster";
const OBS_SOURCE_ID = "lahaina-observations";
const OBS_LAYER_ID = "lahaina-observations-circles";
const LAHAINA_OBS_FIXTURE = buildLahainaMonitoringFixture();

const ndviRenderer = classBreaksRenderer({
  field: "ndvi",
  breaks: [
    { min: 0, max: 0.3, label: "Low canopy (< 0.30)" },
    { min: 0.3, max: 0.5, label: "Emerging regrowth (0.30–0.50)" },
    { min: 0.5, max: 0.7, label: "Healthy canopy (0.50–0.70)" },
    { min: 0.7, max: 1.0, label: "Dense vegetation (0.70+)" },
  ],
  colors: ["#f97316", "#facc15", "#4ade80", "#15803d"],
  defaultColor: "#94a3b8",
  defaultLabel: "Unclassified",
});

interface TemporalPlaybackDemoState {
  ready?: boolean;
  playing?: boolean;
  windowStart?: number;
  windowEnd?: number;
  visibleCount?: number;
  ticks?: number;
  activeChapter?: number;
  activeMilestone?: string;
  swipeActive?: boolean;
  viewportQueryCount?: number;
  getCamera?: () => MapCameraSnapshot;
  setChapter?: (index: number) => void;
  error?: string;
}

declare global {
  interface Window {
    __temporalPlaybackState?: TemporalPlaybackDemoState;
  }
}

function patchState(patch: TemporalPlaybackDemoState): void {
  window.__temporalPlaybackState = { ...(window.__temporalPlaybackState ?? {}), ...patch };
}

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function nearestMilestoneIndex(timeMs: number): number {
  let bestIndex = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  LAHAINA_MILESTONES.forEach((milestone, index) => {
    const dist = Math.abs(Date.parse(`${milestone.dateIso}T12:00:00Z`) - timeMs);
    if (dist < bestDist) {
      bestDist = dist;
      bestIndex = index;
    }
  });
  return bestIndex;
}

function createNdviStatistic(): {
  readonly statistic: HonuaIndicatorStatistic;
  readonly setValue: (v: number) => void;
} {
  let current = LAHAINA_MILESTONES[0]?.ndviIndex ?? 0.68;
  const listeners = new Set<() => void>();
  const statistic: HonuaIndicatorStatistic = {
    status: "ready",
    get artifact() {
      return {
        kind: "aggregate",
        title: "Canopy NDVI Index",
        measure: { label: "NDVI", precision: 2 },
        marks: [{ value: current }],
      };
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    statistic,
    setValue: (v: number) => {
      current = v;
      for (const listener of listeners) listener();
    },
  };
}

function renderLegend(): void {
  const legend = byId<HonuaLegendElement>("story-legend");
  if (!legend) return;
  legend.items = ndviRenderer.legendItems().map((item, idx) => ({
    id: `ndvi-${idx}`,
    label: item.label,
    color: item.color,
  }));
}

type ImageryMode = "orthophoto" | "relief" | "bathymetry";

function buildBasemapState(active: ImageryMode): Record<string, unknown> {
  return {
    status: "ready",
    layers: [
      {
        id: "orthophoto",
        title: "Sentinel-2",
        type: "background",
        visible: active === "orthophoto",
        metadata: { basemap: true },
      },
      {
        id: "relief",
        title: "Relief Mix",
        type: "background",
        visible: active === "relief",
        metadata: { basemap: true },
      },
      {
        id: "bathymetry",
        title: "Coastal",
        type: "background",
        visible: active === "bathymetry",
        metadata: { basemap: true },
      },
    ],
    selection: [],
    filters: [],
    bookmarks: [],
  };
}

function setupImageryBasemapControl(map: maplibregl.Map): void {
  const control = byId<HonuaBasemapControlElement>("story-basemap");
  if (!control) return;
  const listeners = new Set<() => void>();
  let active: ImageryMode = "orthophoto";
  const applyMode = (id: ImageryMode) => {
    active = id;
    if (map.getLayer(IMAGERY_LAYER_ID)) {
      map.setPaintProperty(
        IMAGERY_LAYER_ID,
        "raster-opacity",
        id === "bathymetry" ? 0.35 : id === "relief" ? 0.68 : 0.94,
      );
    }
    if (map.getLayer("background")) {
      map.setPaintProperty("background", "background-color", id === "relief" ? "#0e3144" : "#081826");
    }
    for (const listener of listeners) listener();
  };
  control.controller = {
    getState: () => buildBasemapState(active),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setLayerVisibility: (id: string, visible: unknown) => {
      if (visible === true && (id === "orthophoto" || id === "relief" || id === "bathymetry")) applyMode(id);
    },
  } as unknown as HonuaWebComponentController<Record<string, unknown>>;
}

function setupLayerList(map: maplibregl.Map): void {
  setupImageryBasemapControl(map);
  const layerList = byId<HonuaLayerListElement>("story-layer-list");
  if (!layerList) return;
  bindLayerListToMap(layerList, map, [
    { id: IMAGERY_LAYER_ID, title: "Satellite Imagery Scene", visible: true },
    { id: OBS_LAYER_ID, title: "NDVI Corridor Observations", visible: true },
    { id: "honua-offline-corridors-line", title: "West Maui Roads", visible: true },
  ]);
}

function setupMetricsWidgets(map: maplibregl.Map): { readonly updateMilestone: (milestone: LahainaMilestone) => void } {
  const ndviStat = createNdviStatistic();
  const indicator = byId<HonuaIndicatorElement>("ndvi-indicator");
  if (indicator) indicator.statistic = ndviStat.statistic;
  const chart = byId<HonuaChartElement>("recovery-chart");
  if (chart) {
    chart.chartModel = {
      id: "lahaina-recovery",
      title: "Corridor recovery (%)",
      kind: "bar",
      status: "ready",
      data: LAHAINA_MILESTONES.map((m) => ({ key: m.id, label: m.dateIso.slice(0, 7), value: m.corridorRecoveryPct })),
    };
  }
  setupLayerList(map);
  return {
    updateMilestone: (milestone) => {
      ndviStat.setValue(milestone.ndviIndex);
      const label = byId("milestone-label");
      if (label) label.textContent = milestone.label;
      const afterTag = byId("swipe-after-tag");
      if (afterTag) afterTag.textContent = milestone.label;
    },
  };
}

type SwipeMode = "open" | "closed";
type DrawerMode = "open" | "closed";

function syncBaselineFrame(map: maplibregl.Map, img: HTMLImageElement | null): void {
  if (!img) return;
  const nw = map.project(LAHAINA_IMAGE_COORDS[0]);
  const se = map.project(LAHAINA_IMAGE_COORDS[2]);
  img.style.left = `${nw.x}px`;
  img.style.top = `${nw.y}px`;
  img.style.width = `${Math.max(1, se.x - nw.x)}px`;
  img.style.height = `${Math.max(1, se.y - nw.y)}px`;
}

function bindSwipeSync(map: maplibregl.Map): () => void {
  const baselineImg = byId<HTMLImageElement>("swipe-baseline-img");
  const beforeHost = byId("swipe-before-map");
  const syncedBefore = beforeHost ? createSyncedBeforeMap(map, beforeHost) : undefined;
  if (baselineImg) {
    baselineImg.hidden = Boolean(syncedBefore);
    if (!syncedBefore && LAHAINA_MILESTONES[0]) baselineImg.src = renderLahainaSceneDataUrl(LAHAINA_MILESTONES[0]);
  }
  const syncFrame = () => {
    if (syncedBefore) {
      syncedBefore.resize();
      syncedBefore.sync();
    } else {
      syncBaselineFrame(map, baselineImg);
    }
  };
  map.on("move", syncFrame);
  map.on("resize", syncFrame);
  return syncFrame;
}

function setupSwipeOverlay(map: maplibregl.Map): { readonly setMode: (mode: SwipeMode) => void } {
  const overlay = byId("swipe-overlay");
  const curtain = byId("swipe-curtain");
  const divider = byId("swipe-divider");
  const range = byId<HTMLInputElement>("swipe-range");
  const toggleBtn = byId<HTMLButtonElement>("toggle-swipe");
  const syncFrame = bindSwipeSync(map);
  const applySplit = (pct: number) => {
    if (curtain) curtain.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
    if (divider) divider.style.left = `${pct}%`;
  };
  range?.addEventListener("input", () => applySplit(Number(range.value)));
  let mode: SwipeMode = "closed";
  const setMode = (next: SwipeMode) => {
    mode = next;
    const active = next === "open";
    if (overlay) overlay.hidden = !active;
    toggleBtn?.setAttribute("aria-pressed", String(active));
    if (active) syncFrame();
    patchState({ swipeActive: active });
  };
  toggleBtn?.addEventListener("click", () => setMode(mode === "open" ? "closed" : "open"));
  applySplit(50);
  syncFrame();
  return { setMode };
}

function addObservationLayer(map: maplibregl.Map): void {
  map.addSource(OBS_SOURCE_ID, { type: "geojson", data: LAHAINA_OBS_FIXTURE as never });
  const landmarkHost = byId("landmark-overlay");
  if (landmarkHost) bindOverlayLandmarks(map, landmarkHost);
  const [fragment] = ndviRenderer.toMapLibre("point");
  map.addLayer({
    id: OBS_LAYER_ID,
    type: "circle",
    source: OBS_SOURCE_ID,
    paint: {
      ...fragment.paint,
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 4, 14, 7.5],
      "circle-stroke-color": "#091826",
      "circle-stroke-width": 1.25,
      "circle-opacity": 0.9,
    } as never,
  });
}

function addLahainaLayers(map: maplibregl.Map): { readonly setScene: (milestone: LahainaMilestone) => void } {
  const offline = isOfflineDemoMode();
  if (offline) {
    map.addSource(IMAGERY_SOURCE_ID, {
      type: "image",
      url: renderLahainaSceneDataUrl(LAHAINA_MILESTONES[0]!),
      coordinates: LAHAINA_IMAGE_COORDS,
    });
    map.addLayer({
      id: IMAGERY_LAYER_ID,
      type: "raster",
      source: IMAGERY_SOURCE_ID,
      paint: { "raster-opacity": 0.92, "raster-fade-duration": 0 },
    });
  } else {
    attachWestMauiTerrain(map);
  }
  addObservationLayer(map);
  return {
    setScene: (milestone) => {
      if (offline) {
        const source = map.getSource(IMAGERY_SOURCE_ID) as maplibregl.ImageSource | undefined;
        source?.updateImage({ url: renderLahainaSceneDataUrl(milestone), coordinates: LAHAINA_IMAGE_COORDS });
      } else {
        setActiveSentinel2Year(map, milestoneToSentinel2Year(milestone.dateIso), 1);
      }
    },
  };
}

function buildChapterDots(dotsHost: HTMLElement | null, onSelect: (index: number) => void): void {
  LAHAINA_STORY_CHAPTERS.forEach((chapter, index) => {
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "chapter-dot";
    dot.setAttribute("role", "tab");
    dot.setAttribute("aria-label", chapter.title);
    dot.setAttribute("aria-selected", String(index === 0));
    dot.addEventListener("click", () => onSelect(index));
    dotsHost?.append(dot);
  });
}

function wireChapterNavigation(
  map: maplibregl.Map,
  playback: TemporalPlayback,
  controls: { readonly setSwipe: (mode: SwipeMode) => void; readonly setDrawer: (mode: DrawerMode) => void },
): (index: number) => void {
  const dotsHost = byId("chapter-dots");
  let activeIndex = 0;
  const applyChapter = (rawIndex: number) => {
    activeIndex = (rawIndex + LAHAINA_STORY_CHAPTERS.length) % LAHAINA_STORY_CHAPTERS.length;
    const chapter: StoryChapter = LAHAINA_STORY_CHAPTERS[activeIndex]!;
    const title = byId("chapter-title");
    const copy = byId("chapter-copy");
    if (title) title.textContent = chapter.title;
    if (copy) copy.textContent = chapter.body;
    controls.setSwipe(chapter.swipeActive ? "open" : "closed");
    controls.setDrawer(chapter.drawerOpen ? "open" : "closed");
    const milestone = LAHAINA_MILESTONES[chapter.milestoneIndex] ?? LAHAINA_MILESTONES[0]!;
    playback.scrub(Date.parse(`${milestone.dateIso}T12:00:00Z`) - 30 * DAY);
    map.flyTo({ center: [chapter.center[0], chapter.center[1]], zoom: chapter.zoom, duration: 550 });
    for (const [idx, btn] of Array.from(dotsHost?.querySelectorAll("button") ?? []).entries()) {
      btn.setAttribute("aria-selected", String(idx === activeIndex));
    }
    patchState({ activeChapter: activeIndex });
  };
  buildChapterDots(dotsHost, applyChapter);
  byId("chapter-prev")?.addEventListener("click", () => applyChapter(activeIndex - 1));
  byId("chapter-next")?.addEventListener("click", () => applyChapter(activeIndex + 1));
  return applyChapter;
}

function wireStoryPanels(): { readonly setDrawer: (mode: DrawerMode) => void } {
  const collapseBtn = byId<HTMLButtonElement>("story-collapse");
  const cardBody = byId("story-card-body");
  collapseBtn?.addEventListener("click", () => {
    const expanded = collapseBtn.getAttribute("aria-expanded") === "true";
    collapseBtn.setAttribute("aria-expanded", String(!expanded));
    collapseBtn.textContent = expanded ? "Story" : "Hide";
    if (cardBody) cardBody.hidden = expanded;
  });
  const drawer = byId("metrics-drawer");
  const toggleBtn = byId<HTMLButtonElement>("toggle-inspector");
  const setDrawer = (mode: DrawerMode) => {
    const open = mode === "open";
    if (drawer) drawer.hidden = !open;
    toggleBtn?.setAttribute("aria-expanded", String(open));
  };
  toggleBtn?.addEventListener("click", () => setDrawer(drawer?.hidden ? "open" : "closed"));
  byId("close-inspector")?.addEventListener("click", () => setDrawer("closed"));
  return { setDrawer };
}

function wirePlaybackTicks(playback: TemporalPlayback, onMilestone: (milestone: LahainaMilestone) => void): void {
  const slider = byId<HonuaTimeSliderElement>("time-slider");
  if (slider) slider.playback = playback;
  let ticks = 0;
  let lastMilestoneId = "";

  playback.on("play", () => patchState({ playing: true }));
  playback.on("pause", () => patchState({ playing: false }));
  playback.on("tick", (tick: TemporalPlaybackTick) => {
    ticks += 1;
    const midpoint = (tick.window.start + tick.window.end) / 2;
    const milestone = LAHAINA_MILESTONES[nearestMilestoneIndex(midpoint)] ?? LAHAINA_MILESTONES[0]!;
    if (milestone.id !== lastMilestoneId) {
      lastMilestoneId = milestone.id;
      onMilestone(milestone);
    }
    const windowEl = byId("window-readout");
    if (windowEl) windowEl.textContent = milestone.dateIso;
    const visibleCount = LAHAINA_OBS_FIXTURE.features.filter((feature) => {
      const time = Number(feature.properties?.time);
      return time >= tick.window.start && time < tick.window.end;
    }).length;
    const countEl = byId("count-readout");
    if (countEl) countEl.textContent = String(visibleCount);
    patchState({
      windowStart: tick.window.start,
      windowEnd: tick.window.end,
      visibleCount,
      activeMilestone: milestone.id,
      ticks,
    });
  });
}

function attachStoryControls(map: maplibregl.Map): ReturnType<typeof bindViewportQuery> {
  mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: SENTINEL2_ATTRIBUTION,
    initialCenter: LAHAINA_CENTER,
    initialZoom: 13.0,
    theme: "dark",
    onMapError: (targetMap) => attachMapErrorStatus(targetMap),
  });
  return bindViewportQuery(map, {
    debounceMs: 200,
    onViewport: () => patchState({ viewportQueryCount: viewport.queryCount() }),
  });
}

let viewport: ReturnType<typeof bindViewportQuery>;

async function main(): Promise<void> {
  const offline = isOfflineDemoMode();
  const map = new maplibregl.Map({
    container: "map",
    style: offline
      ? createOfflineBasemapStyle({ theme: "dark", backgroundColor: "#081826" })
      : createLahainaLiveSentinel2Style(),
    center: LAHAINA_CENTER,
    zoom: 13.0,
    pitch: offline ? 0 : 28,
    bearing: offline ? 0 : -14,
    attributionControl: false,
  });
  viewport = attachStoryControls(map);
  await map.once("load");
  const { setScene } = addLahainaLayers(map);
  renderLegend();
  const { updateMilestone } = setupMetricsWidgets(map);
  const { setMode: setSwipe } = setupSwipeOverlay(map);
  const { setDrawer } = wireStoryPanels();
  const playback = createTemporalPlayback({
    layer: { map, layerIds: [OBS_LAYER_ID] },
    timeField: "time",
    extent: [EXTENT_START, EXTENT_END],
    windowMs: 75 * DAY,
    stepMs: 30 * DAY,
    frameIntervalMs: 700,
    loop: true,
  });
  wirePlaybackTicks(playback, (milestone) => {
    setScene(milestone);
    updateMilestone(milestone);
  });
  const setChapter = wireChapterNavigation(map, playback, { setSwipe, setDrawer });
  setChapter(0);
  patchState({ ready: true, playing: false, viewportQueryCount: 0, getCamera: () => readCamera(map), setChapter });
}

void main().catch((error: unknown) => {
  patchState({ ready: true, error: error instanceof Error ? error.message : String(error) });
});
