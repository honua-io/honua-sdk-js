import { createHonua, escapeHtml } from "@honua/sdk";
import type { HonuaClient, MountedMap, VisualizationPreset } from "@honua/sdk";
import type { BBox, Feature, FeatureCollection, Geometry } from "geojson";
import {
  DEFAULT_HEATMAP_PALETTE,
  bboxFromCenterZoom,
  buildBlankBasemapStyle,
  buildPresetFromAttributes,
  clipFeaturesByLng,
  computeAutoBreaks,
  computeNumericMinMax,
  extractNumericValue,
  groupCategoriesWithOverflow,
  prefersReducedMotion,
  resolveBasemapPalette,
  resolveBasemapStyleSpec,
  resolveChoroplethColor,
  resolveNullColor,
  resolveProportionalRadius,
  resolveUiPalette,
} from "../carto.js";
import { getRegisteredHonuaSource } from "../context-protocol.js";
import { createExplorationContext, getFeatureId } from "../context.js";
import { ICONS, formatCellValue, formatLabel, interpolateFeatureTemplate, parseCsvList } from "../format.js";
import { parseDeclarativeActionString } from "../interactions.js";
import type { CameraState, ExplorationSnapshot, LayerEntry } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";

type HonuaMapLike = MountedMap["map"];

function ensureMapLibreWorkerUrl(maplibre: {
  getWorkerUrl?: () => string;
  setWorkerUrl?: (url: string) => void;
}): void {
  if (typeof maplibre.setWorkerUrl !== "function") return;
  if (typeof maplibre.getWorkerUrl === "function" && maplibre.getWorkerUrl()) return;
  try {
    const workerUrl = new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href;
    if (workerUrl && /^(?:https?:|blob:|data:|\/)/.test(workerUrl)) {
      maplibre.setWorkerUrl(workerUrl);
    }
  } catch {
    // Ignore when bundler/runtime does not expose separate maplibre-gl v6 worker asset.
  }
}

function parseCenter(attr: string | null): [number, number] | null {
  if (!attr) return null;
  const parts = attr.split(",").map((s) => Number(s.trim()));
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return [parts[0], parts[1]];
  }
  return null;
}

function computeBBox(features: readonly Feature[]): BBox | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const visit = (coords: unknown): void => {
    if (!Array.isArray(coords) || coords.length === 0) return;
    if (typeof coords[0] === "number" && typeof coords[1] === "number") {
      if (coords[0] < minX) minX = coords[0];
      if (coords[1] < minY) minY = coords[1];
      if (coords[0] > maxX) maxX = coords[0];
      if (coords[1] > maxY) maxY = coords[1];
      return;
    }
    for (const c of coords) visit(c);
  };
  for (const f of features) {
    if (f.geometry && "coordinates" in f.geometry) {
      visit(f.geometry.coordinates);
    }
  }
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
}

function computeGeometryCentroid(geom: Geometry): [number, number] | null {
  if (geom.type === "Point") return [geom.coordinates[0], geom.coordinates[1]];
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const visit = (coords: unknown): void => {
    if (!Array.isArray(coords) || coords.length === 0) return;
    if (typeof coords[0] === "number" && typeof coords[1] === "number") {
      if (coords[0] < minX) minX = coords[0];
      if (coords[1] < minY) minY = coords[1];
      if (coords[0] > maxX) maxX = coords[0];
      if (coords[1] > maxY) maxY = coords[1];
      return;
    }
    for (const c of coords) visit(c);
  };
  if ("coordinates" in geom) visit(geom.coordinates);
  return Number.isFinite(minX) ? [(minX + maxX) / 2, (minY + maxY) / 2] : null;
}

function geometryForPreset(geom: Geometry, viz: VisualizationPreset | null): Geometry {
  if (!viz) return geom;
  if (
    (viz.kind === "proportional-symbol" || viz.kind === "heatmap" || viz.kind === "cluster") &&
    (geom.type === "Polygon" || geom.type === "MultiPolygon")
  ) {
    const c = computeGeometryCentroid(geom);
    if (c) return { type: "Point", coordinates: c };
  }
  return geom;
}

function findFirstLabelLayerId(map: HonuaMapLike): string | undefined {
  const layers = map.getStyle?.()?.layers;
  if (!Array.isArray(layers)) return undefined;
  for (const layer of layers) {
    if (!layer || typeof layer.id !== "string") continue;
    if (layer.id === "honua-satellite-labels") {
      return layer.id;
    }
    if (layer.type === "symbol") {
      const layout = layer.layout as Record<string, unknown> | undefined;
      if (layout && "text-field" in layout) {
        return layer.id;
      }
    }
  }
  return undefined;
}

/**
 * Applies a `CameraState` to a MapLibre-compatible map instance while respecting
 * `prefers-reduced-motion: reduce` (using instant `jumpTo` / `duration: 0` instead of animated `flyTo`).
 */
export function applyMapCamera(map: HonuaMapLike, cam: CameraState, reducedMotion = prefersReducedMotion()): void {
  const instant = reducedMotion || cam.duration === 0;
  if (cam.bounds) {
    map.fitBounds?.(
      [
        [cam.bounds[0], cam.bounds[1]],
        [cam.bounds[2], cam.bounds[3]],
      ],
      { padding: 48, maxZoom: cam.zoom ?? 15, duration: instant ? 0 : (cam.duration ?? 550) },
    );
    return;
  }
  const opts: Record<string, unknown> = {};
  if (cam.center) opts.center = [cam.center[0], cam.center[1]];
  if (cam.zoom !== undefined) opts.zoom = cam.zoom;
  if (cam.pitch !== undefined) opts.pitch = cam.pitch;
  if (cam.bearing !== undefined) opts.bearing = cam.bearing;

  if (instant) {
    if (typeof map.jumpTo === "function") {
      map.jumpTo(opts);
    } else {
      map.easeTo?.({ ...opts, duration: 0 });
    }
    return;
  }

  const animOpts = { ...opts, duration: cam.duration ?? 550 };
  if (typeof map.flyTo === "function") {
    map.flyTo(animOpts);
  } else {
    map.easeTo?.(animOpts);
  }
}

function buildLocalMapStyle(basemap: string): Record<string, unknown> {
  return buildBlankBasemapStyle(basemap);
}

function detectWebGLSupport(): boolean {
  if (typeof document === "undefined") return false;
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) return false;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    return Boolean(gl);
  } catch {
    return false;
  }
}

/**
 * `<honua-map>` — Declarative interactive map bound to `<honua-exploration>` (or standalone via `source`).
 * - Publishes debounced viewport `extent: BBox` on pan/zoom with `actorId` self-echo suppression
 * - Reactively applies context `camera`, `visualization` (all 5 presets), `basemap`, and `swipe` state
 * - Renders via MapLibre GL when WebGL + `maplibre-gl` are available, with a full interactive SVG fallback.
 */
