import {
  applyMapCameraState,
  buildBlankBasemapStyle,
  resolveBasemapStyleSpec,
  resolveMutedBasemapPalette,
} from "@honua/sdk/cartography";
import { computeFeaturesBBox } from "@honua/sdk/geometry";
import type { BBox } from "geojson";
import type { CameraState, ExplorationSnapshot } from "../types.js";
import { MapGlLayerManager } from "./map-gl-layers.js";
import type { CustomLayerFn, MapEventPayload, MapGlHost, MapLibreLike } from "./map.js";

export type { CustomLayerFn, MapGlHost, MapLibreLike };

interface MapLibreModule {
  Map?: new (opts: Record<string, unknown>) => MapLibreLike;
  ScaleControl?: new (opts: Record<string, unknown>) => { setUnit?: (u: string) => void };
  AttributionControl?: new (opts: Record<string, unknown>) => unknown;
  getWorkerUrl?: () => string;
  setWorkerUrl?: (url: string) => void;
}

export interface InitMapGlParams {
  readonly container: HTMLDivElement;
  readonly basemap: string;
  readonly center: [number, number];
  readonly zoom: number;
  readonly pitch?: number;
  readonly bearing?: number;
  readonly scaleUnit: "metric" | "imperial" | "nautical";
}

const safeRun = (fn?: () => void): void => {
  try {
    fn?.();
  } catch {}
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

export class MapGlController {
  readonly #h: MapGlHost;
  readonly layers: MapGlLayerManager;
  #ap = false;
  #ep = false;
  #offF = false;
  #ecT: ReturnType<typeof setTimeout> | null = null;
  #eT: ReturnType<typeof setTimeout> | null = null;

  constructor(host: MapGlHost) {
    this.#h = host;
    this.layers = new MapGlLayerManager(host);
  }

  invokeCustomLayer(fn: CustomLayerFn): void {
    const h = this.#h;
    if (!h.ml) return;
    const prev = h.cf.get(fn);
    if (prev) {
      h.cf.set(fn, undefined);
      safeRun(prev);
    }
    safeRun(() => {
      const next = fn(h.ml!);
      if (typeof next === "function") h.cf.set(fn, next);
    });
  }

  clearCustomLayers(): void {
    for (const [fn, cl] of this.#h.cf) {
      if (!cl) continue;
      this.#h.cf.set(fn, undefined);
      safeRun(cl);
    }
  }

  clearExtTimer(): void {
    clearTimeout(this.#ecT ?? undefined);
    this.#ecT = null;
  }

  dispose(): void {
    const h = this.#h;
    this.clearExtTimer();
    clearTimeout(this.#eT ?? undefined);
    this.#eT = null;
    this.#ap = this.#ep = false;
    this.clearCustomLayers();
    if (h.ml) {
      safeRun(() => h.ml?.remove?.());
      h.ml = null;
    }
    this.layers.reset();
  }

  #runExtCam(opts: { readonly dur: number; readonly run: () => void; readonly pendingCam?: CameraState | null }): void {
    const h = this.#h;
    const instant = opts.dur === 0;
    h.clearExtCam("keep");
    h.pCam = instant ? null : (opts.pendingCam ?? null);
    h.startExtCam = h.extCam = true;
    try {
      opts.run();
    } finally {
      h.startExtCam = false;
      if (instant) h.extCam = false;
    }
    if (!instant) {
      const done = () => {
        this.#ecT = null;
        h.extCam = false;
        if (h.ready) h.pCam = null;
      };
      this.#ecT = setTimeout(done, Math.max(200, opts.dur + 250));
    }
  }

  easeCamera(opts: Record<string, unknown>, dur: number): void {
    const m = this.#h.ml;
    if (!m) return;
    const d = reducedMotion() ? 0 : dur;
    this.#runExtCam({
      dur: d,
      run: () => {
        if (d === 0 && m.jumpTo) m.jumpTo(opts);
        else if (m.easeTo) m.easeTo({ ...opts, duration: d });
        else if (m.flyTo) m.flyTo({ ...opts, duration: d });
        else m.jumpTo?.(opts);
      },
    });
  }

  applyCamera(snapshot: ExplorationSnapshot, mode: "animate" | "instant" = "animate"): boolean {
    const h = this.#h;
    const cam = snapshot.camera;
    if (!cam) {
      this.#ep = false;
      return true;
    }
    if (cam.seq === undefined || cam.seq === h.lCs) return true;
    if (cam.pitch !== undefined) [this.#ep, this.#ap] = [true, false];
    if (h.ml && !h.ready) {
      h.pCam = cam;
      return true;
    }
    if (!h.ml || !h.ready) return false;
    const instant = mode === "instant" || cam.duration === 0 || reducedMotion();
    const padding = cam.bounds ? h.glBridge.safePad(48) : 48;
    h.lCs = cam.seq;
    this.#runExtCam({
      dur: instant ? 0 : (cam.duration ?? 550),
      run: () => h.ml && applyMapCameraState(h.ml, cam, { reducedMotion: instant, padding }),
      pendingCam: cam,
    });
    return true;
  }

  fitData(snapshot: ExplorationSnapshot, mode: "animate" | "instant" = "animate"): boolean {
    const h = this.#h;
    const b = computeFeaturesBBox(snapshot.features.length > 0 ? snapshot.features : snapshot.allFeatures);
    if (!h.ml || !h.ready || !b) return false;
    const duration = mode === "instant" || reducedMotion() ? 0 : 220;
    const bounds: [[number, number], [number, number]] = [
      [b[0], b[1]],
      [b[2], b[3]],
    ];
    h.ml.fitBounds?.(bounds, { padding: h.glBridge.safePad(40), maxZoom: 14, duration });
    return true;
  }

  syncBasemap(snapshot: ExplorationSnapshot): void {
    const h = this.#h;
    if (!h.ready || !h.ml) return;
    const bm = h.glBridge.bmK(snapshot);
    if (h.lBm === bm) return;
    h.lBm = bm;
    if (!this.#offF && h.ml.setStyle) {
      if (h.followsSlice("camera")) {
        const curCam = h.pCam ?? (h.extCam || snapshot.camera?.seq !== h.lCs ? snapshot.camera : null);
        if (curCam) [h.pCam, h.lCs] = [curCam, -1];
      }
      h.ready = false;
      this.clearCustomLayers();
      this.layers.reset();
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

  #syncAutoPitch(snapshot: ExplorationSnapshot): void {
    const h = this.#h;
    if (!h.ml || !h.ready || h.svgMode) return;
    if (h.glBridge.gViz(snapshot)?.kind === "extrusion") {
      if (!this.#ep && !this.#ap && (h.ml.getPitch?.() ?? 0) < 15) {
        this.#ap = true;
        this.easeCamera({ pitch: 50, bearing: -16 }, 600);
      }
    } else if (this.#ap) {
      this.#ap = false;
      this.easeCamera({ pitch: 0, bearing: 0 }, 500);
    }
  }

  #publishExtent(): void {
    const h = this.#h;
    if (!h.ml || !h.cx || !h.canPublish("extent")) return;
    const b = h.ml.getBounds?.();
    const [sw, ne] = [b?.getSouthWest?.(), b?.getNorthEast?.()];
    if (sw && ne) h.cx.setExtent([sw.lng, sw.lat, ne.lng, ne.lat] as BBox, h.actorId);
  }

  #scheduleExtent(): void {
    clearTimeout(this.#eT ?? undefined);
    this.#eT = setTimeout(() => {
      this.#eT = null;
      this.#publishExtent();
    }, 110);
  }

  publishCamera(): void {
    const h = this.#h;
    const m = h.ml;
    if (!m || !h.cx || !h.hasExplicitPublish("camera") || h.extCam) return;
    const [c, z] = [m.getCenter?.(), m.getZoom?.()];
    if (!c || z === undefined) return;
    const center: [number, number] = [c.lng, c.lat];
    h.cx.setCamera({ center, zoom: z, pitch: m.getPitch?.() ?? 0, bearing: m.getBearing?.() ?? 0, duration: 0 }, h.ao);
    const seq = h.cx.getSnapshot().camera?.seq;
    if (seq !== undefined) h.lCs = seq;
  }

  render(snapshot: ExplorationSnapshot): void {
    if (!this.#h.ready || !this.#h.ml) return;
    this.syncBasemap(snapshot);
    this.layers.syncLayers(snapshot);
    this.#syncAutoPitch(snapshot);
    this.layers.syncDraw();
  }

  #applyStyleSnapshot(snap: ExplorationSnapshot): void {
    const h = this.#h;
    this.layers.syncLayers(snap);
    const pending = h.pCam;
    h.pCam = null;
    const fCam = h.followsSlice("camera");
    const target = fCam ? (pending ?? (snap.camera && snap.camera.seq !== h.lCs ? snap.camera : null)) : null;
    if (!h.iLd && h.gn("pitch") !== null) this.#ep = true;
    if (target) {
      h.lCs = -1;
      this.applyCamera({ ...snap, camera: { ...target, seq: target.seq ?? snap.camera?.seq ?? 0 } }, "instant");
    } else if (!h.iLd && !h.ga("center") && !(fCam && snap.camera)) this.fitData(snap, "instant");
    this.#syncAutoPitch(snap);
    if (!h.iLd) {
      h.iLd = true;
      this.#publishExtent();
    }
    h.ls = h.cx?.getSnapshot() ?? snap;
    h.glBridge.uStat(h.ls);
  }

  onStyle(): void {
    const h = this.#h;
    if (!h.isConnected || h.svgMode) return;
    h.ready = true;
    this.layers.reset();
    h.apProj();
    const snap = h.ls ?? h.cx?.getSnapshot();
    if (snap && h.glBridge.bmK(snap) !== h.lBm) {
      this.syncBasemap(snap);
      return;
    }
    this.layers.applyTerrainSky();
    if (snap) this.#applyStyleSnapshot(snap);
    if (h.ml) for (const fn of h.cf.keys()) this.invokeCustomLayer(fn);
    h.emit("honua-style-ready", { map: h.ml, basemap: h.lBm });
  }

  async init(p: InitMapGlParams): Promise<boolean> {
    const h = this.#h;
    const mod = (await import("maplibre-gl").catch(() => null)) as
      | (MapLibreModule & { default?: MapLibreModule })
      | null;
    const ml = mod?.default ?? mod;
    if (!ml || typeof ml.Map !== "function" || !h.isConnected) return false;
    ensureWorkerUrl(ml);
    const opts = {
      container: p.container,
      style: resolveBasemapStyleSpec(p.basemap),
      center: p.center,
      zoom: p.zoom,
      ...(p.pitch !== undefined ? { pitch: p.pitch } : {}),
      ...(p.bearing !== undefined ? { bearing: p.bearing } : {}),
      attributionControl: false,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    };
    const map: MapLibreLike = new ml.Map(opts);
    h.ml = map;
    this.#mountControls(ml, map, p.scaleUnit);
    this.#bindMapEvents(map);
    return true;
  }

  #mountControls(ml: MapLibreModule, map: MapLibreLike, scaleUnit: string): void {
    safeRun(() => {
      const mc = map as MapLibreLike & { addControl?: (ctrl: unknown, pos?: string) => void };
      if (!mc.addControl) return;
      if (ml.ScaleControl) {
        this.#h.scCtrl = new ml.ScaleControl({ maxWidth: 110, unit: scaleUnit });
        mc.addControl(this.#h.scCtrl, "bottom-right");
      }
      if (ml.AttributionControl) mc.addControl(new ml.AttributionControl({ compact: true }), "bottom-right");
    });
  }

  #handleMoveEnd(): void {
    const h = this.#h;
    if (!h.isConnected || !h.ready || h.startExtCam) return;
    const w = h.extCam;
    if (w) h.clearExtCam();
    this.#scheduleExtent();
    if (!w) h.pubCam();
    if (h.ls?.swipe?.active) this.layers.syncLayers(h.ls);
    if (h.ls?.selectedFeature && h.glDom.pp && !h.glDom.pp.hidden) h.glBridge.posPop(h.ls.selectedFeature);
  }

  #handleMapError(map: MapLibreLike): void {
    const h = this.#h;
    if (h.ready || !h.isConnected) return;
    const ma = map as MapLibreLike & { setStyle?: (style: unknown) => void };
    if (typeof ma.setStyle === "function" && !this.#offF) {
      this.#offF = true;
      try {
        ma.setStyle(buildBlankBasemapStyle(h.lBm ?? "daylight"));
        return;
      } catch {}
    }
    h.glBridge.toSvg(map);
  }

  #bindMapEvents(map: MapLibreLike): void {
    const h = this.#h;
    const clr = () => h.extCam && !h.startExtCam && h.clearExtCam();
    const on = (e: string, fn: (ev?: MapEventPayload) => void) => map.on?.(e, fn);
    on("style.load", () => h.onStyle());
    on("load", () => !h.ready && h.onStyle());
    on("dragstart", clr);
    on("wheel", clr);
    on("move", () => h.isConnected && h.ready && h.pubCam());
    on("moveend", () => this.#handleMoveEnd());
    on("resize", () => h.isConnected && h.ready && this.#scheduleExtent());
    on("click", (ev) => {
      if (!ev?.lngLat) return;
      const pt: [number, number] | undefined = ev.point ? [Number(ev.point.x), Number(ev.point.y)] : undefined;
      h.glBridge.onPt([Number(ev.lngLat.lng), Number(ev.lngLat.lat)], pt);
    });
    on("dblclick", (ev) => h.glBridge.onDbl(ev));
    on("error", () => this.#handleMapError(map));
  }
}

const controllers = new WeakMap<MapGlHost, MapGlController>();

export function getMapGl(host: MapGlHost): MapGlController {
  const ctrl = controllers.get(host) ?? new MapGlController(host);
  controllers.set(host, ctrl);
  return ctrl;
}
