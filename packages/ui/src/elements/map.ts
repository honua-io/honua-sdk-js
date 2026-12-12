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
  computeNumericMinMax,
  extractNumericValue,
  groupCategoriesWithOverflow,
  isExtrusionCategorical,
  openRing,
  parseCsvNumbers,
  prefersReducedMotion,
  resolveBasemapPalette,
  resolveBasemapStyleSpec,
  resolveChoroplethBreaks,
  resolveChoroplethColor,
  resolveNullColor,
  resolveProportionalRadius,
  resolveThreeStops,
  resolveUiPalette,
} from "../carto.js";
import { getRegisteredHonuaSource, hydrateSourceInput } from "../context-protocol.js";
import { createExplorationContext, getFeatureId } from "../context.js";
import {
  ICONS,
  btnHtml,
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

function ensureMapLibreWorkerUrl(ml: { getWorkerUrl?: () => string; setWorkerUrl?: (url: string) => void }): void {
  if (typeof ml.setWorkerUrl !== "function" || ml.getWorkerUrl?.()) return;
  try {
    const u = new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href;
    if (/^(?:https?:|blob:|data:|\/)/.test(u)) ml.setWorkerUrl(u);
  } catch {}
}

function getGhostFeatures(s: ExplorationSnapshot): Feature[] {
  const refs = new Set(s.features);
  const ids = new Set(s.features.map((f) => getFeatureId(f)).filter(Boolean));
  return s.allFeatures.filter((f) => !refs.has(f) && !ids.has(getFeatureId(f)));
}

function parseCenter(attr: string | null): [number, number] | null {
  const p = parseCsvNumbers(attr);
  return p.length === 2 ? [p[0], p[1]] : null;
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

export function findFirstLabelLayerId(map: HonuaMapLike): string | undefined {
  const layers = map.getStyle?.()?.layers;
  if (!Array.isArray(layers)) return undefined;
  let afterIdx = -1;
  for (let i = 0; i < layers.length; i += 1) {
    const l = layers[i];
    if (!l || typeof l.id !== "string" || l.id.startsWith("honua-")) continue;
    const sl = typeof l["source-layer"] === "string" ? l["source-layer"] : "";
    if (
      l.type === "fill-extrusion" ||
      ((l.type === "fill" || l.type === "line") && /building/i.test(`${l.id} ${sl}`))
    ) {
      afterIdx = i;
    }
  }
  for (let i = afterIdx + 1; i < layers.length; i += 1) {
    const x = layers[i];
    if (
      x &&
      typeof x.id === "string" &&
      (x.id === "honua-satellite-labels" ||
        (x.type === "symbol" && x.layout && "text-field" in (x.layout as Record<string, unknown>)))
    ) {
      return x.id;
    }
  }
  return undefined;
}

/**
 * Applies a `CameraState` to a MapLibre-compatible map instance while respecting
 * `prefers-reduced-motion: reduce` (using instant `jumpTo` / `duration: 0` instead of animated `flyTo`).
 */
export function applyMapCamera(map: HonuaMapLike, cam: CameraState, reducedMotion = prefersReducedMotion()): void {
  const dur = reducedMotion || cam.duration === 0 ? 0 : (cam.duration ?? 550);
  if (cam.bounds) {
    map.fitBounds?.(
      [
        [cam.bounds[0], cam.bounds[1]],
        [cam.bounds[2], cam.bounds[3]],
      ],
      { padding: 48, maxZoom: cam.zoom ?? 15, duration: dur },
    );
    return;
  }
  const o: Record<string, unknown> = {
    ...(cam.center ? { center: [cam.center[0], cam.center[1]] } : {}),
    ...(cam.zoom !== undefined ? { zoom: cam.zoom } : {}),
    ...(cam.pitch !== undefined ? { pitch: cam.pitch } : {}),
    ...(cam.bearing !== undefined ? { bearing: cam.bearing } : {}),
  };
  if (dur === 0) {
    if (map.jumpTo) map.jumpTo(o);
    else map.easeTo?.({ ...o, duration: 0 });
  } else {
    const a = { ...o, duration: dur };
    if (map.flyTo) map.flyTo(a);
    else map.easeTo?.(a);
  }
}

function detectWebGLSupport(): boolean {
  if (typeof document === "undefined" || (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)))
    return false;
  try {
    const c = document.createElement("canvas");
    return Boolean(c.getContext("webgl2") ?? c.getContext("webgl"));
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
    "projection",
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
  private pCam: CameraState | null = null;
  private scCtrl: { setUnit?: (u: string) => void } | null = null;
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
  private proj: "mercator" | "globe" | null = null;

  constructor() {
    super("map");
  }

  get projection(): "mercator" | "globe" {
    return (this.proj ?? this.ga("projection") ?? "mercator").trim().toLowerCase() === "globe" ? "globe" : "mercator";
  }

  set projection(mode: "mercator" | "globe") {
    this.setProjection(mode);
  }

  setProjection(mode: "mercator" | "globe"): void {
    const next: "mercator" | "globe" = mode === "globe" ? "globe" : "mercator";
    const changed = this.ga("projection") !== next;
    this.proj = next;
    if (changed) this.setAttribute("projection", next);
    if (!changed || !this.isConnected) this.apProj();
  }

  private apProj(): void {
    try {
      this.ml?.setProjection?.({ type: this.projection });
    } catch {}
  }

  private finDraw(): void {
    this.dCl = true;
    this.ncU = Date.now() + 280;
    this.cDraw();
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
    if (this.followsSlice("visualization") && this.canPublish("visualization") && this.cx) {
      this.lVz = null;
      this.cx.setVisualization(preset, this.ao);
    } else this.lVz = preset;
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
      if (newValue) this.cx?.setBasemap(newValue, this.ao);
      this.syncTheme();
    } else if (name === "projection") {
      this.proj = newValue?.trim().toLowerCase() === "globe" ? "globe" : "mercator";
      this.apProj();
    } else if (name === "scale-unit") {
      this.scCtrl?.setUnit?.(this.scUnit());
    } else if (/^(?:preset|field|normalize-by|breaks|palette|classification|unit|color-field)$/.test(name)) {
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
    if (cf && cx) cx.setColorField(cf, this.ao);
    const bm = a("basemap");
    if (bm && cx && this.canPublish("basemap") && cx.getSnapshot().basemap === "daylight") cx.setBasemap(bm, this.ao);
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
    this.scCtrl = null;
    this.pCam = null;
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

  private noCk(): boolean {
    return (this.dTl !== "off" && !this.dCl) || Date.now() < this.ncU;
  }

  private scUnit(): "metric" | "imperial" | "nautical" {
    const u = this.ga("scale-unit")?.trim().toLowerCase();
    return u === "metric" || u === "nautical" ? u : "imperial";
  }

  private clearExtCam(keepPending = false): void {
    this.extCam = false;
    if (!keepPending) this.pCam = null;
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
      else cx.setVisualization(preset, this.ao);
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
    if (!this.offF && this.ml.setStyle) {
      if (this.followsSlice("camera")) {
        const curCam = this.pCam ?? (this.extCam || snapshot.camera?.seq !== this.lCs ? snapshot.camera : null);
        if (curCam) {
          this.pCam = curCam;
          this.lCs = -1;
        }
      }
      this.ready = false;
      this.rst();
      this.ml.setStyle(resolveBasemapStyleSpec(bm));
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
    if (this.ml && !this.ready) {
      this.pCam = cam;
      return;
    }
    if (this.ml && this.ready) {
      const instant = forceInstant || cam.duration === 0 || prefersReducedMotion();
      this.lCs = cam.seq;
      this.clearExtCam(true);
      this.pCam = instant ? null : cam;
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
            if (this.ready) this.pCam = null;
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
      this.ao,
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
    const slotted = [...this.children];
    this.innerHTML = "";
    const mk = (cls: string, p: HTMLElement, h = false) => {
      const el = document.createElement("div");
      el.className = cls;
      if (h) el.hidden = true;
      p.appendChild(el);
      return el;
    };
    const sh = mk("honua-map-shell", this);
    this.cv = mk("honua-map-canvas", sh);
    this.swEl = mk("honua-map-swipe-overlay", sh, true);
    const slots: Record<string, HTMLDivElement> = {};
    for (const pos of ["top-left", "top-right", "bottom-left", "bottom-right"])
      slots[pos] = mk(`honua-map-overlay honua-map-overlay-${pos}`, sh);
    let hasBs = false;
    for (const ch of slotted) {
      if (ch.tagName.toLowerCase() === "honua-basemap-switcher") hasBs = true;
      const req = (ch.getAttribute("slot") ?? ch.getAttribute("position") ?? "top-left").trim().toLowerCase();
      (slots[req] ?? slots["top-left"]).appendChild(ch);
    }
    const bs = this.ga("basemap-switcher");
    if (this.hasAttribute("basemap-switcher") && bs !== "false" && bs !== "0" && !hasBs) {
      const sw = document.createElement("honua-basemap-switcher");
      if (bs && bs !== "true") sw.setAttribute("presets", bs);
      slots["top-left"].appendChild(sw);
    }
    this.dwEl = mk("honua-draw-bar", slots["top-left"], true);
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
    hud.addEventListener("click", (ev) => {
      const a = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>("button[data-map-action]")?.dataset
        .mapAction;
      if (a === "zoom-in") this.zBy(1);
      else if (a === "zoom-out") this.zBy(-1);
      else if (a === "fit") this.fitD();
    });
    this.sh = sh;
    this.ppEl = mk("honua-map-popup", sh, true);
    this.ttEl = mk("honua-map-tooltip", sh, true);
    this.stEl = mk("honua-map-status", sh);
    this.stEl.textContent = "Loading map…";
    this.dUi();
  }

  private dModes(): Array<"polygon" | "line"> {
    const r = (this.ga("draw-mode") ?? "").trim().toLowerCase();
    return !r || r === "off" || r === "false" || r === "0"
      ? []
      : r === "polygon" || r === "line"
        ? [r]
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
    if (m.geometry?.type === "Polygon" && this.canPublish("filters")) {
      this.pDw = true;
      this.cx?.setSpatialFilter("draw", m.geometry, {
        ...this.ao,
        label: `Drawn area (${m.acres >= 1 ? `${m.acres.toFixed(1)} ac` : `${m.hectares.toFixed(2)} ha`})`,
      });
    } else if (this.pDw) {
      this.pDw = false;
      this.cx?.setSpatialFilter("draw", null, this.ao);
    }
    const fresh = this.cx?.getSnapshot() ?? this.ls;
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
            ? n
              ? `${n} pt${n > 1 ? "s" : ""}`
              : `Click to draw ${this.dTl}`
            : "";
    const btn = (tool: "polygon" | "line", lbl: string) =>
      modes.includes(tool)
        ? btnHtml(this.dTl === tool ? "honua-btn-primary" : "", `data-draw-tool="${tool}"`, lbl)
        : "";
    this.dwEl.innerHTML = `<div class="honua-draw-btns">${btn("polygon", "Area")}${btn("line", "Measure")}${n > 0 && !this.dCl ? btnHtml("", "data-draw-finish", "Done") : ""}${n > 0 || this.dTl !== "off" ? btnHtml("honua-btn-ghost", "data-draw-clear", "Clear") : ""}</div>${readout ? `<span class="honua-draw-readout" data-draw-readout>${escapeHtml(readout)}</span>` : ""}`;
    this.on<HTMLButtonElement>("[data-draw-tool]", (b) => {
      const next = b.dataset.drawTool as "polygon" | "line";
      this.dTl = this.dTl === next && !this.dCl ? "off" : next;
      this.dPt = [];
      this.dCl = false;
      this.cDraw();
    });
    this.on("[data-draw-finish]", () => this.finDraw());
    this.on("[data-draw-clear]", () => this.clearDraw());
  }

  private sDraw(): void {
    const map = this.ml;
    if (!map || !this.ready) return;
    const id = "honua-draw-src";
    const features: Feature[] = [];
    const g = this.dGeom() ?? (this.dPt.length >= 2 ? { type: "LineString", coordinates: [...this.dPt] } : null);
    if (g) features.push({ type: "Feature", geometry: g, properties: {} });
    for (const pt of this.dPt)
      features.push({ type: "Feature", geometry: { type: "Point", coordinates: pt }, properties: {} });
    const fc: FeatureCollection = { type: "FeatureCollection", features };
    if (map.getSource?.(id)) {
      map.getSource?.(id)?.setData?.(fc);
      return;
    }
    if (!features.length) return;
    map.addSource?.(id, { type: "geojson", data: fc });
    const layers: [string, string, unknown, Record<string, unknown>][] = [
      ["fill", "fill", POLY_FILTER, { "fill-color": "#0b6e8c", "fill-opacity": 0.2 }],
      ["line", "line", LINE_FILTER, { "line-color": "#0b6e8c", "line-width": 2.4, "line-dasharray": [4, 2] }],
      [
        "pts",
        "circle",
        PT_FILTER,
        { "circle-radius": 4.5, "circle-color": "#fff", "circle-stroke-color": "#0b6e8c", "circle-stroke-width": 2 },
      ],
    ];
    for (const [sfx, type, filter, paint] of layers)
      map.addLayer?.({ id: `${id}-${sfx}`, type, source: id, filter, paint });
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
    if (reg) return hydrateSourceInput(ctx, reg, sourceName, this.ga("color-field") ?? undefined);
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
      const numA = (k: string) => this.gn(k) ?? undefined;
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
        canvasContextAttributes: { preserveDrawingBuffer: true },
      });
      this.ml = map;
      try {
        const mc = map as HonuaMapLike & { addControl?: (ctrl: unknown, pos?: string) => void };
        if (mc.addControl) {
          if (maplibre.ScaleControl) {
            this.scCtrl = new maplibre.ScaleControl({ maxWidth: 110, unit: this.scUnit() });
            mc.addControl(this.scCtrl, "bottom-right");
          }
          if (maplibre.AttributionControl)
            mc.addControl(new maplibre.AttributionControl({ compact: true }), "bottom-right");
        }
      } catch {}
      const onStyle = () => this.onStyle();
      const clrIfUser = () => {
        if (this.extCam && !this.startExtCam) this.clearExtCam();
      };
      const evs: [string, (ev?: any) => void][] = [
        ["style.load", onStyle],
        ["load", () => !this.ready && onStyle()],
        ["dragstart", clrIfUser],
        ["wheel", clrIfUser],
        ["move", () => this.isConnected && this.ready && this.pubCam()],
        [
          "moveend",
          () => {
            if (!this.isConnected || !this.ready || this.startExtCam) return;
            const w = this.extCam;
            if (w) this.clearExtCam();
            this.sExt();
            if (!w) this.pubCam();
            if (this.ls?.swipe?.active) this.syncL(this.ls);
          },
        ],
        ["resize", () => this.isConnected && this.ready && this.sExt()],
        [
          "click",
          (ev: any) => {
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
          },
        ],
        [
          "dblclick",
          (ev: any) => {
            if (this.dTl !== "off" && !this.dCl && this.dPt.length >= 2) {
              ev?.preventDefault?.();
              this.finDraw();
            }
          },
        ],
        [
          "error",
          () => {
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
          },
        ],
      ];
      for (const [e, fn] of evs) map.on?.(e, fn);
    } catch {
      this.toSvg();
    }
  }

  private onStyle(): void {
    if (!this.isConnected || this.svgMode) return;
    this.ready = true;
    this.rst();
    this.apProj();
    const snap = this.ls ?? this.cx?.getSnapshot();
    if (!snap) return;
    if (this.bmK(snap) !== this.lBm) {
      this.pBm(snap);
      return;
    }
    this.syncL(snap);
    const pending = this.pCam;
    this.pCam = null;
    const fCam = this.followsSlice("camera");
    const target = fCam ? (pending ?? (snap.camera && snap.camera.seq !== this.lCs ? snap.camera : null)) : null;
    if (target) {
      this.lCs = -1;
      this.apCam({ ...snap, camera: { ...target, seq: target.seq ?? snap.camera?.seq ?? 0 } }, true);
    } else if (!this.iLd && !this.ga("center") && !(fCam && snap.camera)) {
      this.fitD(true);
    }
    if (!this.iLd) {
      this.iLd = true;
      this.pExt();
    }
    this.ls = this.cx?.getSnapshot() ?? snap;
    this.uStat(this.ls);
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
    const gs = (id: string) => map.getSource?.(id);
    const gl = (id: string) => map.getLayer?.(id);
    const setVis = (ids: readonly string[], v: string) =>
      ids.forEach((id) => gl(id) && map.setLayoutProperty?.(id, "visibility", v));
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
      if (!gs(srcId)) {
        const before = findFirstLabelLayerId(map);
        map.addSource?.(srcId, { type: "geojson", data: fc });
        const [isZ, isO] = [layer.kind === "zone", layer.kind === "overlay"];
        const specs: [string, string, unknown, Record<string, unknown>, string | undefined][] = [
          [
            "fill",
            "fill",
            POLY_FILTER,
            {
              "fill-color": layer.color ?? (isZ ? "#f2555a" : pal.land),
              "fill-opacity": isZ ? (pal.dark ? 0.24 : 0.18) : isO ? 0.3 : 0.14,
            },
            before,
          ],
          [
            "line",
            "line",
            LINE_FILTER,
            {
              "line-color": isZ ? (layer.color ?? "#f2555a") : isO ? (layer.color ?? pal.stroke) : pal.stroke,
              "line-width": isZ ? 2 : isO ? 2.2 : 1.3,
              ...(isZ ? { "line-dasharray": [3, 2] } : isO ? { "line-dasharray": [4, 3] } : {}),
            },
            before,
          ],
        ];
        if (isZ || isO)
          specs.push([
            "point",
            "circle",
            PT_FILTER,
            {
              "circle-radius": isZ ? 7 : 7.5,
              "circle-color": layer.color ?? (isZ ? "#f2555a" : "#f59e0b"),
              "circle-stroke-color": "#fff",
              "circle-stroke-width": 2,
            },
            undefined,
          ]);
        for (const [sfx, type, filter, paint, bf] of specs)
          map.addLayer?.({ id: `${srcId}-${sfx}`, type, source: srcId, filter, paint }, bf);
      } else {
        gs(srcId)?.setData?.(fc);
      }
      const lids = [`${srcId}-point`, `${srcId}-fill`, `${srcId}-line`];
      if (layer.interactive && !this.bLy.has(layer.id)) {
        this.bLy.add(layer.id);
        const layerId = layer.id;
        for (const lid of lids) {
          if (!gl(lid)) continue;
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
      setVis(
        lids,
        layer.visible || (swipe && (layer.id === swipe.beforeLayerId || layer.id === swipe.afterLayerId))
          ? "visible"
          : "none",
      );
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
    if (!gs(pSrc) || this.cl !== wantCl || this.lVk !== vizKey) {
      for (const lid of this.pIds) if (gl(lid)) map.removeLayer?.(lid);
      this.pIds = [];
      if (!gs(pSrc) || this.cl !== wantCl) {
        if (gs(pSrc)) map.removeSource?.(pSrc);
        map.addSource?.(pSrc, {
          type: "geojson",
          data: pFc,
          ...(wantCl && viz?.kind === "cluster"
            ? { cluster: true, clusterRadius: viz.radius ?? 48, clusterMaxZoom: viz.maxZoom ?? 14 }
            : {}),
        });
        this.cl = wantCl;
      } else {
        gs(pSrc)?.setData?.(pFc);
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
      gs(pSrc)?.setData?.(pFc);
    }
    setVis(this.pIds, !pLayer || pLayer.visible ? "visible" : "none");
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
      sfx: string,
      type: string,
      filter: unknown,
      paint: Record<string, unknown>,
      layout?: Record<string, unknown>,
    ) => ({
      id: `${sourceId}-${sfx}`,
      type,
      source: sourceId,
      ...(filter ? { filter } : {}),
      paint,
      ...(layout ? { layout } : {}),
    });
    const cG = (a: unknown, b: unknown) => ["case", IS_GHOST, a, b];
    const cS = (a: unknown, b: unknown) => ["case", IS_SEL, a, b];
    const cGS = (g: unknown, s: unknown, n: unknown) => ["case", IS_GHOST, g, IS_SEL, s, n];

    if (viz?.kind === "cluster") {
      const [c0, c1, c2] = resolveThreeStops(viz.palette, [viz.color ?? "#0072b2", "#125c96", "#083661"]);
      const hasCount = ["has", "point_count"];
      return [
        L("clusters", "circle", hasCount, {
          "circle-color": ["step", ["get", "point_count"], c0, 15, c1, 50, c2],
          "circle-radius": ["step", ["get", "point_count"], 16, 15, 22, 50, 28],
          "circle-stroke-color": "#fff",
          "circle-stroke-width": 2,
        }),
        L(
          "cluster-count",
          "symbol",
          hasCount,
          { "text-color": "#fff" },
          {
            "text-field": ["get", "point_count_abbreviated"],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-size": 12,
          },
        ),
        L("point", "circle", ["!", hasCount], {
          "circle-radius": cS(9, 6.5),
          "circle-color": GET_COL,
          "circle-stroke-color": "#fff",
          "circle-stroke-width": 2,
        }),
      ];
    }

    if (viz?.kind === "heatmap") {
      const wf = viz.weightField ?? viz.field;
      const [h0, h1, h2] = resolveThreeStops(viz.palette, DEFAULT_HEATMAP_PALETTE, "viridis");
      return [
        L("heatmap", "heatmap", null, {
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
        L("point", "circle", PT_FILTER, {
          "circle-radius": cS(8, 4),
          "circle-color": GET_COL,
          "circle-opacity": cS(0.95, 0.35),
          "circle-stroke-color": "#fff",
          "circle-stroke-width": cS(2, 0.5),
        }),
      ];
    }

    if (viz?.kind === "extrusion") {
      return [
        L("extrusion", "fill-extrusion", POLY_FILTER, {
          "fill-extrusion-color": GET_COL,
          "fill-extrusion-height": cG(0, [
            "*",
            ["coalesce", ["to-number", ["get", viz.heightField]], 0],
            viz.heightScale ?? 1,
          ]),
          "fill-extrusion-base": viz.baseField ? ["coalesce", ["to-number", ["get", viz.baseField]], 0] : 0,
          "fill-extrusion-opacity": viz.opacity ?? 0.86,
        }),
        L("selected-halo", "line", ["all", POLY_FILTER, IS_SEL], {
          "line-color": isDark ? "#fff" : "#0b1117",
          "line-width": 3,
        }),
      ];
    }

    const isProp = viz?.kind === "proportional-symbol";
    const ghostCol = isDark ? "#475569" : "#94a3b8";
    const zL = (a: unknown, b: unknown, c: unknown) => ["interpolate", ["linear"], ["zoom"], 3, a, 10, b, 16, c];
    const baseOp = viz && "opacity" in viz && viz.opacity !== undefined ? viz.opacity : isProp ? 0.36 : 0.76;
    return [
      L("fill", "fill", POLY_FILTER, {
        "fill-color": GET_COL,
        "fill-opacity": cGS(0.16, 0.92, baseOp),
      }),
      L("selected-halo", "line", ["all", LINE_FILTER, IS_SEL], {
        "line-color": isDark ? "rgba(255,255,255,0.45)" : "rgba(15,27,38,0.28)",
        "line-width": 6,
        "line-blur": 1.5,
      }),
      L("outline", "line", LINE_FILTER, {
        "line-color": cGS(ghostCol, isDark ? "#fff" : "#0b1117", isDark ? "#1e293b" : "#fff"),
        "line-opacity": cG(0.32, 0.92),
        "line-width": zL(cGS(0.4, 2.0, 0.55), cGS(0.8, 3.2, 1.2), cGS(1.2, 4.2, 2.2)),
      }),
      L("point-halo", "circle", ["all", PT_FILTER, ["!=", ["get", "__honuaGhost"], 1]], {
        "circle-radius": isProp
          ? zL(
              ["+", ["*", GET_RAD, 0.65], cS(4, 2.5)],
              ["+", GET_RAD, cS(5.5, 3.5)],
              ["+", ["*", GET_RAD, 1.25], cS(7, 4.5)],
            )
          : zL(
              ["case", IS_ALERT, 10, IS_SEL, 9.5, 6.5],
              ["case", IS_ALERT, 16, IS_SEL, 15, 10.5],
              ["case", IS_ALERT, 22, IS_SEL, 20, 14.5],
            ),
        "circle-color": ["case", IS_ALERT, "#f2555a", GET_COL],
        "circle-opacity": ["case", IS_ALERT, 0.34, IS_SEL, 0.34, 0.2],
      }),
      L("point", "circle", PT_FILTER, {
        "circle-radius": isProp
          ? zL(["*", cGS(3.5, ["+", GET_RAD, 2], GET_RAD), 0.65], cGS(4.5, ["+", GET_RAD, 2.5], GET_RAD), [
              "*",
              cGS(5.5, ["+", GET_RAD, 3], GET_RAD),
              1.25,
            ])
          : zL(cGS(2.8, 6, 3.8), cGS(4.5, 8.5, 6.5), cGS(6, 12, 9.5)),
        "circle-color": ["case", IS_ALERT, "#f2555a", GET_COL],
        "circle-opacity": cG(0.16, 0.94),
        "circle-stroke-color": cG(ghostCol, isDark ? "#0f172a" : "#fff"),
        "circle-stroke-opacity": cG(0.28, 1),
        "circle-stroke-width": zL(cGS(0.6, 1.6, 1.0), cGS(1, 2.5, 1.8), cGS(1.4, 3.2, 2.4)),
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
      const pick = (ev: any) => {
        const hit = ev?.features?.find((f: any) => f?.properties?.__honuaGhost !== 1);
        return hit ? this.byId(String(hit.properties?.__honuaId ?? "")) : undefined;
      };
      map.on?.("click", lid, (ev: any) => {
        if (this.noCk()) return;
        const orig = pick(ev);
        if (orig && this.cx && this.canPublish("selection")) {
          this.cx.selectFeature(orig, { ...this.ao, openDrawer: true });
          this.render(this.cx.getSnapshot());
        }
      });
      map.on?.("mousemove", lid, (ev: any) => {
        if (this.dTl !== "off" && !this.dCl) return this.sCur("crosshair");
        const orig = pick(ev);
        if (!orig) return this.sCur("");
        this.sCur("pointer");
        if (this.cx) {
          this.cx.hoverFeature(orig, this.ao);
          this.sTip(orig, ev.point?.x ?? 20, ev.point?.y ?? 20);
        }
      });
      map.on?.("mouseleave", lid, () => {
        this.sCur("");
        this.hTip();
        this.cx?.hoverFeature(null, this.ao);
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
    const fx = (n: number) => n.toFixed(1);
    const ring = (r: readonly number[][], close = true) =>
      `${r
        .map(([x, y], i) => {
          const [px, py] = proj(x, y);
          return `${i ? "L" : "M"}${fx(px)},${fx(py)}`;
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
    const parts = [`<rect width="${w}" height="${h}" fill="${escapeHtml(pal.bg)}"/>`];
    const draw = (g: Geometry | null | undefined, r: number, a: string, pA?: string) => {
      if (!g) return;
      if (g.type === "Point") {
        const [cx, cy] = proj(g.coordinates[0], g.coordinates[1]);
        parts.push(`<circle cx="${fx(cx)}" cy="${fx(cy)}" r="${fx(r)}" ${a}/>`);
      } else {
        const d = gPath(g);
        if (d) parts.push(`<path d="${d}" ${pA ?? a}/>`);
      }
    };

    const sw = snapshot.swipe?.active ? snapshot.swipe : null;
    if (sw) {
      const sx = (w * sw.position) / 100;
      parts.push(
        `<defs><clipPath id="honua-clip-before"><rect width="${fx(sx)}" height="${h}"/></clipPath><clipPath id="honua-clip-after"><rect x="${fx(sx)}" width="${fx(w - sx)}" height="${h}"/></clipPath></defs>`,
      );
    }

    for (const l of snapshot.layers) {
      const isSw = sw && (l.id === sw.beforeLayerId || l.id === sw.afterLayerId);
      if (l.kind === "primary" || (!l.visible && !isSw) || !l.features) continue;
      const clip = isSw ? ` clip-path="url(#honua-clip-${l.id === sw.beforeLayerId ? "before" : "after"})"` : "";
      const isZ = l.kind === "zone";
      const isO = l.kind === "overlay";
      parts.push(`<g data-honua-layer="${escapeHtml(l.id)}"${clip}>`);
      l.features.forEach((f, fi) => {
        const ia = l.interactive
          ? ` data-layer-id="${escapeHtml(l.id)}" data-layer-index="${fi}" style="cursor:pointer"`
          : "";
        const col = escapeHtml(l.color ?? (isZ ? "#f2555a" : isO ? "#0ea5e9" : pal.land));
        draw(
          f.geometry,
          7,
          `fill="${escapeHtml(l.color ?? (isZ ? "#f2555a" : "#f59e0b"))}" stroke="#fff" stroke-width="2"${ia}`,
          `fill="${isO && f.geometry?.type.includes("Line") ? "none" : col}" fill-opacity="${isZ ? ".18" : isO ? ".28" : "1"}" stroke="${l.kind === "context" ? escapeHtml(pal.stroke) : col}" stroke-width="${l.kind === "context" ? "1.2" : "2"}"${ia}`,
        );
      });
      parts.push("</g>");
    }

    const pLayer = snapshot.layers.find((l) => l.kind === "primary");
    const viz = this.gViz(snapshot);
    const fFlt = this.followsSlice("filters");
    const catMap = this.cMap(snapshot);
    if (!pLayer || pLayer.visible) {
      if (this.isDim(snapshot, viz, fFlt)) {
        const gs = pal.dark ? "#475569" : "#94a3b8";
        getGhostFeatures(snapshot).forEach((f, i) =>
          draw(
            f.geometry,
            4.5,
            `data-ghost="true" data-ghost-id="${escapeHtml(getFeatureId(f, i))}" fill="${gs}" fill-opacity="0.16" stroke="${gs}" stroke-opacity="0.32"`,
          ),
        );
      }
      (fFlt ? snapshot.features : snapshot.allFeatures).forEach((f, i) => {
        const fid = getFeatureId(f, i);
        const col = escapeHtml(this.fCol(f, snapshot, pal.dark, catMap));
        const sel = snapshot.selectedFeatureId === fid;
        const alert = Boolean((f.properties as Record<string, unknown> | null)?.inRestrictedZone);
        const isH = viz?.kind === "heatmap";
        const r = isH ? 22 : viz?.kind === "proportional-symbol" ? this.fRad(f, snapshot) : sel ? 8 : 6;
        const idA = `data-feature-id="${escapeHtml(fid)}" style="cursor:pointer"`;
        draw(
          f.geometry,
          r,
          `${idA} fill="${isH ? "#e69f00" : alert ? "#f2555a" : col}" fill-opacity="${isH ? ".28" : ".94"}" stroke="#fff" stroke-width="${sel ? "2.4" : "1.6"}"`,
          `${idA} fill="${col}" fill-opacity="${sel ? ".92" : ".78"}" stroke="${sel ? "var(--honua-ink)" : "#fff"}" stroke-width="${sel ? "2.5" : "1.1"}"`,
        );
      });
    }

    const dg = this.dGeom();
    if (dg)
      draw(
        dg,
        0,
        `data-draw-geom="true" fill="${dg.type === "Polygon" ? "#0b6e8c" : "none"}" fill-opacity=".2" stroke="#0b6e8c" stroke-width="2.4" stroke-dasharray="5 3"`,
      );

    this.cv.innerHTML = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Interactive map">${parts.join("")}</svg>`;
    const svg = this.cv.querySelector("svg");
    if (!svg) return;
    svg.ondblclick = (ev) => {
      if (this.dTl !== "off" && !this.dCl && this.dPt.length >= 2) {
        ev.preventDefault();
        this.finDraw();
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
      const t = ev.target as Element | null;
      const lt = t?.closest<SVGElement>("[data-layer-id]");
      if (lt) {
        const lid = lt.getAttribute("data-layer-id");
        const feat = snapshot.layers.find((l) => l.id === lid)?.features?.[Number(lt.getAttribute("data-layer-index"))];
        if (lid && feat) {
          this.emit("honua:layer-click", { layerId: lid, feature: feat });
          return;
        }
      }
      const fid = t?.closest<SVGElement>("[data-feature-id]")?.getAttribute("data-feature-id");
      const feat = fid ? this.byId(fid) : undefined;
      if (feat && this.cx && this.canPublish("selection")) {
        this.cx.selectFeature(feat, { ...this.ao, openDrawer: true });
        this.render(this.cx.getSnapshot());
      }
    };
  }

  private cMap(snapshot: ExplorationSnapshot): Readonly<Record<string, string>> | null {
    const viz = this.gViz(snapshot);
    const ec = isExtrusionCategorical(viz, snapshot.allFeatures);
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
    const ec = isExtrusionCategorical(viz, snapshot.allFeatures);
    const cmVal = (k: string) => (catMap && Object.hasOwn(catMap, k) ? catMap[k] : undefined);
    if (viz?.kind === "categorical" || (ec && viz?.kind === "extrusion")) {
      const raw = props[viz.kind === "categorical" ? viz.field : (viz.colorField ?? viz.heightField)];
      if (raw == null || raw === "") return resolveNullColor(viz.nullColor, isDark);
      const k = String(raw);
      return (
        cmVal(k) ??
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
      return resolveChoroplethColor(
        extractNumericValue(feature, f, norm),
        resolveChoroplethBreaks(viz, snapshot.allFeatures, pal.length),
        pal,
        resolveNullColor(viz.nullColor, isDark),
      );
    }
    if (viz?.kind === "extrusion") return viz.color ?? "#3587be";
    if (viz?.kind === "proportional-symbol") {
      const val = extractNumericValue(feature, viz.field, viz.normalizeBy);
      if (val === null) return resolveNullColor(viz.nullColor, isDark);
      if (viz.palette) {
        const pal = resolveUiPalette(viz.palette, "blues");
        const [aMin, aMax] = computeNumericMinMax(snapshot.allFeatures, viz.field, viz.normalizeBy);
        const [minV, maxV] = [viz.minValue ?? aMin, viz.maxValue ?? aMax];
        const t = maxV > minV ? Math.max(0, Math.min(1, (val - minV) / (maxV - minV))) : 0.5;
        return pal[Math.min(pal.length - 1, Math.round(t * (pal.length - 1)))] ?? viz.color ?? "#0072b2";
      }
      return viz.color ?? "#0072b2";
    }
    if (viz?.kind === "cluster") return viz.color ?? "#0072b2";
    const cf = this.ga("color-field") ?? snapshot.colorField;
    if (cf) {
      const v = props[cf];
      return v == null || v === ""
        ? resolveNullColor(undefined, isDark)
        : (cmVal(String(v)) ?? this.cx?.getCategoryColor(String(v)) ?? "#0072b2");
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
    const viz = this.gViz(snapshot);
    const items = [
      `${shown} / ${snapshot.allFeatures.length} features`,
      ...(snapshot.extent && inView !== shown ? [`${inView} in view`] : []),
      ...(af ? [`${af} active filter${af > 1 ? "s" : ""}`] : []),
      ...(viz ? [viz.kind] : []),
      this.svgMode ? "Vector" : "MapLibre GL",
    ];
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
    this.ppEl.innerHTML = `<div class="honua-map-popup-head"><span>${titleHtml}</span>${btnHtml("honua-btn-ghost", 'data-popup-close aria-label="Close popup" style="height:22px;width:22px;padding:0"', ICONS.close)}</div><dl class="honua-map-popup-body">${rows}</dl>`;
    this.on("[data-popup-close]", () => {
      if (!this.cx) return;
      this.cx.selectFeature(null, { ...this.ao, openDrawer: false });
      this.render(this.cx.getSnapshot());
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
          zoom: (this.gn("zoom") ?? 10) + Math.log2(this.svgZ),
          duration: 0,
        },
        this.ao,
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
      this.svgX = this.svgY = 0;
      this.rSvg(snap);
      if (this.canPublish("extent")) this.cx?.setExtent(this.sBox(snap), this.actorId);
    }
  }
}

export type { LayerEntry };