export class HonuaMapElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "source",
    "center",
    "zoom",
    "pitch",
    "bearing",
    "basemap",
    "basemap-switcher",
    "preset",
    "field",
    "breaks",
    "classification",
    "unit",
    "palette",
    "filter-mode",
    "popup-fields",
    "popup-title",
    "tooltip",
    "color-field",
    "on-select",
    ...HONUA_COUPLING_ATTRIBUTES,
    "for",
    "exploration",
    "map",
  ] as const;

  private shellEl: HTMLDivElement | null = null;
  private canvasHostEl: HTMLDivElement | null = null;
  private swipeOverlayEl: HTMLDivElement | null = null;
  private popupEl: HTMLDivElement | null = null;
  private tooltipEl: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private maplibreInstance: HonuaMapLike | null = null;
  private mapReady = false;
  private useSvgFallback = false;
  private svgZoom = 1;
  private svgPanX = 0;
  private svgPanY = 0;
  private svgExplicitBBox: BBox | null = null;
  private standaloneClient: HonuaClient | null = null;
  private lastSnapshot: ExplorationSnapshot | null = null;
  private mapInitStarted = false;
  private usedOfflineStyleFallback = false;
  private hasCompletedInitialLoad = false;
  private lastRenderedBasemap: string | null = null;
  private lastAppliedCameraSeq = -1;
  private lastPrimaryVizKey = "";
  private primaryClustered = false;
  private primaryLayerIds: string[] = [];
  private boundInteractiveLayers = new Set<string>();
  private extentDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private initialPresetApplied = false;

  constructor() {
    super("map");
  }

  get map(): HonuaMapLike | null {
    return this.maplibreInstance;
  }

  get filterMode(): "dim" | "hide" {
    return this.getAttribute("filter-mode") === "hide" ? "hide" : "dim";
  }

  protected override subscribeSelfEcho(): boolean {
    return true;
  }

  /** Repaints MapLibre background & context layers (or SVG fallback) immediately after a theme/basemap toggle. */
  syncTheme(): void {
    const snap = this.lastSnapshot ?? this.explorationContext?.getSnapshot();
    if (!snap) return;
    if (this.useSvgFallback) {
      this.renderSvgMap(snap);
      return;
    }
    this.applyBasemapPaint(snap);
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "basemap") {
      if (newValue && this.explorationContext) {
        this.explorationContext.setBasemap(newValue, { actorId: this.actorId });
      }
      this.syncTheme();
    } else if (
      name === "preset" ||
      name === "field" ||
      name === "breaks" ||
      name === "palette" ||
      name === "classification" ||
      name === "unit"
    ) {
      this.applyAttributePreset();
    } else if (name === "filter-mode") {
      const snap = this.lastSnapshot ?? this.explorationContext?.getSnapshot();
      if (snap) this.render(snap);
    }
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override onConnected(): void {
    this.ensureDom();
    const onSelectAttr = this.getAttribute("on-select");
    if (onSelectAttr && this.explorationContext) {
      this.explorationContext.addRules(parseDeclarativeActionString("feature.selected", onSelectAttr, this.actorId));
    }

    const colorField = this.getAttribute("color-field");
    if (colorField && this.explorationContext) {
      this.explorationContext.setColorField(colorField, { actorId: this.actorId });
    }

    const basemapAttr = this.getAttribute("basemap");
    if (basemapAttr && this.explorationContext) {
      this.explorationContext.setBasemap(basemapAttr, { actorId: this.actorId });
    }

    // Standalone `<honua-map source="...">` outside `<honua-exploration>`
    if (!this.explorationContext && this.getAttribute("source")) {
      const localCtx = createExplorationContext({
        sourceId: this.getAttribute("source") ?? "map",
        colorField: colorField ?? undefined,
      });
      this.context = localCtx;
      void this.hydrateStandaloneSource(localCtx, this.getAttribute("source")!);
    }

    this.applyAttributePreset();
    void this.initMapRenderer();
  }

  protected override onDisconnected(): void {
    if (this.extentDebounceTimer) {
      clearTimeout(this.extentDebounceTimer);
      this.extentDebounceTimer = null;
    }
    if (this.maplibreInstance) {
      try {
        this.maplibreInstance.remove?.();
      } catch {
        // ignore remove errors
      }
      this.maplibreInstance = null;
    }
    this.mapReady = false;
    this.mapInitStarted = false;
    this.primaryLayerIds = [];
    this.primaryClustered = false;
    this.lastPrimaryVizKey = "";
    this.boundInteractiveLayers.clear();
    if (this.standaloneClient) {
      void this.standaloneClient.dispose();
      this.standaloneClient = null;
    }
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    this.lastSnapshot = snapshot;
    this.ensureDom();

    if (!this.initialPresetApplied && this.getAttribute("preset") && snapshot.allFeatures.length > 0) {
      this.applyAttributePreset();
    }

    if (this.followsSlice("camera")) {
      this.applyCameraFromSnapshot(snapshot);
    }
    this.updateStatus(snapshot);
    this.updatePopup(snapshot);
    this.updateSwipeOverlay(snapshot);

    if (this.useSvgFallback) {
      this.renderSvgMap(snapshot);
      return;
    }

    if (this.mapReady && this.maplibreInstance) {
      this.applyBasemapPaint(snapshot);
      this.syncMapLibreLayers(snapshot);
    }
  }

  private applyAttributePreset(): void {
    const presetAttr = this.getAttribute("preset");
    if (!presetAttr || !this.explorationContext) return;
    const snap = this.explorationContext.getSnapshot();
    const preset = buildPresetFromAttributes(
      presetAttr,
      this.getAttribute("field") ?? snap.colorField,
      snap.allFeatures,
      this.getAttribute("breaks"),
      this.getAttribute("palette"),
      snap.categoryColors,
      this.getAttribute("classification"),
      this.getAttribute("unit"),
    );
    if (preset) {
      this.initialPresetApplied = snap.allFeatures.length > 0;
      this.explorationContext.setVisualization(preset, { actorId: this.actorId });
    }
  }

  private resolveBasemapKey(snapshot?: ExplorationSnapshot | null): string {
    const ctxBasemap = snapshot?.basemap;
    if (ctxBasemap && ctxBasemap !== "daylight") return ctxBasemap;
    const attrBasemap = this.getAttribute("basemap");
    if (attrBasemap) return attrBasemap;
    const hostTheme = this.closest("[theme],[data-honua-theme]");
    const hostAttr = hostTheme?.getAttribute("theme") ?? hostTheme?.getAttribute("data-honua-theme");
    if (hostAttr === "dark") return "dark";
    return ctxBasemap ?? "daylight";
  }

  private applyBasemapPaint(snapshot: ExplorationSnapshot): void {
    if (!this.mapReady || !this.maplibreInstance) return;
    const basemap = this.resolveBasemapKey(snapshot);
    if (this.lastRenderedBasemap === basemap) return;
    this.lastRenderedBasemap = basemap;
    const mapAny = this.maplibreInstance as HonuaMapLike & { setStyle?: (style: unknown) => void };
    if (!this.usedOfflineStyleFallback && typeof mapAny.setStyle === "function") {
      this.mapReady = false;
      this.primaryLayerIds = [];
      this.boundInteractiveLayers.clear();
      this.lastPrimaryVizKey = "";
      this.primaryClustered = false;
      mapAny.setStyle(resolveBasemapStyleSpec(basemap));
      return;
    }
    const pal = resolveBasemapPalette(basemap);
    this.maplibreInstance.setPaintProperty?.("honua-bg", "background-color", pal.bg);
    for (const layer of snapshot.layers) {
      if (layer.kind === "context") {
        const srcId = `honua-ctx-${layer.id}`;
        if (this.maplibreInstance.getLayer?.(`${srcId}-fill`)) {
          this.maplibreInstance.setPaintProperty?.(`${srcId}-fill`, "fill-color", pal.land);
        }
        if (this.maplibreInstance.getLayer?.(`${srcId}-line`)) {
          this.maplibreInstance.setPaintProperty?.(`${srcId}-line`, "line-color", pal.stroke);
        }
      }
    }
  }

  private applyCameraFromSnapshot(snapshot: ExplorationSnapshot, forceInstant = false): void {
    const cam: CameraState | null = snapshot.camera;
    if (!cam || cam.seq === undefined || cam.seq === this.lastAppliedCameraSeq) return;

    if (this.maplibreInstance && this.mapReady) {
      this.lastAppliedCameraSeq = cam.seq;
      applyMapCamera(this.maplibreInstance, cam, forceInstant || prefersReducedMotion());
      return;
    }

    // While MapLibre is still loading asynchronously, defer applying camera until `load`
    // so we never publish a stale SVG estimate or drop the initial camera command.
    if (!this.useSvgFallback) {
      return;
    }

    this.lastAppliedCameraSeq = cam.seq;
    // SVG fallback: compute & publish resulting viewport bbox immediately
    if (cam.bounds) {
      const padX = Math.max(0.01, (cam.bounds[2] - cam.bounds[0]) * 0.25);
      const padY = Math.max(0.01, (cam.bounds[3] - cam.bounds[1]) * 0.25);
      const padded: BBox = [cam.bounds[0] - padX, cam.bounds[1] - padY, cam.bounds[2] + padX, cam.bounds[3] + padY];
      this.svgExplicitBBox = padded;
      this.svgZoom = 1;
      this.svgPanX = 0;
      this.svgPanY = 0;
      if (this.canPublish("extent")) {
        this.explorationContext?.setExtent(padded, this.actorId);
      }
    } else if (cam.center) {
      const z = cam.zoom ?? 11;
      const bbox = bboxFromCenterZoom(cam.center, z);
      this.svgExplicitBBox = bbox;
      this.svgZoom = 1;
      this.svgPanX = 0;
      this.svgPanY = 0;
      if (this.canPublish("extent")) {
        this.explorationContext?.setExtent(bbox, this.actorId);
      }
    }
  }

  private schedulePublishExtent(): void {
    if (this.extentDebounceTimer) clearTimeout(this.extentDebounceTimer);
    this.extentDebounceTimer = setTimeout(() => {
      this.extentDebounceTimer = null;
      this.publishCurrentMapLibreExtent();
    }, 110);
  }

  private publishCurrentMapLibreExtent(): void {
    const map = this.maplibreInstance;
    if (!map || !this.explorationContext || !this.canPublish("extent")) return;
    const bounds = map.getBounds?.();
    const sw = bounds?.getSouthWest?.();
    const ne = bounds?.getNorthEast?.();
    if (!sw || !ne) return;
    const bbox: BBox = [sw.lng, sw.lat, ne.lng, ne.lat];
    this.explorationContext.setExtent(bbox, this.actorId);
  }

  private fallbackToSvg(failedMap?: HonuaMapLike | null): void {
    if (this.useSvgFallback) return;
    this.useSvgFallback = true;
    this.mapReady = false;
    this.boundInteractiveLayers.clear();
    const target = failedMap ?? this.maplibreInstance;
    if (target) {
      try {
        target.remove?.();
      } catch {
        // ignore remove errors during fallback
      }
      if (this.maplibreInstance === target) {
        this.maplibreInstance = null;
      }
    }
    const snap = this.lastSnapshot ?? this.explorationContext?.getSnapshot();
    if (snap) {
      this.updateStatus(snap);
      this.renderSvgMap(snap);
    }
  }

  protected override renderDisconnected(): void {
    this.ensureDom();
  }

  private ensureDom(): void {
    if (this.shellEl) return;
    const slottedChildren = Array.from(this.children);
    this.innerHTML = "";

    const shell = document.createElement("div");
    shell.className = "honua-map-shell";

    const canvasHost = document.createElement("div");
    canvasHost.className = "honua-map-canvas";
    shell.appendChild(canvasHost);

    const swipeOverlay = document.createElement("div");
    swipeOverlay.className = "honua-map-swipe-overlay";
    swipeOverlay.hidden = true;
    shell.appendChild(swipeOverlay);

    const overlaySlots: Record<string, HTMLDivElement> = {
      "top-left": document.createElement("div"),
      "top-right": document.createElement("div"),
      "bottom-left": document.createElement("div"),
      "bottom-right": document.createElement("div"),
    };
    for (const [pos, el] of Object.entries(overlaySlots)) {
      el.className = `honua-map-overlay honua-map-overlay-${pos}`;
      shell.appendChild(el);
    }

    let hasChildBasemapSwitcher = false;
    for (const child of slottedChildren) {
      if (child.tagName.toLowerCase() === "honua-basemap-switcher") {
        hasChildBasemapSwitcher = true;
      }
      const requested = (child.getAttribute("slot") ?? child.getAttribute("position") ?? "top-left")
        .trim()
        .toLowerCase();
      const targetSlot = overlaySlots[requested] ?? overlaySlots["top-left"];
      targetSlot.appendChild(child);
    }

    const basemapSwitcherAttr = this.getAttribute("basemap-switcher");
    if (
      this.hasAttribute("basemap-switcher") &&
      basemapSwitcherAttr !== "false" &&
      basemapSwitcherAttr !== "0" &&
      !hasChildBasemapSwitcher
    ) {
      const switcher = document.createElement("honua-basemap-switcher");
      if (basemapSwitcherAttr && basemapSwitcherAttr !== "true" && basemapSwitcherAttr !== "") {
        switcher.setAttribute("presets", basemapSwitcherAttr);
      }
      overlaySlots["top-left"].appendChild(switcher);
    }

    const hud = document.createElement("div");
    hud.className = "honua-map-hud";
    hud.innerHTML = `
      <button type="button" class="honua-btn" data-map-action="zoom-in" aria-label="Zoom in">${ICONS.plus}</button>
      <button type="button" class="honua-btn" data-map-action="zoom-out" aria-label="Zoom out">${ICONS.minus}</button>
      <button type="button" class="honua-btn" data-map-action="fit" aria-label="Reset view">${ICONS.fit}</button>
    `;
    hud.addEventListener("click", (ev) => {
      const btn = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>("button[data-map-action]");
      if (!btn) return;
      const action = btn.dataset.mapAction;
      if (action === "zoom-in") this.zoomBy(1);
      else if (action === "zoom-out") this.zoomBy(-1);
      else if (action === "fit") this.fitToData();
    });
    shell.appendChild(hud);

    const popup = document.createElement("div");
    popup.className = "honua-map-popup";
    popup.hidden = true;
    shell.appendChild(popup);

    const tooltip = document.createElement("div");
    tooltip.className = "honua-map-tooltip";
    tooltip.hidden = true;
    shell.appendChild(tooltip);

    const status = document.createElement("div");
    status.className = "honua-map-status";
    status.textContent = "Loading map…";
    shell.appendChild(status);

    this.appendChild(shell);
    this.shellEl = shell;
    this.canvasHostEl = canvasHost;
    this.swipeOverlayEl = swipeOverlay;
    this.popupEl = popup;
    this.tooltipEl = tooltip;
    this.statusEl = status;
  }

  private updateSwipeOverlay(snapshot: ExplorationSnapshot): void {
    if (!this.swipeOverlayEl) return;
    const swipe = snapshot.swipe;
    if (!swipe || !swipe.active) {
      this.swipeOverlayEl.hidden = true;
      return;
    }
    const beforeLabel = snapshot.layers.find((l) => l.id === swipe.beforeLayerId)?.label ?? swipe.beforeLayerId;
    const afterLabel = snapshot.layers.find((l) => l.id === swipe.afterLayerId)?.label ?? swipe.afterLayerId;
    this.swipeOverlayEl.hidden = false;
    this.swipeOverlayEl.innerHTML = `
      <div class="honua-swipe-divider" style="left:${swipe.position}%">
        <span class="honua-swipe-badge honua-swipe-badge-before">${escapeHtml(beforeLabel)}</span>
        <span class="honua-swipe-handle" aria-hidden="true">↔</span>
        <span class="honua-swipe-badge honua-swipe-badge-after">${escapeHtml(afterLabel)}</span>
      </div>
    `;
  }

  private async hydrateStandaloneSource(
    ctx: ReturnType<typeof createExplorationContext>,
    sourceName: string,
  ): Promise<void> {
    const reg = getRegisteredHonuaSource(sourceName);
    if (reg) {
      if ("query" in reg && typeof reg.query === "function") {
        await ctx.attachSource(reg);
      } else if ("features" in reg) {
        if (reg.layers) {
          for (const l of reg.layers) ctx.registerLayer(l);
        }
        ctx.setFeatures(reg.features, {
          sourceId: reg.id ?? sourceName,
          fields: reg.fields,
          capabilities: reg.capabilities,
          colorField: reg.colorField ?? this.getAttribute("color-field") ?? undefined,
        });
      }
      return;
    }

    this.standaloneClient = createHonua();
    try {
      const src = await this.standaloneClient.open(sourceName);
      await ctx.attachSource(src, { colorField: this.getAttribute("color-field") ?? undefined });
    } catch (err) {
      ctx.notify({
        severity: "error",
        title: "Map source failed",
        detail: err instanceof Error ? err.message : String(err),
      });
    }
  }

  private async initMapRenderer(): Promise<void> {
    if (this.mapInitStarted || !this.canvasHostEl) return;
    this.mapInitStarted = true;

    if (!detectWebGLSupport()) {
      this.useSvgFallback = true;
      if (this.lastSnapshot) this.renderSvgMap(this.lastSnapshot);
      return;
    }

    try {
      const mod = await import("maplibre-gl").catch(() => null);
      const maplibre = (mod as any)?.default ?? mod;
      if (!maplibre || typeof maplibre.Map !== "function" || !this.isConnected) {
        this.useSvgFallback = true;
        if (this.lastSnapshot) this.renderSvgMap(this.lastSnapshot);
        return;
      }

      ensureMapLibreWorkerUrl(maplibre);

      const basemapKey = this.resolveBasemapKey(this.lastSnapshot);
      this.lastRenderedBasemap = basemapKey;
      const style = resolveBasemapStyleSpec(basemapKey);
      const center = parseCenter(this.getAttribute("center")) ?? [-156.45, 20.82];
      const zoomAttr = Number(this.getAttribute("zoom"));
      const zoom = Number.isFinite(zoomAttr) && this.getAttribute("zoom") !== null ? zoomAttr : 10;
      const pitchAttr = Number(this.getAttribute("pitch"));
      const bearingAttr = Number(this.getAttribute("bearing"));

      const map: HonuaMapLike = new maplibre.Map({
        container: this.canvasHostEl,
        style,
        center,
        zoom,
        ...(Number.isFinite(pitchAttr) && this.getAttribute("pitch") !== null ? { pitch: pitchAttr } : {}),
        ...(Number.isFinite(bearingAttr) && this.getAttribute("bearing") !== null ? { bearing: bearingAttr } : {}),
        attributionControl: false,
      });

      this.maplibreInstance = map;
      try {
        const mapWithControls = map as HonuaMapLike & {
          addControl?: (ctrl: unknown, pos?: string) => void;
        };
        if (typeof mapWithControls.addControl === "function") {
          if (typeof maplibre.ScaleControl === "function") {
            mapWithControls.addControl(new maplibre.ScaleControl({ maxWidth: 110, unit: "imperial" }), "bottom-right");
          }
          if (typeof maplibre.AttributionControl === "function") {
            mapWithControls.addControl(new maplibre.AttributionControl({ compact: true }), "bottom-right");
          }
        }
      } catch {
        // Ignore optional controls on minimal mock map instances.
      }

      const handleStyleReady = () => {
        if (!this.isConnected || this.useSvgFallback) return;
        this.mapReady = true;
        this.primaryLayerIds = [];
        this.boundInteractiveLayers.clear();
        this.lastPrimaryVizKey = "";
        this.primaryClustered = false;
        const snap = this.lastSnapshot ?? this.explorationContext?.getSnapshot();
        if (snap) {
          this.syncMapLibreLayers(snap);
          if (!this.hasCompletedInitialLoad) {
            this.hasCompletedInitialLoad = true;
            if (snap.camera && snap.camera.seq !== this.lastAppliedCameraSeq) {
              this.applyCameraFromSnapshot(snap, true);
            } else if (!this.getAttribute("center")) {
              this.fitToData(true);
            }
            this.publishCurrentMapLibreExtent();
          }
          const fresh = this.explorationContext?.getSnapshot() ?? snap;
          this.lastSnapshot = fresh;
          this.updateStatus(fresh);
        }
      };

      map.on?.("style.load", handleStyleReady);
      map.on?.("load", () => {
        if (!this.mapReady) handleStyleReady();
      });

      map.on?.("moveend", () => {
        if (!this.isConnected || !this.mapReady) return;
        this.schedulePublishExtent();
        if (this.lastSnapshot?.swipe?.active) {
          this.syncMapLibreLayers(this.lastSnapshot);
        }
      });

      map.on?.("resize", () => {
        if (!this.isConnected || !this.mapReady) return;
        this.schedulePublishExtent();
      });

      map.on?.("click", (ev: any) => {
        if (!ev?.lngLat) return;
        this.dispatchEvent(
          new CustomEvent("honua:map-click", {
            bubbles: true,
            composed: true,
            detail: {
              lngLat: [Number(ev.lngLat.lng), Number(ev.lngLat.lat)] as [number, number],
              point: ev.point ? ([Number(ev.point.x), Number(ev.point.y)] as [number, number]) : undefined,
            },
          }),
        );
      });

      map.on?.("error", () => {
        if (!this.mapReady && this.isConnected) {
          const mapAny = map as HonuaMapLike & { setStyle?: (style: unknown) => void };
          if (!this.usedOfflineStyleFallback && typeof mapAny.setStyle === "function") {
            this.usedOfflineStyleFallback = true;
            try {
              mapAny.setStyle(buildLocalMapStyle(this.lastRenderedBasemap ?? "daylight"));
              return;
            } catch {
              // Fall through to SVG fallback if WebGL style switch also fails.
            }
          }
          this.fallbackToSvg(map);
        }
      });
    } catch {
      this.fallbackToSvg();
    }
  }

  private resolveSwipeSplitLng(position: number): number | null {
    const map = this.maplibreInstance;
    if (!map) return null;
    const width = this.canvasHostEl?.clientWidth ?? 800;
    const height = this.canvasHostEl?.clientHeight ?? 520;
    if (typeof map.unproject === "function") {
      try {
        const pt = map.unproject([(width * position) / 100, height / 2]);
        if (pt && Number.isFinite(pt.lng)) return pt.lng;
      } catch {
        // fall back to bounds interpolation
      }
    }
    const bounds = map.getBounds?.();
    const sw = bounds?.getSouthWest?.();
    const ne = bounds?.getNorthEast?.();
    if (sw && ne) {
      return sw.lng + ((ne.lng - sw.lng) * position) / 100;
    }
    return null;
  }

  private syncMapLibreLayers(snapshot: ExplorationSnapshot): void {
    const map = this.maplibreInstance;
    if (!map || !this.mapReady) return;
    const basemap = this.resolveBasemapKey(snapshot);
    const pal = resolveBasemapPalette(basemap);
    const swipe = snapshot.swipe?.active ? snapshot.swipe : null;
    const splitLng = swipe ? this.resolveSwipeSplitLng(swipe.position) : null;

    // 1. Sync context / overlay / zone layers (underneath primary data)
    for (const layer of snapshot.layers) {
      if (layer.kind === "primary" || !layer.features) continue;
      const srcId = `honua-ctx-${layer.id}`;
      let sourceFeatures = layer.features;
      if (swipe && splitLng !== null) {
        if (layer.id === swipe.beforeLayerId) {
          sourceFeatures = clipFeaturesByLng(layer.features, splitLng, "left");
        } else if (layer.id === swipe.afterLayerId) {
          sourceFeatures = clipFeaturesByLng(layer.features, splitLng, "right");
        }
      }
      const indexedFeatures = sourceFeatures.map((f, idx) => ({
        ...f,
        properties: {
          ...(f.properties ?? {}),
          __honuaLayerId: layer.id,
          __honuaLayerIndex: idx,
        },
      }));
      const fc: FeatureCollection = { type: "FeatureCollection", features: indexedFeatures };
      if (!map.getSource?.(srcId)) {
        const ctxLabelBeforeId = findFirstLabelLayerId(map);
        map.addSource?.(srcId, { type: "geojson", data: fc });
        if (layer.kind === "zone") {
          map.addLayer?.(
            {
              id: `${srcId}-fill`,
              type: "fill",
              source: srcId,
              filter: ["==", ["geometry-type"], "Polygon"],
              paint: {
                "fill-color": layer.color ?? "#f2555a",
                "fill-opacity": pal.dark ? 0.24 : 0.18,
              },
            },
            ctxLabelBeforeId,
          );
          map.addLayer?.(
            {
              id: `${srcId}-line`,
              type: "line",
              source: srcId,
              filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString", "MultiLineString"]]],
              paint: {
                "line-color": layer.color ?? "#f2555a",
                "line-width": 2,
                "line-dasharray": [3, 2],
              },
            },
            ctxLabelBeforeId,
          );
          map.addLayer?.({
            id: `${srcId}-point`,
            type: "circle",
            source: srcId,
            filter: ["==", ["geometry-type"], "Point"],
            paint: {
              "circle-radius": 7,
              "circle-color": layer.color ?? "#f2555a",
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": 2,
            },
          });
        } else {
          const isOverlay = layer.kind === "overlay";
          map.addLayer?.(
            {
              id: `${srcId}-fill`,
              type: "fill",
              source: srcId,
              filter: ["==", ["geometry-type"], "Polygon"],
              paint: {
                "fill-color": layer.color ?? pal.land,
                "fill-opacity": isOverlay ? 0.3 : 0.14,
              },
            },
            ctxLabelBeforeId,
          );
          map.addLayer?.(
            {
              id: `${srcId}-line`,
              type: "line",
              source: srcId,
              filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString", "MultiLineString"]]],
              paint: {
                "line-color": isOverlay ? (layer.color ?? pal.stroke) : pal.stroke,
                "line-width": isOverlay ? 2.2 : 1.3,
                ...(isOverlay ? { "line-dasharray": [4, 3] } : {}),
              },
            },
            ctxLabelBeforeId,
          );
          if (isOverlay) {
            map.addLayer?.({
              id: `${srcId}-point`,
              type: "circle",
              source: srcId,
              filter: ["==", ["geometry-type"], "Point"],
              paint: {
                "circle-radius": 7.5,
                "circle-color": layer.color ?? "#f59e0b",
                "circle-stroke-color": "#ffffff",
                "circle-stroke-width": 2,
              },
            });
          }
        }
      } else {
        map.getSource?.(srcId)?.setData?.(fc);
      }

      if (layer.interactive && !this.boundInteractiveLayers.has(layer.id)) {
        this.boundInteractiveLayers.add(layer.id);
        const layerId = layer.id;
        for (const lid of [`${srcId}-point`, `${srcId}-fill`, `${srcId}-line`]) {
          if (!map.getLayer?.(lid)) continue;
          map.on?.("click", lid, (ev: any) => {
            const hit = ev?.features?.[0];
            const idx = Number(hit?.properties?.__honuaLayerIndex);
            const currentLayer = this.lastSnapshot?.layers.find((l) => l.id === layerId);
            const original = Number.isInteger(idx) ? currentLayer?.features?.[idx] : hit;
            if (!original) return;
            this.dispatchEvent(
              new CustomEvent("honua:layer-click", {
                bubbles: true,
                composed: true,
                detail: {
                  layerId,
                  feature: original,
                  lngLat: ev?.lngLat ? ([Number(ev.lngLat.lng), Number(ev.lngLat.lat)] as [number, number]) : undefined,
                },
              }),
            );
          });
          map.on?.("mousemove", lid, () => {
            const canvas = map.getCanvas?.();
            if (canvas) canvas.style.cursor = "pointer";
          });
          map.on?.("mouseleave", lid, () => {
            const canvas = map.getCanvas?.();
            if (canvas) canvas.style.cursor = "";
          });
        }
      }

      const isSwipeLayer = swipe && (layer.id === swipe.beforeLayerId || layer.id === swipe.afterLayerId);
      const vis = layer.visible || isSwipeLayer ? "visible" : "none";
      for (const lid of [`${srcId}-fill`, `${srcId}-line`, `${srcId}-point`]) {
        if (map.getLayer?.(lid)) map.setLayoutProperty?.(lid, "visibility", vis);
      }
    }

    // 2. Sync primary interactive feature layer (supporting all 5 VisualizationPresets!)
    const primaryLayer = snapshot.layers.find((l) => l.kind === "primary");
    const primaryVisible = primaryLayer ? primaryLayer.visible : true;
    const primarySrcId = "honua-primary";
    const viz = snapshot.visualization;
    const wantCluster = viz?.kind === "cluster";
    const vizKey = `${JSON.stringify(viz ?? "default")}::${pal.dark ? "d" : "l"}`;

    const mapFeatures = this.followsSlice("filters") ? snapshot.features : snapshot.allFeatures;
    const isDimMode =
      this.followsSlice("filters") &&
      this.filterMode === "dim" &&
      viz?.kind !== "heatmap" &&
      viz?.kind !== "cluster" &&
      snapshot.features.length < snapshot.allFeatures.length;

    let activeFeatures = mapFeatures;
    let ghostFeatures: readonly Feature[] = [];
    if (isDimMode) {
      const matchedIds = new Set<string>();
      for (let i = 0; i < snapshot.features.length; i += 1) {
        matchedIds.add(getFeatureId(snapshot.features[i], i));
      }
      ghostFeatures = snapshot.allFeatures.filter((f, idx) => !matchedIds.has(getFeatureId(f, idx)));
    }

    if (swipe && splitLng !== null) {
      if (primaryLayer?.id === swipe.beforeLayerId) {
        activeFeatures = clipFeaturesByLng(activeFeatures, splitLng, "left");
        ghostFeatures = clipFeaturesByLng(ghostFeatures, splitLng, "left");
      } else if (primaryLayer?.id === swipe.afterLayerId) {
        activeFeatures = clipFeaturesByLng(activeFeatures, splitLng, "right");
        ghostFeatures = clipFeaturesByLng(ghostFeatures, splitLng, "right");
      }
    }

    const categoryColorMap = this.computeCategoryColorMap(snapshot);
    const ghostColor = pal.dark ? "#64748b" : "#94a3b8";

    // Draw ghost context underneath matched features so active data always reads on top
    const coloredFeatures = [
      ...ghostFeatures.map((f, idx) => {
        const fid = getFeatureId(f, idx);
        return {
          ...f,
          geometry: geometryForPreset(f.geometry, viz),
          properties: {
            ...(f.properties ?? {}),
            __honuaId: fid,
            __honuaColor: ghostColor,
            __honuaRadius: 4.5,
            __honuaSelected: 0,
            __honuaAlert: 0,
            __honuaGhost: 1,
          },
        };
      }),
      ...activeFeatures.map((f, idx) => {
        const fid = getFeatureId(f, idx);
        const color = this.resolveFeatureColor(f, snapshot, pal.dark, categoryColorMap);
        const radius = this.resolveFeatureRadius(f, snapshot);
        const isSelected = snapshot.selectedFeatureId === fid;
        const isAlert = Boolean((f.properties as Record<string, unknown> | null)?.inRestrictedZone);
        return {
          ...f,
          geometry: geometryForPreset(f.geometry, viz),
          properties: {
            ...(f.properties ?? {}),
            __honuaId: fid,
            __honuaColor: color,
            __honuaRadius: radius,
            __honuaSelected: isSelected ? 1 : 0,
            __honuaAlert: isAlert ? 1 : 0,
            __honuaGhost: 0,
          },
        };
      }),
    ];
    const primaryFc: FeatureCollection = { type: "FeatureCollection", features: coloredFeatures };

    const needsRebuild =
      !map.getSource?.(primarySrcId) || this.primaryClustered !== wantCluster || this.lastPrimaryVizKey !== vizKey;

    if (needsRebuild) {
      for (const lid of this.primaryLayerIds) {
        if (map.getLayer?.(lid)) map.removeLayer?.(lid);
      }
      this.primaryLayerIds = [];

      if (!map.getSource?.(primarySrcId) || this.primaryClustered !== wantCluster) {
        if (map.getSource?.(primarySrcId)) map.removeSource?.(primarySrcId);
        const clusterOpts =
          wantCluster && viz?.kind === "cluster"
            ? { cluster: true, clusterRadius: viz.radius ?? 48, clusterMaxZoom: viz.maxZoom ?? 14 }
            : {};
        map.addSource?.(primarySrcId, { type: "geojson", data: primaryFc, ...clusterOpts });
        this.primaryClustered = wantCluster;
      } else {
        map.getSource?.(primarySrcId)?.setData?.(primaryFc);
      }

      const labelBeforeId = findFirstLabelLayerId(map);
      const layerSpecs = this.buildPrimaryMapLibreSpecs(primarySrcId, viz, pal.dark);
      for (const spec of layerSpecs) {
        const belowLabels = spec.type === "fill" || spec.type === "line" || spec.type === "heatmap";
        map.addLayer?.(spec, belowLabels ? labelBeforeId : undefined);
        this.primaryLayerIds.push(String(spec.id));
      }
      this.bindPrimaryLayerEvents(map);
      this.lastPrimaryVizKey = vizKey;
    } else {
      map.getSource?.(primarySrcId)?.setData?.(primaryFc);
    }

    const pVis = primaryVisible ? "visible" : "none";
    for (const lid of this.primaryLayerIds) {
      if (map.getLayer?.(lid)) map.setLayoutProperty?.(lid, "visibility", pVis);
    }
  }

  private buildPrimaryMapLibreSpecs(
    sourceId: string,
    viz: VisualizationPreset | null,
    isDark: boolean,
  ): Record<string, unknown>[] {
    if (viz?.kind === "cluster") {
      const resolved = viz.palette
        ? resolveUiPalette(viz.palette, "blues")
        : [viz.color ?? "#0072b2", "#125c96", "#083661"];
      const c0 = resolved[0] ?? "#0072b2";
      const c1 = resolved[Math.floor(resolved.length / 2)] ?? "#125c96";
      const c2 = resolved[resolved.length - 1] ?? "#083661";
      return [
        {
          id: "honua-primary-clusters",
          type: "circle",
          source: sourceId,
          filter: ["has", "point_count"],
          paint: {
            "circle-color": ["step", ["get", "point_count"], c0, 15, c1, 50, c2],
            "circle-radius": ["step", ["get", "point_count"], 16, 15, 22, 50, 28],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 2,
          },
        },
        {
          id: "honua-primary-cluster-count",
          type: "symbol",
          source: sourceId,
          filter: ["has", "point_count"],
          layout: {
            "text-field": ["get", "point_count_abbreviated"],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-size": 12,
          },
          paint: { "text-color": "#ffffff" },
        },
        {
          id: "honua-primary-point",
          type: "circle",
          source: sourceId,
          filter: ["!", ["has", "point_count"]],
          paint: {
            "circle-radius": ["case", ["==", ["get", "__honuaSelected"], 1], 9, 6.5],
            "circle-color": ["get", "__honuaColor"],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": 2,
          },
        },
      ];
    }

    if (viz?.kind === "heatmap") {
      const weightField = viz.weightField ?? viz.field;
      const resolvedHeat = viz.palette ? resolveUiPalette(viz.palette, "viridis") : DEFAULT_HEATMAP_PALETTE;
      const h0 = resolvedHeat[0] ?? DEFAULT_HEATMAP_PALETTE[0];
      const h1 = resolvedHeat[Math.floor(resolvedHeat.length / 2)] ?? DEFAULT_HEATMAP_PALETTE[1];
      const h2 = resolvedHeat[resolvedHeat.length - 1] ?? DEFAULT_HEATMAP_PALETTE[2];
      return [
        {
          id: "honua-primary-heatmap",
          type: "heatmap",
          source: sourceId,
          paint: {
            "heatmap-radius": viz.radius ?? 26,
            "heatmap-intensity": viz.intensity ?? 1.1,
            ...(weightField ? { "heatmap-weight": ["coalesce", ["to-number", ["get", weightField]], 1] } : {}),
            "heatmap-color": [
              "interpolate",
              ["linear"],
              ["heatmap-density"],
              0,
              "rgba(33,145,140,0)",
              0.3,
              h0,
              0.65,
              h1,
              1,
              h2,
            ],
          },
        },
        {
          id: "honua-primary-point",
          type: "circle",
          source: sourceId,
          filter: ["==", ["geometry-type"], "Point"],
          paint: {
            "circle-radius": ["case", ["==", ["get", "__honuaSelected"], 1], 8, 4],
            "circle-color": ["get", "__honuaColor"],
            "circle-opacity": ["case", ["==", ["get", "__honuaSelected"], 1], 0.95, 0.35],
            "circle-stroke-color": "#ffffff",
            "circle-stroke-width": ["case", ["==", ["get", "__honuaSelected"], 1], 2, 0.5],
          },
        },
      ];
    }

    const isProportional = viz?.kind === "proportional-symbol";
    const strokeHaloColor = isDark ? "#0f172a" : "#ffffff";
    return [
      {
        id: "honua-primary-fill",
        type: "fill",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: {
          "fill-color": ["get", "__honuaColor"],
          "fill-opacity": [
            "case",
            ["==", ["get", "__honuaGhost"], 1],
            0.16,
            ["==", ["get", "__honuaSelected"], 1],
            0.92,
            isProportional ? 0.36 : 0.78,
          ],
        },
      },
      {
        id: "honua-primary-selected-halo",
        type: "line",
        source: sourceId,
        filter: [
          "all",
          ["in", ["geometry-type"], ["literal", ["Polygon", "LineString"]]],
          ["==", ["get", "__honuaSelected"], 1],
        ],
        paint: {
          "line-color": isDark ? "rgba(255,255,255,0.45)" : "rgba(15,27,38,0.28)",
          "line-width": 6,
          "line-blur": 1.5,
        },
      },
      {
        id: "honua-primary-outline",
        type: "line",
        source: sourceId,
        filter: ["in", ["geometry-type"], ["literal", ["Polygon", "LineString"]]],
        paint: {
          "line-color": [
            "case",
            ["==", ["get", "__honuaGhost"], 1],
            isDark ? "#475569" : "#94a3b8",
            ["==", ["get", "__honuaSelected"], 1],
            isDark ? "#ffffff" : "#0b1117",
            isDark ? "#1e293b" : "#ffffff",
          ],
          "line-opacity": ["case", ["==", ["get", "__honuaGhost"], 1], 0.32, 0.92],
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            6,
            ["case", ["==", ["get", "__honuaGhost"], 1], 0.6, ["==", ["get", "__honuaSelected"], 1], 2.6, 0.8],
            11,
            ["case", ["==", ["get", "__honuaGhost"], 1], 0.8, ["==", ["get", "__honuaSelected"], 1], 3.2, 1.25],
            15,
            ["case", ["==", ["get", "__honuaGhost"], 1], 1.0, ["==", ["get", "__honuaSelected"], 1], 3.8, 2.0],
          ],
        },
      },
      {
        id: "honua-primary-point-halo",
        type: "circle",
        source: sourceId,
        filter: ["all", ["==", ["geometry-type"], "Point"], ["!=", ["get", "__honuaGhost"], 1]],
        paint: {
          "circle-radius": isProportional
            ? ["+", ["get", "__honuaRadius"], ["case", ["==", ["get", "__honuaSelected"], 1], 5.5, 3.5]]
            : ["case", ["==", ["get", "__honuaAlert"], 1], 16, ["==", ["get", "__honuaSelected"], 1], 15, 10.5],
          "circle-color": ["case", ["==", ["get", "__honuaAlert"], 1], "#f2555a", ["get", "__honuaColor"]],
          "circle-opacity": [
            "case",
            ["==", ["get", "__honuaAlert"], 1],
            0.34,
            ["==", ["get", "__honuaSelected"], 1],
            0.34,
            0.2,
          ],
        },
      },
      {
        id: "honua-primary-point",
        type: "circle",
        source: sourceId,
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": isProportional
            ? [
                "case",
                ["==", ["get", "__honuaGhost"], 1],
                4.5,
                ["==", ["get", "__honuaSelected"], 1],
                ["+", ["get", "__honuaRadius"], 2.5],
                ["get", "__honuaRadius"],
              ]
            : ["case", ["==", ["get", "__honuaGhost"], 1], 4.5, ["==", ["get", "__honuaSelected"], 1], 8.5, 6.5],
          "circle-color": ["case", ["==", ["get", "__honuaAlert"], 1], "#f2555a", ["get", "__honuaColor"]],
          "circle-opacity": ["case", ["==", ["get", "__honuaGhost"], 1], 0.16, 0.94],
          "circle-stroke-color": [
            "case",
            ["==", ["get", "__honuaGhost"], 1],
            isDark ? "#475569" : "#94a3b8",
            strokeHaloColor,
          ],
          "circle-stroke-opacity": ["case", ["==", ["get", "__honuaGhost"], 1], 0.28, 1],
          "circle-stroke-width": [
            "case",
            ["==", ["get", "__honuaGhost"], 1],
            1,
            ["==", ["get", "__honuaSelected"], 1],
            2.5,
            1.8,
          ],
        },
      },
    ];
  }

  private bindPrimaryLayerEvents(map: HonuaMapLike): void {
    const interactiveLayers = ["honua-primary-fill", "honua-primary-point"];
    for (const lid of interactiveLayers) {
      if (!map.getLayer?.(lid)) continue;
      map.on?.("click", lid, (ev: any) => {
        const hit = ev?.features?.find((f: any) => f?.properties?.__honuaGhost !== 1);
        const fid = hit?.properties?.__honuaId;
        const original = this.findFeatureById(String(fid ?? ""));
        if (original && this.explorationContext && this.canPublish("selection")) {
          this.explorationContext.selectFeature(original, { actorId: this.actorId, openDrawer: true });
          this.render(this.explorationContext.getSnapshot());
        }
      });
      map.on?.("mousemove", lid, (ev: any) => {
        const hit = ev?.features?.find((f: any) => f?.properties?.__honuaGhost !== 1);
        const canvas = map.getCanvas?.();
        if (!hit) {
          if (canvas) canvas.style.cursor = "";
          return;
        }
        if (canvas) canvas.style.cursor = "pointer";
        const fid = hit?.properties?.__honuaId;
        const original = this.findFeatureById(String(fid ?? ""));
        if (original && this.explorationContext) {
          this.explorationContext.hoverFeature(original, { actorId: this.actorId });
          this.showTooltip(original, ev.point?.x ?? 20, ev.point?.y ?? 20);
        }
      });
      map.on?.("mouseleave", lid, () => {
        const canvas = map.getCanvas?.();
        if (canvas) canvas.style.cursor = "";
        this.hideTooltip();
        this.explorationContext?.hoverFeature(null, { actorId: this.actorId });
      });
    }
  }

  private computeSvgViewportBBox(snapshot: ExplorationSnapshot): BBox {
    if (this.svgExplicitBBox) {
      if (this.svgZoom === 1 && this.svgPanX === 0 && this.svgPanY === 0) return this.svgExplicitBBox;
      const b = this.svgExplicitBBox;
      const cx = (b[0] + b[2]) / 2;
      const cy = (b[1] + b[3]) / 2;
      const hw = (b[2] - b[0]) / (2 * this.svgZoom);
      const hh = (b[3] - b[1]) / (2 * this.svgZoom);
      return [cx - hw, cy - hh, cx + hw, cy + hh];
    }
    const contextFeatures = snapshot.layers
      .filter((l) => l.kind !== "primary" && l.visible && l.features)
      .flatMap((l) => l.features ?? []);
    const base = computeBBox([...contextFeatures, ...snapshot.allFeatures]) ?? [-156.7, 20.6, -156.0, 21.0];
    if (this.svgZoom === 1 && this.svgPanX === 0 && this.svgPanY === 0) return base;
    const cx = (base[0] + base[2]) / 2;
    const cy = (base[1] + base[3]) / 2;
    const hw = (base[2] - base[0]) / (2 * this.svgZoom);
    const hh = (base[3] - base[1]) / (2 * this.svgZoom);
    return [cx - hw, cy - hh, cx + hw, cy + hh];
  }

  private renderSvgMap(snapshot: ExplorationSnapshot): void {
    if (!this.canvasHostEl) return;
    const bbox = this.computeSvgViewportBBox(snapshot);
    const basemapPal = resolveBasemapPalette(this.resolveBasemapKey(snapshot));
    const width = 800;
    const height = 520;
    const pad = 28;
    const spanX = Math.max(0.001, bbox[2] - bbox[0]);
    const spanY = Math.max(0.001, bbox[3] - bbox[1]);
    const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);
    const midX = (bbox[0] + bbox[2]) / 2;
    const midY = (bbox[1] + bbox[3]) / 2;

    const project = (lng: number, lat: number): [number, number] => [
      width / 2 + (lng - midX) * scale + this.svgPanX,
      height / 2 - (lat - midY) * scale + this.svgPanY,
    ];

    const geomToPath = (geom: Geometry): string => {
      if (geom.type === "Polygon") {
        return geom.coordinates
          .map(
            (ring) =>
              `${ring
                .map(([x, y], i) => {
                  const [px, py] = project(x, y);
                  return `${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`;
                })
                .join(" ")} Z`,
          )
          .join(" ");
      }
      if (geom.type === "MultiPolygon") {
        return geom.coordinates
          .flatMap((poly) =>
            poly.map(
              (ring) =>
                `${ring
                  .map(([x, y], i) => {
                    const [px, py] = project(x, y);
                    return `${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`;
                  })
                  .join(" ")} Z`,
            ),
          )
          .join(" ");
      }
      if (geom.type === "LineString") {
        return geom.coordinates
          .map(([x, y], i) => {
            const [px, py] = project(x, y);
            return `${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`;
          })
          .join(" ");
      }
      return "";
    };

    const swipe = snapshot.swipe?.active ? snapshot.swipe : null;
    const splitX = swipe ? (width * swipe.position) / 100 : width;

    const parts: string[] = [];
    parts.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="${escapeHtml(basemapPal.bg)}"/>`);
    if (swipe) {
      parts.push(
        `<defs><clipPath id="honua-clip-before"><rect x="0" y="0" width="${splitX.toFixed(1)}" height="${height}"/></clipPath><clipPath id="honua-clip-after"><rect x="${splitX.toFixed(1)}" y="0" width="${(width - splitX).toFixed(1)}" height="${height}"/></clipPath></defs>`,
      );
    }

    // Subtle cartographic graticule
    for (let i = 1; i < 6; i += 1) {
      const gx = (width / 6) * i;
      const gy = (height / 6) * i;
      parts.push(`<line x1="${gx}" y1="0" x2="${gx}" y2="${height}" stroke="var(--honua-map-grid)" stroke-width="1"/>`);
      parts.push(`<line x1="0" y1="${gy}" x2="${width}" y2="${gy}" stroke="var(--honua-map-grid)" stroke-width="1"/>`);
    }

    // Context, overlay, & zone layers (with swipe clip support)
    for (const layer of snapshot.layers) {
      const isSwipeLayer = swipe && (layer.id === swipe.beforeLayerId || layer.id === swipe.afterLayerId);
      if (layer.kind === "primary" || (!layer.visible && !isSwipeLayer) || !layer.features) continue;
      const clipAttr =
        swipe && layer.id === swipe.beforeLayerId
          ? ' clip-path="url(#honua-clip-before)"'
          : swipe && layer.id === swipe.afterLayerId
            ? ' clip-path="url(#honua-clip-after)"'
            : "";
      parts.push(`<g data-honua-layer="${escapeHtml(layer.id)}"${clipAttr}>`);
      for (let fi = 0; fi < layer.features.length; fi += 1) {
        const f = layer.features[fi];
        if (!f.geometry) continue;
        const interactiveAttrs = layer.interactive
          ? ` data-layer-id="${escapeHtml(layer.id)}" data-layer-index="${fi}" style="cursor:pointer"`
          : "";
        if (f.geometry.type === "Point") {
          const [cx, cy] = project(f.geometry.coordinates[0], f.geometry.coordinates[1]);
          const fill = layer.color ?? (layer.kind === "zone" ? "#f2555a" : "#f59e0b");
          parts.push(
            `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" fill="${escapeHtml(fill)}" stroke="#ffffff" stroke-width="2"${interactiveAttrs}/>`,
          );
          continue;
        }
        const d = geomToPath(f.geometry);
        if (!d) continue;
        if (layer.kind === "zone") {
          parts.push(
            `<path d="${d}" fill="${escapeHtml(layer.color ?? "#f2555a")}" fill-opacity="0.18" stroke="${escapeHtml(layer.color ?? "#f2555a")}" stroke-width="2" stroke-dasharray="6 4"${interactiveAttrs}/>`,
          );
        } else if (layer.kind === "overlay") {
          const stroke = layer.color ?? "#0ea5e9";
          const isLine = f.geometry.type === "LineString" || f.geometry.type === "MultiLineString";
          parts.push(
            `<path d="${d}" fill="${isLine ? "none" : escapeHtml(stroke)}" fill-opacity="${isLine ? "0" : "0.28"}" stroke="${escapeHtml(stroke)}" stroke-width="2.2" stroke-dasharray="5 3"${interactiveAttrs}/>`,
          );
        } else {
          parts.push(
            `<path d="${d}" fill="${escapeHtml(basemapPal.land)}" stroke="${escapeHtml(basemapPal.stroke)}" stroke-width="1.2"${interactiveAttrs}/>`,
          );
        }
      }
      parts.push("</g>");
    }

    // Primary features (supports all 5 presets + ghost-context dimming in SVG fallback too!)
    const primaryLayer = snapshot.layers.find((l) => l.kind === "primary");
    const viz = this.followsSlice("visualization") ? snapshot.visualization : null;
    const svgFeatures = this.followsSlice("filters") ? snapshot.features : snapshot.allFeatures;
    const isDimMode =
      this.followsSlice("filters") &&
      this.filterMode === "dim" &&
      viz?.kind !== "heatmap" &&
      viz?.kind !== "cluster" &&
      snapshot.features.length < snapshot.allFeatures.length;
    const categoryColorMap = this.computeCategoryColorMap(snapshot);

    if (!primaryLayer || primaryLayer.visible) {
      if (isDimMode) {
        const matchedIds = new Set<string>();
        for (let i = 0; i < snapshot.features.length; i += 1) {
          matchedIds.add(getFeatureId(snapshot.features[i], i));
        }
        const ghostStroke = basemapPal.dark ? "#475569" : "#94a3b8";
        for (let i = 0; i < snapshot.allFeatures.length; i += 1) {
          const f = snapshot.allFeatures[i];
          const fid = getFeatureId(f, i);
          if (matchedIds.has(fid) || !f.geometry) continue;
          if (f.geometry.type === "Point") {
            const [cx, cy] = project(f.geometry.coordinates[0], f.geometry.coordinates[1]);
            parts.push(
              `<circle data-ghost="true" data-ghost-id="${escapeHtml(fid)}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5" fill="${ghostStroke}" fill-opacity="0.16" stroke="${ghostStroke}" stroke-opacity="0.32" stroke-width="1"/>`,
            );
          } else {
            const d = geomToPath(f.geometry);
            if (d) {
              parts.push(
                `<path data-ghost="true" data-ghost-id="${escapeHtml(fid)}" d="${d}" fill="${ghostStroke}" fill-opacity="0.16" stroke="${ghostStroke}" stroke-opacity="0.32" stroke-width="0.8"/>`,
              );
            }
          }
        }
      }

      if (viz?.kind === "cluster") {
        // Spatial grid clustering in SVG fallback
        const cell = 64;
        const bins = new Map<string, { x: number; y: number; items: Array<{ f: Feature; fid: string }> }>();
        for (let i = 0; i < svgFeatures.length; i += 1) {
          const f = svgFeatures[i];
          if (f.geometry?.type !== "Point") continue;
          const [px, py] = project(f.geometry.coordinates[0], f.geometry.coordinates[1]);
          const key = `${Math.floor(px / cell)}:${Math.floor(py / cell)}`;
          const b = bins.get(key);
          const fid = getFeatureId(f, i);
          if (b) {
            b.x += px;
            b.y += py;
            b.items.push({ f, fid });
          } else {
            bins.set(key, { x: px, y: py, items: [{ f, fid }] });
          }
        }
        const clusterColor = viz.color ?? "#0072b2";
        for (const b of bins.values()) {
          const cx = b.x / b.items.length;
          const cy = b.y / b.items.length;
          if (b.items.length === 1) {
            const { fid } = b.items[0];
            parts.push(
              `<circle data-feature-id="${escapeHtml(fid)}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6.5" fill="${escapeHtml(clusterColor)}" stroke="#ffffff" stroke-width="2" style="cursor:pointer"/>`,
            );
          } else {
            const r = Math.min(26, 13 + Math.sqrt(b.items.length) * 3);
            parts.push(
              `<g data-cluster-count="${b.items.length}"><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${escapeHtml(clusterColor)}" fill-opacity="0.88" stroke="#ffffff" stroke-width="2"/><text x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="600">${b.items.length}</text></g>`,
            );
          }
        }
      } else {
        for (let i = 0; i < svgFeatures.length; i += 1) {
          const f = svgFeatures[i];
          if (!f.geometry) continue;
          const fid = getFeatureId(f, i);
          const color = this.resolveFeatureColor(f, snapshot, basemapPal.dark, categoryColorMap);
          const selected = snapshot.selectedFeatureId === fid;
          const isAlert = Boolean((f.properties as Record<string, unknown> | null)?.inRestrictedZone);

          if (f.geometry.type === "Point") {
            const [cx, cy] = project(f.geometry.coordinates[0], f.geometry.coordinates[1]);
            const fill = isAlert ? "#f2555a" : color;
            if (viz?.kind === "heatmap") {
              parts.push(
                `<circle data-feature-id="${escapeHtml(fid)}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="22" fill="#e69f00" opacity="0.28" style="cursor:pointer"/>`,
              );
              continue;
            }
            const r = viz?.kind === "proportional-symbol" ? this.resolveFeatureRadius(f, snapshot) : selected ? 8 : 6;
            parts.push(
              `<g data-feature-id="${escapeHtml(fid)}" style="cursor:pointer"><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(r + (isAlert ? 8 : selected ? 6 : 4)).toFixed(1)}" fill="${escapeHtml(fill)}" opacity="${selected ? "0.34" : "0.22"}"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${escapeHtml(fill)}" stroke="#ffffff" stroke-width="${selected ? "2.4" : "1.8"}"/></g>`,
            );
          } else {
            const d = geomToPath(f.geometry);
            if (d) {
              parts.push(
                `<path data-feature-id="${escapeHtml(fid)}" d="${d}" fill="${escapeHtml(color)}" fill-opacity="${selected ? "0.92" : "0.78"}" stroke="${selected ? "var(--honua-ink)" : "#ffffff"}" stroke-width="${selected ? "2.5" : "1.1"}" style="cursor:pointer"/>`,
              );
            }
          }
        }
      }
    }

    this.canvasHostEl.innerHTML = `<svg viewBox="0 0 ${width} ${height}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Interactive map">${parts.join("")}</svg>`;

    const svg = this.canvasHostEl.querySelector("svg");
    if (!svg) return;
    svg.onclick = (ev) => {
      const rect = svg.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const sx = ((ev.clientX - rect.left) / rect.width) * width;
        const sy = ((ev.clientY - rect.top) / rect.height) * height;
        const lng = midX + (sx - width / 2 - this.svgPanX) / scale;
        const lat = midY - (sy - height / 2 - this.svgPanY) / scale;
        this.dispatchEvent(
          new CustomEvent("honua:map-click", {
            bubbles: true,
            composed: true,
            detail: { lngLat: [lng, lat] as [number, number], point: [ev.clientX - rect.left, ev.clientY - rect.top] },
          }),
        );
      }
      const layerTarget = (ev.target as Element | null)?.closest<SVGElement>("[data-layer-id]");
      if (layerTarget) {
        const lid = layerTarget.getAttribute("data-layer-id");
        const lidx = Number(layerTarget.getAttribute("data-layer-index"));
        const layer = snapshot.layers.find((l) => l.id === lid);
        const feat = Number.isInteger(lidx) ? layer?.features?.[lidx] : undefined;
        if (lid && feat) {
          this.dispatchEvent(
            new CustomEvent("honua:layer-click", {
              bubbles: true,
              composed: true,
              detail: { layerId: lid, feature: feat },
            }),
          );
          return;
        }
      }
      const target = (ev.target as Element | null)?.closest<SVGElement>("[data-feature-id]");
      const fid = target?.getAttribute("data-feature-id");
      if (!fid || !this.explorationContext) return;
      const feature = this.findFeatureById(fid);
      if (feature && this.canPublish("selection")) {
        this.explorationContext.selectFeature(feature, { actorId: this.actorId, openDrawer: true });
        this.render(this.explorationContext.getSnapshot());
      }
    };
  }

  private computeCategoryColorMap(snapshot: ExplorationSnapshot): Readonly<Record<string, string>> | null {
    const viz = snapshot.visualization;
    const field =
      (viz?.kind === "categorical" ? viz.field : null) ?? this.getAttribute("color-field") ?? snapshot.colorField;
    if (!field) return null;
    if (viz && viz.kind !== "categorical") return null;
    return groupCategoriesWithOverflow(snapshot.allFeatures, snapshot.features, field, {
      explicitCategories: viz?.kind === "categorical" ? viz.categories : undefined,
      fallbackColors: snapshot.categoryColors,
      palette: viz?.kind === "categorical" ? viz.palette : undefined,
      maxCategories: viz?.kind === "categorical" ? viz.maxCategories : undefined,
      otherLabel: viz?.kind === "categorical" ? viz.otherLabel : undefined,
      otherColor: viz?.kind === "categorical" ? viz.otherColor : undefined,
    }).colorMap;
  }

  private resolveFeatureColor(
    feature: Feature,
    snapshot: ExplorationSnapshot,
    isDark = false,
    categoryColorMap?: Readonly<Record<string, string>> | null,
  ): string {
    const viz = snapshot.visualization;
    const props = (feature.properties as Record<string, unknown> | null) ?? {};

    if (viz?.kind === "choropleth") {
      const palette = resolveUiPalette(viz.palette, "blues");
      const nullColor = resolveNullColor(viz.nullColor, isDark);
      const breaks =
        viz.breaks && viz.breaks.length > 0
          ? viz.breaks
          : computeAutoBreaks(
              snapshot.allFeatures,
              viz.field,
              viz.classes ?? palette.length,
              viz.classification ?? "quantile",
              viz.normalizeBy,
            );
      const numVal = extractNumericValue(feature, viz.field, viz.normalizeBy);
      return resolveChoroplethColor(numVal, breaks, palette, nullColor);
    }

    if (viz?.kind === "categorical") {
      const nullColor = resolveNullColor(viz.nullColor, isDark);
      const raw = props[viz.field];
      if (raw === undefined || raw === null || raw === "") return nullColor;
      const key = String(raw);
      if (categoryColorMap && Object.hasOwn(categoryColorMap, key)) return categoryColorMap[key];
      if (viz.categories && Object.hasOwn(viz.categories, key)) return viz.categories[key];
      return this.explorationContext?.getCategoryColor(key) ?? viz.fallbackColor ?? "#94a3b8";
    }

    if (viz?.kind === "proportional-symbol") {
      const numVal = extractNumericValue(feature, viz.field, viz.normalizeBy);
      if (numVal === null) return resolveNullColor(viz.nullColor, isDark);
      return viz.color ?? "#0072b2";
    }

    if (viz?.kind === "cluster") {
      return viz.color ?? "#0072b2";
    }

    const colorField = this.getAttribute("color-field") ?? snapshot.colorField;
    if (colorField) {
      const val = props[colorField];
      if (val === undefined || val === null || val === "") {
        return resolveNullColor(undefined, isDark);
      }
      const key = String(val);
      if (categoryColorMap && Object.hasOwn(categoryColorMap, key)) return categoryColorMap[key];
      return this.explorationContext?.getCategoryColor(key) ?? "#0072b2";
    }
    return "#0072b2";
  }

  private resolveFeatureRadius(feature: Feature, snapshot: ExplorationSnapshot): number {
    const viz = snapshot.visualization;
    if (viz?.kind !== "proportional-symbol") return 6.5;
    const [autoMin, autoMax] = computeNumericMinMax(snapshot.allFeatures, viz.field, viz.normalizeBy);
    const minV = viz.minValue ?? autoMin;
    const maxV = viz.maxValue ?? autoMax;
    const numVal = extractNumericValue(feature, viz.field, viz.normalizeBy);
    return resolveProportionalRadius(numVal, minV, maxV, viz.minRadius ?? 5, viz.maxRadius ?? 22);
  }

  private findFeatureById(fid: string): Feature | undefined {
    const snap = this.lastSnapshot ?? this.explorationContext?.getSnapshot();
    if (!snap) return undefined;
    return snap.features.find((f, idx) => getFeatureId(f, idx) === fid);
  }

  private updateStatus(snapshot: ExplorationSnapshot): void {
    if (!this.statusEl) return;
    const total = snapshot.allFeatures.length;
    const shown = snapshot.features.length;
    const inView = snapshot.extent ? snapshot.extentFeatures.length : shown;
    const activeFilters =
      Object.keys(snapshot.filterClauses).filter((k) => k !== "base").length + (snapshot.searchText ? 1 : 0);
    const presetTag = snapshot.visualization ? `<span>· ${escapeHtml(snapshot.visualization.kind)}</span>` : "";
    const engine = this.useSvgFallback ? "Vector" : "MapLibre GL";
    const viewPart = snapshot.extent && inView !== shown ? `<span>· ${inView} in view</span>` : "";
    this.statusEl.innerHTML = `<span>${shown} / ${total} features</span>${viewPart}${activeFilters > 0 ? `<span>· ${activeFilters} active filter${activeFilters > 1 ? "s" : ""}</span>` : ""}${presetTag}<span>· ${engine}</span>`;
  }

  private updatePopup(snapshot: ExplorationSnapshot): void {
    if (!this.popupEl) return;
    const fieldsAttr = this.getAttribute("popup-fields");
    const feature = snapshot.selectedFeature;
    if (!fieldsAttr || !feature) {
      this.popupEl.hidden = true;
      return;
    }

    const fields = parseCsvList(fieldsAttr);
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const titleTpl = this.getAttribute("popup-title") ?? `{${fields[0] ?? "id"}}`;
    const titleHtml = interpolateFeatureTemplate(titleTpl, feature);
    const rows = fields
      .map(
        (field) =>
          `<dt>${escapeHtml(formatLabel(field))}</dt><dd>${escapeHtml(formatCellValue(props[field], field))}</dd>`,
      )
      .join("");

    this.popupEl.hidden = false;
    this.popupEl.innerHTML = `
      <div class="honua-map-popup-head">
        <span>${titleHtml}</span>
        <button type="button" class="honua-btn honua-btn-ghost" data-popup-close aria-label="Close popup" style="height:22px;width:22px;padding:0">${ICONS.close}</button>
      </div>
      <dl class="honua-map-popup-body">${rows}</dl>
    `;
    this.popupEl.querySelector("[data-popup-close]")?.addEventListener("click", () => {
      if (!this.explorationContext) return;
      this.explorationContext.selectFeature(null, { actorId: this.actorId, openDrawer: false });
      this.render(this.explorationContext.getSnapshot());
    });
  }

  private showTooltip(feature: Feature, x: number, y: number): void {
    if (!this.tooltipEl) return;
    const tpl = this.getAttribute("tooltip");
    if (!tpl) return;
    this.tooltipEl.innerHTML = interpolateFeatureTemplate(tpl, feature);
    this.tooltipEl.style.left = `${x}px`;
    this.tooltipEl.style.top = `${y}px`;
    this.tooltipEl.hidden = false;
  }

  private hideTooltip(): void {
    if (this.tooltipEl) this.tooltipEl.hidden = true;
  }

  private zoomBy(delta: number): void {
    if (this.maplibreInstance && this.mapReady) {
      const current = this.maplibreInstance.getZoom?.() ?? 10;
      if (prefersReducedMotion()) {
        if (typeof this.maplibreInstance.jumpTo === "function") {
          this.maplibreInstance.jumpTo({ zoom: current + delta });
        } else {
          this.maplibreInstance.easeTo?.({ zoom: current + delta, duration: 0 });
        }
      } else {
        this.maplibreInstance.easeTo?.({ zoom: current + delta, duration: 180 });
      }
    } else {
      this.svgZoom = Math.max(0.5, Math.min(8, this.svgZoom * (delta > 0 ? 1.25 : 0.8)));
      if (this.lastSnapshot) {
        this.renderSvgMap(this.lastSnapshot);
        if (this.canPublish("extent")) {
          this.explorationContext?.setExtent(this.computeSvgViewportBBox(this.lastSnapshot), this.actorId);
        }
      }
    }
  }

  private fitToData(instant = false): void {
    const snap = this.lastSnapshot ?? this.explorationContext?.getSnapshot();
    if (!snap) return;
    const bbox = computeBBox(snap.features.length > 0 ? snap.features : snap.allFeatures);
    if (this.maplibreInstance && this.mapReady && bbox) {
      this.maplibreInstance.fitBounds?.(
        [
          [bbox[0], bbox[1]],
          [bbox[2], bbox[3]],
        ],
        { padding: 40, maxZoom: 14, duration: instant || prefersReducedMotion() ? 0 : 220 },
      );
    } else {
      this.svgExplicitBBox = null;
      this.svgZoom = 1;
      this.svgPanX = 0;
      this.svgPanY = 0;
      this.renderSvgMap(snap);
      if (this.canPublish("extent")) {
        this.explorationContext?.setExtent(this.computeSvgViewportBBox(snap), this.actorId);
      }
    }
  }
}

export type { LayerEntry };
