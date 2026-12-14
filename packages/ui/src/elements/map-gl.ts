import type { MountedMap, VisualizationPreset } from "@honua/sdk";
import {
  DEFAULT_TERRAIN_DEM_URL,
  applyMapCameraState,
  applyPrimaryLayerOpacity,
  buildBlankBasemapStyle,
  buildOverlayLayerSpecs,
  buildPrimaryLayerSpecs,
  buildSkySpec,
  buildTerrainDemSource,
  buildTerrainHillshadeLayer,
  findFirstLabelLayerId,
  geometryForPreset,
  interpolateFeatureTemplate,
  resolveBasemapStyleSpec,
  resolveFeatureCategoryMap,
  resolveFeatureFillColor,
  resolveFeatureSymbolRadius,
  resolveMutedBasemapPalette,
  resolveOverlayPaintOpacity,
  syncOverlayAndPrimaryOrder,
} from "@honua/sdk/cartography";
import { clipFeaturesByLng, computeFeaturesBBox } from "@honua/sdk/geometry";
import type { BBox, Feature, FeatureCollection, LineString, Polygon } from "geojson";
import type { ExplorationContext } from "../context.js";
import type { CameraState, ExplorationSnapshot } from "../types.js";

export type MapLibreLike = MountedMap["map"] & {
  project?(lngLat: [number, number]): { x: number; y: number };
  moveLayer?(id: string, beforeId?: string): void;
  setTerrain?(terrain: { readonly source: string; readonly exaggeration?: number } | null): unknown;
  setSky?(sky: Record<string, unknown> | undefined): unknown;
  getContainer?(): HTMLElement;
  getCanvasContainer?(): HTMLElement;
};

export type CustomLayerFn = (map: MapLibreLike) => void | (() => void);

type MapEventPayload = {
  readonly lngLat?: { readonly lng: number; readonly lat: number };
  readonly point?: { readonly x: number; readonly y: number };
  readonly features?: readonly Feature[];
  preventDefault?(): void;
};

interface MapLibreModule {
  Map?: new (opts: Record<string, unknown>) => MapLibreLike;
  ScaleControl?: new (opts: Record<string, unknown>) => { setUnit?: (u: string) => void };
  AttributionControl?: new (opts: Record<string, unknown>) => unknown;
  getWorkerUrl?: () => string;
  setWorkerUrl?: (url: string) => void;
}

interface GlState {
  pIds: string[];
  bLy: Set<string>;
  lVk: string;
  lOrd: string;
  cl: boolean;
  t: boolean;
  s: boolean;
  u: string;
  ap: boolean;
  ep: boolean;
  offF: boolean;
  ecT: ReturnType<typeof setTimeout> | null;
  eT: ReturnType<typeof setTimeout> | null;
}

const states = new WeakMap<MapGlHost, GlState>();
const getSt = (h: MapGlHost): GlState => {
  let s = states.get(h);
  if (!s) {
    s = {
      pIds: [],
      bLy: new Set(),
      lVk: "",
      lOrd: "",
      cl: false,
      t: false,
      s: false,
      u: "",
      ap: false,
      ep: false,
      offF: false,
      ecT: null,
      eT: null,
    };
    states.set(h, s);
  }
  return s;
};

const DEM_SRC = "honua-terrain-dem";
const HS_LYR = "honua-terrain-hillshade";
const POLY_FILTER = ["==", ["geometry-type"], "Polygon"];
const LINE_FILTER = ["in", ["geometry-type"], ["literal", ["Polygon", "LineString", "MultiLineString"]]];
const PT_FILTER = ["==", ["geometry-type"], "Point"];

const safe = (fn?: () => void): void => {
  try {
    fn?.();
  } catch {}
};

const isTruthy = (el: HTMLElement, name: string): boolean => {
  if (!el.hasAttribute(name)) return false;
  const v = el.getAttribute(name);
  return v !== "false" && v !== "0";
};

