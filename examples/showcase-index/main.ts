import "maplibre-gl/dist/maplibre-gl.css";
import type { VisualizationPreset } from "@honua/sdk";
import {
  type HonuaExplorationElement,
  type HonuaMapElement,
  defineHonuaElements,
  ensureHonuaTheme,
  registerHonuaSource,
} from "@honua/ui";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { type DemoGroup, type DemoSpec, SHOWCASE_DEMOS, normalizeServerUrl } from "./catalog.js";
import { type DemoProbeResult, type PreviewLoadResult, loadDemoPreview, probeDemoEndpoints } from "./live.js";
import {
  type ThemeMode,
  colorsFor,
  renderCuratorialPlate,
  renderDirectory,
  renderPlateTelemetry,
  renderProvenanceTable,
  setBannerNotice,
  setPreviewPill,
  updateMastheadStatus,
} from "./render.js";

const PREVIEW_SOURCE_ID = "maui-showcase-preview";
const ROADS_SOURCE_ID = "showcase-roads-src";
const ROADS_CASING_ID = "showcase-roads-casing";
const ROADS_LINE_ID = "showcase-roads-line";
const SERVER = normalizeServerUrl(new URLSearchParams(location.search).get("server"));

interface StageHosts {
  readonly exploration: HonuaExplorationElement;
  readonly mapEl: HonuaMapElement | null;
}

interface MapLibreOverlayApi {
  getSource?: (id: string) => { setData?: (fc: FeatureCollection) => void } | undefined;
  addSource?: (id: string, spec: Record<string, unknown>) => void;
  getLayer?: (id: string) => unknown;
  addLayer?: (spec: Record<string, unknown>) => void;
  setPaintProperty?: (id: string, prop: string, val: unknown) => void;
}

interface ShowcaseState {
  activeGroup: DemoGroup;
  activeId: string;
  theme: ThemeMode;
  probeRunId: number;
  previewRunId: number;
  probeController: AbortController | null;
  previewController: AbortController | null;
  probes: Map<string, DemoProbeResult>;
  previews: Map<string, PreviewLoadResult>;
}

const state: ShowcaseState = {
  activeGroup: "all",
  activeId: SHOWCASE_DEMOS[0].id,
  theme: "light",
  probeRunId: 0,
  previewRunId: 0,
  probeController: null,
  previewController: null,
  probes: new Map(),
  previews: new Map(),
};

function getDemoById(id: string): DemoSpec {
  return SHOWCASE_DEMOS.find((item) => item.id === id) ?? SHOWCASE_DEMOS[0];
}

function visibleDemos(): readonly DemoSpec[] {
  return state.activeGroup === "all"
    ? SHOWCASE_DEMOS
    : SHOWCASE_DEMOS.filter((item) => item.group === state.activeGroup);
}

function buildVisualization(demo: DemoSpec, theme: ThemeMode): VisualizationPreset {
  const categories = colorsFor(demo, theme);
  if (demo.renderKind === "extrusion") {
    return { kind: "extrusion", heightField: "render_height", colorField: "preview_class", categories, opacity: 0.92 };
  }
  return {
    kind: "categorical",
    field: "preview_class",
    categories,
    opacity: demo.renderKind === "polygons" ? 0.78 : 0.9,
  };
}

function buildLineColorExpression(categories: Readonly<Record<string, string>>, fallback: string): unknown[] {
  const expr: unknown[] = ["match", ["get", "preview_class"]];
  for (const [label, color] of Object.entries(categories)) expr.push(label, color);
  expr.push(fallback);
  return expr;
}

function upsertRoadsSource(ml: MapLibreOverlayApi, fc: FeatureCollection): void {
  const existing = ml.getSource?.(ROADS_SOURCE_ID);
  if (existing?.setData) existing.setData(fc);
  else ml.addSource?.(ROADS_SOURCE_ID, { type: "geojson", data: fc });
}

interface LineLayerSpec {
  readonly id: string;
  readonly color: unknown;
  readonly width: readonly unknown[];
}

function upsertLineLayer(ml: MapLibreOverlayApi, spec: LineLayerSpec): void {
  if (!ml.getLayer?.(spec.id)) {
    ml.addLayer?.({
      id: spec.id,
      type: "line",
      source: ROADS_SOURCE_ID,
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": spec.color, "line-width": spec.width },
    });
    return;
  }
  ml.setPaintProperty?.(spec.id, "line-color", spec.color);
}

