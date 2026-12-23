import { createHonua, escapeHtml } from "@honua/sdk";
import type { HonuaClient, MountedMap, VisualizationPreset } from "@honua/sdk";
import {
  applyMapCameraState,
  findFirstLabelLayerId,
  fitPresetToRows,
  resolveFeatureCategoryMap,
  resolveFeatureFillColor,
  resolveFeatureSymbolRadius,
} from "@honua/sdk/cartography";
import {
  type OverlayRect,
  type SafeOverlayPlacement,
  computeFeaturesBBox,
  computeSafePadding,
  findSafeOverlayRect,
  geodesicAreaSqMeters,
  haversineDistanceMeters,
} from "@honua/sdk/geometry";
import type { QueryFeature } from "@honua/sdk/query";
import type { BBox, Feature, Geometry, LineString, Polygon } from "geojson";
import {
  bboxFromCenterZoom,
  buildPresetFromAttributes,
  isTruthyAttr,
  openRing,
  parseCsvNumbers,
  parseLoadMode,
  prefersReducedMotion,
  resolveBasemapPalette,
} from "../cartography.js";
import { getRegisteredHonuaSource, hydrateSourceInput } from "../context-protocol.js";
import { isReadingRows } from "../context-state.js";
import { type ExplorationContext, createExplorationContext, getFeatureId } from "../context.js";
import {
  ICONS,
  btnHtml,
  computeGeometryCentroid,
  fieldText,
  formatLabel,
  interpolateFeatureTemplate,
  isSimulatedPage,
  parseCsvList,
  partialText,
} from "../format.js";
import { parseDeclarativeActionString } from "../interactions.js";
import type { CameraState, ExplorationSnapshot, LayerEntry } from "../types.js";
import { HONUA_COUPLING_ATTRIBUTES, HonuaBaseElement } from "./base.js";
import { renderSvgOverlayGroup, renderSvgPrimaryGroup } from "./map-svg.js";

export type MapLibreLike = MountedMap["map"] & {
  project?(lngLat: [number, number]): { x: number; y: number };
  moveLayer?(id: string, beforeId?: string): void;
  setTerrain?(terrain: { readonly source: string; readonly exaggeration?: number } | null): unknown;
  setSky?(sky: Record<string, unknown> | undefined): unknown;
  getContainer?(): HTMLElement;
  getCanvasContainer?(): HTMLElement;
};

export type CustomLayerFn = (map: MapLibreLike) => void | (() => void);

export type MapEventPayload = {
  readonly lngLat?: { readonly lng: number; readonly lat: number };
  readonly point?: { readonly x: number; readonly y: number };
  readonly features?: readonly Feature[];
  preventDefault?(): void;
};

type GlSlice = "camera" | "filters" | "visualization" | "selection" | "extent" | "basemap" | "swipe";

export interface MapGlHost extends HTMLElement {
  readonly cx: ExplorationContext | null;
  readonly actorId: string;
  readonly ao: { readonly actorId: string };
  ml: MapLibreLike | null;
  ready: boolean;
  svgMode: boolean;
  iLd: boolean;
  lBm: string | null;
  pCam: CameraState | null;
  scCtrl: { setUnit?: (u: string) => void } | null;
  extCam: boolean;
  startExtCam: boolean;
  lCs: number;
  ls: ExplorationSnapshot | null;
  readonly cf: Map<CustomLayerFn, (() => void) | undefined>;
  readonly glDom: { cv: HTMLDivElement | null; tt: HTMLDivElement | null; pp: HTMLDivElement | null };
  ga(name: string): string | null;
  gn(name: string): number | null;
  followsSlice(slice: GlSlice): boolean;
  canPublish(slice: GlSlice): boolean;
  hasExplicitPublish(slice: "camera"): boolean;
  emit(name: string, detail: unknown): void;
  apProj(): void;
  clearExtCam(mode?: "keep"): void;
  pubCam(): void;
  onStyle(): void;
  glBridge: {
    sn: () => ExplorationSnapshot | null;
    bmK: (s?: ExplorationSnapshot | null) => string;
    gViz: (s: ExplorationSnapshot) => VisualizationPreset | null;
    ghosts: (s: ExplorationSnapshot, v: VisualizationPreset | null) => QueryFeature[];
    fid: (f: QueryFeature, i?: number) => string;
    safePad: (base?: number) => number | { top: number; right: number; bottom: number; left: number };
    noCk: () => boolean;
    isDrw: () => boolean;
    dGeom: () => Polygon | LineString | null;
    dPt: () => readonly [number, number][];
    uStat: (s: ExplorationSnapshot) => void;
    posPop: (f: QueryFeature) => void;
    toSvg: (failed?: MapLibreLike | null) => void;
    onPt: (lngLat: [number, number], pt?: [number, number]) => void;
    onDbl: (ev?: { preventDefault?(): void }) => void;
    onSel: (f: QueryFeature) => void;
  };
}

type HonuaMapLike = MapLibreLike;
type GlMod = typeof import("./map-gl.js");
type GlCtrl = ReturnType<GlMod["getMapGl"]>;
let glMod: GlMod | null = null;

function getGhostFeatures(s: ExplorationSnapshot): QueryFeature[] {
  const refs = new Set(s.features);
  const ids = new Set(s.features.map((f) => getFeatureId(f)).filter(Boolean));
  return s.allFeatures.filter((f) => !refs.has(f) && !ids.has(getFeatureId(f)));
}

export { computeSafePadding, findFirstLabelLayerId, findSafeOverlayRect };
export type { OverlayRect, SafeOverlayPlacement };

export interface ApplyMapCameraOptions {
  readonly reducedMotion?: boolean;
  readonly padding?: number | { top: number; right: number; bottom: number; left: number };
}