const reducedMotion = (): boolean =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function ensureWorkerUrl(ml: MapLibreModule): void {
  if (typeof ml.setWorkerUrl !== "function" || ml.getWorkerUrl?.()) return;
  try {
    const u = new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href;
    if (/^(?:https?:|blob:|data:|\/)/.test(u)) ml.setWorkerUrl(u);
  } catch {}
}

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
  readonly glDom: {
    cv: HTMLDivElement | null;
    tt: HTMLDivElement | null;
    pp: HTMLDivElement | null;
  };
  ga(name: string): string | null;
  gn(name: string): number | null;
  followsSlice(slice: "camera" | "filters" | "visualization" | "selection" | "extent" | "basemap" | "swipe"): boolean;
  canPublish(slice: "camera" | "filters" | "visualization" | "selection" | "extent" | "basemap" | "swipe"): boolean;
  hasExplicitPublish(slice: "camera"): boolean;
  emit(name: string, detail: unknown): void;
  apProj(): void;
  clearExtCam(keepPending?: boolean): void;
  pubCam(): void;
  onStyle(): void;
  glBridge: {
    sn: () => ExplorationSnapshot | null;
    bmK: (s?: ExplorationSnapshot | null) => string;
    gViz: (s: ExplorationSnapshot) => VisualizationPreset | null;
    ghosts: (s: ExplorationSnapshot, v: VisualizationPreset | null, f: boolean) => Feature[];
    fid: (f: Feature, i?: number) => string;
    safePad: (base?: number) => number | { top: number; right: number; bottom: number; left: number };
    noCk: () => boolean;
    isDrw: () => boolean;
    dGeom: () => Polygon | LineString | null;
    dPt: () => readonly [number, number][];
    uStat: (s: ExplorationSnapshot) => void;
    posPop: (f: Feature) => void;
    toSvg: (failed?: MapLibreLike | null) => void;
    onPt: (lngLat: [number, number], pt?: [number, number]) => void;
    onDbl: (ev?: { preventDefault?(): void }) => void;
    onSel: (f: Feature) => void;
  };
}

function resetGlState(h: MapGlHost): void {
  const st = getSt(h);
  st.pIds = [];
  st.bLy.clear();
  st.lVk = st.lOrd = st.u = "";
  st.cl = false;
}

export function invokeCustomLayer(
  fns: Map<CustomLayerFn, (() => void) | undefined>,
  fn: CustomLayerFn,
  map: MapLibreLike,
): void {
  const prev = fns.get(fn);
  if (prev) {
    fns.set(fn, undefined);
    safe(prev);
  }
  safe(() => {
    const next = fn(map);
    if (typeof next === "function") fns.set(fn, next);
  });
}

export function clearCustomLayers(fns: Map<CustomLayerFn, (() => void) | undefined>): void {
  for (const [fn, cl] of fns) {
    if (!cl) continue;
    fns.set(fn, undefined);
    safe(cl);
  }
}

export function glClearExtTimer(h: MapGlHost): void {
  const st = getSt(h);
  if (st.ecT) {
    clearTimeout(st.ecT);
    st.ecT = null;
  }
}

export function glDispose(h: MapGlHost): void {
  const st = getSt(h);
  glClearExtTimer(h);
  if (st.eT) {
    clearTimeout(st.eT);
    st.eT = null;
  }
  st.ap = st.ep = false;
  clearCustomLayers(h.cf);
  if (h.ml) {
    safe(() => h.ml?.remove?.());
    h.ml = null;
  }
  resetGlState(h);
}

function runExtCam(h: MapGlHost, dur: number, fn: () => void, pendingCam: CameraState | null = null): void {
  const instant = dur === 0;
  h.clearExtCam(true);
  h.pCam = instant ? null : pendingCam;
  h.startExtCam = h.extCam = true;
  try {
    fn();
  } finally {
    h.startExtCam = false;
    if (instant) h.extCam = false;
  }
  if (!instant) {
    const st = getSt(h);
    st.ecT = setTimeout(
      () => {
        st.ecT = null;
        h.extCam = false;
        if (h.ready) h.pCam = null;
      },
      Math.max(200, dur + 250),
    );
  }
}