function syncRoadsOverlay(
  mapEl: HonuaMapElement | null,
  demo: DemoSpec,
  features: readonly Feature<Geometry, Record<string, unknown>>[],
): void {
  const ml = mapEl?.map as MapLibreOverlayApi | null;
  if (!ml?.getSource || !ml.addSource || !ml.addLayer) return;

  const fc: FeatureCollection = {
    type: "FeatureCollection",
    features: demo.renderKind === "lines" ? [...features] : [],
  };
  upsertRoadsSource(ml, fc);

  const casingColor = state.theme === "dark" ? "rgba(8, 12, 18, 0.78)" : "rgba(255, 255, 255, 0.78)";
  const lineExpr = buildLineColorExpression(
    colorsFor(demo, state.theme),
    state.theme === "dark" ? "#94a3b8" : "#64748b",
  );
  upsertLineLayer(ml, {
    id: ROADS_CASING_ID,
    color: casingColor,
    width: ["interpolate", ["linear"], ["zoom"], 10, 2.8, 13, 4.8, 15, 6.8],
  });
  upsertLineLayer(ml, {
    id: ROADS_LINE_ID,
    color: lineExpr,
    width: ["interpolate", ["linear"], ["zoom"], 10, 1.5, 13, 2.8, 15, 4.4],
  });
}

function applyMapCamera(exploration: HonuaExplorationElement, demo: DemoSpec): void {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const { center, zoom, pitch, bearing } = demo.camera;
  exploration.context.setCamera(
    { center: [center[0], center[1]], zoom, pitch, bearing, duration: reduced ? 0 : 750 },
    { actorId: "showcase" },
  );
}

function syncDirectoryAndPlate(demo: DemoSpec): void {
  renderDirectory({ demos: visibleDemos(), activeId: state.activeId, theme: state.theme, probes: state.probes });
  renderCuratorialPlate({ demo, theme: state.theme, server: SERVER, probe: state.probes.get(demo.id) });
}

function pushPreviewToMap(hosts: StageHosts, demo: DemoSpec, result: PreviewLoadResult): void {
  const primaryFeatures = demo.renderKind === "lines" ? [] : result.features;
  hosts.exploration.context.setFeatures(primaryFeatures, { colorField: "preview_class" });
  hosts.exploration.context.setVisualization(buildVisualization(demo, state.theme), { actorId: "showcase" });
  applyMapCamera(hosts.exploration, demo);
  syncRoadsOverlay(hosts.mapEl, demo, result.features);

  const countText = `${result.features.length.toLocaleString()} live features · ${result.durationMs} ms`;
  setPreviewPill(result.fallbackNotice ? "warn" : "ok", demo.regionLabel, countText);
  setBannerNotice(result.fallbackNotice ?? null);
}

async function selectDemo(demoId: string, hosts: StageHosts): Promise<void> {
  const demo = getDemoById(demoId);
  state.activeId = demo.id;
  syncDirectoryAndPlate(demo);
  applyMapCamera(hosts.exploration, demo);

  const cached = state.previews.get(demo.id);
  if (cached) {
    pushPreviewToMap(hosts, demo, cached);
    return;
  }

  state.previewController?.abort();
  const controller = new AbortController();
  state.previewController = controller;
  const runId = ++state.previewRunId;
  setPreviewPill("pending", demo.regionLabel, "Streaming live preview…");
  setBannerNotice(null);

  try {
    const result = await loadDemoPreview(SERVER, demo, controller.signal);
    if (runId !== state.previewRunId || controller.signal.aborted) return;
    state.previews.set(demo.id, result);
    pushPreviewToMap(hosts, demo, result);
  } catch (err) {
    if (runId !== state.previewRunId || controller.signal.aborted) return;
    const msg = err instanceof Error ? err.message : String(err);
    setPreviewPill("error", demo.regionLabel, "Preview unavailable");
    setBannerNotice(`Live map preview failed (${msg}). You can retry or launch ${demo.title} directly.`);
  }
}

async function runAllProbes(): Promise<void> {
  state.probeController?.abort();
  const controller = new AbortController();
  state.probeController = controller;
  const runId = ++state.probeRunId;
  state.probes.clear();
  updateMastheadStatus(state.probes);
  renderProvenanceTable(state.probes);
  syncDirectoryAndPlate(getDemoById(state.activeId));

  await Promise.all(
    SHOWCASE_DEMOS.map(async (demo) => {
      const result = await probeDemoEndpoints(SERVER, demo, controller.signal);
      if (runId !== state.probeRunId || controller.signal.aborted) return;
      state.probes.set(demo.id, result);
      updateMastheadStatus(state.probes);
      renderProvenanceTable(state.probes);
      renderDirectory({ demos: visibleDemos(), activeId: state.activeId, theme: state.theme, probes: state.probes });
      if (demo.id === state.activeId) renderPlateTelemetry(result);
    }),
  );
}