export function applyMapCamera(map: HonuaMapLike, cam: CameraState, options?: boolean | ApplyMapCameraOptions): void {
  const reducedMotion = typeof options === "boolean" ? options : (options?.reducedMotion ?? prefersReducedMotion());
  const padding = typeof options === "boolean" ? 48 : (options?.padding ?? 48);
  applyMapCameraState(map, cam, { reducedMotion, padding });
}

function detectWebGLSupport(): boolean {
  if (isSimulatedPage) return false;
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") ?? c.getContext("webgl"));
  } catch {
    return false;
  }
}

if (isSimulatedPage) {
  void import("./map-gl.js").then((m) => {
    glMod = m;
  });
}

/**
 * `<honua-map>` — Declarative interactive map bound to `<honua-exploration>` (or standalone via `source`).
 */
export class HonuaMapElement extends HonuaBaseElement {
  static readonly observedAttributes = [
    "center",
    "zoom",
    "pitch",
    "bearing",
    "basemap",
    "projection",
    "terrain",
    "terrain-exaggeration",
    "sky",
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
    "load",
    "on-select",
    ...HONUA_COUPLING_ATTRIBUTES,
  ] as const;

  #sh: HTMLDivElement | null = null;
  #swEl: HTMLDivElement | null = null;
  #stEl: HTMLDivElement | null = null;
  #dwEl: HTMLDivElement | null = null;
  protected glDom: { cv: HTMLDivElement | null; tt: HTMLDivElement | null; pp: HTMLDivElement | null } = {
    cv: null,
    tt: null,
    pp: null,
  };
  private ml: HonuaMapLike | null = null;
  private ready = false;
  private svgMode = false;
  #svgZ = 1;
  #svgBox: BBox | null = null;
  #sc: HonuaClient | null = null;
  protected ls: ExplorationSnapshot | null = null;
  #iSt = false;
  #giveNoArea: (() => void) | null = null;
  #setUpCx: ExplorationContext | null = null;
  #presetCx: ExplorationContext | null = null;
  #dropRules = () => {};
  protected iLd = false;
  protected lBm: string | null = null;
  protected lCs = -1;
  protected pCam: CameraState | null = null;
  protected scCtrl: { setUnit?: (u: string) => void } | null = null;
  protected extCam = false;
  protected startExtCam = false;
  #lVz: VisualizationPreset | null = null;
  #dTl: "off" | "polygon" | "line" = "off";
  #dPt: Array<[number, number]> = [];
  #dCl = false;
  #pDw = false;
  #ncU = 0;
  #proj: "mercator" | "globe" | null = null;
  #lPp: string | null = null;
  #pRf = 0;
  protected cf = new Map<CustomLayerFn, (() => void) | undefined>();

  protected glBridge = {
    sn: () => this.#sn(),
    bmK: (s?: ExplorationSnapshot | null) => this.#bmK(s),
    gViz: (s: ExplorationSnapshot) => this.#gViz(s),
    ghosts: (s: ExplorationSnapshot, v: VisualizationPreset | null) => (this.#isDim(s, v) ? getGhostFeatures(s) : []),
    fid: getFeatureId,
    safePad: (base?: number) => this.#safePad(base),
    noCk: () => this.#noCk(),
    isDrw: () => this.#dTl !== "off" && !this.#dCl,
    dGeom: () => this.#dGeom(),
    dPt: () => this.#dPt,
    uStat: (s: ExplorationSnapshot) => this.#uStat(s),
    posPop: (f: QueryFeature) => this.#posPop(f),
    toSvg: (failed?: MapLibreLike | null) => this.#toSvg(failed),
    onPt: (ll: [number, number], pt?: [number, number]) => this.#onPt(ll, pt),
    onDbl: (ev?: { preventDefault?(): void }) => this.#onDbl(ev),
    onSel: (f: QueryFeature) => this.#selectFeat(f),
  };

  constructor() {
    super("map");
  }

  #host(): MapGlHost {
    return this as unknown as MapGlHost;
  }

  #g(): GlCtrl | null {
    return glMod ? glMod.getMapGl(this.#host()) : null;
  }