export function glEaseCamera(h: MapGlHost, opts: Record<string, unknown>, dur: number): void {
  const m = h.ml;
  if (!m) return;
  const d = reducedMotion() ? 0 : dur;
  runExtCam(h, d, () => {
    if (d === 0 && m.jumpTo) m.jumpTo(opts);
    else if (m.easeTo) m.easeTo({ ...opts, duration: d });
    else if (m.flyTo) m.flyTo({ ...opts, duration: d });
    else m.jumpTo?.(opts);
  });
}

export function glApplyCam(h: MapGlHost, snapshot: ExplorationSnapshot, forceInstant = false): boolean {
  const cam = snapshot.camera;
  const st = getSt(h);
  if (!cam) {
    st.ep = false;
    return true;
  }
  if (cam.seq === undefined || cam.seq === h.lCs) return true;
  if (cam.pitch !== undefined) {
    st.ep = true;
    st.ap = false;
  }
  if (h.ml && !h.ready) {
    h.pCam = cam;
    return true;
  }
  if (!h.ml || !h.ready) return false;
  const instant = forceInstant || cam.duration === 0 || reducedMotion();
  const padding = cam.bounds ? h.glBridge.safePad(48) : 48;
  h.lCs = cam.seq;
  runExtCam(
    h,
    instant ? 0 : (cam.duration ?? 550),
    () => h.ml && applyMapCameraState(h.ml, cam, { reducedMotion: instant, padding }),
    cam,
  );
  return true;
}

export function glFitData(h: MapGlHost, snapshot: ExplorationSnapshot, instant = false): boolean {
  const b = computeFeaturesBBox(snapshot.features.length > 0 ? snapshot.features : snapshot.allFeatures);
  if (!h.ml || !h.ready || !b) return false;
  h.ml.fitBounds?.(
    [
      [b[0], b[1]],
      [b[2], b[3]],
    ],
    { padding: h.glBridge.safePad(40), maxZoom: 14, duration: instant || reducedMotion() ? 0 : 220 },
  );
  return true;
}

export function glSyncBasemap(h: MapGlHost, snapshot: ExplorationSnapshot): void {
  if (!h.ready || !h.ml) return;
  const bm = h.glBridge.bmK(snapshot);
  if (h.lBm === bm) return;
  h.lBm = bm;
  const st = getSt(h);
  if (!st.offF && h.ml.setStyle) {
    if (h.followsSlice("camera")) {
      const curCam = h.pCam ?? (h.extCam || snapshot.camera?.seq !== h.lCs ? snapshot.camera : null);
      if (curCam) {
        h.pCam = curCam;
        h.lCs = -1;
      }
    }
    h.ready = false;
    clearCustomLayers(h.cf);
    resetGlState(h);
    h.ml.setStyle(resolveBasemapStyleSpec(bm));
    return;
  }
  const pal = resolveMutedBasemapPalette(bm);
  h.ml.setPaintProperty?.("honua-bg", "background-color", pal.bg);
  for (const l of snapshot.layers) {
    if (l.kind !== "context") continue;
    const s = `honua-ctx-${l.id}`;
    if (h.ml.getLayer?.(`${s}-fill`)) h.ml.setPaintProperty?.(`${s}-fill`, "fill-color", pal.land);
    if (h.ml.getLayer?.(`${s}-line`)) h.ml.setPaintProperty?.(`${s}-line`, "line-color", pal.stroke);
  }
}