function applyTheme(next: ThemeMode, hosts: StageHosts): void {
  state.theme = next;
  document.documentElement.setAttribute("data-honua-theme", next);
  hosts.exploration.setAttribute("theme", next);
  hosts.exploration.context.setBasemap(next === "dark" ? "dark" : "paper", { actorId: "showcase" });

  const toggle = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  const moon = document.querySelector<SVGElement>('[data-theme-icon="moon"]');
  const sun = document.querySelector<SVGElement>('[data-theme-icon="sun"]');
  if (toggle) {
    toggle.setAttribute("aria-pressed", String(next === "dark"));
    toggle.setAttribute("aria-label", next === "dark" ? "Switch to light theme" : "Switch to dark theme");
  }
  moon?.toggleAttribute("hidden", next === "dark");
  sun?.toggleAttribute("hidden", next !== "dark");

  const active = getDemoById(state.activeId);
  hosts.exploration.context.setVisualization(buildVisualization(active, next), { actorId: "showcase" });
  syncDirectoryAndPlate(active);
  const cached = state.previews.get(active.id);
  if (cached) syncRoadsOverlay(hosts.mapEl, active, cached.features);
}

function wireProvenancePopover(): void {
  const trigger = document.querySelector<HTMLButtonElement>("[data-provenance-btn]");
  const popover = document.querySelector<HTMLElement>("#provenance-popover");
  const closeBtn = document.querySelector<HTMLButtonElement>("[data-provenance-close]");
  if (!trigger || !popover) return;

  const openPopover = () => {
    popover.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
  };
  const closePopover = () => {
    popover.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  };
  trigger.addEventListener("click", () => {
    if (popover.hidden) openPopover();
    else closePopover();
  });
  closeBtn?.addEventListener("click", closePopover);
  document.addEventListener("click", (ev) => {
    if (popover.hidden) return;
    const target = ev.target as Node | null;
    if (target && !popover.contains(target) && !trigger.contains(target)) closePopover();
  });
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !popover.hidden) {
      closePopover();
      trigger.focus();
    }
  });
}

function wireNavigation(hosts: StageHosts): void {
  document.querySelector<HTMLUListElement>("[data-atlas-list]")?.addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-demo-id]");
    if (btn?.dataset.demoId) void selectDemo(btn.dataset.demoId, hosts);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-group-tab]").forEach((tab) => {
    tab.addEventListener("click", () => {
      state.activeGroup = (tab.dataset.groupTab ?? "all") as DemoGroup;
      document.querySelectorAll<HTMLButtonElement>("[data-group-tab]").forEach((el) => {
        el.setAttribute("aria-pressed", String(el === tab));
      });
      const list = visibleDemos();
      if (!list.some((item) => item.id === state.activeId) && list[0]) void selectDemo(list[0].id, hosts);
      else renderDirectory({ demos: list, activeId: state.activeId, theme: state.theme, probes: state.probes });
    });
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
    const list = visibleDemos();
    if (list.length === 0) return;
    ev.preventDefault();
    const current = list.findIndex((item) => item.id === state.activeId);
    const delta = ev.key === "ArrowDown" ? 1 : -1;
    const next = list[(Math.max(0, current) + delta + list.length) % list.length];
    void selectDemo(next.id, hosts);
  });
}

function syncServerHostLink(): void {
  const host = new URL(SERVER).host;
  for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-server-link]")) {
    link.href = SERVER;
    link.textContent = host;
  }
}

function boot(): void {
  ensureHonuaTheme();
  registerHonuaSource(PREVIEW_SOURCE_ID, []);
  defineHonuaElements();
  syncServerHostLink();

  const exploration = document.querySelector<HonuaExplorationElement>("honua-exploration");
  const mapEl = document.querySelector<HonuaMapElement>("honua-map");
  if (!exploration) return;
  const hosts: StageHosts = { exploration, mapEl };

  mapEl?.addEventListener("honua-style-ready", () => {
    const active = getDemoById(state.activeId);
    const cached = state.previews.get(active.id);
    if (cached) pushPreviewToMap(hosts, active, cached);
  });
  document.querySelector<HTMLButtonElement>("[data-theme-toggle]")?.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark", hosts);
  });
  document.querySelector<HTMLButtonElement>("[data-refresh-probes]")?.addEventListener("click", () => {
    state.previews.clear();
    void runAllProbes();
    void selectDemo(state.activeId, hosts);
  });
  document.querySelector<HTMLButtonElement>("[data-retry-preview]")?.addEventListener("click", () => {
    state.previews.delete(state.activeId);
    void selectDemo(state.activeId, hosts);
  });

  wireProvenancePopover();
  wireNavigation(hosts);
  syncDirectoryAndPlate(getDemoById(state.activeId));
  void runAllProbes();
  void selectDemo(state.activeId, hosts);
}

boot();