  #gl(fn: (g: GlCtrl) => void): void {
    if (glMod) fn(glMod.getMapGl(this.#host()));
    else
      void import("./map-gl.js").then((m) => {
        glMod = m;
        if (this.isConnected) fn(m.getMapGl(this.#host()));
      });
  }

  get projection(): "mercator" | "globe" {
    return (this.#proj ?? this.ga("projection") ?? "mercator").trim().toLowerCase() === "globe" ? "globe" : "mercator";
  }

  set projection(mode: "mercator" | "globe") {
    this.setProjection(mode);
  }

  setProjection(mode: "mercator" | "globe"): void {
    const next: "mercator" | "globe" = mode === "globe" ? "globe" : "mercator";
    const changed = this.ga("projection") !== next;
    this.#proj = next;
    if (changed) this.setAttribute("projection", next);
    if (!changed || !this.isConnected) this.apProj();
  }

  private apProj(): void {
    try {
      this.ml?.setProjection?.({ type: this.projection });
    } catch {}
  }

  registerCustomLayers(fn: CustomLayerFn): () => void {
    this.cf.set(fn, undefined);
    if (this.ready && this.ml) this.#gl((g) => g.invokeCustomLayer(fn));
    return () => {
      const cl = this.cf.get(fn);
      this.cf.delete(fn);
      try {
        cl?.();
      } catch {}
    };
  }

  #sn(): ExplorationSnapshot | null {
    return this.ls ?? this.cx?.getSnapshot() ?? null;
  }

  #finDraw(): void {
    this.#dCl = true;
    this.#ncU = Date.now() + 280;
    this.#cDraw();
  }

  get map(): HonuaMapLike | null {
    return this.ml;
  }

  get visualization(): VisualizationPreset | null {
    const snap = this.#sn();
    return snap ? this.#gViz(snap) : this.#lVz;
  }

  set visualization(preset: VisualizationPreset | null) {
    if (this.followsSlice("visualization") && this.canPublish("visualization") && this.cx) {
      this.#lVz = null;
      this.cx.setVisualization(preset, this.ao);
    } else this.#lVz = preset;
    const snap = this.cx?.getSnapshot() ?? this.ls;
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
    this.#dTl = geometry.type === "Polygon" ? "polygon" : "line";
    this.#dPt =
      geometry.type === "Polygon"
        ? openRing(geometry.coordinates[0] ?? [])
        : geometry.coordinates.map((p) => [p[0], p[1]]);
    this.#dCl = true;
    this.#cDraw();
  }

  clearDraw(): void {
    this.#dTl = "off";
    this.#dPt = [];
    this.#dCl = false;
    this.#cDraw();
  }

  protected override subscribeSelfEcho(): boolean {
    return true;
  }

  syncTheme(): void {
    const snap = this.#sn();
    if (!snap) return;
    if (this.svgMode) this.#rSvg(snap);
    else if (this.ml && this.ready) this.#gl((g) => g.syncBasemap(snap));
  }

  override attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === "basemap") {
      if (newValue) this.cx?.setBasemap(newValue, this.ao);
      this.syncTheme();
    } else if (name === "projection") {
      this.#proj = newValue?.trim().toLowerCase() === "globe" ? "globe" : "mercator";
      this.apProj();
    } else if (name === "terrain" || name === "terrain-exaggeration" || name === "sky") {
      if (this.ml && this.ready) this.#gl((g) => g.layers.applyTerrainSky());
    } else if (name === "scale-unit") {
      this.scCtrl?.setUnit?.(this.#scUnit());
    } else if (/^(?:preset|field|normalize-by|breaks|palette|classification|unit|color-field)$/.test(name)) {
      this.#attrP(true);
    } else if (name === "follow") {
      if (!this.followsSlice("visualization") && !this.#lVz && this.ga("preset")) this.#attrP(false);
    } else if (name === "draw-mode") {
      this.#dUi();
    } else if (name === "filter-mode") {
      const snap = this.#sn();
      if (snap) this.render(snap);
    }
    super.attributeChangedCallback(name, oldValue, newValue);
  }

  protected override onConnected(): void {
    this.#mkDom();
    const src = this.ga("source");
    if (!this.cx && src) {
      const localCtx = createExplorationContext({ sourceId: src });
      this.context = localCtx;
      void this.#lSolo(localCtx, src);
    }
    if (this.canPublish("extent")) this.#giveNoArea = this.cx?.expectVisibleArea() ?? null;
    void this.#initR();
  }

  /** Tell a context what the attributes say. It can arrive after the map is connected. */
  #setUp(cx: ExplorationContext): void {
    this.#setUpCx = cx;
    this.#dropRules();
    this.#dropRules = cx.addRules(
      parseDeclarativeActionString("feature.selected", this.ga("on-select") ?? "", this.actorId),
    );
    const cf = this.ga("color-field");
    if (cf) cx.setColorField(cf, this.ao);
    const bm = this.ga("basemap");
    if (bm && this.canPublish("basemap") && cx.getSnapshot().basemap === "daylight") cx.setBasemap(bm, this.ao);
  }

  /** Do what the attributes say, and get the snapshot after it. A preset without a field waits for the one of the rows. */
  #applyAttributes(cx: ExplorationContext): ExplorationSnapshot {
    if (cx !== this.#setUpCx) this.#setUp(cx);
    const { colorField, allFeatures } = cx.getSnapshot();
    if (cx !== this.#presetCx && (this.ga("field") || colorField || allFeatures.length)) {
      this.#presetCx = cx;
      this.#attrP();
    }
    return cx.getSnapshot();
  }

  protected override onDisconnected(): void {
    this.#setUpCx = this.#presetCx = null;
    this.#dropRules();
    this.#giveNoArea?.();
    this.clearExtCam();
    cancelAnimationFrame(this.#pRf);
    this.#lPp = null;
    this.#g()?.dispose();
    this.scCtrl = null;
    this.pCam = null;
    this.ready = this.iLd = false;
    this.#iSt = false;
    if (this.#sc) {
      void this.#sc.dispose();
      this.#sc = null;
    }
  }

  protected override render(received: ExplorationSnapshot): void {
    const snapshot = this.cx && this.cx !== this.#presetCx ? this.#applyAttributes(this.cx) : received;
    this.ls = snapshot;
    this.#mkDom();
    const dg = snapshot.filterClauses.draw?.geometry;
    if (this.#pDw && !dg) {
      this.#pDw = false;
      this.#dPt = [];
      this.#dCl = false;
    } else if (dg?.type === "Polygon" && this.#dPt.length === 0) {
      const pts = openRing(dg.coordinates[0] ?? []);
      if (pts.length >= 3) {
        this.#dTl = "polygon";
        this.#dPt = pts;
        this.#dCl = true;
        this.#pDw = true;
      }
    }
    if (this.followsSlice("camera")) this.#apCam(snapshot);
    this.#uStat(snapshot);
    this.#uPop(snapshot);
    this.#uSw(snapshot);
    this.#dUi();
    if (this.svgMode) {
      this.#rSvg(snapshot);
      return;
    }
    if (this.ready && this.ml) this.#gl((g) => g.render(snapshot));
  }

  #gViz(snapshot: ExplorationSnapshot): VisualizationPreset | null {
    return this.followsSlice("visualization") ? (snapshot.visualization ?? this.#lVz) : this.#lVz;
  }

  #noCk(): boolean {
    return (this.#dTl !== "off" && !this.#dCl) || Date.now() < this.#ncU;
  }

  #scUnit(): "metric" | "imperial" | "nautical" {
    const u = this.ga("scale-unit")?.trim().toLowerCase();
    return u === "metric" || u === "nautical" ? u : "imperial";
  }

