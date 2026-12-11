import { createHonua, escapeHtml } from "@honua/sdk";
import type { HonuaClient, MountedMap, VisualizationPreset } from "@honua/sdk";
import { computeFeaturesBBox, geodesicAreaSqMeters, haversineDistanceMeters } from "@honua/sdk/geometry";
import type { BBox, Feature, FeatureCollection, Geometry, LineString, Polygon } from "geojson";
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
  isCategoricalField,
  openRing,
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
import {
  ICONS,
  computeGeometryCentroid,
  formatCellValue,
  formatLabel,
  interpolateFeatureTemplate,
  parseCsvList,
} from "../format.js";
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

function getGhostFeatures(snapshot: ExplorationSnapshot): Feature[] {
  const refs = new Set<Feature>(snapshot.features);
  const ids = new Set<string>();
  for (const f of snapshot.features) {
    const id = getFeatureId(f);
    if (id) ids.add(id);
  }
  return snapshot.allFeatures.filter((f) => {
    if (refs.has(f)) return false;
    const id = getFeatureId(f);
    return !id || !ids.has(id);
  });
}

function parseCenter(attr: string | null): [number, number] | null {
  if (!attr) return null;
  const parts = attr.split(",").map((s) => Number(s.trim()));
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return [parts[0], parts[1]];
  }
  return null;
}