function syncAutoPitch(h: MapGlHost, snapshot: ExplorationSnapshot): void {
  if (!h.ml || !h.ready || h.svgMode) return;
  const st = getSt(h);
  if (h.glBridge.gViz(snapshot)?.kind === "extrusion") {
    if (!st.ep && !st.ap && (h.ml.getPitch?.() ?? 0) < 15) {
      st.ap = true;
      glEaseCamera(h, { pitch: 50, bearing: -16 }, 600);
    }
  } else if (st.ap) {
    st.ap = false;
    glEaseCamera(h, { pitch: 0, bearing: 0 }, 500);
  }
}

function publishExtent(h: MapGlHost): void {
  if (!h.ml || !h.cx || !h.canPublish("extent")) return;
  const b = h.ml.getBounds?.();
  const [sw, ne] = [b?.getSouthWest?.(), b?.getNorthEast?.()];
  if (sw && ne) h.cx.setExtent([sw.lng, sw.lat, ne.lng, ne.lat] as BBox, h.actorId);
}

function scheduleExtent(h: MapGlHost): void {
  const st = getSt(h);
  if (st.eT) clearTimeout(st.eT);
  st.eT = setTimeout(() => {
    st.eT = null;
    publishExtent(h);
  }, 110);
}

export function glPubCam(h: MapGlHost): void {
  const m = h.ml;
  const cx = h.cx;
  if (!m || !cx || !h.hasExplicitPublish("camera") || h.extCam) return;
  const c = m.getCenter?.();
  const z = m.getZoom?.();
  if (!c || z === undefined) return;
  cx.setCamera(
    { center: [c.lng, c.lat], zoom: z, pitch: m.getPitch?.() ?? 0, bearing: m.getBearing?.() ?? 0, duration: 0 },
    h.ao,
  );
  const seq = cx.getSnapshot().camera?.seq;
  if (seq !== undefined) h.lCs = seq;
}

export function applyTerrainSky(h: MapGlHost): void {
  const map = h.ml;
  if (!map || !h.ready) return;
  const st = getSt(h);
  const bm = h.lBm ?? h.glBridge.bmK(h.ls);
  const ta = h.getAttribute("terrain");
  const hasT = isTruthy(h, "terrain");
  const isTBm = bm.toLowerCase() === "terrain";
  if (hasT || isTBm) {
    const raw = ta && ta !== "true" && ta !== "1" ? ta.trim() : "";
    const key = raw || DEFAULT_TERRAIN_DEM_URL;
    safe(() => {
      if (map.getSource?.(DEM_SRC) && st.u && st.u !== key) {
        if (map.getLayer?.(HS_LYR)) map.removeLayer?.(HS_LYR);
        map.setTerrain?.(null);
        map.removeSource?.(DEM_SRC);
      }
      if (!map.getSource?.(DEM_SRC)) {
        map.addSource?.(DEM_SRC, buildTerrainDemSource(raw || undefined));
        st.u = key;
      }
      if (isTBm && !map.getLayer?.(HS_LYR))
        map.addLayer?.(buildTerrainHillshadeLayer(DEM_SRC), findFirstLabelLayerId(map));
    });
  }
  if (typeof map.setTerrain === "function") {
    const exag = h.gn("terrain-exaggeration");
    safe(() => {
      if (hasT) map.setTerrain!({ source: DEM_SRC, exaggeration: exag !== null && exag > 0 ? exag : 1.2 });
      else if (st.t) map.setTerrain!(null);
      st.t = hasT;
    });
  }
  if (typeof map.setSky === "function") {
    const hasSky = isTruthy(h, "sky");
    safe(() => {
      if (hasSky) map.setSky!(buildSkySpec(resolveMutedBasemapPalette(bm).dark));
      else if (st.s) map.setSky!(undefined);
      st.s = hasSky;
    });
  }
}