  private clearExtCam(mode?: "keep"): void {
    this.extCam = false;
    if (mode !== "keep") this.pCam = null;
    this.#g()?.clearExtTimer();
  }

  protected pubCam(): void {
    this.#g()?.publishCamera();
  }

  protected onStyle(): void {
    if (!this.isConnected || this.svgMode) return;
    this.#gl((g) => g.onStyle());
  }

  #attrP(fromAttrChange = false): void {
    const a = (k: string) => this.ga(k);
    const pAttr = a("preset");
    const fViz = this.followsSlice("visualization");
    if (!pAttr) {
      if (fromAttrChange && !fViz) this.#lVz = null;
      return;
    }
    const cx = this.cx;
    if (!cx) return;
    const snap = cx.getSnapshot();
    if (!fromAttrChange && fViz && snap.visualization !== null) return;
    const preset = buildPresetFromAttributes(pAttr, {
      field: a("field") ?? snap.colorField,
      breaksAttr: a("breaks"),
      paletteAttr: a("palette"),
      classificationAttr: a("classification"),
      unitAttr: a("unit"),
      normalizeByAttr: a("normalize-by"),
      colorFieldAttr: a("color-field"),
    });
    if (preset) {
      if (!fViz || !this.canPublish("visualization")) this.#lVz = preset;
      else cx.setVisualization(preset, this.ao);
    }
  }

  #bmK(snapshot?: ExplorationSnapshot | null): string {
    const cb = snapshot?.basemap;
    if (cb && cb !== "daylight") return cb;
    const ab = this.ga("basemap");
    if (ab) return ab;
    const ht = this.closest("[theme],[data-honua-theme]");
    return (ht?.getAttribute("theme") ?? ht?.getAttribute("data-honua-theme")) === "dark" ? "dark" : (cb ?? "daylight");
  }

  #apCam(snapshot: ExplorationSnapshot): void {
    if (this.ml && this.#g()?.applyCamera(snapshot)) return;
    const cam = snapshot.camera;
    if (!cam || cam.seq === undefined || cam.seq === this.lCs || !this.svgMode) return;
    this.lCs = cam.seq;
    let bbox: BBox | null = null;
    if (cam.bounds) {
      const [px, py] = [
        Math.max(0.01, (cam.bounds[2] - cam.bounds[0]) * 0.25),
        Math.max(0.01, (cam.bounds[3] - cam.bounds[1]) * 0.25),
      ];
      bbox = [cam.bounds[0] - px, cam.bounds[1] - py, cam.bounds[2] + px, cam.bounds[3] + py];
    } else if (cam.center) bbox = bboxFromCenterZoom(cam.center, cam.zoom ?? 11);
    if (bbox) {
      this.#svgBox = bbox;
      this.#svgZ = 1;
      if (this.canPublish("extent")) this.cx?.setExtent(bbox, this.actorId);
    }
  }

  #toSvg(failedMap?: HonuaMapLike | null): void {
    if (this.svgMode) return;
    this.svgMode = true;
    this.ready = false;
    this.#giveNoArea?.();
    const t = failedMap ?? this.ml;
    if (t) {
      try {
        t.remove?.();
      } catch {}
      if (this.ml === t) this.ml = null;
    }
    const snap = this.#sn();
    if (snap) {
      this.#uStat(snap);
      this.#rSvg(snap);
    }
  }

  protected override renderDisconnected(): void {
    this.#mkDom();
  }

  #mkDom(): void {
    if (this.#sh) return;
    const slotted = [...this.children];
    this.innerHTML = "";
    const mk = (cls: string, p: HTMLElement, h = false) =>
      p.appendChild(Object.assign(document.createElement("div"), { className: cls, hidden: h }));
    const sh = mk("honua-map-shell", this);
    this.#sh = sh;
    this.glDom.cv = mk("honua-map-canvas", sh);
    this.#swEl = mk("honua-map-swipe-overlay", sh, true);
    const slots: Record<string, HTMLDivElement> = {};
    for (const pos of ["top-left", "top-right", "bottom-left", "bottom-right"])
      slots[pos] = mk(`honua-map-overlay honua-map-overlay-${pos}`, sh);
    let hasBs = false;
    for (const ch of slotted) {
      if (ch.tagName.toLowerCase() === "honua-basemap-switcher") hasBs = true;
      (
        slots[(ch.getAttribute("slot") ?? ch.getAttribute("position") ?? "top-left").trim().toLowerCase()] ??
        slots["top-left"]
      ).appendChild(ch);
    }
    const bs = this.ga("basemap-switcher");
    if (isTruthyAttr(this, "basemap-switcher") && !hasBs) {
      const sw = document.createElement("honua-basemap-switcher");
      if (bs && bs !== "true") sw.setAttribute("presets", bs);
      slots["top-left"].appendChild(sw);
    }
    this.#dwEl = mk("honua-draw-bar", slots["top-left"], true);
    const hud = mk("honua-map-hud", sh);
    hud.innerHTML = (
      [
        ["zoom-in", "Zoom in", ICONS.plus],
        ["zoom-out", "Zoom out", ICONS.minus],
        ["fit", "Reset view", ICONS.fit],
      ] as const
    )
      .map(([a, l, ic]) => btnHtml("", `data-map-action="${a}" aria-label="${l}"`, ic))
      .join("");
    hud.onclick = (ev) => {
      const a = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>("[data-map-action]")?.dataset.mapAction;
      if (a === "zoom-in") this.#zBy(1);
      else if (a === "zoom-out") this.#zBy(-1);
      else if (a === "fit") this.#fitD();
    };
    this.glDom.pp = mk("honua-map-popup", sh, true);
    this.glDom.tt = mk("honua-map-tooltip", sh, true);
    this.#stEl = mk("honua-map-status", sh);
    this.#stEl.textContent = "Loading map…";
    this.#dUi();
  }

  #dModes(): Array<"polygon" | "line"> {
    const r = (this.ga("draw-mode") ?? "").trim().toLowerCase();
    return !r || r === "off" || r === "false" || r === "0"
      ? []
      : r === "polygon" || r === "line"
        ? [r]
        : ["polygon", "line"];
  }

  #dGeom(): Polygon | LineString | null {
    return this.#dTl === "polygon" && this.#dPt.length >= 3
      ? { type: "Polygon", coordinates: [[...this.#dPt, this.#dPt[0]]] }
      : this.#dTl === "line" && this.#dPt.length >= 2
        ? { type: "LineString", coordinates: [...this.#dPt] }
        : null;
  }

  #dMet() {
    const geometry = this.#dGeom();
    const areaSqMeters = geometry?.type === "Polygon" ? geodesicAreaSqMeters(geometry) : 0;
    const pts = this.#dPt;
    let distanceMeters = 0;
    for (let i = 1; i < pts.length; i += 1) distanceMeters += haversineDistanceMeters(pts[i - 1], pts[i]);
    if (this.#dTl === "polygon" && pts.length >= 3)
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

  #cDraw(): void {
    const m = this.#dMet();
    if (m.geometry?.type === "Polygon" && this.canPublish("filters")) {
      this.#pDw = true;
      this.cx?.setSpatialFilter("draw", m.geometry, {
        ...this.ao,
        label: `Drawn area (${m.acres >= 1 ? `${m.acres.toFixed(1)} ac` : `${m.hectares.toFixed(2)} ha`})`,
      });
    } else if (this.#pDw) {
      this.#pDw = false;
      this.cx?.setSpatialFilter("draw", null, this.ao);
    }
    const fresh = this.cx?.getSnapshot() ?? this.ls;
    if (fresh) this.render(fresh);
    else {
      this.#dUi();
      if (this.ml && this.ready) this.#g()?.layers.syncDraw();
    }
    this.emit("honua:draw-change", { mode: this.#dTl, ...m, vertexCount: this.#dPt.length });
  }

  #dUi(): void {
    if (!this.#dwEl) return;
    const modes = this.#dModes();
    this.#dwEl.hidden = !modes.length;
    if (!modes.length) return;
    const [m, n] = [this.#dMet(), this.#dPt.length];
    const readout =
      this.#dTl === "polygon" && m.areaSqMeters > 0
        ? `${m.acres.toFixed(1)} ac · ${m.hectares.toFixed(2)} ha`
        : this.#dTl === "line" && m.distanceMeters > 0
          ? `${m.km.toFixed(2)} km · ${m.miles.toFixed(2)} mi`
          : this.#dTl !== "off"
            ? n
              ? `${n} pt${n > 1 ? "s" : ""}`
              : `Click to draw ${this.#dTl}`
            : "";
    const btn = (t: "polygon" | "line", l: string) =>
      modes.includes(t) ? btnHtml(this.#dTl === t ? "honua-btn-primary" : "", `data-draw-tool="${t}"`, l) : "";
    this.paint(
      `<div class="honua-draw-btns">${btn("polygon", "Area")}${btn("line", "Measure")}${n && !this.#dCl ? btnHtml("", "data-draw-finish", "Done") : ""}${n || this.#dTl !== "off" ? btnHtml("honua-btn-ghost", "data-draw-clear", "Clear") : ""}</div>${readout ? `<span class="honua-draw-readout" data-draw-readout>${escapeHtml(readout)}</span>` : ""}`,
      this.#dwEl,
    );
    this.on<HTMLButtonElement>("[data-draw-tool]", (b) => {
      const next = b.dataset.drawTool as "polygon" | "line";
      this.#dTl = this.#dTl === next && !this.#dCl ? "off" : next;
      this.#dPt = [];
      this.#dCl = false;
      this.#cDraw();
    });
    this.on("[data-draw-finish]", () => this.#finDraw());
    this.on("[data-draw-clear]", () => this.clearDraw());
  }

  #uSw(snapshot: ExplorationSnapshot): void {
    if (!this.#swEl) return;
    const sw = snapshot.swipe;
    if (!sw?.active) {
      this.#swEl.hidden = true;
      return;
    }
    const lbl = (id: string) => escapeHtml(snapshot.layers.find((l) => l.id === id)?.label ?? id);
    this.#swEl.hidden = false;
    this.#swEl.innerHTML = `<div class="honua-swipe-divider" style="left:${sw.position}%"><span class="honua-swipe-badge honua-swipe-badge-before">${lbl(sw.beforeLayerId)}</span><span class="honua-swipe-handle" aria-hidden="true">↔</span><span class="honua-swipe-badge honua-swipe-badge-after">${lbl(sw.afterLayerId)}</span></div>`;
  }

  async #lSolo(ctx: ReturnType<typeof createExplorationContext>, sourceName: string): Promise<void> {
    const reg = getRegisteredHonuaSource(sourceName);
    const options = { colorField: this.ga("color-field") ?? undefined, load: parseLoadMode(this.ga("load")) };
    if (reg) return hydrateSourceInput(ctx, reg, sourceName, options);
    this.#sc = createHonua();
    try {
      const client = this.#sc;
      await ctx.openSource(() => client.open(sourceName), options);
    } catch (e) {
      ctx.notify({ severity: "error", title: "Map source failed", detail: e instanceof Error ? e.message : String(e) });
    }
  }

  #onPt(lngLat: [number, number], point?: [number, number]): void {
    if (this.#dTl !== "off" && !this.#dCl) {
      this.#dPt = [...this.#dPt, lngLat];
      this.#cDraw();
    }
    this.emit("honua:map-click", { lngLat, point });
  }

  #onDbl(ev?: { preventDefault?(): void }): void {
    if (this.#dTl !== "off" && !this.#dCl && this.#dPt.length >= 2) {
      ev?.preventDefault?.();
      this.#finDraw();
    }
  }

  #selectFeat(feat: QueryFeature): void {
    if (!this.cx || !this.canPublish("selection")) return;
    this.cx.selectFeature(feat, { ...this.ao, openDrawer: true });
    this.render(this.cx.getSnapshot());
  }

  #clearSel(): void {
    if (!this.cx) return;
    this.cx.selectFeature(null, { ...this.ao, openDrawer: false });
    this.render(this.cx.getSnapshot());
  }

  async #initR(): Promise<void> {
    if (this.#iSt || !this.glDom.cv) return;
    this.#iSt = true;
    const enterSvg = () => {
      this.svgMode = true;
      this.#giveNoArea?.();
      const s = this.#sn();
      if (s && this.isConnected) {
        if (this.followsSlice("camera")) this.#apCam(s);
        this.#rSvg(s);
      }
    };
    if (!detectWebGLSupport()) return enterSvg();
    try {
      const numA = (k: string) => this.gn(k) ?? undefined;
      const initSnap = this.#sn();
      const ic = this.followsSlice("camera") ? initSnap?.camera : null;
      const bm = this.#bmK(initSnap);
      this.lBm = bm;
      glMod ??= await import("./map-gl.js");
      const attribute = parseCsvNumbers(this.ga("center"));
      const [lng, lat] = ic?.center ?? (attribute.length === 2 ? attribute : []);
      const hasCenter = lng !== undefined;
      const ok = await glMod.getMapGl(this.#host()).init({
        container: this.glDom.cv,
        basemap: bm,
        center: hasCenter ? [lng, lat] : [0, 0],
        zoom: ic?.zoom ?? numA("zoom") ?? (hasCenter ? 10 : 0),
        pitch: ic?.pitch ?? numA("pitch"),
        bearing: ic?.bearing ?? numA("bearing"),
        scaleUnit: this.#scUnit(),
      });
      if (!ok) enterSvg();
    } catch {
      this.#toSvg();
    }
  }

  #isDim(s: ExplorationSnapshot, v: VisualizationPreset | null): boolean {
    return (
      this.followsSlice("filters") &&
      this.filterMode === "dim" &&
      v?.kind !== "heatmap" &&
      v?.kind !== "cluster" &&
      s.features.length < s.allFeatures.length
    );
  }

  #sBox(snapshot: ExplorationSnapshot): BBox {
    const base = this.#svgBox ??
      computeFeaturesBBox([
        ...snapshot.layers
          .filter((l) => l.kind !== "primary" && l.visible && l.features)
          .flatMap((l) => l.features ?? []),
        ...snapshot.allFeatures,
      ]) ?? [-180, -90, 180, 90];
    if (this.#svgZ === 1) return base;
    const [cx, cy, hw, hh] = [
      (base[0] + base[2]) / 2,
      (base[1] + base[3]) / 2,
      (base[2] - base[0]) / (2 * this.#svgZ),
      (base[3] - base[1]) / (2 * this.#svgZ),
    ];
    return [cx - hw, cy - hh, cx + hw, cy + hh];
  }

  #rSvg(snapshot: ExplorationSnapshot): void {
    const cv = this.glDom.cv;
    if (!cv) return;
    const bbox = this.#sBox(snapshot);
    const pal = resolveBasemapPalette(this.#bmK(snapshot));
    const [w, h, pad] = [800, 520, 28];
    const scale = Math.min(
      (w - pad * 2) / Math.max(0.001, bbox[2] - bbox[0]),
      (h - pad * 2) / Math.max(0.001, bbox[3] - bbox[1]),
    );
    const [mx, my] = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
    const proj = (x: number, y: number): [number, number] => [w / 2 + (x - mx) * scale, h / 2 - (y - my) * scale];
    const fx = (n: number) => n.toFixed(1);
    const ring = (r: readonly number[][], c = true) =>
      `${r.map(([x, y], i) => `${i ? "L" : "M"}${proj(x, y).map(fx).join(",")}`).join(" ")}${c ? " Z" : ""}`;
    const gPath = (g: Geometry) =>
      g.type === "Polygon"
        ? g.coordinates.map((r) => ring(r)).join(" ")
        : g.type === "MultiPolygon"
          ? g.coordinates.flatMap((p) => p.map((r) => ring(r))).join(" ")
          : g.type === "LineString"
            ? ring(g.coordinates, false)
            : "";
    const parts = [`<rect width="${w}" height="${h}" fill="${escapeHtml(pal.bg)}"/>`];
    const st = (f: string, s: string, ex = "") => {
      const [fc, fo] = f.split("|");
      const [sc, sw] = s.split("|");
      return `${ex} fill="${fc}" fill-opacity="${fo}" stroke="${sc}" stroke-width="${sw}"`;
    };
    const renderGeom = (
      g: Geometry | null | undefined,
      spec: { readonly r: number; readonly pt: string; readonly poly?: string },
    ): string => {
      if (!g) return "";
      if (g.type === "Point") {
        const [cx, cy] = proj(g.coordinates[0], g.coordinates[1]);
        return `<circle cx="${fx(cx)}" cy="${fx(cy)}" r="${fx(spec.r)}" ${spec.pt}/>`;
      }
      const d = gPath(g);
      return d ? `<path d="${d}" ${spec.poly ?? spec.pt}/>` : "";
    };
    const sw = snapshot.swipe?.active ? snapshot.swipe : null;
    if (sw) {
      const sx = (w * sw.position) / 100;
      parts.push(
        `<defs><clipPath id="honua-clip-before"><rect width="${fx(sx)}" height="${h}"/></clipPath><clipPath id="honua-clip-after"><rect x="${fx(sx)}" width="${fx(w - sx)}" height="${h}"/></clipPath></defs>`,
      );
    }
    const viz = fitPresetToRows(this.#gViz(snapshot), snapshot.allFeatures);
    const followFilters = this.followsSlice("filters");
    const cf = this.ga("color-field") ?? snapshot.colorField;
    const catMap = resolveFeatureCategoryMap(snapshot.allFeatures, snapshot.features, {
      viz,
      fallbackField: cf,
      categoryColors: snapshot.categoryColors,
    });
    const getCat = this.cx ? (k: string) => this.cx!.getCategoryColor(k) : undefined;
    const dimGhosts = this.#isDim(snapshot, viz);
    const primaryCtx = {
      dark: pal.dark,
      viz,
      followFilters,
      dimGhosts,
      ghosts: dimGhosts ? getGhostFeatures(snapshot) : [],
      featureColor: (f: QueryFeature) =>
        resolveFeatureFillColor(f, snapshot.allFeatures, {
          viz,
          theme: pal.dark ? "dark" : "light",
          colorField: cf,
          catMap,
          getCategoryColor: getCat,
        }),
      featureRadius: (f: QueryFeature) => resolveFeatureSymbolRadius(f, snapshot.allFeatures, viz),
      renderGeom,
      st,
    };
    const overlayCtx = { sw, land: pal.land, stroke: pal.stroke, renderGeom, st };
    let hasP = false;
    for (const l of [...snapshot.layers].reverse()) {
      if (l.kind === "primary") {
        parts.push(...renderSvgPrimaryGroup(snapshot, primaryCtx, l));
        hasP = true;
      } else parts.push(...renderSvgOverlayGroup(l, overlayCtx));
    }
    if (!hasP) parts.push(...renderSvgPrimaryGroup(snapshot, primaryCtx));
    const dg = this.#dGeom();
    if (dg) {
      const el = renderGeom(dg, {
        r: 0,
        pt: st(
          `${dg.type === "Polygon" ? "#0b6e8c" : "none"}|.2`,
          "#0b6e8c|2.4",
          'data-draw-geom="true" stroke-dasharray="5 3"',
        ),
      });
      if (el) parts.push(el);
    }
    cv.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Interactive map">${parts.join("")}</svg>`;
    const svg = cv.querySelector("svg");
    if (!svg) return;
    svg.ondblclick = (ev) => this.#onDbl(ev);
    svg.onclick = (ev) => {
      const rect = svg.getBoundingClientRect();
      const drawing = this.#dTl !== "off" && !this.#dCl;
      if (rect.width > 0 && rect.height > 0) {
        this.#onPt(
          [
            mx + (((ev.clientX - rect.left) / rect.width) * w - w / 2) / scale,
            my - (((ev.clientY - rect.top) / rect.height) * h - h / 2) / scale,
          ],
          [ev.clientX - rect.left, ev.clientY - rect.top],
        );
      }
      if (drawing || this.#noCk()) return;
      const t = ev.target as Element | null;
      const lt = t?.closest<SVGElement>("[data-layer-id]");
      if (lt) {
        const lid = lt.getAttribute("data-layer-id");
        const feat = snapshot.layers.find((l) => l.id === lid)?.features?.[Number(lt.getAttribute("data-layer-index"))];
        if (lid && feat) return this.emit("honua:layer-click", { layerId: lid, feature: feat });
      }
      const fid = t?.closest<SVGElement>("[data-feature-id]")?.getAttribute("data-feature-id");
      const feat = fid ? this.#sn()?.features.find((f, i) => getFeatureId(f, i) === fid) : undefined;
      if (feat) this.#selectFeat(feat);
    };
  }

  #uStat(snapshot: ExplorationSnapshot): void {
    if (!this.#stEl) return;
    const { error, loadedRows } = snapshot;
    const shown = snapshot.features.length;
    const count = partialText(loadedRows) || `${shown} / ${snapshot.allFeatures.length} features`;
    const inView = snapshot.extent ? snapshot.extentFeatures.length : shown;
    const af = Object.keys(snapshot.filterClauses).filter((k) => k !== "base").length + (snapshot.searchText ? 1 : 0);
    const viz = this.#gViz(snapshot);
    const items = [
      error ? `Could not load: ${error}` : isReadingRows(snapshot) ? "Loading features…" : count,
      ...(snapshot.extent && inView !== shown ? [`${inView} in view`] : []),
      ...(af ? [`${af} active filter${af > 1 ? "s" : ""}`] : []),
      ...(viz ? [viz.kind] : []),
      this.svgMode ? "Vector" : "MapLibre GL",
    ];
    this.#stEl.innerHTML = items.map((t) => `<span class="honua-map-status-item">${escapeHtml(t)}</span>`).join("");
  }

  #obs(): OverlayRect[] {
    const mr = (this.#sh ?? this).getBoundingClientRect();
    if (mr.width <= 0 || mr.height <= 0) return [];
    const root = this.closest("honua-exploration") ?? this;
    const hideDock = root.hasAttribute("data-widgets-hidden");
    const out: OverlayRect[] = [];
    for (const el of root.querySelectorAll(
      '[slot="top"],[slot="left"],[slot="right"],[slot="bottom"],[data-dock],.honua-widget-bar,.honua-map-hud,.honua-basemap-dock,.honua-map-status,.honua-map-overlay>*,.maplibregl-ctrl',
    )) {
      if (el === this.glDom.pp || el === this.glDom.tt || el.hasAttribute("hidden")) continue;
      const dock = el.getAttribute("slot") ?? el.getAttribute("data-dock");
      if (!dock && !el.classList.contains("honua-widget-bar") && !this.contains(el)) continue;
      if (dock && hideDock && dock !== "top") continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0" || cs.pointerEvents === "none")
        continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const [left, top, right, bottom] = [
        Math.max(0, r.left - mr.left),
        Math.max(0, r.top - mr.top),
        Math.min(mr.width, r.right - mr.left),
        Math.min(mr.height, r.bottom - mr.top),
      ];
      if (right > left && bottom > top) out.push({ left, top, width: right - left, height: bottom - top });
    }
    return out;
  }

  #safePad(basePad = 40): number | { top: number; right: number; bottom: number; left: number } {
    if (this.closest("honua-exploration")?.getAttribute("layout") !== "canvas") return basePad;
    const mr = (this.#sh ?? this).getBoundingClientRect();
    const obs = mr.width > 0 && mr.height > 0 ? this.#obs() : [];
    return obs.length ? computeSafePadding(mr, obs, basePad) : basePad;
  }

  #posPop(feat: QueryFeature, panMode: "none" | "pan" = "none"): void {
    const el = this.glDom.pp;
    if (!el || el.hidden) return;
    const mr = (this.#sh ?? this).getBoundingClientRect();
    if (mr.width <= 0 || mr.height <= 0) return;
    const obs = this.#obs();
    const c = computeGeometryCentroid(feat.geometry);
    let a: [number, number] | null = null;
    if (c && this.ml?.project) {
      try {
        const pt = this.ml.project(c);
        if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) a = [pt.x, pt.y];
      } catch {}
    }
    if (
      panMode === "pan" &&
      c &&
      a &&
      this.ready &&
      obs.some((o) => a[0] >= o.left && a[0] <= o.left + o.width && a[1] >= o.top && a[1] <= o.top + o.height)
    ) {
      this.#g()?.easeCamera({ center: [c[0], c[1]], padding: computeSafePadding(mr, obs, 24) }, 320);
    }
    const pr = el.getBoundingClientRect();
    const pos = findSafeOverlayRect(
      mr,
      { width: el.offsetWidth || pr.width || 240, height: el.offsetHeight || pr.height || 180 },
      { obstacles: obs, anchor: a },
    );
    el.style.left = `${Math.round(pos.left)}px`;
    el.style.top = `${Math.round(pos.top)}px`;
  }

  #uPop(snapshot: ExplorationSnapshot): void {
    const pp = this.glDom.pp;
    if (!pp) return;
    const fAttr = this.ga("popup-fields");
    const feat = snapshot.selectedFeature;
    if (!fAttr || !feat) {
      pp.hidden = true;
      this.#lPp = null;
      return;
    }
    const fid = getFeatureId(feat);
    const isNew = fid !== this.#lPp;
    this.#lPp = fid;
    const fields = parseCsvList(fAttr);
    const props = (feat.properties ?? {}) as Record<string, unknown>;
    const titleHtml = interpolateFeatureTemplate(this.ga("popup-title") ?? `{${fields[0] ?? "id"}}`, feat);
    const rows = fields
      .map((f) => `<dt>${escapeHtml(formatLabel(f))}</dt><dd>${escapeHtml(fieldText(props, f, snapshot.fields))}</dd>`)
      .join("");
    pp.hidden = false;
    this.paint(
      `<div class="honua-map-popup-head"><span>${titleHtml}</span>${btnHtml("honua-btn-ghost", 'data-popup-close aria-label="Close popup" style="height:22px;width:22px;padding:0"', ICONS.close)}</div><dl class="honua-map-popup-body">${rows}</dl>`,
      pp,
    );
    this.on("[data-popup-close]", () => this.#clearSel());
    this.#posPop(feat, isNew ? "pan" : "none");
    cancelAnimationFrame(this.#pRf);
    this.#pRf = requestAnimationFrame(() => {
      if (this.isConnected && !pp.hidden) this.#posPop(feat);
    });
  }

  #zBy(delta: number): void {
    if (this.ml && this.ready) {
      applyMapCamera(this.ml, { zoom: (this.ml.getZoom?.() ?? 10) + delta, duration: 180 });
      return;
    }
    this.#svgZ = Math.max(0.5, Math.min(8, this.#svgZ * (delta > 0 ? 1.25 : 0.8)));
    if (!this.ls) return;
    this.#rSvg(this.ls);
    const b = this.#sBox(this.ls);
    if (this.canPublish("extent")) this.cx?.setExtent(b, this.actorId);
    if (this.hasExplicitPublish("camera")) {
      this.cx?.setCamera(
        {
          center: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2],
          zoom: (this.gn("zoom") ?? 10) + Math.log2(this.#svgZ),
          duration: 0,
        },
        this.ao,
      );
    }
  }

  #fitD(): void {
    const snap = this.#sn();
    if (!snap) return;
    if (this.ml && this.ready && this.#g()?.fitData(snap)) return;
    this.#svgBox = null;
    this.#svgZ = 1;
    this.#rSvg(snap);
    if (this.canPublish("extent")) this.cx?.setExtent(this.#sBox(snap), this.actorId);
  }
}

export type { LayerEntry };