const POLY_FILTER = ["==", ["geometry-type"], "Polygon"];
const LINE_FILTER = ["in", ["geometry-type"], ["literal", ["Polygon", "LineString", "MultiLineString"]]];
const PT_FILTER = ["==", ["geometry-type"], "Point"];
const IS_GHOST = ["==", ["get", "__honuaGhost"], 1];
const IS_SEL = ["==", ["get", "__honuaSelected"], 1];
const IS_ALERT = ["==", ["get", "__honuaAlert"], 1];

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
    if (typeof map.jumpTo === "function") map.jumpTo(opts);
    else map.easeTo?.({ ...opts, duration: 0 });
    return;
  }
  const animOpts = { ...opts, duration: cam.duration ?? 550 };
  if (typeof map.flyTo === "function") map.flyTo(animOpts);
  else map.easeTo?.(animOpts);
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
    "center",
    "zoom",
    "pitch",
    "bearing",
    "basemap",
    "basemap-switcher",
    "preset",
    "field",
    "normalize-by",
    "breaks",
    "classification",
    "unit",
    "palette",
    "scale-unit",
    "draw-mode",
    "filter-mode",
    "popup-fields",
    "popup-title",
    "tooltip",
    "color-field",
    "on-select",
    ...HONUA_COUPLING_ATTRIBUTES,
  ] as const;

  private shellEl: HTMLDivElement | null = null;
  private canvasEl: HTMLDivElement | null = null;
  private swipeEl: HTMLDivElement | null = null;
  private popupEl: HTMLDivElement | null = null;
  private tooltipEl: HTMLDivElement | null = null;
  private statusEl: HTMLDivElement | null = null;
  private drawEl: HTMLDivElement | null = null;
  private ml: HonuaMapLike | null = null;
  private ready = false;
  private svgMode = false;
  private svgZ = 1;
  private svgX = 0;
  private svgY = 0;
  private svgBox: BBox | null = null;
  private soloClient: HonuaClient | null = null;
  private lastSnap: ExplorationSnapshot | null = null;
  private initStarted = false;
  private offlineFallback = false;
  private initLoaded = false;
  private lastBm: string | null = null;
  private lastCamSeq = -1;
  private extCam = false;
  private startExtCam = false;
  private extCamTimer: ReturnType<typeof setTimeout> | null = null;
  private localViz: VisualizationPreset | null = null;
  private lastVizKey = "";
  private clustered = false;
  private primaryIds: string[] = [];
  private boundLayers = new Set<string>();
  private extTimer: ReturnType<typeof setTimeout> | null = null;
  private initPreset = false;
  private drawTool: "off" | "polygon" | "line" = "off";
  private drawPts: Array<[number, number]> = [];
  private drawClosed = false;
  private pubDraw = false;
  private noClickUntil = 0;

  constructor() {
    super("map");
  }

  get map(): HonuaMapLike | null {
    return this.ml;
  }

  get visualization(): VisualizationPreset | null {
    const snap = this.lastSnap ?? this.explorationContext?.getSnapshot();
    return snap ? this.getViz(snap) : this.localViz;
  }

  set visualization(preset: VisualizationPreset | null) {
    if (this.followsSlice("visualization") && this.canPublish("visualization") && this.explorationContext) {
      this.localViz = null;
      this.explorationContext.setVisualization(preset, { actorId: this.actorId });
    } else {
      this.localViz = preset;
    }
    const snap = this.explorationContext?.getSnapshot() ?? this.lastSnap;
    if (this.isConnected && snap) this.render(snap);
  }

  get filterMode(): "dim" | "hide" {
    return this.getAttribute("filter-mode") === "hide" ? "hide" : "dim";
  }

  /** Programmatically set a drawn polygon or line measurement (publishes `ownerId: "draw"` spatial filter for polygons). */
  setDrawGeometry(geometry: Polygon | LineString | null): void {
    if (!geometry) {
      this.clearDraw();
      return;
    }
    if (geometry.type === "Polygon") {
      this.drawTool = "polygon";
      this.drawPts = openRing(geometry.coordinates[0] ?? []);
      this.drawClosed = true;
    } else {
      this.drawTool = "line";
      this.drawPts = geometry.coordinates.map((p) => [p[0], p[1]]);
      this.drawClosed = true;
    }
    this.commitDraw();
  }

  /** Clears any active draw/measure geometry and removes the keyed `"draw"` spatial filter clause. */
  clearDraw(): void {
    this.drawTool = "off";
    this.drawPts = [];
    this.drawClosed = false;
    this.commitDraw();
  }

  protected override subscribeSelfEcho(): boolean {
    return true;
  }

  /** Repaints MapLibre background & context layers (or SVG fallback) immediately after a theme/basemap toggle. */
  syncTheme(): void {
    const snap = this.lastSnap ?? this.explorationContext?.getSnapshot();
    if (!snap) return;
    if (this.svgMode) {
      this.renderSvgMap(snap);
      return;
    }
    this.paintBm(snap);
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
      name === "normalize-by" ||
      name === "breaks" ||
      name === "palette" ||
      name === "classification" ||
      name === "unit" ||
      name === "color-field"
    ) {
      this.applyAttrPreset(true);
    } else if (name === "follow") {
      if (!this.followsSlice("visualization") && !this.localViz && this.getAttribute("preset")) {
        this.applyAttrPreset(false);
      }
    } else if (name === "draw-mode") {
      this.drawUi();
    } else if (name === "filter-mode") {
      const snap = this.lastSnap ?? this.explorationContext?.getSnapshot();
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
    if (
      basemapAttr &&
      this.explorationContext &&
      this.canPublish("basemap") &&
      this.explorationContext.getSnapshot().basemap === "daylight"
    ) {
      this.explorationContext.setBasemap(basemapAttr, { actorId: this.actorId });
    }

    // Standalone `<honua-map source="...">` outside `<honua-exploration>`
    if (!this.explorationContext && this.getAttribute("source")) {
      const localCtx = createExplorationContext({
        sourceId: this.getAttribute("source") ?? "map",
        colorField: colorField ?? undefined,
      });
      this.context = localCtx;
      void this.loadSolo(localCtx, this.getAttribute("source")!);
    }

    this.applyAttrPreset();
    void this.initMapRenderer();
  }

  protected override onDisconnected(): void {
    this.clearExtCam();
    if (this.extTimer) {
      clearTimeout(this.extTimer);
      this.extTimer = null;
    }
    if (this.ml) {
      try {
        this.ml.remove?.();
      } catch {
        // ignore remove errors
      }
      this.ml = null;
    }
    this.ready = false;
    this.initStarted = false;
    this.primaryIds = [];
    this.clustered = false;
    this.lastVizKey = "";
    this.boundLayers.clear();
    if (this.soloClient) {
      void this.soloClient.dispose();
      this.soloClient = null;
    }
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    this.lastSnap = snapshot;
    this.ensureDom();

    if (!this.initPreset && this.getAttribute("preset") && snapshot.allFeatures.length > 0) {
      this.applyAttrPreset(false);
    }

    const drawGeom = snapshot.filterClauses.draw?.geometry;
    if (this.pubDraw && !drawGeom) {
      this.pubDraw = false;
      this.drawPts = [];
      this.drawClosed = false;
    } else if (drawGeom?.type === "Polygon" && this.drawPts.length === 0) {
      const pts = openRing(drawGeom.coordinates[0] ?? []);
      if (pts.length >= 3) {
        this.drawTool = "polygon";
        this.drawPts = pts;
        this.drawClosed = true;
        this.pubDraw = true;
      }
    }

    if (this.followsSlice("camera")) {
      this.applyCam(snapshot);
    }
    this.updateStatus(snapshot);
    this.updatePopup(snapshot);
    this.updSwipe(snapshot);
    this.drawUi();

    if (this.svgMode) {
      this.renderSvgMap(snapshot);
      return;
    }

    if (this.ready && this.ml) {
      this.paintBm(snapshot);
      this.syncLayers(snapshot);
      this.syncDraw();
    }
  }

  private getViz(snapshot: ExplorationSnapshot): VisualizationPreset | null {
    return this.followsSlice("visualization") ? (snapshot.visualization ?? this.localViz) : this.localViz;
  }

  private isExtCat(viz: VisualizationPreset | null, allFeatures: readonly Feature[]): boolean {
    return Boolean(
      viz?.kind === "extrusion" &&
        viz.colorField &&
        (viz.categories || isCategoricalField(allFeatures, viz.colorField)),
    );
  }

  private noClick(): boolean {
    return (this.drawTool !== "off" && !this.drawClosed) || Date.now() < this.noClickUntil;
  }

  private clearExtCam(): void {
    this.extCam = false;
    if (this.extCamTimer) {
      clearTimeout(this.extCamTimer);
      this.extCamTimer = null;
    }
  }

  private applyAttrPreset(fromAttrChange = false): void {
    const presetAttr = this.getAttribute("preset");
    const followsViz = this.followsSlice("visualization");
    if (!presetAttr) {
      if (fromAttrChange && !followsViz) this.localViz = null;
      return;
    }
    if (!this.explorationContext) return;
    const snap = this.explorationContext.getSnapshot();
    // Never clobber an already-set programmatic visualization on initial hydration when following shared viz
    if (!fromAttrChange && followsViz && snap.visualization !== null) {
      this.initPreset = true;
      return;
    }
    const preset = buildPresetFromAttributes(
      presetAttr,
      this.getAttribute("field") ?? snap.colorField,
      snap.allFeatures,
      this.getAttribute("breaks"),
      this.getAttribute("palette"),
      snap.categoryColors,
      this.getAttribute("classification"),
      this.getAttribute("unit"),
      this.getAttribute("normalize-by"),
      this.getAttribute("color-field"),
    );
    if (preset) {
      this.initPreset = snap.allFeatures.length > 0;
      if (!followsViz || !this.canPublish("visualization")) {
        this.localViz = preset;
      } else {
        this.explorationContext.setVisualization(preset, { actorId: this.actorId });
      }
    }
  }

  private bmKey(snapshot?: ExplorationSnapshot | null): string {
    const ctxBasemap = snapshot?.basemap;
    if (ctxBasemap && ctxBasemap !== "daylight") return ctxBasemap;
    const attrBasemap = this.getAttribute("basemap");
    if (attrBasemap) return attrBasemap;
    const hostTheme = this.closest("[theme],[data-honua-theme]");
    const hostAttr = hostTheme?.getAttribute("theme") ?? hostTheme?.getAttribute("data-honua-theme");
    if (hostAttr === "dark") return "dark";
    return ctxBasemap ?? "daylight";
  }

  private paintBm(snapshot: ExplorationSnapshot): void {
    if (!this.ready || !this.ml) return;
    const basemap = this.bmKey(snapshot);
    if (this.lastBm === basemap) return;
    this.lastBm = basemap;
    const mapAny = this.ml as HonuaMapLike & { setStyle?: (style: unknown) => void };
    if (!this.offlineFallback && typeof mapAny.setStyle === "function") {
      this.ready = false;
      this.primaryIds = [];
      this.boundLayers.clear();
      this.lastVizKey = "";
      this.clustered = false;
      mapAny.setStyle(resolveBasemapStyleSpec(basemap));
      return;
    }
    const pal = resolveBasemapPalette(basemap);
    this.ml.setPaintProperty?.("honua-bg", "background-color", pal.bg);
    for (const layer of snapshot.layers) {
      if (layer.kind === "context") {
        const srcId = `honua-ctx-${layer.id}`;
        if (this.ml.getLayer?.(`${srcId}-fill`)) {
          this.ml.setPaintProperty?.(`${srcId}-fill`, "fill-color", pal.land);
        }
        if (this.ml.getLayer?.(`${srcId}-line`)) {
          this.ml.setPaintProperty?.(`${srcId}-line`, "line-color", pal.stroke);
        }
      }
    }
  }

  private applyCam(snapshot: ExplorationSnapshot, forceInstant = false): void {
    const cam: CameraState | null = snapshot.camera;
    if (!cam || cam.seq === undefined || cam.seq === this.lastCamSeq) return;

    if (this.ml && this.ready) {
      const instant = forceInstant || cam.duration === 0 || prefersReducedMotion();
      this.lastCamSeq = cam.seq;
      this.clearExtCam();
      this.startExtCam = true;
      this.extCam = true;
      try {
        applyMapCamera(this.ml, cam, instant);
      } finally {
        this.startExtCam = false;
        if (instant) {
          this.extCam = false;
        }
      }
      if (!instant) {
        const fallbackMs = Math.max(200, (cam.duration ?? 550) + 250);
        this.extCamTimer = setTimeout(() => {
          this.extCamTimer = null;
          this.extCam = false;
        }, fallbackMs);
      }
      return;
    }

    // While MapLibre is still loading asynchronously, defer applying camera until `load`
    // so we never publish a stale SVG estimate or drop the initial camera command.
    if (!this.svgMode) {
      return;
    }

    this.lastCamSeq = cam.seq;
    const bbox: BBox | null = cam.bounds
      ? (() => {
          const px = Math.max(0.01, (cam.bounds[2] - cam.bounds[0]) * 0.25);
          const py = Math.max(0.01, (cam.bounds[3] - cam.bounds[1]) * 0.25);
          return [cam.bounds[0] - px, cam.bounds[1] - py, cam.bounds[2] + px, cam.bounds[3] + py];
        })()
      : cam.center
        ? bboxFromCenterZoom(cam.center, cam.zoom ?? 11)
        : null;
    if (bbox) {
      this.svgBox = bbox;
      this.svgZ = 1;
      this.svgX = 0;
      this.svgY = 0;
      if (this.canPublish("extent")) this.explorationContext?.setExtent(bbox, this.actorId);
    }
  }

  private schedExt(): void {
    if (this.extTimer) clearTimeout(this.extTimer);
    this.extTimer = setTimeout(() => {
      this.extTimer = null;
      this.pubExt();
    }, 110);
  }

  private pubExt(): void {
    const map = this.ml;
    if (!map || !this.explorationContext || !this.canPublish("extent")) return;
    const bounds = map.getBounds?.();
    const sw = bounds?.getSouthWest?.();
    const ne = bounds?.getNorthEast?.();
    if (!sw || !ne) return;
    const bbox: BBox = [sw.lng, sw.lat, ne.lng, ne.lat];
    this.explorationContext.setExtent(bbox, this.actorId);
  }

  private pubCam(): void {
    const map = this.ml;
    if (!map || !this.explorationContext || !this.hasExplicitPublish("camera") || this.extCam) return;
    const c = map.getCenter?.();
    const z = map.getZoom?.();
    if (!c || z === undefined) return;
    this.explorationContext.setCamera(
      {
        center: [c.lng, c.lat],
        zoom: z,
        pitch: map.getPitch?.() ?? 0,
        bearing: map.getBearing?.() ?? 0,
        duration: 0,
      },
      { actorId: this.actorId },
    );
    const seq = this.explorationContext.getSnapshot().camera?.seq;
    if (seq !== undefined) this.lastCamSeq = seq;
  }

  private fallbackToSvg(failedMap?: HonuaMapLike | null): void {
    if (this.svgMode) return;
    this.svgMode = true;
    this.ready = false;
    this.boundLayers.clear();
    const target = failedMap ?? this.ml;
    if (target) {
      try {
        target.remove?.();
      } catch {
        // ignore remove errors during fallback
      }
      if (this.ml === target) {
        this.ml = null;
      }
    }
    const snap = this.lastSnap ?? this.explorationContext?.getSnapshot();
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
    const mk = (cls: string, parent: HTMLElement, hidden = false) => {
      const el = document.createElement("div");
      el.className = cls;
      if (hidden) el.hidden = true;
      parent.appendChild(el);
      return el;
    };
    const shell = mk("honua-map-shell", this);
    const canvasHost = mk("honua-map-canvas", shell);
    const swipeOverlay = mk("honua-map-swipe-overlay", shell, true);
    const overlaySlots: Record<string, HTMLDivElement> = {};
    for (const pos of ["top-left", "top-right", "bottom-left", "bottom-right"]) {
      overlaySlots[pos] = mk(`honua-map-overlay honua-map-overlay-${pos}`, shell);
    }

    let hasChildBasemapSwitcher = false;
    for (const child of slottedChildren) {
      if (child.tagName.toLowerCase() === "honua-basemap-switcher") hasChildBasemapSwitcher = true;
      const req = (child.getAttribute("slot") ?? child.getAttribute("position") ?? "top-left").trim().toLowerCase();
      (overlaySlots[req] ?? overlaySlots["top-left"]).appendChild(child);
    }

    const bsAttr = this.getAttribute("basemap-switcher");
    if (this.hasAttribute("basemap-switcher") && bsAttr !== "false" && bsAttr !== "0" && !hasChildBasemapSwitcher) {
      const switcher = document.createElement("honua-basemap-switcher");
      if (bsAttr && bsAttr !== "true") switcher.setAttribute("presets", bsAttr);
      overlaySlots["top-left"].appendChild(switcher);
    }

    const drawEl = mk("honua-draw-bar", overlaySlots["top-left"], true);
    const hud = mk("honua-map-hud", shell);
    hud.innerHTML = `<button type="button" class="honua-btn" data-map-action="zoom-in" aria-label="Zoom in">${ICONS.plus}</button><button type="button" class="honua-btn" data-map-action="zoom-out" aria-label="Zoom out">${ICONS.minus}</button><button type="button" class="honua-btn" data-map-action="fit" aria-label="Reset view">${ICONS.fit}</button>`;
    hud.addEventListener("click", (ev) => {
      const action = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>("button[data-map-action]")?.dataset
        .mapAction;
      if (action === "zoom-in") this.zoomBy(1);
      else if (action === "zoom-out") this.zoomBy(-1);
      else if (action === "fit") this.fitToData();
    });

    const popup = mk("honua-map-popup", shell, true);
    const tooltip = mk("honua-map-tooltip", shell, true);
    const status = mk("honua-map-status", shell);
    status.textContent = "Loading map…";

    this.shellEl = shell;
    this.canvasEl = canvasHost;
    this.swipeEl = swipeOverlay;
    this.popupEl = popup;
    this.tooltipEl = tooltip;
    this.statusEl = status;
    this.drawEl = drawEl;
    this.drawUi();
  }

  private getAllowedDrawModes(): Array<"polygon" | "line"> {
    const raw = (this.getAttribute("draw-mode") ?? "").trim().toLowerCase();
    if (!raw || raw === "off" || raw === "false" || raw === "0") return [];
    if (raw === "polygon") return ["polygon"];
    if (raw === "line") return ["line"];
    return ["polygon", "line"];
  }

  private drawGeom(): Polygon | LineString | null {
    if (this.drawTool === "polygon" && this.drawPts.length >= 3) {
      const ring = [...this.drawPts, this.drawPts[0]];
      return { type: "Polygon", coordinates: [ring] };
    }
    if (this.drawTool === "line" && this.drawPts.length >= 2) {
      return { type: "LineString", coordinates: [...this.drawPts] };
    }
    return null;
  }

  private drawMetrics() {
    const geometry = this.drawGeom();
    const areaSqMeters = geometry?.type === "Polygon" ? geodesicAreaSqMeters(geometry) : 0;
    const pts = this.drawPts;
    let distanceMeters = 0;
    for (let i = 1; i < pts.length; i += 1) distanceMeters += haversineDistanceMeters(pts[i - 1], pts[i]);
    if (this.drawTool === "polygon" && pts.length >= 3)
      distanceMeters += haversineDistanceMeters(pts[pts.length - 1], pts[0]);
    return {
      geometry,
      areaSqMeters,
      acres: areaSqMeters / 4046.8564224,
      hectares: areaSqMeters / 10_000,
      distanceMeters,
      km: distanceMeters / 1000,
      miles: distanceMeters / 1609.344,
    };
  }

  private commitDraw(): void {
    const m = this.drawMetrics();
    if (m.geometry?.type === "Polygon" && this.canPublish("filters")) {
      this.pubDraw = true;
      const label = `Drawn area (${m.acres >= 1 ? `${m.acres.toFixed(1)} ac` : `${m.hectares.toFixed(2)} ha`})`;
      this.explorationContext?.setSpatialFilter("draw", m.geometry, { actorId: this.actorId, label });
    } else if (this.pubDraw) {
      this.pubDraw = false;
      this.explorationContext?.setSpatialFilter("draw", null, { actorId: this.actorId });
    }
    const freshSnap = this.explorationContext?.getSnapshot() ?? this.lastSnap;
    if (freshSnap) {
      this.render(freshSnap);
    } else {
      this.drawUi();
      this.syncDraw();
    }
    this.emit("honua:draw-change", { mode: this.drawTool, ...m, vertexCount: this.drawPts.length });
  }

  private drawUi(): void {
    if (!this.drawEl) return;
    const modes = this.getAllowedDrawModes();
    if (modes.length === 0) {
      this.drawEl.hidden = true;
      return;
    }
    this.drawEl.hidden = false;
    const m = this.drawMetrics();
    const n = this.drawPts.length;
    const readout =
      this.drawTool === "polygon" && m.areaSqMeters > 0
        ? `${m.acres.toFixed(1)} ac · ${m.hectares.toFixed(2)} ha`
        : this.drawTool === "line" && m.distanceMeters > 0
          ? `${m.km.toFixed(2)} km · ${m.miles.toFixed(2)} mi`
          : this.drawTool !== "off"
            ? n === 0
              ? `Click map to draw ${this.drawTool}`
              : `${n} pt${n > 1 ? "s" : ""} · click to add`
            : "";

    const btn = (tool: "polygon" | "line", lbl: string) =>
      modes.includes(tool)
        ? `<button type="button" class="honua-btn${this.drawTool === tool ? " honua-btn-primary" : ""}" data-draw-tool="${tool}">${lbl}</button>`
        : "";
    this.drawEl.innerHTML = `<div class="honua-draw-btns">${btn("polygon", "Area")}${btn("line", "Measure")}${n > 0 && !this.drawClosed ? `<button type="button" class="honua-btn" data-draw-finish>Done</button>` : ""}${n > 0 || this.drawTool !== "off" ? `<button type="button" class="honua-btn honua-btn-ghost" data-draw-clear>Clear</button>` : ""}</div>${readout ? `<span class="honua-draw-readout" data-draw-readout>${escapeHtml(readout)}</span>` : ""}`;

    this.drawEl.querySelectorAll<HTMLButtonElement>("[data-draw-tool]").forEach((b) => {
      b.addEventListener("click", () => {
        const next = b.dataset.drawTool as "polygon" | "line";
        this.drawTool = this.drawTool === next && !this.drawClosed ? "off" : next;
        this.drawPts = [];
        this.drawClosed = false;
        this.commitDraw();
      });
    });
    this.drawEl.querySelector("[data-draw-finish]")?.addEventListener("click", () => {
      this.drawClosed = true;
      this.noClickUntil = Date.now() + 280;
      this.commitDraw();
    });
    this.drawEl.querySelector("[data-draw-clear]")?.addEventListener("click", () => this.clearDraw());
  }

  private syncDraw(): void {
    const map = this.ml;
    if (!map || !this.ready) return;
    const srcId = "honua-draw-src";
    const features: Feature[] = [];
    const geom = this.drawGeom();
    if (geom) features.push({ type: "Feature", geometry: geom, properties: {} });
    else if (this.drawPts.length >= 2) {
      features.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: [...this.drawPts] },
        properties: {},
      });
    }
    for (const pt of this.drawPts)
      features.push({ type: "Feature", geometry: { type: "Point", coordinates: pt }, properties: {} });
    const fc: FeatureCollection = { type: "FeatureCollection", features };
    if (!map.getSource?.(srcId)) {
      if (features.length === 0) return;
      map.addSource?.(srcId, { type: "geojson", data: fc });
      map.addLayer?.({
        id: `${srcId}-fill`,
        type: "fill",
        source: srcId,
        filter: POLY_FILTER,
        paint: { "fill-color": "#0b6e8c", "fill-opacity": 0.2 },
      });
      map.addLayer?.({
        id: `${srcId}-line`,
        type: "line",
        source: srcId,
        filter: LINE_FILTER,
        paint: { "line-color": "#0b6e8c", "line-width": 2.4, "line-dasharray": [4, 2] },
      });
      map.addLayer?.({
        id: `${srcId}-pts`,
        type: "circle",
        source: srcId,
        filter: PT_FILTER,
        paint: {
          "circle-radius": 4.5,
          "circle-color": "#ffffff",
          "circle-stroke-color": "#0b6e8c",
          "circle-stroke-width": 2,
        },
      });
    } else {
      map.getSource?.(srcId)?.setData?.(fc);
    }
  }

  private updSwipe(snapshot: ExplorationSnapshot): void {
    if (!this.swipeEl) return;
    const swipe = snapshot.swipe;
    if (!swipe || !swipe.active) {
      this.swipeEl.hidden = true;
      return;
    }
    const beforeLabel = snapshot.layers.find((l) => l.id === swipe.beforeLayerId)?.label ?? swipe.beforeLayerId;
    const afterLabel = snapshot.layers.find((l) => l.id === swipe.afterLayerId)?.label ?? swipe.afterLayerId;
    this.swipeEl.hidden = false;
    this.swipeEl.innerHTML = `<div class="honua-swipe-divider" style="left:${swipe.position}%"><span class="honua-swipe-badge honua-swipe-badge-before">${escapeHtml(beforeLabel)}</span><span class="honua-swipe-handle" aria-hidden="true">↔</span><span class="honua-swipe-badge honua-swipe-badge-after">${escapeHtml(afterLabel)}</span></div>`;
  }

  private async loadSolo(ctx: ReturnType<typeof createExplorationContext>, sourceName: string): Promise<void> {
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

    this.soloClient = createHonua();
    try {
      const src = await this.soloClient.open(sourceName);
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
    if (this.initStarted || !this.canvasEl) return;
    this.initStarted = true;

    const enterSvg = () => {
      this.svgMode = true;
      const s = this.lastSnap ?? this.explorationContext?.getSnapshot();
      if (s) {
        if (this.followsSlice("camera")) this.applyCam(s, true);
        this.renderSvgMap(s);
      }
    };
    if (!detectWebGLSupport()) {
      enterSvg();
      return;
    }

    try {
      const mod = await import("maplibre-gl").catch(() => null);
      const maplibre = (mod as any)?.default ?? mod;
      if (!maplibre || typeof maplibre.Map !== "function" || !this.isConnected) {
        enterSvg();
        return;
      }

      ensureMapLibreWorkerUrl(maplibre);

      const numAttr = (k: string) => {
        const raw = this.getAttribute(k);
        const v = Number(raw);
        return raw !== null && Number.isFinite(v) ? v : undefined;
      };
      const initialSnap = this.lastSnap ?? this.explorationContext?.getSnapshot();
      const ic = this.followsSlice("camera") ? initialSnap?.camera : null;
      const basemapKey = this.bmKey(initialSnap);
      this.lastBm = basemapKey;
      const style = resolveBasemapStyleSpec(basemapKey);
      const center = (ic?.center ? ([ic.center[0], ic.center[1]] as [number, number]) : null) ??
        parseCenter(this.getAttribute("center")) ?? [-156.45, 20.82];
      const zoom = ic?.zoom ?? numAttr("zoom") ?? 10;
      const pitch = ic?.pitch ?? numAttr("pitch");
      const bearing = ic?.bearing ?? numAttr("bearing");

      const map: HonuaMapLike = new maplibre.Map({
        container: this.canvasEl,
        style,
        center,
        zoom,
        ...(pitch !== undefined ? { pitch } : {}),
        ...(bearing !== undefined ? { bearing } : {}),
        attributionControl: false,
      });

      this.ml = map;
      try {
        const mapWithControls = map as HonuaMapLike & {
          addControl?: (ctrl: unknown, pos?: string) => void;
        };
        if (typeof mapWithControls.addControl === "function") {
          if (typeof maplibre.ScaleControl === "function") {
            const scaleUnit = this.getAttribute("scale-unit") === "metric" ? "metric" : "imperial";
            mapWithControls.addControl(new maplibre.ScaleControl({ maxWidth: 110, unit: scaleUnit }), "bottom-right");
          }
          if (typeof maplibre.AttributionControl === "function") {
            mapWithControls.addControl(new maplibre.AttributionControl({ compact: true }), "bottom-right");
          }
        }
      } catch {
        // Ignore optional controls on minimal mock map instances.
      }

      const handleStyleReady = () => {
        if (!this.isConnected || this.svgMode) return;
        this.ready = true;
        this.primaryIds = [];
        this.boundLayers.clear();
        this.lastVizKey = "";
        this.clustered = false;
        const snap = this.lastSnap ?? this.explorationContext?.getSnapshot();
        if (snap) {
          this.syncLayers(snap);
          if (!this.initLoaded) {
            this.initLoaded = true;
            if (this.followsSlice("camera") && snap.camera && snap.camera.seq !== this.lastCamSeq) {
              this.applyCam(snap, true);
            } else if (!this.getAttribute("center") && !(this.followsSlice("camera") && snap.camera)) {
              this.fitToData(true);
            }
            this.pubExt();
          }
          const fresh = this.explorationContext?.getSnapshot() ?? snap;
          this.lastSnap = fresh;
          this.updateStatus(fresh);
        }
      };

      map.on?.("style.load", handleStyleReady);
      map.on?.("load", () => {
        if (!this.ready) handleStyleReady();
      });

      map.on?.("dragstart", () => {
        if (this.extCam && !this.startExtCam) this.clearExtCam();
      });

      map.on?.("wheel", () => {
        if (this.extCam && !this.startExtCam) this.clearExtCam();
      });

      map.on?.("move", () => {
        if (!this.isConnected || !this.ready) return;
        this.pubCam();
      });

      map.on?.("moveend", () => {
        if (!this.isConnected || !this.ready || this.startExtCam) return;
        const wasExternal = this.extCam;
        if (wasExternal) this.clearExtCam();
        this.schedExt();
        if (!wasExternal) this.pubCam();
        if (this.lastSnap?.swipe?.active) {
          this.syncLayers(this.lastSnap);
        }
      });

      map.on?.("resize", () => {
        if (!this.isConnected || !this.ready) return;
        this.schedExt();
      });

      map.on?.("click", (ev: any) => {
        if (!ev?.lngLat) return;
        const lngLat: [number, number] = [Number(ev.lngLat.lng), Number(ev.lngLat.lat)];
        if (this.drawTool !== "off" && !this.drawClosed) {
          this.drawPts = [...this.drawPts, lngLat];
          this.commitDraw();
        }
        this.emit("honua:map-click", {
          lngLat,
          point: ev.point ? ([Number(ev.point.x), Number(ev.point.y)] as [number, number]) : undefined,
        });
      });

      map.on?.("dblclick", (ev: any) => {
        if (this.drawTool !== "off" && !this.drawClosed && this.drawPts.length >= 2) {
          ev?.preventDefault?.();
          this.drawClosed = true;
          this.noClickUntil = Date.now() + 280;
          this.commitDraw();
        }
      });

      map.on?.("error", () => {
        if (!this.ready && this.isConnected) {
          const mapAny = map as HonuaMapLike & { setStyle?: (style: unknown) => void };
          if (!this.offlineFallback && typeof mapAny.setStyle === "function") {
            this.offlineFallback = true;
            try {
              mapAny.setStyle(buildBlankBasemapStyle(this.lastBm ?? "daylight"));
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

  private swipeLng(position: number): number | null {
    const map = this.ml;
    if (!map) return null;
    const width = this.canvasEl?.clientWidth ?? 800;
    const height = this.canvasEl?.clientHeight ?? 520;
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

  private syncLayers(snapshot: ExplorationSnapshot): void {
    const map = this.ml;
    if (!map || !this.ready) return;
    const basemap = this.bmKey(snapshot);
    const pal = resolveBasemapPalette(basemap);
    const swipe = snapshot.swipe?.active ? snapshot.swipe : null;
    const splitLng = swipe ? this.swipeLng(swipe.position) : null;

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
        const isZone = layer.kind === "zone";
        const isOverlay = layer.kind === "overlay";
        const fillCol = layer.color ?? (isZone ? "#f2555a" : pal.land);
        const lineCol = isZone ? (layer.color ?? "#f2555a") : isOverlay ? (layer.color ?? pal.stroke) : pal.stroke;
        map.addLayer?.(
          {
            id: `${srcId}-fill`,
            type: "fill",
            source: srcId,
            filter: POLY_FILTER,
            paint: {
              "fill-color": fillCol,
              "fill-opacity": isZone ? (pal.dark ? 0.24 : 0.18) : isOverlay ? 0.3 : 0.14,
            },
          },
          ctxLabelBeforeId,
        );
        map.addLayer?.(
          {
            id: `${srcId}-line`,
            type: "line",
            source: srcId,
            filter: LINE_FILTER,
            paint: {
              "line-color": lineCol,
              "line-width": isZone ? 2 : isOverlay ? 2.2 : 1.3,
              ...(isZone ? { "line-dasharray": [3, 2] } : isOverlay ? { "line-dasharray": [4, 3] } : {}),
            },
          },
          ctxLabelBeforeId,
        );
        if (isZone || isOverlay) {
          map.addLayer?.({
            id: `${srcId}-point`,
            type: "circle",
            source: srcId,
            filter: PT_FILTER,
            paint: {
              "circle-radius": isZone ? 7 : 7.5,
              "circle-color": layer.color ?? (isZone ? "#f2555a" : "#f59e0b"),
              "circle-stroke-color": "#ffffff",
              "circle-stroke-width": 2,
            },
          });
        }
      } else {
        map.getSource?.(srcId)?.setData?.(fc);
      }

      if (layer.interactive && !this.boundLayers.has(layer.id)) {
        this.boundLayers.add(layer.id);
        const layerId = layer.id;
        for (const lid of [`${srcId}-point`, `${srcId}-fill`, `${srcId}-line`]) {
          if (!map.getLayer?.(lid)) continue;
          map.on?.("click", lid, (ev: any) => {
            if (this.noClick()) return;
            const hit = ev?.features?.[0];
            const idx = Number(hit?.properties?.__honuaLayerIndex);
            const currentLayer = this.lastSnap?.layers.find((l) => l.id === layerId);
            const original = Number.isInteger(idx) ? currentLayer?.features?.[idx] : hit;
            if (!original) return;
            this.emit("honua:layer-click", {
              layerId,
              feature: original,
              lngLat: ev?.lngLat ? ([Number(ev.lngLat.lng), Number(ev.lngLat.lat)] as [number, number]) : undefined,
            });
          });
          map.on?.("mousemove", lid, () => this.setCur("pointer"));
          map.on?.("mouseleave", lid, () => this.setCur(""));
        }
      }

      const isSwipeLayer = swipe && (layer.id === swipe.beforeLayerId || layer.id === swipe.afterLayerId);
      const vis = layer.visible || isSwipeLayer ? "visible" : "none";
      for (const lid of [`${srcId}-fill`, `${srcId}-line`, `${srcId}-point`]) {
        if (map.getLayer?.(lid)) map.setLayoutProperty?.(lid, "visibility", vis);
      }
    }

    // 2. Sync primary interactive feature layer (supporting all 6 VisualizationPresets!)
    const primaryLayer = snapshot.layers.find((l) => l.kind === "primary");
    const primaryVisible = primaryLayer ? primaryLayer.visible : true;
    const primarySrcId = "honua-primary";
    const viz = this.getViz(snapshot);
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
    let ghostFeatures: readonly Feature[] = isDimMode ? getGhostFeatures(snapshot) : [];

    if (swipe && splitLng !== null) {
      if (primaryLayer?.id === swipe.beforeLayerId) {
        activeFeatures = clipFeaturesByLng(activeFeatures, splitLng, "left");
        ghostFeatures = clipFeaturesByLng(ghostFeatures, splitLng, "left");
      } else if (primaryLayer?.id === swipe.afterLayerId) {
        activeFeatures = clipFeaturesByLng(activeFeatures, splitLng, "right");
        ghostFeatures = clipFeaturesByLng(ghostFeatures, splitLng, "right");
      }
    }

    const categoryColorMap = this.catColorMap(snapshot);
    const ghostColor = pal.dark ? "#64748b" : "#94a3b8";

    // Draw ghost context underneath matched features so active data always reads on top
    const wrapFeat = (f: Feature, idx: number, ghost: boolean) => {
      const fid = getFeatureId(f, idx);
      return {
        ...f,
        geometry: geometryForPreset(f.geometry, viz),
        properties: {
          ...(f.properties ?? {}),
          __honuaId: fid,
          __honuaColor: ghost ? ghostColor : this.featColor(f, snapshot, pal.dark, categoryColorMap),
          __honuaRadius: ghost ? 4.5 : this.featRadius(f, snapshot),
          __honuaSelected: !ghost && snapshot.selectedFeatureId === fid ? 1 : 0,
          __honuaAlert: !ghost && (f.properties as Record<string, unknown> | null)?.inRestrictedZone ? 1 : 0,
          __honuaGhost: ghost ? 1 : 0,
        },
      };
    };
    const coloredFeatures = [
      ...ghostFeatures.map((f, i) => wrapFeat(f, i, true)),
      ...activeFeatures.map((f, i) => wrapFeat(f, i, false)),
    ];
    const primaryFc: FeatureCollection = { type: "FeatureCollection", features: coloredFeatures };

    const needsRebuild = !map.getSource?.(primarySrcId) || this.clustered !== wantCluster || this.lastVizKey !== vizKey;

    if (needsRebuild) {
      for (const lid of this.primaryIds) {
        if (map.getLayer?.(lid)) map.removeLayer?.(lid);
      }
      this.primaryIds = [];

      if (!map.getSource?.(primarySrcId) || this.clustered !== wantCluster) {
        if (map.getSource?.(primarySrcId)) map.removeSource?.(primarySrcId);
        const clusterOpts =
          wantCluster && viz?.kind === "cluster"
            ? { cluster: true, clusterRadius: viz.radius ?? 48, clusterMaxZoom: viz.maxZoom ?? 14 }
            : {};
        map.addSource?.(primarySrcId, { type: "geojson", data: primaryFc, ...clusterOpts });
        this.clustered = wantCluster;
      } else {
        map.getSource?.(primarySrcId)?.setData?.(primaryFc);
      }

      const labelBeforeId = findFirstLabelLayerId(map);
      const layerSpecs = this.buildSpecs(primarySrcId, viz, pal.dark);
      for (const spec of layerSpecs) {
        const belowLabels = spec.type === "fill" || spec.type === "line" || spec.type === "heatmap";
        map.addLayer?.(spec, belowLabels ? labelBeforeId : undefined);
        this.primaryIds.push(String(spec.id));
      }
      this.bindEvents(map);
      this.syncDraw();
      this.lastVizKey = vizKey;
    } else {
      map.getSource?.(primarySrcId)?.setData?.(primaryFc);
    }

    const pVis = primaryVisible ? "visible" : "none";
    for (const lid of this.primaryIds) {
      if (map.getLayer?.(lid)) map.setLayoutProperty?.(lid, "visibility", pVis);
    }
  }

  private buildSpecs(sourceId: string, viz: VisualizationPreset | null, isDark: boolean): Record<string, unknown>[] {
    const L = (
      id: string,
      type: string,
      filter: unknown,
      paint: Record<string, unknown>,
      layout?: Record<string, unknown>,
    ) => ({
      id,
      type,
      source: sourceId,
      ...(filter ? { filter } : {}),
      paint,
      ...(layout ? { layout } : {}),
    });

    if (viz?.kind === "cluster") {
      const r = viz.palette ? resolveUiPalette(viz.palette, "blues") : [viz.color ?? "#0072b2", "#125c96", "#083661"];
      const [c0, c1, c2] = [r[0] ?? "#0072b2", r[Math.floor(r.length / 2)] ?? "#125c96", r[r.length - 1] ?? "#083661"];
      const hasCount = ["has", "point_count"];
      return [
        L("honua-primary-clusters", "circle", hasCount, {
          "circle-color": ["step", ["get", "point_count"], c0, 15, c1, 50, c2],
          "circle-radius": ["step", ["get", "point_count"], 16, 15, 22, 50, 28],
          "circle-stroke-color": "#fff",
          "circle-stroke-width": 2,
        }),
        L(
          "honua-primary-cluster-count",
          "symbol",
          hasCount,
          { "text-color": "#fff" },
          {
            "text-field": ["get", "point_count_abbreviated"],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-size": 12,
          },
        ),
        L("honua-primary-point", "circle", ["!", hasCount], {
          "circle-radius": ["case", IS_SEL, 9, 6.5],
          "circle-color": ["get", "__honuaColor"],
          "circle-stroke-color": "#fff",
          "circle-stroke-width": 2,
        }),
      ];
    }

    if (viz?.kind === "heatmap") {
      const wf = viz.weightField ?? viz.field;
      const rh = viz.palette ? resolveUiPalette(viz.palette, "viridis") : DEFAULT_HEATMAP_PALETTE;
      const [h0, h1, h2] = [
        rh[0] ?? DEFAULT_HEATMAP_PALETTE[0],
        rh[Math.floor(rh.length / 2)] ?? DEFAULT_HEATMAP_PALETTE[1],
        rh[rh.length - 1] ?? DEFAULT_HEATMAP_PALETTE[2],
      ];
      return [
        L("honua-primary-heatmap", "heatmap", null, {
          "heatmap-radius": viz.radius ?? 26,
          "heatmap-intensity": viz.intensity ?? 1.1,
          ...(wf ? { "heatmap-weight": ["coalesce", ["to-number", ["get", wf]], 1] } : {}),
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
        }),
        L("honua-primary-point", "circle", PT_FILTER, {
          "circle-radius": ["case", IS_SEL, 8, 4],
          "circle-color": ["get", "__honuaColor"],
          "circle-opacity": ["case", IS_SEL, 0.95, 0.35],
          "circle-stroke-color": "#fff",
          "circle-stroke-width": ["case", IS_SEL, 2, 0.5],
        }),
      ];
    }

    if (viz?.kind === "extrusion") {
      return [
        L("honua-primary-extrusion", "fill-extrusion", POLY_FILTER, {
          "fill-extrusion-color": ["get", "__honuaColor"],
          "fill-extrusion-height": [
            "case",
            IS_GHOST,
            0,
            ["*", ["coalesce", ["to-number", ["get", viz.heightField]], 0], viz.heightScale ?? 1],
          ],
          "fill-extrusion-base": viz.baseField ? ["coalesce", ["to-number", ["get", viz.baseField]], 0] : 0,
          "fill-extrusion-opacity": viz.opacity ?? 0.86,
        }),
        L("honua-primary-selected-halo", "line", ["all", POLY_FILTER, IS_SEL], {
          "line-color": isDark ? "#fff" : "#0b1117",
          "line-width": 3,
        }),
      ];
    }

    const isProp = viz?.kind === "proportional-symbol";
    const ghostCol = isDark ? "#475569" : "#94a3b8";
    const lineW = (g: number, s: number, n: number) => ["case", IS_GHOST, g, IS_SEL, s, n];
    return [
      L("honua-primary-fill", "fill", POLY_FILTER, {
        "fill-color": ["get", "__honuaColor"],
        "fill-opacity": ["case", IS_GHOST, 0.16, IS_SEL, 0.92, isProp ? 0.36 : 0.78],
      }),
      L("honua-primary-selected-halo", "line", ["all", LINE_FILTER, IS_SEL], {
        "line-color": isDark ? "rgba(255,255,255,0.45)" : "rgba(15,27,38,0.28)",
        "line-width": 6,
        "line-blur": 1.5,
      }),
      L("honua-primary-outline", "line", LINE_FILTER, {
        "line-color": ["case", IS_GHOST, ghostCol, IS_SEL, isDark ? "#fff" : "#0b1117", isDark ? "#1e293b" : "#fff"],
        "line-opacity": ["case", IS_GHOST, 0.32, 0.92],
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          6,
          lineW(0.6, 2.6, 0.8),
          11,
          lineW(0.8, 3.2, 1.25),
          15,
          lineW(1.0, 3.8, 2.0),
        ],
      }),
      L("honua-primary-point-halo", "circle", ["all", PT_FILTER, ["!=", ["get", "__honuaGhost"], 1]], {
        "circle-radius": isProp
          ? ["+", ["get", "__honuaRadius"], ["case", IS_SEL, 5.5, 3.5]]
          : ["case", IS_ALERT, 16, IS_SEL, 15, 10.5],
        "circle-color": ["case", IS_ALERT, "#f2555a", ["get", "__honuaColor"]],
        "circle-opacity": ["case", IS_ALERT, 0.34, IS_SEL, 0.34, 0.2],
      }),
      L("honua-primary-point", "circle", PT_FILTER, {
        "circle-radius": isProp
          ? ["case", IS_GHOST, 4.5, IS_SEL, ["+", ["get", "__honuaRadius"], 2.5], ["get", "__honuaRadius"]]
          : ["case", IS_GHOST, 4.5, IS_SEL, 8.5, 6.5],
        "circle-color": ["case", IS_ALERT, "#f2555a", ["get", "__honuaColor"]],
        "circle-opacity": ["case", IS_GHOST, 0.16, 0.94],
        "circle-stroke-color": ["case", IS_GHOST, ghostCol, isDark ? "#0f172a" : "#fff"],
        "circle-stroke-opacity": ["case", IS_GHOST, 0.28, 1],
        "circle-stroke-width": lineW(1, 2.5, 1.8),
      }),
    ];
  }

  private setCur(v: string): void {
    const c = this.ml?.getCanvas?.();
    if (c) c.style.cursor = v;
  }

  private bindEvents(map: HonuaMapLike): void {
    for (const lid of ["honua-primary-fill", "honua-primary-extrusion", "honua-primary-point"]) {
      if (!map.getLayer?.(lid)) continue;
      map.on?.("click", lid, (ev: any) => {
        if (this.noClick()) return;
        const hit = ev?.features?.find((f: any) => f?.properties?.__honuaGhost !== 1);
        const original = this.findFeatureById(String(hit?.properties?.__honuaId ?? ""));
        if (original && this.explorationContext && this.canPublish("selection")) {
          this.explorationContext.selectFeature(original, { actorId: this.actorId, openDrawer: true });
          this.render(this.explorationContext.getSnapshot());
        }
      });
      map.on?.("mousemove", lid, (ev: any) => {
        if (this.drawTool !== "off" && !this.drawClosed) {
          this.setCur("crosshair");
          return;
        }
        const hit = ev?.features?.find((f: any) => f?.properties?.__honuaGhost !== 1);
        if (!hit) {
          this.setCur("");
          return;
        }
        this.setCur("pointer");
        const original = this.findFeatureById(String(hit?.properties?.__honuaId ?? ""));
        if (original && this.explorationContext) {
          this.explorationContext.hoverFeature(original, { actorId: this.actorId });
          this.showTooltip(original, ev.point?.x ?? 20, ev.point?.y ?? 20);
        }
      });
      map.on?.("mouseleave", lid, () => {
        this.setCur("");
        this.hideTooltip();
        this.explorationContext?.hoverFeature(null, { actorId: this.actorId });
      });
    }
  }

  private svgBBox(snapshot: ExplorationSnapshot): BBox {
    const base = this.svgBox ??
      computeFeaturesBBox([
        ...snapshot.layers
          .filter((l) => l.kind !== "primary" && l.visible && l.features)
          .flatMap((l) => l.features ?? []),
        ...snapshot.allFeatures,
      ]) ?? [-156.7, 20.6, -156.0, 21.0];
    if (this.svgZ === 1 && this.svgX === 0 && this.svgY === 0) return base;
    const cx = (base[0] + base[2]) / 2;
    const cy = (base[1] + base[3]) / 2;
    const hw = (base[2] - base[0]) / (2 * this.svgZ);
    const hh = (base[3] - base[1]) / (2 * this.svgZ);
    return [cx - hw, cy - hh, cx + hw, cy + hh];
  }

  private renderSvgMap(snapshot: ExplorationSnapshot): void {
    if (!this.canvasEl) return;
    const bbox = this.svgBBox(snapshot);
    const pal = resolveBasemapPalette(this.bmKey(snapshot));
    const [width, height, pad] = [800, 520, 28];
    const scale = Math.min(
      (width - pad * 2) / Math.max(0.001, bbox[2] - bbox[0]),
      (height - pad * 2) / Math.max(0.001, bbox[3] - bbox[1]),
    );
    const midX = (bbox[0] + bbox[2]) / 2;
    const midY = (bbox[1] + bbox[3]) / 2;
    const project = (x: number, y: number): [number, number] => [
      width / 2 + (x - midX) * scale + this.svgX,
      height / 2 - (y - midY) * scale + this.svgY,
    ];
    const ringPath = (r: readonly number[][], close = true) =>
      `${r
        .map(([x, y], i) => {
          const [px, py] = project(x, y);
          return `${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`;
        })
        .join(" ")}${close ? " Z" : ""}`;
    const geomToPath = (g: Geometry) =>
      g.type === "Polygon"
        ? g.coordinates.map((r) => ringPath(r)).join(" ")
        : g.type === "MultiPolygon"
          ? g.coordinates.flatMap((p) => p.map((r) => ringPath(r))).join(" ")
          : g.type === "LineString"
            ? ringPath(g.coordinates, false)
            : "";

    const swipe = snapshot.swipe?.active ? snapshot.swipe : null;
    const splitX = swipe ? (width * swipe.position) / 100 : width;
    const parts = [`<rect width="${width}" height="${height}" fill="${escapeHtml(pal.bg)}"/>`];
    if (swipe) {
      parts.push(
        `<defs><clipPath id="honua-clip-before"><rect width="${splitX.toFixed(1)}" height="${height}"/></clipPath><clipPath id="honua-clip-after"><rect x="${splitX.toFixed(1)}" width="${(width - splitX).toFixed(1)}" height="${height}"/></clipPath></defs>`,
      );
    }

    for (const layer of snapshot.layers) {
      const isSwipe = swipe && (layer.id === swipe.beforeLayerId || layer.id === swipe.afterLayerId);
      if (layer.kind === "primary" || (!layer.visible && !isSwipe) || !layer.features) continue;
      const clip =
        swipe && layer.id === swipe.beforeLayerId
          ? ' clip-path="url(#honua-clip-before)"'
          : swipe && layer.id === swipe.afterLayerId
            ? ' clip-path="url(#honua-clip-after)"'
            : "";
      parts.push(`<g data-honua-layer="${escapeHtml(layer.id)}"${clip}>`);
      for (let fi = 0; fi < layer.features.length; fi += 1) {
        const f = layer.features[fi];
        if (!f.geometry) continue;
        const ia = layer.interactive
          ? ` data-layer-id="${escapeHtml(layer.id)}" data-layer-index="${fi}" style="cursor:pointer"`
          : "";
        if (f.geometry.type === "Point") {
          const [cx, cy] = project(f.geometry.coordinates[0], f.geometry.coordinates[1]);
          parts.push(
            `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" fill="${escapeHtml(layer.color ?? (layer.kind === "zone" ? "#f2555a" : "#f59e0b"))}" stroke="#fff" stroke-width="2"${ia}/>`,
          );
          continue;
        }
        const d = geomToPath(f.geometry);
        if (!d) continue;
        const col = escapeHtml(
          layer.color ?? (layer.kind === "zone" ? "#f2555a" : layer.kind === "overlay" ? "#0ea5e9" : pal.land),
        );
        parts.push(
          `<path d="${d}" fill="${layer.kind === "overlay" && f.geometry.type.includes("Line") ? "none" : col}" fill-opacity="${layer.kind === "zone" ? ".18" : layer.kind === "overlay" ? ".28" : "1"}" stroke="${layer.kind === "context" ? escapeHtml(pal.stroke) : col}" stroke-width="${layer.kind === "context" ? "1.2" : "2"}"${ia}/>`,
        );
      }
      parts.push("</g>");
    }

    const primaryLayer = snapshot.layers.find((l) => l.kind === "primary");
    const viz = this.getViz(snapshot);
    const svgFeatures = this.followsSlice("filters") ? snapshot.features : snapshot.allFeatures;
    const isDim =
      this.followsSlice("filters") &&
      this.filterMode === "dim" &&
      viz?.kind !== "heatmap" &&
      viz?.kind !== "cluster" &&
      snapshot.features.length < snapshot.allFeatures.length;
    const catMap = this.catColorMap(snapshot);

    if (!primaryLayer || primaryLayer.visible) {
      if (isDim) {
        const gs = pal.dark ? "#475569" : "#94a3b8";
        getGhostFeatures(snapshot).forEach((f, i) => {
          if (!f.geometry) return;
          const fid = getFeatureId(f, i);
          const ga = `data-ghost="true" data-ghost-id="${escapeHtml(fid)}" fill="${gs}" fill-opacity="0.16" stroke="${gs}" stroke-opacity="0.32"`;
          if (f.geometry.type === "Point") {
            const [cx, cy] = project(f.geometry.coordinates[0], f.geometry.coordinates[1]);
            parts.push(`<circle ${ga} cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5"/>`);
          } else {
            const d = geomToPath(f.geometry);
            if (d) parts.push(`<path ${ga} d="${d}"/>`);
          }
        });
      }

      svgFeatures.forEach((f, i) => {
        if (!f.geometry) return;
        const fid = getFeatureId(f, i);
        const col = escapeHtml(this.featColor(f, snapshot, pal.dark, catMap));
        const sel = snapshot.selectedFeatureId === fid;
        const alert = Boolean((f.properties as Record<string, unknown> | null)?.inRestrictedZone);
        if (f.geometry.type === "Point") {
          const [cx, cy] = project(f.geometry.coordinates[0], f.geometry.coordinates[1]);
          const r =
            viz?.kind === "heatmap"
              ? 22
              : viz?.kind === "proportional-symbol"
                ? this.featRadius(f, snapshot)
                : sel
                  ? 8
                  : 6;
          parts.push(
            `<circle data-feature-id="${escapeHtml(fid)}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${viz?.kind === "heatmap" ? "#e69f00" : alert ? "#f2555a" : col}" fill-opacity="${viz?.kind === "heatmap" ? ".28" : ".94"}" stroke="#fff" stroke-width="${sel ? "2.4" : "1.6"}" style="cursor:pointer"/>`,
          );
        } else {
          const d = geomToPath(f.geometry);
          if (d)
            parts.push(
              `<path data-feature-id="${escapeHtml(fid)}" d="${d}" fill="${col}" fill-opacity="${sel ? ".92" : ".78"}" stroke="${sel ? "var(--honua-ink)" : "#fff"}" stroke-width="${sel ? "2.5" : "1.1"}" style="cursor:pointer"/>`,
            );
        }
      });
    }

    const drawGeom = this.drawGeom();
    if (drawGeom) {
      const d = geomToPath(drawGeom);
      if (d)
        parts.push(
          `<path data-draw-geom="true" d="${d}" fill="${drawGeom.type === "Polygon" ? "#0b6e8c" : "none"}" fill-opacity=".2" stroke="#0b6e8c" stroke-width="2.4" stroke-dasharray="5 3"/>`,
        );
    }

    this.canvasEl.innerHTML = `<svg viewBox="0 0 ${width} ${height}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Interactive map">${parts.join("")}</svg>`;
    const svg = this.canvasEl.querySelector("svg");
    if (!svg) return;
    svg.ondblclick = (ev) => {
      if (this.drawTool !== "off" && !this.drawClosed && this.drawPts.length >= 2) {
        ev.preventDefault();
        this.drawClosed = true;
        this.noClickUntil = Date.now() + 280;
        this.commitDraw();
      }
    };
    svg.onclick = (ev) => {
      const rect = svg.getBoundingClientRect();
      const wasActivelyDrawing = this.drawTool !== "off" && !this.drawClosed;
      if (rect.width > 0 && rect.height > 0) {
        const lng = midX + (((ev.clientX - rect.left) / rect.width) * width - width / 2 - this.svgX) / scale;
        const lat = midY - (((ev.clientY - rect.top) / rect.height) * height - height / 2 - this.svgY) / scale;
        if (wasActivelyDrawing) {
          this.drawPts = [...this.drawPts, [lng, lat]];
          this.commitDraw();
        }
        this.emit("honua:map-click", {
          lngLat: [lng, lat] as [number, number],
          point: [ev.clientX - rect.left, ev.clientY - rect.top],
        });
      }
      if (wasActivelyDrawing || this.noClick()) return;
      const lt = (ev.target as Element | null)?.closest<SVGElement>("[data-layer-id]");
      if (lt) {
        const lid = lt.getAttribute("data-layer-id");
        const feat = snapshot.layers.find((l) => l.id === lid)?.features?.[Number(lt.getAttribute("data-layer-index"))];
        if (lid && feat) {
          this.emit("honua:layer-click", { layerId: lid, feature: feat });
          return;
        }
      }
      const fid = (ev.target as Element | null)
        ?.closest<SVGElement>("[data-feature-id]")
        ?.getAttribute("data-feature-id");
      const feature = fid ? this.findFeatureById(fid) : undefined;
      if (feature && this.explorationContext && this.canPublish("selection")) {
        this.explorationContext.selectFeature(feature, { actorId: this.actorId, openDrawer: true });
        this.render(this.explorationContext.getSnapshot());
      }
    };
  }

  private catColorMap(snapshot: ExplorationSnapshot): Readonly<Record<string, string>> | null {
    const viz = this.getViz(snapshot);
    const extCat = this.isExtCat(viz, snapshot.allFeatures);
    const field =
      (viz?.kind === "categorical" ? viz.field : extCat && viz?.kind === "extrusion" ? viz.colorField : null) ??
      this.getAttribute("color-field") ??
      snapshot.colorField;
    if (!field) return null;
    if (viz && viz.kind !== "categorical" && !extCat) return null;
    return groupCategoriesWithOverflow(snapshot.allFeatures, snapshot.features, field, {
      explicitCategories:
        viz?.kind === "categorical" || (extCat && viz?.kind === "extrusion") ? viz.categories : undefined,
      fallbackColors: snapshot.categoryColors,
      palette: viz?.kind === "categorical" || (extCat && viz?.kind === "extrusion") ? viz.palette : undefined,
      maxCategories: viz?.kind === "categorical" ? viz.maxCategories : undefined,
      otherLabel: viz?.kind === "categorical" ? viz.otherLabel : undefined,
      otherColor: viz?.kind === "categorical" ? viz.otherColor : undefined,
    }).colorMap;
  }

  private featColor(
    feature: Feature,
    snapshot: ExplorationSnapshot,
    isDark = false,
    categoryColorMap?: Readonly<Record<string, string>> | null,
  ): string {
    const viz = this.getViz(snapshot);
    const props = (feature.properties as Record<string, unknown> | null) ?? {};
    const extCat = this.isExtCat(viz, snapshot.allFeatures);

    if (viz?.kind === "categorical" || (extCat && viz?.kind === "extrusion")) {
      const field = viz.kind === "categorical" ? viz.field : (viz.colorField ?? viz.heightField);
      const nullColor = resolveNullColor(viz.nullColor, isDark);
      const raw = props[field];
      if (raw === undefined || raw === null || raw === "") return nullColor;
      const key = String(raw);
      if (categoryColorMap && Object.hasOwn(categoryColorMap, key)) return categoryColorMap[key];
      if (viz.categories && Object.hasOwn(viz.categories, key)) return viz.categories[key];
      return (
        this.explorationContext?.getCategoryColor(key) ??
        (viz.kind === "categorical" ? viz.fallbackColor : undefined) ??
        "#94a3b8"
      );
    }

    if (viz?.kind === "choropleth" || (viz?.kind === "extrusion" && (viz.colorField || viz.palette))) {
      const f = viz.kind === "choropleth" ? viz.field : (viz.colorField ?? viz.heightField);
      const norm = viz.kind === "choropleth" ? viz.normalizeBy : undefined;
      const palette = resolveUiPalette(viz.palette, "blues");
      const breaks =
        viz.breaks && viz.breaks.length > 0
          ? viz.breaks
          : computeAutoBreaks(
              snapshot.allFeatures,
              f,
              viz.classes ?? palette.length,
              viz.classification ?? "quantile",
              norm,
            );
      return resolveChoroplethColor(
        extractNumericValue(feature, f, norm),
        breaks,
        palette,
        resolveNullColor(viz.nullColor, isDark),
      );
    }

    if (viz?.kind === "extrusion") return viz.color ?? "#3587be";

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

  private featRadius(feature: Feature, snapshot: ExplorationSnapshot): number {
    const viz = this.getViz(snapshot);
    if (viz?.kind !== "proportional-symbol") return 6.5;
    const [autoMin, autoMax] = computeNumericMinMax(snapshot.allFeatures, viz.field, viz.normalizeBy);
    const minV = viz.minValue ?? autoMin;
    const maxV = viz.maxValue ?? autoMax;
    const numVal = extractNumericValue(feature, viz.field, viz.normalizeBy);
    return resolveProportionalRadius(numVal, minV, maxV, viz.minRadius ?? 5, viz.maxRadius ?? 22);
  }

  private findFeatureById(fid: string): Feature | undefined {
    const snap = this.lastSnap ?? this.explorationContext?.getSnapshot();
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
    const engine = this.svgMode ? "Vector" : "MapLibre GL";
    const items: string[] = [`${shown} / ${total} features`];
    if (snapshot.extent && inView !== shown) items.push(`${inView} in view`);
    if (activeFilters > 0) items.push(`${activeFilters} active filter${activeFilters > 1 ? "s" : ""}`);
    const viz = this.getViz(snapshot);
    if (viz) items.push(viz.kind);
    items.push(engine);
    this.statusEl.innerHTML = items.map((t) => `<span class="honua-map-status-item">${escapeHtml(t)}</span>`).join("");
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
    this.popupEl.innerHTML = `<div class="honua-map-popup-head"><span>${titleHtml}</span><button type="button" class="honua-btn honua-btn-ghost" data-popup-close aria-label="Close popup" style="height:22px;width:22px;padding:0">${ICONS.close}</button></div><dl class="honua-map-popup-body">${rows}</dl>`;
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
    if (this.ml && this.ready) {
      applyMapCamera(this.ml, { zoom: (this.ml.getZoom?.() ?? 10) + delta, duration: 180 });
      return;
    }
    this.svgZ = Math.max(0.5, Math.min(8, this.svgZ * (delta > 0 ? 1.25 : 0.8)));
    if (!this.lastSnap) return;
    this.renderSvgMap(this.lastSnap);
    const bbox = this.svgBBox(this.lastSnap);
    if (this.canPublish("extent")) this.explorationContext?.setExtent(bbox, this.actorId);
    if (this.hasExplicitPublish("camera")) {
      this.explorationContext?.setCamera(
        {
          center: [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2],
          zoom: (Number(this.getAttribute("zoom")) || 10) + Math.log2(this.svgZ),
          duration: 0,
        },
        { actorId: this.actorId },
      );
    }
  }

  private fitToData(instant = false): void {
    const snap = this.lastSnap ?? this.explorationContext?.getSnapshot();
    if (!snap) return;
    const bbox = computeFeaturesBBox(snap.features.length > 0 ? snap.features : snap.allFeatures);
    if (this.ml && this.ready && bbox) {
      this.ml.fitBounds?.(
        [
          [bbox[0], bbox[1]],
          [bbox[2], bbox[3]],
        ],
        { padding: 40, maxZoom: 14, duration: instant || prefersReducedMotion() ? 0 : 220 },
      );
    } else {
      this.svgBox = null;
      this.svgZ = 1;
      this.svgX = 0;
      this.svgY = 0;
      this.renderSvgMap(snap);
      if (this.canPublish("extent")) {
        this.explorationContext?.setExtent(this.svgBBox(snap), this.actorId);
      }
    }
  }
}

export type { LayerEntry };