export function syncMapGlDraw(h: MapGlHost): void {
  const map = h.ml;
  if (!map || !h.ready) return;
  const pts = h.glBridge.dPt();
  const id = "honua-draw-src";
  const g = h.glBridge.dGeom() ?? (pts.length >= 2 ? { type: "LineString" as const, coordinates: [...pts] } : null);
  const features: Feature[] = [
    ...(g ? [{ type: "Feature" as const, geometry: g, properties: {} }] : []),
    ...pts.map((pt) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: pt },
      properties: {},
    })),
  ];
  const fc: FeatureCollection = { type: "FeatureCollection", features };
  if (map.getSource?.(id)) {
    map.getSource?.(id)?.setData?.(fc);
    return;
  }
  if (!features.length) return;
  map.addSource?.(id, { type: "geojson", data: fc });
  for (const [sfx, type, filter, paint] of [
    ["fill", "fill", POLY_FILTER, { "fill-color": "#0b6e8c", "fill-opacity": 0.2 }],
    ["line", "line", LINE_FILTER, { "line-color": "#0b6e8c", "line-width": 2.4, "line-dasharray": [4, 2] }],
    [
      "pts",
      "circle",
      PT_FILTER,
      { "circle-radius": 4.5, "circle-color": "#fff", "circle-stroke-color": "#0b6e8c", "circle-stroke-width": 2 },
    ],
  ] as const) {
    map.addLayer?.({ id: `${id}-${sfx}`, type, source: id, filter, paint });
  }
}

function splitLngFor(map: MapLibreLike, cv: HTMLDivElement | null, position: number): number | null {
  if (typeof map.unproject === "function") {
    try {
      const pt = map.unproject([((cv?.clientWidth ?? 800) * position) / 100, (cv?.clientHeight ?? 520) / 2]);
      if (pt && Number.isFinite(pt.lng)) return pt.lng;
    } catch {}
  }
  const b = map.getBounds?.();
  const [sw, ne] = [b?.getSouthWest?.(), b?.getNorthEast?.()];
  return sw && ne ? sw.lng + ((ne.lng - sw.lng) * position) / 100 : null;
}

