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
const GET_COL = ["get", "__honuaColor"];
const GET_RAD = ["get", "__honuaRadius"];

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

  private sh: HTMLDivElement | null = null;
  private cv: HTMLDivElement | null = null;
  private swEl: HTMLDivElement | null = null;
  private ppEl: HTMLDivElement | null = null;
  private ttEl: HTMLDivElement | null = null;
  private stEl: HTMLDivElement | null = null;
  private dwEl: HTMLDivElement | null = null;
  private ml: HonuaMapLike | null = null;
  private ready = false;
  private svgMode = false;
  private svgZ = 1;
  private svgX = 0;
  private svgY = 0;
  private svgBox: BBox | null = null;
  private sc: HonuaClient | null = null;
  private ls: ExplorationSnapshot | null = null;
  private iSt = false;
  private offF = false;
  private iLd = false;
  private lBm: string | null = null;
  private lCs = -1;
  private extCam = false;
  private startExtCam = false;
  private ecT: ReturnType<typeof setTimeout> | null = null;
  private lVz: VisualizationPreset | null = null;
  private lVk = "";
  private cl = false;
  private pIds: string[] = [];
  private bLy = new Set<string>();
  private eT: ReturnType<typeof setTimeout> | null = null;
  private iPr = false;
  private dTl: "off" | "polygon" | "line" = "off";
  private dPt: Array<[number, number]> = [];
  private dCl = false;
  private pDw = false;
  private ncU = 0;

  constructor() {
    super("map");
  }

  private rst(): void {
    this.pIds = [];
    this.bLy.clear();
    this.lVk = "";
    this.cl = false;
  }

  get map(): HonuaMapLike | null {
    return this.ml;
  }

  get visualization(): VisualizationPreset | null {
    const snap = this.ls ?? this.cx?.getSnapshot();
    return snap ? this.gViz(snap) : this.lVz;
  }

  set visualization(preset: VisualizationPreset | null) {
    const cx = this.cx;
    if (this.followsSlice("visualization") && this.canPublish("visualization") && cx) {
      this.lVz = null;
      cx.setVisualization(preset, { actorId: this.actorId });
    } else {
      this.lVz = preset;
    }
    const snap = cx?.getSnapshot() ?? this.ls;
    if (this.isConnected && snap) this.render(snap);
  }

  get filterMode(): "dim" | "hide" {
    return this.ga("filter-mode") === "hide" ? "hide" : "dim";
  }

  setDrawGeometry(geometry: Polygon | LineString | null): void {
    if (!geometry) {
      this.clearDraw();
      return;
    }
    this.dTl = geometry.type === "Polygon" ? "polygon" : "line";
    this.dPt =
      geometry.type === "Polygon"
        ? openRing(geometry.coordinates[0] ?? [])
        : geometry.coordinates.map((p) => [p[0], p[1]]);
    this.dCl = true;
    this.cDraw();
  }

  clearDraw(): void {
    this.dTl = "off";
    this.dPt = [];
    this.dCl = false;
    this.cDraw();
  }

  protected override subscribeSelfEcho(): boolean {
    return true;
  }

  syncTheme(): void {
    const snap = this.ls ?? this.cx?.getSnapshot();
    if (!snap) return;
    if (this.svgMode) this.rSvg(snap);
    else this.pBm(snap);
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "basemap") {
      if (newValue) this.cx?.setBasemap(newValue, { actorId: this.actorId });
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
      this.attrP(true);
    } else if (name === "follow") {
      if (!this.followsSlice("visualization") && !this.lVz && this.ga("preset")) this.attrP(false);
    } else if (name === "draw-mode") {
      this.dUi();
    } else if (name === "filter-mode") {
      const snap = this.ls ?? this.cx?.getSnapshot();
      if (snap) this.render(snap);
    }
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override onConnected(): void {
    this.mkDom();
    const cx = this.cx;
    const a = (k: string) => this.ga(k);
    const onSel = a("on-select");
    if (onSel && cx) cx.addRules(parseDeclarativeActionString("feature.selected", onSel, this.actorId));
    const cf = a("color-field");
    if (cf && cx) cx.setColorField(cf, { actorId: this.actorId });
    const bm = a("basemap");
    if (bm && cx && this.canPublish("basemap") && cx.getSnapshot().basemap === "daylight") {
      cx.setBasemap(bm, { actorId: this.actorId });
    }
    const src = a("source");
    if (!cx && src) {
      const localCtx = createExplorationContext({ sourceId: src, colorField: cf ?? undefined });
      this.context = localCtx;
      void this.lSolo(localCtx, src);
    }
    this.attrP();
    void this.initR();
  }

  protected override onDisconnected(): void {
    this.clearExtCam();
    if (this.eT) {
      clearTimeout(this.eT);
      this.eT = null;
    }
    if (this.ml) {
      try {
        this.ml.remove?.();
      } catch {}
      this.ml = null;
    }
    this.ready = false;
    this.iSt = false;
    this.rst();
    if (this.sc) {
      void this.sc.dispose();
      this.sc = null;
    }
  }

  protected override render(snapshot: ExplorationSnapshot): void {
    this.ls = snapshot;
    this.mkDom();
    if (!this.iPr && this.ga("preset") && snapshot.allFeatures.length > 0) this.attrP(false);
    const dg = snapshot.filterClauses.draw?.geometry;
    if (this.pDw && !dg) {
      this.pDw = false;
      this.dPt = [];
      this.dCl = false;
    } else if (dg?.type === "Polygon" && this.dPt.length === 0) {
      const pts = openRing(dg.coordinates[0] ?? []);
      if (pts.length >= 3) {
        this.dTl = "polygon";
        this.dPt = pts;
        this.dCl = true;
        this.pDw = true;
      }
    }
    if (this.followsSlice("camera")) this.apCam(snapshot);
    this.uStat(snapshot);
    this.uPop(snapshot);
    this.uSw(snapshot);
    this.dUi();
    if (this.svgMode) {
      this.rSvg(snapshot);
      return;
    }
    if (this.ready && this.ml) {
      this.pBm(snapshot);
      this.syncL(snapshot);
      this.sDraw();
    }
  }

  private gViz(snapshot: ExplorationSnapshot): VisualizationPreset | null {
    return this.followsSlice("visualization") ? (snapshot.visualization ?? this.lVz) : this.lVz;
  }

  private eCat(viz: VisualizationPreset | null, allFeatures: readonly Feature[]): boolean {
    return Boolean(
      viz?.kind === "extrusion" &&
        viz.colorField &&
        (viz.categories || isCategoricalField(allFeatures, viz.colorField)),
    );
  }

  private noCk(): boolean {
    return (this.dTl !== "off" && !this.dCl) || Date.now() < this.ncU;
  }

  private clearExtCam(): void {
    this.extCam = false;
    if (this.ecT) {
      clearTimeout(this.ecT);
      this.ecT = null;
    }
  }

  private attrP(fromAttrChange = false): void {
    const a = (k: string) => this.ga(k);
    const pAttr = a("preset");
    const fViz = this.followsSlice("visualization");
    if (!pAttr) {
      if (fromAttrChange && !fViz) this.lVz = null;
      return;
    }
    const cx = this.cx;
    if (!cx) return;
    const snap = cx.getSnapshot();
    if (!fromAttrChange && fViz && snap.visualization !== null) {
      this.iPr = true;
      return;
    }
    const preset = buildPresetFromAttributes(
      pAttr,
      a("field") ?? snap.colorField,
      snap.allFeatures,
      a("breaks"),
      a("palette"),
      snap.categoryColors,
      a("classification"),
      a("unit"),
      a("normalize-by"),
      a("color-field"),
    );
    if (preset) {
      this.iPr = snap.allFeatures.length > 0;
      if (!fViz || !this.canPublish("visualization")) this.lVz = preset;
      else cx.setVisualization(preset, { actorId: this.actorId });
    }
  }

  private bmK(snapshot?: ExplorationSnapshot | null): string {
    const cb = snapshot?.basemap;
    if (cb && cb !== "daylight") return cb;
    const ab = this.ga("basemap");
    if (ab) return ab;
    const ht = this.closest("[theme],[data-honua-theme]");
    if ((ht?.getAttribute("theme") ?? ht?.getAttribute("data-honua-theme")) === "dark") return "dark";
    return cb ?? "daylight";
  }

  private pBm(snapshot: ExplorationSnapshot): void {
    if (!this.ready || !this.ml) return;
    const bm = this.bmK(snapshot);
    if (this.lBm === bm) return;
    this.lBm = bm;
    const m = this.ml as HonuaMapLike & { setStyle?: (style: unknown) => void };
    if (!this.offF && typeof m.setStyle === "function") {
      this.ready = false;
      this.rst();
      m.setStyle(resolveBasemapStyleSpec(bm));
      return;
    }
    const pal = resolveBasemapPalette(bm);
    this.ml.setPaintProperty?.("honua-bg", "background-color", pal.bg);
    for (const l of snapshot.layers) {
      if (l.kind !== "context") continue;
      const s = `honua-ctx-${l.id}`;
      if (this.ml.getLayer?.(`${s}-fill`)) this.ml.setPaintProperty?.(`${s}-fill`, "fill-color", pal.land);
      if (this.ml.getLayer?.(`${s}-line`)) this.ml.setPaintProperty?.(`${s}-line`, "line-color", pal.stroke);
    }
  }

  private apCam(snapshot: ExplorationSnapshot, forceInstant = false): void {
    const cam = snapshot.camera;
    if (!cam || cam.seq === undefined || cam.seq === this.lCs) return;
    if (this.ml && this.ready) {
      const instant = forceInstant || cam.duration === 0 || prefersReducedMotion();
      this.lCs = cam.seq;
      this.clearExtCam();
      this.startExtCam = true;
      this.extCam = true;
      try {
        applyMapCamera(this.ml, cam, instant);
      } finally {
        this.startExtCam = false;
        if (instant) this.extCam = false;
      }
      if (!instant) {
        this.ecT = setTimeout(
          () => {
            this.ecT = null;
            this.extCam = false;
          },
          Math.max(200, (cam.duration ?? 550) + 250),
        );
      }
      return;
    }
    if (!this.svgMode) return;
    this.lCs = cam.seq;
    let bbox: BBox | null = null;
    if (cam.bounds) {
      const px = Math.max(0.01, (cam.bounds[2] - cam.bounds[0]) * 0.25);
      const py = Math.max(0.01, (cam.bounds[3] - cam.bounds[1]) * 0.25);
      bbox = [cam.bounds[0] - px, cam.bounds[1] - py, cam.bounds[2] + px, cam.bounds[3] + py];
    } else if (cam.center) {
      bbox = bboxFromCenterZoom(cam.center, cam.zoom ?? 11);
    }
    if (bbox) {
      this.svgBox = bbox;
      this.svgZ = 1;
      this.svgX = 0;
      this.svgY = 0;
      if (this.canPublish("extent")) this.cx?.setExtent(bbox, this.actorId);
    }
  }

  private sExt(): void {
    if (this.eT) clearTimeout(this.eT);
    this.eT = setTimeout(() => {
      this.eT = null;
      this.pExt();
    }, 110);
  }

  private pExt(): void {
    const cx = this.cx;
    if (!this.ml || !cx || !this.canPublish("extent")) return;
    const b = this.ml.getBounds?.();
    const sw = b?.getSouthWest?.();
    const ne = b?.getNorthEast?.();
    if (sw && ne) cx.setExtent([sw.lng, sw.lat, ne.lng, ne.lat], this.actorId);
  }

  private pubCam(): void {
    const m = this.ml;
    const cx = this.cx;
    if (!m || !cx || !this.hasExplicitPublish("camera") || this.extCam) return;
    const c = m.getCenter?.();
    const z = m.getZoom?.();
    if (!c || z === undefined) return;
    cx.setCamera(
      { center: [c.lng, c.lat], zoom: z, pitch: m.getPitch?.() ?? 0, bearing: m.getBearing?.() ?? 0, duration: 0 },
      { actorId: this.actorId },
    );
    const seq = cx.getSnapshot().camera?.seq;
    if (seq !== undefined) this.lCs = seq;
  }

  private toSvg(failedMap?: HonuaMapLike | null): void {
    if (this.svgMode) return;
    this.svgMode = true;
    this.ready = false;
    this.bLy.clear();
    const t = failedMap ?? this.ml;
    if (t) {
      try {
        t.remove?.();
      } catch {}
      if (this.ml === t) this.ml = null;
    }
    const snap = this.ls ?? this.cx?.getSnapshot();
    if (snap) {
      this.uStat(snap);
      this.rSvg(snap);
    }
  }

  protected override renderDisconnected(): void {
    this.mkDom();
  }

  private mkDom(): void {
    if (this.sh) return;
    const slotted = Array.from(this.children);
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
    const slots: Record<string, HTMLDivElement> = {};
    for (const pos of ["top-left", "top-right", "bottom-left", "bottom-right"]) {
      slots[pos] = mk(`honua-map-overlay honua-map-overlay-${pos}`, shell);
    }
    let hasBs = false;
    for (const ch of slotted) {
      if (ch.tagName.toLowerCase() === "honua-basemap-switcher") hasBs = true;
      const req = (ch.getAttribute("slot") ?? ch.getAttribute("position") ?? "top-left").trim().toLowerCase();
      (slots[req] ?? slots["top-left"]).appendChild(ch);
    }
    const bsAttr = this.ga("basemap-switcher");
    if (this.hasAttribute("basemap-switcher") && bsAttr !== "false" && bsAttr !== "0" && !hasBs) {
      const sw = document.createElement("honua-basemap-switcher");
      if (bsAttr && bsAttr !== "true") sw.setAttribute("presets", bsAttr);
      slots["top-left"].appendChild(sw);
    }
    const drawEl = mk("honua-draw-bar", slots["top-left"], true);
    const hud = mk("honua-map-hud", shell);
    hud.innerHTML = `<button type="button" class="honua-btn" data-map-action="zoom-in" aria-label="Zoom in">${ICONS.plus}</button><button type="button" class="honua-btn" data-map-action="zoom-out" aria-label="Zoom out">${ICONS.minus}</button><button type="button" class="honua-btn" data-map-action="fit" aria-label="Reset view">${ICONS.fit}</button>`;
    hud.addEventListener("click", (ev) => {
      const act = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>("button[data-map-action]")?.dataset
        .mapAction;
      if (act === "zoom-in") this.zBy(1);
      else if (act === "zoom-out") this.zBy(-1);
      else if (act === "fit") this.fitD();
    });
    this.sh = shell;
    this.cv = canvasHost;
    this.swEl = swipeOverlay;
    this.ppEl = mk("honua-map-popup", shell, true);
    this.ttEl = mk("honua-map-tooltip", shell, true);
    this.stEl = mk("honua-map-status", shell);
    this.stEl.textContent = "Loading map…";
    this.dwEl = drawEl;
    this.dUi();
  }

  private dModes(): Array<"polygon" | "line"> {
    const r = (this.ga("draw-mode") ?? "").trim().toLowerCase();
    return !r || r === "off" || r === "false" || r === "0"
      ? []
      : r === "polygon"
        ? ["polygon"]
        : r === "line"
          ? ["line"]
          : ["polygon", "line"];
  }

  private dGeom(): Polygon | LineString | null {
    if (this.dTl === "polygon" && this.dPt.length >= 3)
      return { type: "Polygon", coordinates: [[...this.dPt, this.dPt[0]]] };
    if (this.dTl === "line" && this.dPt.length >= 2) return { type: "LineString", coordinates: [...this.dPt] };
    return null;
  }

  private dMet() {
    const geometry = this.dGeom();
    const areaSqMeters = geometry?.type === "Polygon" ? geodesicAreaSqMeters(geometry) : 0;
    const pts = this.dPt;
    let distanceMeters = 0;
    for (let i = 1; i < pts.length; i += 1) distanceMeters += haversineDistanceMeters(pts[i - 1], pts[i]);
    if (this.dTl === "polygon" && pts.length >= 3)
      distanceMeters += haversineDistanceMeters(pts[pts.length - 1], pts[0]);
    return {
      geometry,
      areaSqMeters,
      acres: areaSqMeters / 4046.8564224,
      hectares: areaSqMeters / 1e4,
      distanceMeters,
      km: distanceMeters / 1e3,
      miles: distanceMeters / 1609.344,
    };
  }

  private cDraw(): void {
    const m = this.dMet();
    const cx = this.cx;
    if (m.geometry?.type === "Polygon" && this.canPublish("filters")) {
      this.pDw = true;
      cx?.setSpatialFilter("draw", m.geometry, {
        actorId: this.actorId,
        label: `Drawn area (${m.acres >= 1 ? `${m.acres.toFixed(1)} ac` : `${m.hectares.toFixed(2)} ha`})`,
      });
    } else if (this.pDw) {
      this.pDw = false;
      cx?.setSpatialFilter("draw", null, { actorId: this.actorId });
    }
    const fresh = cx?.getSnapshot() ?? this.ls;
    if (fresh) this.render(fresh);
    else {
      this.dUi();
      this.sDraw();
    }
    this.emit("honua:draw-change", { mode: this.dTl, ...m, vertexCount: this.dPt.length });
  }

  private dUi(): void {
    if (!this.dwEl) return;
    const modes = this.dModes();
    if (!modes.length) {
      this.dwEl.hidden = true;
      return;
    }
    this.dwEl.hidden = false;
    const m = this.dMet();
    const n = this.dPt.length;
    const readout =
      this.dTl === "polygon" && m.areaSqMeters > 0
        ? `${m.acres.toFixed(1)} ac · ${m.hectares.toFixed(2)} ha`
        : this.dTl === "line" && m.distanceMeters > 0
          ? `${m.km.toFixed(2)} km · ${m.miles.toFixed(2)} mi`
          : this.dTl !== "off"
            ? n === 0
              ? `Click map to draw ${this.dTl}`
              : `${n} pt${n > 1 ? "s" : ""} · click to add`
            : "";
    const btn = (tool: "polygon" | "line", lbl: string) =>
      modes.includes(tool)
        ? `<button type="button" class="honua-btn${this.dTl === tool ? " honua-btn-primary" : ""}" data-draw-tool="${tool}">${lbl}</button>`
        : "";
    this.dwEl.innerHTML = `<div class="honua-draw-btns">${btn("polygon", "Area")}${btn("line", "Measure")}${n > 0 && !this.dCl ? `<button type="button" class="honua-btn" data-draw-finish>Done</button>` : ""}${n > 0 || this.dTl !== "off" ? `<button type="button" class="honua-btn honua-btn-ghost" data-draw-clear>Clear</button>` : ""}</div>${readout ? `<span class="honua-draw-readout" data-draw-readout>${escapeHtml(readout)}</span>` : ""}`;
    this.dwEl.querySelectorAll<HTMLButtonElement>("[data-draw-tool]").forEach((b) => {
      b.addEventListener("click", () => {
        const next = b.dataset.drawTool as "polygon" | "line";
        this.dTl = this.dTl === next && !this.dCl ? "off" : next;
        this.dPt = [];
        this.dCl = false;
        this.cDraw();
      });
    });
    this.dwEl.querySelector("[data-draw-finish]")?.addEventListener("click", () => {
      this.dCl = true;
      this.ncU = Date.now() + 280;
      this.cDraw();
    });
    this.dwEl.querySelector("[data-draw-clear]")?.addEventListener("click", () => this.clearDraw());
  }

  private sDraw(): void {
    const map = this.ml;
    if (!map || !this.ready) return;
    const srcId = "honua-draw-src";
    const features: Feature[] = [];
    const geom = this.dGeom();
    if (geom) features.push({ type: "Feature", geometry: geom, properties: {} });
    else if (this.dPt.length >= 2)
      features.push({ type: "Feature", geometry: { type: "LineString", coordinates: [...this.dPt] }, properties: {} });
    for (const pt of this.dPt)
      features.push({ type: "Feature", geometry: { type: "Point", coordinates: pt }, properties: {} });
    const fc: FeatureCollection = { type: "FeatureCollection", features };
    if (!map.getSource?.(srcId)) {
      if (!features.length) return;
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
          "circle-color": "#fff",
          "circle-stroke-color": "#0b6e8c",
          "circle-stroke-width": 2,
        },
      });
    } else {
      map.getSource?.(srcId)?.setData?.(fc);
    }
  }

  private uSw(snapshot: ExplorationSnapshot): void {
    if (!this.swEl) return;
    const sw = snapshot.swipe;
    if (!sw?.active) {
      this.swEl.hidden = true;
      return;
    }
    const bl = snapshot.layers.find((l) => l.id === sw.beforeLayerId)?.label ?? sw.beforeLayerId;
    const al = snapshot.layers.find((l) => l.id === sw.afterLayerId)?.label ?? sw.afterLayerId;
    this.swEl.hidden = false;
    this.swEl.innerHTML = `<div class="honua-swipe-divider" style="left:${sw.position}%"><span class="honua-swipe-badge honua-swipe-badge-before">${escapeHtml(bl)}</span><span class="honua-swipe-handle" aria-hidden="true">↔</span><span class="honua-swipe-badge honua-swipe-badge-after">${escapeHtml(al)}</span></div>`;
  }

  private async lSolo(ctx: ReturnType<typeof createExplorationContext>, sourceName: string): Promise<void> {
    const reg = getRegisteredHonuaSource(sourceName);
    if (reg) {
      if ("query" in reg && typeof reg.query === "function") await ctx.attachSource(reg);
      else if ("features" in reg) {
        if (reg.layers) for (const l of reg.layers) ctx.registerLayer(l);
        ctx.setFeatures(reg.features, {
          sourceId: reg.id ?? sourceName,
          fields: reg.fields,
          capabilities: reg.capabilities,
          colorField: reg.colorField ?? this.ga("color-field") ?? undefined,
        });
      }
      return;
    }
    this.sc = createHonua();
    try {
      await ctx.attachSource(await this.sc.open(sourceName), { colorField: this.ga("color-field") ?? undefined });
    } catch (e) {
      ctx.notify({ severity: "error", title: "Map source failed", detail: e instanceof Error ? e.message : String(e) });
    }
  }

  private async initR(): Promise<void> {
    if (this.iSt || !this.cv) return;
    this.iSt = true;
    const enterSvg = () => {
      this.svgMode = true;
      const s = this.ls ?? this.cx?.getSnapshot();
      if (s) {
        if (this.followsSlice("camera")) this.apCam(s, true);
        this.rSvg(s);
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
      const numA = (k: string) => {
        const r = this.ga(k);
        const v = Number(r);
        return r !== null && Number.isFinite(v) ? v : undefined;
      };
      const initSnap = this.ls ?? this.cx?.getSnapshot();
      const ic = this.followsSlice("camera") ? initSnap?.camera : null;
      const bm = this.bmK(initSnap);
      this.lBm = bm;
      const map: HonuaMapLike = new maplibre.Map({
        container: this.cv,
        style: resolveBasemapStyleSpec(bm),
        center: (ic?.center ? ([ic.center[0], ic.center[1]] as [number, number]) : null) ??
          parseCenter(this.ga("center")) ?? [-156.45, 20.82],
        zoom: ic?.zoom ?? numA("zoom") ?? 10,
        ...(ic?.pitch !== undefined || numA("pitch") !== undefined ? { pitch: ic?.pitch ?? numA("pitch") } : {}),
        ...(ic?.bearing !== undefined || numA("bearing") !== undefined
          ? { bearing: ic?.bearing ?? numA("bearing") }
          : {}),
        attributionControl: false,
      });
      this.ml = map;
      try {
        const mc = map as HonuaMapLike & { addControl?: (ctrl: unknown, pos?: string) => void };
        if (typeof mc.addControl === "function") {
          if (typeof maplibre.ScaleControl === "function") {
            mc.addControl(
              new maplibre.ScaleControl({
                maxWidth: 110,
                unit: this.ga("scale-unit") === "metric" ? "metric" : "imperial",
              }),
              "bottom-right",
            );
          }
          if (typeof maplibre.AttributionControl === "function") {
            mc.addControl(new maplibre.AttributionControl({ compact: true }), "bottom-right");
          }
        }
      } catch {}
      const onStyle = () => {
        if (!this.isConnected || this.svgMode) return;
        this.ready = true;
        this.rst();
        const snap = this.ls ?? this.cx?.getSnapshot();
        if (!snap) return;
        this.syncL(snap);
        if (!this.iLd) {
          this.iLd = true;
          if (this.followsSlice("camera") && snap.camera && snap.camera.seq !== this.lCs) this.apCam(snap, true);
          else if (!this.ga("center") && !(this.followsSlice("camera") && snap.camera)) this.fitD(true);
          this.pExt();
        }
        this.ls = this.cx?.getSnapshot() ?? snap;
        this.uStat(this.ls);
      };
      map.on?.("style.load", onStyle);
      map.on?.("load", () => {
        if (!this.ready) onStyle();
      });
      const clrIfUser = () => {
        if (this.extCam && !this.startExtCam) this.clearExtCam();
      };
      map.on?.("dragstart", clrIfUser);
      map.on?.("wheel", clrIfUser);
      map.on?.("move", () => {
        if (this.isConnected && this.ready) this.pubCam();
      });
      map.on?.("moveend", () => {
        if (!this.isConnected || !this.ready || this.startExtCam) return;
        const w = this.extCam;
        if (w) this.clearExtCam();
        this.sExt();
        if (!w) this.pubCam();
        if (this.ls?.swipe?.active) this.syncL(this.ls);
      });
      map.on?.("resize", () => {
        if (this.isConnected && this.ready) this.sExt();
      });
      map.on?.("click", (ev: any) => {
        if (!ev?.lngLat) return;
        const lngLat: [number, number] = [Number(ev.lngLat.lng), Number(ev.lngLat.lat)];
        if (this.dTl !== "off" && !this.dCl) {
          this.dPt = [...this.dPt, lngLat];
          this.cDraw();
        }
        this.emit("honua:map-click", {
          lngLat,
          point: ev.point ? ([Number(ev.point.x), Number(ev.point.y)] as [number, number]) : undefined,
        });
      });
      map.on?.("dblclick", (ev: any) => {
        if (this.dTl !== "off" && !this.dCl && this.dPt.length >= 2) {
          ev?.preventDefault?.();
          this.dCl = true;
          this.ncU = Date.now() + 280;
          this.cDraw();
        }
      });
      map.on?.("error", () => {
        if (this.ready || !this.isConnected) return;
        const ma = map as HonuaMapLike & { setStyle?: (style: unknown) => void };
        if (!this.offF && typeof ma.setStyle === "function") {
          this.offF = true;
          try {
            ma.setStyle(buildBlankBasemapStyle(this.lBm ?? "daylight"));
            return;
          } catch {}
        }
        this.toSvg(map);
      });
    } catch {
      this.toSvg();
    }
  }

  private sLng(position: number): number | null {
    const m = this.ml;
    if (!m) return null;
    if (typeof m.unproject === "function") {
      try {
        const pt = m.unproject([((this.cv?.clientWidth ?? 800) * position) / 100, (this.cv?.clientHeight ?? 520) / 2]);
        if (pt && Number.isFinite(pt.lng)) return pt.lng;
      } catch {}
    }
    const b = m.getBounds?.();
    const sw = b?.getSouthWest?.();
    const ne = b?.getNorthEast?.();
    return sw && ne ? sw.lng + ((ne.lng - sw.lng) * position) / 100 : null;
  }

  private syncL(snapshot: ExplorationSnapshot): void {
    const map = this.ml;
    if (!map || !this.ready) return;
    const pal = resolveBasemapPalette(this.bmK(snapshot));
    const swipe = snapshot.swipe?.active ? snapshot.swipe : null;
    const splitLng = swipe ? this.sLng(swipe.position) : null;

    for (const layer of snapshot.layers) {
      if (layer.kind === "primary" || !layer.features) continue;
      const srcId = `honua-ctx-${layer.id}`;
      let feats = layer.features;
      if (swipe && splitLng !== null) {
        if (layer.id === swipe.beforeLayerId) feats = clipFeaturesByLng(feats, splitLng, "left");
        else if (layer.id === swipe.afterLayerId) feats = clipFeaturesByLng(feats, splitLng, "right");
      }
      const fc: FeatureCollection = {
        type: "FeatureCollection",
        features: feats.map((f, idx) => ({
          ...f,
          properties: { ...(f.properties ?? {}), __honuaLayerId: layer.id, __honuaLayerIndex: idx },
        })),
      };
      if (!map.getSource?.(srcId)) {
        const before = findFirstLabelLayerId(map);
        map.addSource?.(srcId, { type: "geojson", data: fc });
        const isZ = layer.kind === "zone";
        const isO = layer.kind === "overlay";
        map.addLayer?.(
          {
            id: `${srcId}-fill`,
            type: "fill",
            source: srcId,
            filter: POLY_FILTER,
            paint: {
              "fill-color": layer.color ?? (isZ ? "#f2555a" : pal.land),
              "fill-opacity": isZ ? (pal.dark ? 0.24 : 0.18) : isO ? 0.3 : 0.14,
            },
          },
          before,
        );
        map.addLayer?.(
          {
            id: `${srcId}-line`,
            type: "line",
            source: srcId,
            filter: LINE_FILTER,
            paint: {
              "line-color": isZ ? (layer.color ?? "#f2555a") : isO ? (layer.color ?? pal.stroke) : pal.stroke,
              "line-width": isZ ? 2 : isO ? 2.2 : 1.3,
              ...(isZ ? { "line-dasharray": [3, 2] } : isO ? { "line-dasharray": [4, 3] } : {}),
            },
          },
          before,
        );
        if (isZ || isO) {
          map.addLayer?.({
            id: `${srcId}-point`,
            type: "circle",
            source: srcId,
            filter: PT_FILTER,
            paint: {
              "circle-radius": isZ ? 7 : 7.5,
              "circle-color": layer.color ?? (isZ ? "#f2555a" : "#f59e0b"),
              "circle-stroke-color": "#fff",
              "circle-stroke-width": 2,
            },
          });
        }
      } else {
        map.getSource?.(srcId)?.setData?.(fc);
      }
      if (layer.interactive && !this.bLy.has(layer.id)) {
        this.bLy.add(layer.id);
        const layerId = layer.id;
        for (const lid of [`${srcId}-point`, `${srcId}-fill`, `${srcId}-line`]) {
          if (!map.getLayer?.(lid)) continue;
          map.on?.("click", lid, (ev: any) => {
            if (this.noCk()) return;
            const hit = ev?.features?.[0];
            const idx = Number(hit?.properties?.__honuaLayerIndex);
            const orig = Number.isInteger(idx) ? this.ls?.layers.find((l) => l.id === layerId)?.features?.[idx] : hit;
            if (orig)
              this.emit("honua:layer-click", {
                layerId,
                feature: orig,
                lngLat: ev?.lngLat ? ([Number(ev.lngLat.lng), Number(ev.lngLat.lat)] as [number, number]) : undefined,
              });
          });
          map.on?.("mousemove", lid, () => this.sCur("pointer"));
          map.on?.("mouseleave", lid, () => this.sCur(""));
        }
      }
      const vis =
        layer.visible || (swipe && (layer.id === swipe.beforeLayerId || layer.id === swipe.afterLayerId))
          ? "visible"
          : "none";
      for (const lid of [`${srcId}-fill`, `${srcId}-line`, `${srcId}-point`])
        if (map.getLayer?.(lid)) map.setLayoutProperty?.(lid, "visibility", vis);
    }

    const pLayer = snapshot.layers.find((l) => l.kind === "primary");
    const pSrc = "honua-primary";
    const viz = this.gViz(snapshot);
    const wantCl = viz?.kind === "cluster";
    const vizKey = `${JSON.stringify(viz ?? "default")}::${pal.dark ? "d" : "l"}`;
    const fFlt = this.followsSlice("filters");
    let activeF = fFlt ? snapshot.features : snapshot.allFeatures;
    let ghostF: readonly Feature[] = this.isDim(snapshot, viz, fFlt) ? getGhostFeatures(snapshot) : [];
    if (swipe && splitLng !== null) {
      const side = pLayer?.id === swipe.beforeLayerId ? "left" : pLayer?.id === swipe.afterLayerId ? "right" : null;
      if (side) {
        activeF = clipFeaturesByLng(activeF, splitLng, side);
        ghostF = clipFeaturesByLng(ghostF, splitLng, side);
      }
    }
    const catMap = this.cMap(snapshot);
    const ghostCol = pal.dark ? "#64748b" : "#94a3b8";
    const wrap = (f: Feature, i: number, g: boolean) => {
      const fid = getFeatureId(f, i);
      return {
        ...f,
        geometry: geometryForPreset(f.geometry, viz),
        properties: {
          ...(f.properties ?? {}),
          __honuaId: fid,
          __honuaColor: g ? ghostCol : this.fCol(f, snapshot, pal.dark, catMap),
          __honuaRadius: g ? 4.5 : this.fRad(f, snapshot),
          __honuaSelected: !g && snapshot.selectedFeatureId === fid ? 1 : 0,
          __honuaAlert: !g && (f.properties as Record<string, unknown> | null)?.inRestrictedZone ? 1 : 0,
          __honuaGhost: g ? 1 : 0,
        },
      };
    };
    const pFc: FeatureCollection = {
      type: "FeatureCollection",
      features: [...ghostF.map((f, i) => wrap(f, i, true)), ...activeF.map((f, i) => wrap(f, i, false))],
    };
    if (!map.getSource?.(pSrc) || this.cl !== wantCl || this.lVk !== vizKey) {
      for (const lid of this.pIds) if (map.getLayer?.(lid)) map.removeLayer?.(lid);
      this.pIds = [];
      if (!map.getSource?.(pSrc) || this.cl !== wantCl) {
        if (map.getSource?.(pSrc)) map.removeSource?.(pSrc);
        map.addSource?.(pSrc, {
          type: "geojson",
          data: pFc,
          ...(wantCl && viz?.kind === "cluster"
            ? { cluster: true, clusterRadius: viz.radius ?? 48, clusterMaxZoom: viz.maxZoom ?? 14 }
            : {}),
        });
        this.cl = wantCl;
      } else {
        map.getSource?.(pSrc)?.setData?.(pFc);
      }
      const before = findFirstLabelLayerId(map);
      for (const spec of this.bSpec(pSrc, viz, pal.dark)) {
        map.addLayer?.(
          spec,
          spec.type === "fill" || spec.type === "line" || spec.type === "heatmap" ? before : undefined,
        );
        this.pIds.push(String(spec.id));
      }
      this.bEv(map);
      this.sDraw();
      this.lVk = vizKey;
    } else {
      map.getSource?.(pSrc)?.setData?.(pFc);
    }
    const pVis = !pLayer || pLayer.visible ? "visible" : "none";
    for (const lid of this.pIds) if (map.getLayer?.(lid)) map.setLayoutProperty?.(lid, "visibility", pVis);
  }

  private isDim(s: ExplorationSnapshot, v: VisualizationPreset | null, f: boolean): boolean {
    return (
      f &&
      this.filterMode === "dim" &&
      v?.kind !== "heatmap" &&
      v?.kind !== "cluster" &&
      s.features.length < s.allFeatures.length
    );
  }

  private bSpec(sourceId: string, viz: VisualizationPreset | null, isDark: boolean): Record<string, unknown>[] {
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
          "circle-color": GET_COL,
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
          "circle-color": GET_COL,
          "circle-opacity": ["case", IS_SEL, 0.95, 0.35],
          "circle-stroke-color": "#fff",
          "circle-stroke-width": ["case", IS_SEL, 2, 0.5],
        }),
      ];
    }

    if (viz?.kind === "extrusion") {
      return [
        L("honua-primary-extrusion", "fill-extrusion", POLY_FILTER, {
          "fill-extrusion-color": GET_COL,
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
        "fill-color": GET_COL,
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
        "circle-radius": isProp ? ["+", GET_RAD, ["case", IS_SEL, 5.5, 3.5]] : ["case", IS_ALERT, 16, IS_SEL, 15, 10.5],
        "circle-color": ["case", IS_ALERT, "#f2555a", GET_COL],
        "circle-opacity": ["case", IS_ALERT, 0.34, IS_SEL, 0.34, 0.2],
      }),
      L("honua-primary-point", "circle", PT_FILTER, {
        "circle-radius": isProp
          ? ["case", IS_GHOST, 4.5, IS_SEL, ["+", GET_RAD, 2.5], GET_RAD]
          : ["case", IS_GHOST, 4.5, IS_SEL, 8.5, 6.5],
        "circle-color": ["case", IS_ALERT, "#f2555a", GET_COL],
        "circle-opacity": ["case", IS_GHOST, 0.16, 0.94],
        "circle-stroke-color": ["case", IS_GHOST, ghostCol, isDark ? "#0f172a" : "#fff"],
        "circle-stroke-opacity": ["case", IS_GHOST, 0.28, 1],
        "circle-stroke-width": lineW(1, 2.5, 1.8),
      }),
    ];
  }

  private sCur(v: string): void {
    const c = this.ml?.getCanvas?.();
    if (c) c.style.cursor = v;
  }

  private bEv(map: HonuaMapLike): void {
    for (const lid of ["honua-primary-fill", "honua-primary-extrusion", "honua-primary-point"]) {
      if (!map.getLayer?.(lid)) continue;
      map.on?.("click", lid, (ev: any) => {
        if (this.noCk()) return;
        const hit = ev?.features?.find((f: any) => f?.properties?.__honuaGhost !== 1);
        const orig = this.byId(String(hit?.properties?.__honuaId ?? ""));
        const cx = this.cx;
        if (orig && cx && this.canPublish("selection")) {
          cx.selectFeature(orig, { actorId: this.actorId, openDrawer: true });
          this.render(cx.getSnapshot());
        }
      });
      map.on?.("mousemove", lid, (ev: any) => {
        if (this.dTl !== "off" && !this.dCl) {
          this.sCur("crosshair");
          return;
        }
        const hit = ev?.features?.find((f: any) => f?.properties?.__honuaGhost !== 1);
        if (!hit) {
          this.sCur("");
          return;
        }
        this.sCur("pointer");
        const orig = this.byId(String(hit?.properties?.__honuaId ?? ""));
        if (orig && this.cx) {
          this.cx.hoverFeature(orig, { actorId: this.actorId });
          this.sTip(orig, ev.point?.x ?? 20, ev.point?.y ?? 20);
        }
      });
      map.on?.("mouseleave", lid, () => {
        this.sCur("");
        this.hTip();
        this.cx?.hoverFeature(null, { actorId: this.actorId });
      });
    }
  }

  private sBox(snapshot: ExplorationSnapshot): BBox {
    const base = this.svgBox ??
      computeFeaturesBBox([
        ...snapshot.layers
          .filter((l) => l.kind !== "primary" && l.visible && l.features)
          .flatMap((l) => l.features ?? []),
        ...snapshot.allFeatures,
      ]) ?? [-156.7, 20.6, -156.0, 21.0];
    if (this.svgZ === 1 && this.svgX === 0 && this.svgY === 0) return base;
    const [cx, cy, hw, hh] = [
      (base[0] + base[2]) / 2,
      (base[1] + base[3]) / 2,
      (base[2] - base[0]) / (2 * this.svgZ),
      (base[3] - base[1]) / (2 * this.svgZ),
    ];
    return [cx - hw, cy - hh, cx + hw, cy + hh];
  }

  private rSvg(snapshot: ExplorationSnapshot): void {
    if (!this.cv) return;
    const bbox = this.sBox(snapshot);
    const pal = resolveBasemapPalette(this.bmK(snapshot));
    const [w, h, pad] = [800, 520, 28];
    const scale = Math.min(
      (w - pad * 2) / Math.max(0.001, bbox[2] - bbox[0]),
      (h - pad * 2) / Math.max(0.001, bbox[3] - bbox[1]),
    );
    const [mx, my] = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
    const proj = (x: number, y: number): [number, number] => [
      w / 2 + (x - mx) * scale + this.svgX,
      h / 2 - (y - my) * scale + this.svgY,
    ];
    const ring = (r: readonly number[][], close = true) =>
      `${r
        .map(([x, y], i) => {
          const [px, py] = proj(x, y);
          return `${i === 0 ? "M" : "L"}${px.toFixed(1)},${py.toFixed(1)}`;
        })
        .join(" ")}${close ? " Z" : ""}`;
    const gPath = (g: Geometry) =>
      g.type === "Polygon"
        ? g.coordinates.map((r) => ring(r)).join(" ")
        : g.type === "MultiPolygon"
          ? g.coordinates.flatMap((p) => p.map((r) => ring(r))).join(" ")
          : g.type === "LineString"
            ? ring(g.coordinates, false)
            : "";

    const sw = snapshot.swipe?.active ? snapshot.swipe : null;
    const sx = sw ? (w * sw.position) / 100 : w;
    const parts = [`<rect width="${w}" height="${h}" fill="${escapeHtml(pal.bg)}"/>`];
    if (sw)
      parts.push(
        `<defs><clipPath id="honua-clip-before"><rect width="${sx.toFixed(1)}" height="${h}"/></clipPath><clipPath id="honua-clip-after"><rect x="${sx.toFixed(1)}" width="${(w - sx).toFixed(1)}" height="${h}"/></clipPath></defs>`,
      );

    for (const l of snapshot.layers) {
      const isSw = sw && (l.id === sw.beforeLayerId || l.id === sw.afterLayerId);
      if (l.kind === "primary" || (!l.visible && !isSw) || !l.features) continue;
      const clip =
        sw && l.id === sw.beforeLayerId
          ? ' clip-path="url(#honua-clip-before)"'
          : sw && l.id === sw.afterLayerId
            ? ' clip-path="url(#honua-clip-after)"'
            : "";
      parts.push(`<g data-honua-layer="${escapeHtml(l.id)}"${clip}>`);
      l.features.forEach((f, fi) => {
        if (!f.geometry) return;
        const ia = l.interactive
          ? ` data-layer-id="${escapeHtml(l.id)}" data-layer-index="${fi}" style="cursor:pointer"`
          : "";
        if (f.geometry.type === "Point") {
          const [cx, cy] = proj(f.geometry.coordinates[0], f.geometry.coordinates[1]);
          parts.push(
            `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" fill="${escapeHtml(l.color ?? (l.kind === "zone" ? "#f2555a" : "#f59e0b"))}" stroke="#fff" stroke-width="2"${ia}/>`,
          );
        } else {
          const d = gPath(f.geometry);
          if (!d) return;
          const col = escapeHtml(
            l.color ?? (l.kind === "zone" ? "#f2555a" : l.kind === "overlay" ? "#0ea5e9" : pal.land),
          );
          parts.push(
            `<path d="${d}" fill="${l.kind === "overlay" && f.geometry.type.includes("Line") ? "none" : col}" fill-opacity="${l.kind === "zone" ? ".18" : l.kind === "overlay" ? ".28" : "1"}" stroke="${l.kind === "context" ? escapeHtml(pal.stroke) : col}" stroke-width="${l.kind === "context" ? "1.2" : "2"}"${ia}/>`,
          );
        }
      });
      parts.push("</g>");
    }

    const pLayer = snapshot.layers.find((l) => l.kind === "primary");
    const viz = this.gViz(snapshot);
    const fFlt = this.followsSlice("filters");
    const svgF = fFlt ? snapshot.features : snapshot.allFeatures;
    const isDim = this.isDim(snapshot, viz, fFlt);
    const catMap = this.cMap(snapshot);

    if (!pLayer || pLayer.visible) {
      if (isDim) {
        const gs = pal.dark ? "#475569" : "#94a3b8";
        getGhostFeatures(snapshot).forEach((f, i) => {
          if (!f.geometry) return;
          const ga = `data-ghost="true" data-ghost-id="${escapeHtml(getFeatureId(f, i))}" fill="${gs}" fill-opacity="0.16" stroke="${gs}" stroke-opacity="0.32"`;
          if (f.geometry.type === "Point") {
            const [cx, cy] = proj(f.geometry.coordinates[0], f.geometry.coordinates[1]);
            parts.push(`<circle ${ga} cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4.5"/>`);
          } else {
            const d = gPath(f.geometry);
            if (d) parts.push(`<path ${ga} d="${d}"/>`);
          }
        });
      }
      svgF.forEach((f, i) => {
        if (!f.geometry) return;
        const fid = getFeatureId(f, i);
        const col = escapeHtml(this.fCol(f, snapshot, pal.dark, catMap));
        const sel = snapshot.selectedFeatureId === fid;
        const alert = Boolean((f.properties as Record<string, unknown> | null)?.inRestrictedZone);
        if (f.geometry.type === "Point") {
          const [cx, cy] = proj(f.geometry.coordinates[0], f.geometry.coordinates[1]);
          const r =
            viz?.kind === "heatmap" ? 22 : viz?.kind === "proportional-symbol" ? this.fRad(f, snapshot) : sel ? 8 : 6;
          parts.push(
            `<circle data-feature-id="${escapeHtml(fid)}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${viz?.kind === "heatmap" ? "#e69f00" : alert ? "#f2555a" : col}" fill-opacity="${viz?.kind === "heatmap" ? ".28" : ".94"}" stroke="#fff" stroke-width="${sel ? "2.4" : "1.6"}" style="cursor:pointer"/>`,
          );
        } else {
          const d = gPath(f.geometry);
          if (d)
            parts.push(
              `<path data-feature-id="${escapeHtml(fid)}" d="${d}" fill="${col}" fill-opacity="${sel ? ".92" : ".78"}" stroke="${sel ? "var(--honua-ink)" : "#fff"}" stroke-width="${sel ? "2.5" : "1.1"}" style="cursor:pointer"/>`,
            );
        }
      });
    }

    const dg = this.dGeom();
    if (dg) {
      const d = gPath(dg);
      if (d)
        parts.push(
          `<path data-draw-geom="true" d="${d}" fill="${dg.type === "Polygon" ? "#0b6e8c" : "none"}" fill-opacity=".2" stroke="#0b6e8c" stroke-width="2.4" stroke-dasharray="5 3"/>`,
        );
    }

    this.cv.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Interactive map">${parts.join("")}</svg>`;
    const svg = this.cv.querySelector("svg");
    if (!svg) return;
    svg.ondblclick = (ev) => {
      if (this.dTl !== "off" && !this.dCl && this.dPt.length >= 2) {
        ev.preventDefault();
        this.dCl = true;
        this.ncU = Date.now() + 280;
        this.cDraw();
      }
    };
    svg.onclick = (ev) => {
      const rect = svg.getBoundingClientRect();
      const drawing = this.dTl !== "off" && !this.dCl;
      if (rect.width > 0 && rect.height > 0) {
        const lng = mx + (((ev.clientX - rect.left) / rect.width) * w - w / 2 - this.svgX) / scale;
        const lat = my - (((ev.clientY - rect.top) / rect.height) * h - h / 2 - this.svgY) / scale;
        if (drawing) {
          this.dPt = [...this.dPt, [lng, lat]];
          this.cDraw();
        }
        this.emit("honua:map-click", {
          lngLat: [lng, lat] as [number, number],
          point: [ev.clientX - rect.left, ev.clientY - rect.top],
        });
      }
      if (drawing || this.noCk()) return;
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
      const feat = fid ? this.byId(fid) : undefined;
      const cx = this.cx;
      if (feat && cx && this.canPublish("selection")) {
        cx.selectFeature(feat, { actorId: this.actorId, openDrawer: true });
        this.render(cx.getSnapshot());
      }
    };
  }

  private cMap(snapshot: ExplorationSnapshot): Readonly<Record<string, string>> | null {
    const viz = this.gViz(snapshot);
    const ec = this.eCat(viz, snapshot.allFeatures);
    const isCat = viz?.kind === "categorical";
    const field =
      (isCat ? viz.field : ec && viz?.kind === "extrusion" ? viz.colorField : null) ??
      this.ga("color-field") ??
      snapshot.colorField;
    if (!field || (viz && !isCat && !ec)) return null;
    return groupCategoriesWithOverflow(snapshot.allFeatures, snapshot.features, field, {
      explicitCategories: isCat || (ec && viz?.kind === "extrusion") ? viz.categories : undefined,
      fallbackColors: snapshot.categoryColors,
      palette: isCat || (ec && viz?.kind === "extrusion") ? viz.palette : undefined,
      maxCategories: isCat ? viz.maxCategories : undefined,
      otherLabel: isCat ? viz.otherLabel : undefined,
      otherColor: isCat ? viz.otherColor : undefined,
    }).colorMap;
  }

  private fCol(
    feature: Feature,
    snapshot: ExplorationSnapshot,
    isDark = false,
    catMap?: Readonly<Record<string, string>> | null,
  ): string {
    const viz = this.gViz(snapshot);
    const props = (feature.properties as Record<string, unknown> | null) ?? {};
    const ec = this.eCat(viz, snapshot.allFeatures);
    if (viz?.kind === "categorical" || (ec && viz?.kind === "extrusion")) {
      const raw = props[viz.kind === "categorical" ? viz.field : (viz.colorField ?? viz.heightField)];
      if (raw === undefined || raw === null || raw === "") return resolveNullColor(viz.nullColor, isDark);
      const k = String(raw);
      return (
        (catMap && Object.hasOwn(catMap, k) ? catMap[k] : undefined) ??
        (viz.categories && Object.hasOwn(viz.categories, k) ? viz.categories[k] : undefined) ??
        this.cx?.getCategoryColor(k) ??
        (viz.kind === "categorical" ? viz.fallbackColor : undefined) ??
        "#94a3b8"
      );
    }
    if (viz?.kind === "choropleth" || (viz?.kind === "extrusion" && (viz.colorField || viz.palette))) {
      const f = viz.kind === "choropleth" ? viz.field : (viz.colorField ?? viz.heightField);
      const norm = viz.kind === "choropleth" ? viz.normalizeBy : undefined;
      const pal = resolveUiPalette(viz.palette, "blues");
      const breaks = viz.breaks?.length
        ? viz.breaks
        : computeAutoBreaks(snapshot.allFeatures, f, viz.classes ?? pal.length, viz.classification ?? "quantile", norm);
      return resolveChoroplethColor(
        extractNumericValue(feature, f, norm),
        breaks,
        pal,
        resolveNullColor(viz.nullColor, isDark),
      );
    }
    if (viz?.kind === "extrusion") return viz.color ?? "#3587be";
    if (viz?.kind === "proportional-symbol") {
      return extractNumericValue(feature, viz.field, viz.normalizeBy) === null
        ? resolveNullColor(viz.nullColor, isDark)
        : (viz.color ?? "#0072b2");
    }
    if (viz?.kind === "cluster") return viz.color ?? "#0072b2";
    const cf = this.ga("color-field") ?? snapshot.colorField;
    if (cf) {
      const v = props[cf];
      if (v === undefined || v === null || v === "") return resolveNullColor(undefined, isDark);
      const k = String(v);
      return (catMap && Object.hasOwn(catMap, k) ? catMap[k] : undefined) ?? this.cx?.getCategoryColor(k) ?? "#0072b2";
    }
    return "#0072b2";
  }

  private fRad(feature: Feature, snapshot: ExplorationSnapshot): number {
    const viz = this.gViz(snapshot);
    if (viz?.kind !== "proportional-symbol") return 6.5;
    const [aMin, aMax] = computeNumericMinMax(snapshot.allFeatures, viz.field, viz.normalizeBy);
    return resolveProportionalRadius(
      extractNumericValue(feature, viz.field, viz.normalizeBy),
      viz.minValue ?? aMin,
      viz.maxValue ?? aMax,
      viz.minRadius ?? 5,
      viz.maxRadius ?? 22,
    );
  }

  private byId(fid: string): Feature | undefined {
    const s = this.ls ?? this.cx?.getSnapshot();
    return s?.features.find((f, idx) => getFeatureId(f, idx) === fid);
  }

  private uStat(snapshot: ExplorationSnapshot): void {
    if (!this.stEl) return;
    const shown = snapshot.features.length;
    const inView = snapshot.extent ? snapshot.extentFeatures.length : shown;
    const af = Object.keys(snapshot.filterClauses).filter((k) => k !== "base").length + (snapshot.searchText ? 1 : 0);
    const items = [`${shown} / ${snapshot.allFeatures.length} features`];
    if (snapshot.extent && inView !== shown) items.push(`${inView} in view`);
    if (af > 0) items.push(`${af} active filter${af > 1 ? "s" : ""}`);
    const viz = this.gViz(snapshot);
    if (viz) items.push(viz.kind);
    items.push(this.svgMode ? "Vector" : "MapLibre GL");
    this.stEl.innerHTML = items.map((t) => `<span class="honua-map-status-item">${escapeHtml(t)}</span>`).join("");
  }

  private uPop(snapshot: ExplorationSnapshot): void {
    if (!this.ppEl) return;
    const fAttr = this.ga("popup-fields");
    const feat = snapshot.selectedFeature;
    if (!fAttr || !feat) {
      this.ppEl.hidden = true;
      return;
    }
    const fields = parseCsvList(fAttr);
    const props = (feat.properties ?? {}) as Record<string, unknown>;
    const titleHtml = interpolateFeatureTemplate(this.ga("popup-title") ?? `{${fields[0] ?? "id"}}`, feat);
    const rows = fields
      .map((f) => `<dt>${escapeHtml(formatLabel(f))}</dt><dd>${escapeHtml(formatCellValue(props[f], f))}</dd>`)
      .join("");
    this.ppEl.hidden = false;
    this.ppEl.innerHTML = `<div class="honua-map-popup-head"><span>${titleHtml}</span><button type="button" class="honua-btn honua-btn-ghost" data-popup-close aria-label="Close popup" style="height:22px;width:22px;padding:0">${ICONS.close}</button></div><dl class="honua-map-popup-body">${rows}</dl>`;
    this.ppEl.querySelector("[data-popup-close]")?.addEventListener("click", () => {
      const cx = this.cx;
      if (!cx) return;
      cx.selectFeature(null, { actorId: this.actorId, openDrawer: false });
      this.render(cx.getSnapshot());
    });
  }

  private sTip(feature: Feature, x: number, y: number): void {
    const tpl = this.ga("tooltip");
    if (!this.ttEl || !tpl) return;
    this.ttEl.innerHTML = interpolateFeatureTemplate(tpl, feature);
    this.ttEl.style.left = `${x}px`;
    this.ttEl.style.top = `${y}px`;
    this.ttEl.hidden = false;
  }

  private hTip(): void {
    if (this.ttEl) this.ttEl.hidden = true;
  }

  private zBy(delta: number): void {
    if (this.ml && this.ready) {
      applyMapCamera(this.ml, { zoom: (this.ml.getZoom?.() ?? 10) + delta, duration: 180 });
      return;
    }
    this.svgZ = Math.max(0.5, Math.min(8, this.svgZ * (delta > 0 ? 1.25 : 0.8)));
    if (!this.ls) return;
    this.rSvg(this.ls);
    const b = this.sBox(this.ls);
    const cx = this.cx;
    if (this.canPublish("extent")) cx?.setExtent(b, this.actorId);
    if (this.hasExplicitPublish("camera")) {
      cx?.setCamera(
        {
          center: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2],
          zoom: (Number(this.ga("zoom")) || 10) + Math.log2(this.svgZ),
          duration: 0,
        },
        { actorId: this.actorId },
      );
    }
  }

  private fitD(instant = false): void {
    const snap = this.ls ?? this.cx?.getSnapshot();
    if (!snap) return;
    const b = computeFeaturesBBox(snap.features.length > 0 ? snap.features : snap.allFeatures);
    if (this.ml && this.ready && b) {
      this.ml.fitBounds?.(
        [
          [b[0], b[1]],
          [b[2], b[3]],
        ],
        { padding: 40, maxZoom: 14, duration: instant || prefersReducedMotion() ? 0 : 220 },
      );
    } else {
      this.svgBox = null;
      this.svgZ = 1;
      this.svgX = 0;
      this.svgY = 0;
      this.rSvg(snap);
      if (this.canPublish("extent")) this.cx?.setExtent(this.sBox(snap), this.actorId);
    }
  }
}

export type { LayerEntry };