export function syncMapGlLayers(h: MapGlHost, snapshot: ExplorationSnapshot): void {
  const map = h.ml;
  if (!map || !h.ready) return;
  const st = getSt(h);
  const br = h.glBridge;
  const gs = (id: string) => map.getSource?.(id);
  const gl = (id: string) => map.getLayer?.(id);
  const setP = (id: string, prop: string, val: unknown) => gl(id) && map.setPaintProperty?.(id, prop, val);
  const setVis = (ids: readonly string[], v: string) =>
    ids.forEach((id) => gl(id) && map.setLayoutProperty?.(id, "visibility", v));
  const setCur = (v: string) => {
    const c = map.getCanvas?.();
    if (c) c.style.cursor = v;
  };
  const pal = resolveMutedBasemapPalette(br.bmK(snapshot));
  const theme = pal.dark ? "dark" : "light";
  const swipe = snapshot.swipe?.active ? snapshot.swipe : null;
  const splitLng = swipe ? splitLngFor(map, h.glDom.cv, swipe.position) : null;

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
      for (const { spec, underLabel } of buildOverlayLayerSpecs(srcId, layer, pal))
        map.addLayer?.(spec, underLabel ? before : undefined);
      st.lOrd = "";
    } else gs(srcId)?.setData?.(fc);
    const lids = [`${srcId}-point`, `${srcId}-fill`, `${srcId}-line`];
    if (layer.interactive && !st.bLy.has(layer.id)) {
      st.bLy.add(layer.id);
      const layerId = layer.id;
      for (const lid of lids) {
        if (!gl(lid)) continue;
        map.on?.("click", lid, (ev: MapEventPayload) => {
          if (br.noCk()) return;
          const hit = ev?.features?.[0];
          const idx = Number((hit?.properties as Record<string, unknown> | null)?.__honuaLayerIndex);
          const orig = Number.isInteger(idx) ? br.sn()?.layers.find((l) => l.id === layerId)?.features?.[idx] : hit;
          if (orig)
            h.emit("honua:layer-click", {
              layerId,
              feature: orig,
              lngLat: ev?.lngLat ? ([Number(ev.lngLat.lng), Number(ev.lngLat.lat)] as [number, number]) : undefined,
            });
        });
        map.on?.("mousemove", lid, () => setCur("pointer"));
        map.on?.("mouseleave", lid, () => setCur(""));
      }
    }
    setVis(
      lids,
      layer.visible || (swipe && (layer.id === swipe.beforeLayerId || layer.id === swipe.afterLayerId))
        ? "visible"
        : "none",
    );
    const op = resolveOverlayPaintOpacity(layer.kind, layer.opacity ?? 1, theme);
    setP(`${srcId}-fill`, "fill-opacity", op.fill);
    setP(`${srcId}-line`, "line-opacity", op.line);
    setP(`${srcId}-point`, "circle-opacity", op.circle);
    setP(`${srcId}-point`, "circle-stroke-opacity", op.circle);
  }

  const pLayer = snapshot.layers.find((l) => l.kind === "primary");
  const pSrc = "honua-primary";
  const viz = br.gViz(snapshot);
  const followFilters = h.followsSlice("filters");
  const colorField = h.ga("color-field") ?? snapshot.colorField;
  const tooltipTpl = h.ga("tooltip");
  const getCatColor = h.cx ? (k: string) => h.cx!.getCategoryColor(k) : undefined;
  const wantCl = viz?.kind === "cluster";
  const vizKey = `${JSON.stringify(viz ?? "default")}::${theme[0]}`;
  let activeF = followFilters ? snapshot.features : snapshot.allFeatures;
  let ghostF = br.ghosts(snapshot, viz, followFilters);
  if (swipe && splitLng !== null) {
    const side = pLayer?.id === swipe.beforeLayerId ? "left" : pLayer?.id === swipe.afterLayerId ? "right" : null;
    if (side) {
      activeF = clipFeaturesByLng(activeF, splitLng, side);
      ghostF = clipFeaturesByLng(ghostF, splitLng, side);
    }
  }
  const catMap = resolveFeatureCategoryMap(snapshot.allFeatures, snapshot.features, {
    viz,
    fallbackField: colorField,
    categoryColors: snapshot.categoryColors,
  });
  const ghostCol = pal.dark ? "#64748b" : "#94a3b8";
  const wrap = (f: Feature, i: number, g: boolean) => {
    const fid = br.fid(f, i);
    return {
      ...f,
      geometry: geometryForPreset(f.geometry, viz),
      properties: {
        ...(f.properties ?? {}),
        __honuaId: fid,
        __honuaColor: g
          ? ghostCol
          : resolveFeatureFillColor(f, snapshot.allFeatures, {
              viz,
              theme,
              colorField,
              catMap,
              getCategoryColor: getCatColor,
            }),
        __honuaRadius: g ? 4.5 : resolveFeatureSymbolRadius(f, snapshot.allFeatures, viz),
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
  if (!gs(pSrc) || st.cl !== wantCl || st.lVk !== vizKey) {
    for (const lid of st.pIds) if (gl(lid)) map.removeLayer?.(lid);
    st.pIds = [];
    st.lOrd = "";
    if (!gs(pSrc) || st.cl !== wantCl) {
      if (gs(pSrc)) map.removeSource?.(pSrc);
      map.addSource?.(pSrc, {
        type: "geojson",
        data: pFc,
        ...(wantCl && viz?.kind === "cluster"
          ? { cluster: true, clusterRadius: viz.radius ?? 48, clusterMaxZoom: viz.maxZoom ?? 14 }
          : {}),
      });
      st.cl = wantCl;
    } else gs(pSrc)?.setData?.(pFc);
    const before = findFirstLabelLayerId(map);
    for (const spec of buildPrimaryLayerSpecs(pSrc, viz, theme)) {
      map.addLayer?.(
        spec,
        spec.type === "fill" || spec.type === "line" || spec.type === "heatmap" ? before : undefined,
      );
      st.pIds.push(String(spec.id));
    }
    const pick = (ev: MapEventPayload) => {
      const hit = ev?.features?.find((f) => (f?.properties as Record<string, unknown> | null)?.__honuaGhost !== 1);
      const id = hit ? String((hit.properties as Record<string, unknown> | null)?.__honuaId ?? "") : "";
      return id ? br.sn()?.features.find((f, idx) => br.fid(f, idx) === id) : undefined;
    };
    const ttEl = h.glDom.tt;
    for (const lid of ["honua-primary-fill", "honua-primary-extrusion", "honua-primary-point"]) {
      if (!gl(lid)) continue;
      map.on?.("click", lid, (ev: MapEventPayload) => {
        if (br.noCk()) return;
        const orig = pick(ev);
        if (orig) br.onSel(orig);
      });
      map.on?.("mousemove", lid, (ev: MapEventPayload) => {
        if (br.isDrw()) return setCur("crosshair");
        const orig = pick(ev);
        if (!orig) return setCur("");
        setCur("pointer");
        h.cx?.hoverFeature(orig, h.ao);
        if (ttEl && tooltipTpl) {
          ttEl.innerHTML = interpolateFeatureTemplate(tooltipTpl, orig);
          ttEl.style.left = `${ev.point?.x ?? 20}px`;
          ttEl.style.top = `${ev.point?.y ?? 20}px`;
          ttEl.hidden = false;
        }
      });
      map.on?.("mouseleave", lid, () => {
        setCur("");
        if (ttEl) ttEl.hidden = true;
        h.cx?.hoverFeature(null, h.ao);
      });
    }
    syncMapGlDraw(h);
    st.lVk = vizKey;
  } else gs(pSrc)?.setData?.(pFc);
  setVis(st.pIds, !pLayer || pLayer.visible ? "visible" : "none");
  applyPrimaryLayerOpacity(map, st.pIds, { viz, opacity: pLayer?.opacity ?? 1 });
  const ordKey = `${snapshot.layers.map((l) => l.id).join(",")}::${st.pIds.join(",")}`;
  if (ordKey !== st.lOrd) {
    st.lOrd = ordKey;
    syncOverlayAndPrimaryOrder(map, snapshot.layers, st.pIds);
  }
}

export function glRender(h: MapGlHost, snapshot: ExplorationSnapshot): void {
  if (!h.ready || !h.ml) return;
  glSyncBasemap(h, snapshot);
  syncMapGlLayers(h, snapshot);
  syncAutoPitch(h, snapshot);
  syncMapGlDraw(h);
}

export function glOnStyle(h: MapGlHost): void {
  if (!h.isConnected || h.svgMode) return;
  h.ready = true;
  resetGlState(h);
  h.apProj();
  const snap = h.ls ?? h.cx?.getSnapshot();
  if (snap && h.glBridge.bmK(snap) !== h.lBm) {
    glSyncBasemap(h, snap);
    return;
  }
  applyTerrainSky(h);
  if (snap) {
    syncMapGlLayers(h, snap);
    const pending = h.pCam;
    h.pCam = null;
    const fCam = h.followsSlice("camera");
    const target = fCam ? (pending ?? (snap.camera && snap.camera.seq !== h.lCs ? snap.camera : null)) : null;
    if (!h.iLd && h.gn("pitch") !== null) getSt(h).ep = true;
    if (target) {
      h.lCs = -1;
      glApplyCam(h, { ...snap, camera: { ...target, seq: target.seq ?? snap.camera?.seq ?? 0 } }, true);
    } else if (!h.iLd && !h.ga("center") && !(fCam && snap.camera)) {
      glFitData(h, snap, true);
    }
    syncAutoPitch(h, snap);
    if (!h.iLd) {
      h.iLd = true;
      publishExtent(h);
    }
    const nextSnap = h.cx?.getSnapshot() ?? snap;
    h.ls = nextSnap;
    h.glBridge.uStat(nextSnap);
  }
  if (h.ml) for (const fn of h.cf.keys()) invokeCustomLayer(h.cf, fn, h.ml);
  h.emit("honua-style-ready", { map: h.ml, basemap: h.lBm });
}

export interface InitMapGlParams {
  readonly host: MapGlHost;
  readonly container: HTMLDivElement;
  readonly basemap: string;
  readonly center: [number, number];
  readonly zoom: number;
  readonly pitch?: number;
  readonly bearing?: number;
  readonly scaleUnit: "metric" | "imperial" | "nautical";
}

export async function initMapGl(p: InitMapGlParams): Promise<boolean> {
  const { host: h } = p;
  const mod = (await import("maplibre-gl").catch(() => null)) as (MapLibreModule & { default?: MapLibreModule }) | null;
  const ml = mod?.default ?? mod;
  if (!ml || typeof ml.Map !== "function" || !h.isConnected) return false;
  ensureWorkerUrl(ml);
  const map: MapLibreLike = new ml.Map({
    container: p.container,
    style: resolveBasemapStyleSpec(p.basemap),
    center: p.center,
    zoom: p.zoom,
    ...(p.pitch !== undefined ? { pitch: p.pitch } : {}),
    ...(p.bearing !== undefined ? { bearing: p.bearing } : {}),
    attributionControl: false,
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });
  h.ml = map;
  safe(() => {
    const mc = map as MapLibreLike & { addControl?: (ctrl: unknown, pos?: string) => void };
    if (mc.addControl) {
      if (ml.ScaleControl) {
        h.scCtrl = new ml.ScaleControl({ maxWidth: 110, unit: p.scaleUnit });
        mc.addControl(h.scCtrl, "bottom-right");
      }
      if (ml.AttributionControl) mc.addControl(new ml.AttributionControl({ compact: true }), "bottom-right");
    }
  });
  const clr = () => {
    if (h.extCam && !h.startExtCam) h.clearExtCam();
  };
  const st = getSt(h);
  const evs: [string, (ev?: MapEventPayload) => void][] = [
    ["style.load", () => h.onStyle()],
    ["load", () => !h.ready && h.onStyle()],
    ["dragstart", clr],
    ["wheel", clr],
    ["move", () => h.isConnected && h.ready && h.pubCam()],
    [
      "moveend",
      () => {
        if (!h.isConnected || !h.ready || h.startExtCam) return;
        const w = h.extCam;
        if (w) h.clearExtCam();
        scheduleExtent(h);
        if (!w) h.pubCam();
        if (h.ls?.swipe?.active) syncMapGlLayers(h, h.ls);
        if (h.ls?.selectedFeature && h.glDom.pp && !h.glDom.pp.hidden) h.glBridge.posPop(h.ls.selectedFeature);
      },
    ],
    ["resize", () => h.isConnected && h.ready && scheduleExtent(h)],
    [
      "click",
      (ev) => {
        if (ev?.lngLat)
          h.glBridge.onPt(
            [Number(ev.lngLat.lng), Number(ev.lngLat.lat)],
            ev.point ? [Number(ev.point.x), Number(ev.point.y)] : undefined,
          );
      },
    ],
    ["dblclick", (ev) => h.glBridge.onDbl(ev)],
    [
      "error",
      () => {
        if (h.ready || !h.isConnected) return;
        const ma = map as MapLibreLike & { setStyle?: (style: unknown) => void };
        if (typeof ma.setStyle === "function" && !st.offF) {
          st.offF = true;
          try {
            ma.setStyle(buildBlankBasemapStyle(h.lBm ?? "daylight"));
            return;
          } catch {}
        }
        h.glBridge.toSvg(map);
      },
    ],
  ];
  for (const [e, fn] of evs) map.on?.(e, fn);
  return true;
}
