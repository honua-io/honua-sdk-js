import {
  applyMapCameraState,
  buildBlankBasemapStyle,
  resolveBasemapStyleSpec,
  resolveMutedBasemapPalette,
  workerAddress,
} from "@honua/sdk/cartography";
import { computeFeaturesBBox } from "@honua/sdk/geometry";
import type { CameraState, ExplorationSnapshot, MapView } from "../types.js";
import { MapGlLayerManager } from "./map-gl-layers.js";
import type { CustomLayerFn, MapEventPayload, MapGlHost, MapLibreLike } from "./map.js";

export type { CustomLayerFn, MapGlHost, MapLibreLike };

interface MapLibreModule {
  Map?: new (opts: Record<string, unknown>) => MapLibreLike;
  ScaleControl?: new (opts: Record<string, unknown>) => { setUnit?: (unit: string) => void };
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
  /** Whether the map left the page since this start, so that nothing may be drawn. */
  readonly isStale: () => boolean;
}

const safeRun = (callback?: () => void): void => {
  try {
    callback?.();
  } catch {}
};

const reducedMotion = (): boolean =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function ensureWorkerUrl(mapLibre: MapLibreModule, assumed?: string): void {
  if (typeof mapLibre.setWorkerUrl !== "function" || mapLibre.getWorkerUrl?.()) return;
  try {
    const raw = assumed ?? new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href;
    const workerUrl = workerAddress(raw);
    if (/^(?:https?:|blob:|data:|\/)/.test(workerUrl)) mapLibre.setWorkerUrl(workerUrl);
  } catch {}
}

export class MapGlController {
  readonly #host: MapGlHost;
  layers: MapGlLayerManager;
  #autoPitched = false;
  #explicitPitch = false;
  #offlineFallback = false;
  /** The view was chosen: by an attribute, a camera, the user, or by fitting it to the data. */
  #hasView = false;
  #extCameraTimer: ReturnType<typeof setTimeout> | null = null;
  #extentTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(host: MapGlHost) {
    this.#host = host;
    this.layers = new MapGlLayerManager(host);
  }

  invokeCustomLayer(callback: CustomLayerFn): void {
    const host = this.#host;
    if (!host.ml) return;
    const previousCleanup = host.cf.get(callback);
    if (previousCleanup) {
      host.cf.set(callback, undefined);
      safeRun(previousCleanup);
    }
    safeRun(() => {
      const nextCleanup = callback(host.ml!);
      if (typeof nextCleanup === "function") host.cf.set(callback, nextCleanup);
    });
  }

  clearCustomLayers(): void {
    for (const [callback, cleanup] of this.#host.cf) {
      if (!cleanup) continue;
      this.#host.cf.set(callback, undefined);
      safeRun(cleanup);
    }
  }

  clearExtTimer(): void {
    clearTimeout(this.#extCameraTimer ?? undefined);
    this.#extCameraTimer = null;
  }

  dispose(): void {
    const host = this.#host;
    this.clearExtTimer();
    clearTimeout(this.#extentTimer ?? undefined);
    this.#extentTimer = null;
    this.#autoPitched = this.#explicitPitch = this.#hasView = false;
    this.clearCustomLayers();
    if (host.ml) {
      safeRun(() => host.ml?.remove?.());
      host.ml = null;
    }
    this.layers = new MapGlLayerManager(host);
  }

  #runExternalCamera(options: {
    readonly durationMs: number;
    readonly run: () => void;
    readonly pendingCam?: CameraState | null;
  }): void {
    const host = this.#host;
    const instant = options.durationMs === 0;
    host.clearExtCam("keep");
    host.pCam = instant ? null : (options.pendingCam ?? null);
    host.startExtCam = host.extCam = true;
    try {
      options.run();
    } finally {
      host.startExtCam = false;
      if (instant) host.extCam = false;
    }
    // A flight ends with an event of its own, and an instant move already sent it.
    if (instant) this.#scheduleExtent();
    else {
      const finish = () => {
        this.#extCameraTimer = null;
        host.extCam = false;
        if (host.ready) host.pCam = null;
      };
      this.#extCameraTimer = setTimeout(finish, Math.max(200, options.durationMs + 250));
    }
  }

  easeCamera(cameraOptions: Record<string, unknown>, durationMs: number): void {
    const map = this.#host.ml;
    if (!map) return;
    const duration = reducedMotion() ? 0 : durationMs;
    this.#runExternalCamera({
      durationMs: duration,
      run: () => {
        if (duration === 0 && map.jumpTo) map.jumpTo(cameraOptions);
        else if (map.easeTo) map.easeTo({ ...cameraOptions, duration });
        else if (map.flyTo) map.flyTo({ ...cameraOptions, duration });
        else map.jumpTo?.(cameraOptions);
      },
    });
  }

  applyCamera(snapshot: ExplorationSnapshot, mode: "animate" | "instant" = "animate"): boolean {
    const host = this.#host;
    const camera = snapshot.camera;
    if (!camera) {
      this.#explicitPitch = false;
      return true;
    }
    if (camera.seq === undefined || camera.seq === host.lCs) return true;
    if (camera.pitch !== undefined) [this.#explicitPitch, this.#autoPitched] = [true, false];
    if (host.ml && !host.ready) {
      host.pCam = camera;
      return true;
    }
    if (!host.ml || !host.ready) return false;
    const instant = mode === "instant" || camera.duration === 0 || reducedMotion();
    const padding = camera.bounds ? host.glBridge.safePad(48) : 48;
    host.lCs = camera.seq;
    this.#runExternalCamera({
      durationMs: instant ? 0 : (camera.duration ?? 550),
      run: () => host.ml && applyMapCameraState(host.ml, camera, { reducedMotion: instant, padding }),
      pendingCam: camera,
    });
    return true;
  }

  fitData(snapshot: ExplorationSnapshot, mode: "animate" | "instant" = "animate"): boolean {
    const host = this.#host;
    const bbox =
      snapshot.layerExtent ??
      computeFeaturesBBox(snapshot.features.length > 0 ? snapshot.features : snapshot.allFeatures);
    if (!host.ml || !host.ready || !bbox) return false;
    const duration = mode === "instant" || reducedMotion() ? 0 : 220;
    const bounds: [[number, number], [number, number]] = [
      [bbox[0], bbox[1]],
      [bbox[2], bbox[3]],
    ];
    host.ml.fitBounds?.(bounds, { padding: host.glBridge.safePad(40), maxZoom: 14, duration });
    return true;
  }

  syncBasemap(snapshot: ExplorationSnapshot): void {
    const host = this.#host;
    if (!host.ready || !host.ml) return;
    const basemap = host.glBridge.bmK(snapshot);
    if (host.lBm === basemap) return;
    host.lBm = basemap;
    if (!this.#offlineFallback && host.ml.setStyle) {
      if (host.followsSlice("camera")) {
        const currentCamera = host.pCam ?? (host.extCam || snapshot.camera?.seq !== host.lCs ? snapshot.camera : null);
        if (currentCamera) [host.pCam, host.lCs] = [currentCamera, -1];
      }
      host.ready = false;
      this.clearCustomLayers();
      this.layers.reset();
      host.ml.setStyle(resolveBasemapStyleSpec(basemap));
      return;
    }
    const palette = resolveMutedBasemapPalette(basemap);
    host.ml.setPaintProperty?.("honua-bg", "background-color", palette.bg);
    for (const layer of snapshot.layers) {
      if (layer.kind !== "context") continue;
      const prefix = `honua-ctx-${layer.id}`;
      if (host.ml.getLayer?.(`${prefix}-fill`))
        host.ml.setPaintProperty?.(`${prefix}-fill`, "fill-color", palette.land);
      if (host.ml.getLayer?.(`${prefix}-line`))
        host.ml.setPaintProperty?.(`${prefix}-line`, "line-color", palette.stroke);
    }
  }

  #syncAutoPitch(snapshot: ExplorationSnapshot): void {
    const host = this.#host;
    if (!host.ml || !host.ready || host.svgMode) return;
    if (host.glBridge.gViz(snapshot)?.kind === "extrusion") {
      if (!this.#explicitPitch && !this.#autoPitched && (host.ml.getPitch?.() ?? 0) < 15) {
        this.#autoPitched = true;
        this.easeCamera({ pitch: 50, bearing: -16 }, 600);
      }
    } else if (this.#autoPitched) {
      this.#autoPitched = false;
      this.easeCamera({ pitch: 0, bearing: 0 }, 500);
    }
  }

  #publishExtent(): void {
    const host = this.#host;
    if (!host.ml || !host.cx || !host.canPublish("extent")) return;
    const bounds = host.ml.getBounds?.();
    const [southWest, northEast] = [bounds?.getSouthWest?.(), bounds?.getNorthEast?.()];
    if (southWest && northEast) {
      host.cx.setExtent([southWest.lng, southWest.lat, northEast.lng, northEast.lat], host.actorId, this.#view());
      host.glBridge.uStat(host.cx.getSnapshot());
    }
  }

  #scheduleExtent(): void {
    clearTimeout(this.#extentTimer ?? undefined);
    this.#extentTimer = setTimeout(() => {
      this.#extentTimer = null;
      this.#publishExtent();
    }, 110);
  }

  #view(): MapView | null {
    const map = this.#host.ml;
    const [center, zoom] = [map?.getCenter?.(), map?.getZoom?.()];
    if (!center || zoom === undefined) return null;
    return {
      center: [center.lng, center.lat],
      zoom,
      pitch: map?.getPitch?.() ?? 0,
      bearing: map?.getBearing?.() ?? 0,
    };
  }

  publishCamera(): void {
    const host = this.#host;
    const map = host.ml;
    if (!map || !host.cx || !host.hasExplicitPublish("camera") || host.extCam) return;
    const view = this.#view();
    if (!view) return;
    host.cx.setCamera({ ...view, duration: 0 }, host.ao);
    const seq = host.cx.getSnapshot().camera?.seq;
    if (seq !== undefined) host.lCs = seq;
  }

  render(snapshot: ExplorationSnapshot): void {
    if (!this.#host.ready || !this.#host.ml) return;
    this.syncBasemap(snapshot);
    this.layers.syncLayers(snapshot);
    this.#frameData(snapshot);
    this.#syncAutoPitch(snapshot);
    this.layers.syncDraw();
  }

  /** Without a chosen view, the map shows where the data is as soon as that is known. */
  #frameData(snapshot: ExplorationSnapshot): void {
    if (this.#hasView || snapshot.loading) return;
    this.#hasView = true;
    this.#hasView = this.fitData(snapshot, "instant");
    if (this.#hasView) this.#publishExtent();
  }

  #applyStyleSnapshot(snapshot: ExplorationSnapshot): void {
    const host = this.#host;
    this.layers.syncLayers(snapshot);
    const pending = host.pCam;
    host.pCam = null;
    const followsCamera = host.followsSlice("camera");
    const target = followsCamera ? (pending ?? (snapshot.camera?.seq !== host.lCs ? snapshot.camera : null)) : null;
    if (!host.iLd && host.gn("pitch") !== null) this.#explicitPitch = true;
    if (target) {
      host.lCs = -1;
      this.#hasView = true;
      this.applyCamera({ ...snapshot, camera: { ...target, seq: target.seq ?? snapshot.camera?.seq ?? 0 } }, "instant");
    } else if (host.ga("center") || (followsCamera && snapshot.camera)) this.#hasView = true;
    else this.#frameData(snapshot);
    this.#syncAutoPitch(snapshot);
    if (!host.iLd) {
      host.iLd = true;
      if (this.#hasView) this.#publishExtent();
    }
    host.ls = host.cx?.getSnapshot() ?? snapshot;
    host.glBridge.uStat(host.ls);
  }

  onStyle(): void {
    const host = this.#host;
    if (!host.isConnected || host.svgMode) return;
    host.ready = true;
    this.layers.reset();
    host.apProj();
    const snapshot = host.ls ?? host.cx?.getSnapshot();
    if (snapshot && host.glBridge.bmK(snapshot) !== host.lBm) {
      this.syncBasemap(snapshot);
      return;
    }
    this.layers.applyTerrainSky();
    if (snapshot) this.#applyStyleSnapshot(snapshot);
    if (host.ml) for (const callback of host.cf.keys()) this.invokeCustomLayer(callback);
    host.emit("honua-style-ready", { map: host.ml, basemap: host.lBm });
  }

  async init(params: InitMapGlParams): Promise<boolean> {
    const host = this.#host;
    const loaded = (await import("maplibre-gl").catch(() => null)) as
      | (MapLibreModule & { default?: MapLibreModule })
      | null;
    const mapLibre = loaded?.default ?? loaded;
    if (!mapLibre || typeof mapLibre.Map !== "function" || params.isStale()) return false;
    ensureWorkerUrl(mapLibre);
    const map: MapLibreLike = new mapLibre.Map({
      container: params.container,
      style: resolveBasemapStyleSpec(params.basemap),
      center: params.center,
      zoom: params.zoom,
      ...(params.pitch !== undefined ? { pitch: params.pitch } : {}),
      ...(params.bearing !== undefined ? { bearing: params.bearing } : {}),
      attributionControl: false,
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    host.ml = map;
    this.#mountControls(mapLibre, map, params.scaleUnit);
    this.#bindMapEvents(map);
    return true;
  }

  #mountControls(mapLibre: MapLibreModule, map: MapLibreLike, scaleUnit: string): void {
    safeRun(() => {
      const controlHost = map as MapLibreLike & { addControl?: (ctrl: unknown, pos?: string) => void };
      if (!controlHost.addControl) return;
      if (mapLibre.ScaleControl) {
        this.#host.scCtrl = new mapLibre.ScaleControl({ maxWidth: 110, unit: scaleUnit });
        controlHost.addControl(this.#host.scCtrl, "bottom-right");
      }
      if (mapLibre.AttributionControl)
        controlHost.addControl(new mapLibre.AttributionControl({ compact: true }), "bottom-right");
    });
  }

  #handleMoveEnd(): void {
    const host = this.#host;
    if (!host.isConnected || !host.ready || host.startExtCam) return;
    const wasExternalCamera = host.extCam;
    if (wasExternalCamera) host.clearExtCam();
    this.#scheduleExtent();
    if (!wasExternalCamera) host.pubCam();
    if (host.ls?.swipe?.active) this.layers.syncLayers(host.ls);
    if (host.ls?.selectedFeature && host.glDom.pp && !host.glDom.pp.hidden)
      host.glBridge.posPop(host.ls.selectedFeature);
  }

  #handleMapError(map: MapLibreLike): void {
    const host = this.#host;
    if (host.ready || !host.isConnected) return;
    const styleTarget = map as MapLibreLike & { setStyle?: (style: unknown) => void };
    if (typeof styleTarget.setStyle === "function" && !this.#offlineFallback) {
      this.#offlineFallback = true;
      try {
        styleTarget.setStyle(buildBlankBasemapStyle(host.lBm ?? "daylight"));
        return;
      } catch {}
    }
    host.glBridge.toSvg(map);
  }

  #bindMapEvents(map: MapLibreLike): void {
    const host = this.#host;
    const clearExternalCamera = () => {
      this.#hasView = true;
      if (host.extCam && !host.startExtCam) host.clearExtCam();
    };
    const on = (eventName: string, handler: (event?: MapEventPayload) => void) => map.on?.(eventName, handler);
    on("style.load", () => host.onStyle());
    on("load", () => !host.ready && host.onStyle());
    on("dragstart", clearExternalCamera);
    on("wheel", clearExternalCamera);
    on("move", () => host.isConnected && host.ready && host.pubCam());
    on("moveend", () => this.#handleMoveEnd());
    on("resize", () => host.isConnected && host.ready && this.#scheduleExtent());
    on("click", (event) => {
      if (!event?.lngLat) return;
      const point = event.point ? ([Number(event.point.x), Number(event.point.y)] as [number, number]) : undefined;
      host.glBridge.onPt([Number(event.lngLat.lng), Number(event.lngLat.lat)], point);
    });
    on("dblclick", (event) => host.glBridge.onDbl(event));
    on("error", (event) => {
      // A source without data leaves the rest of the map drawn. It can also belong to the basemap before this one.
      // A late sprite failure also should not replace a valid basemap with the blank fallback style.
      const message = String((event as { error?: { message?: unknown } } | undefined)?.error?.message ?? "");
      if (!event?.sourceId && !/\bsprite\b/i.test(message)) this.#handleMapError(map);
    });
  }
}

const controllers = new WeakMap<MapGlHost, MapGlController>();

export function getMapGl(host: MapGlHost): MapGlController {
  const controller = controllers.get(host) ?? new MapGlController(host);
  controllers.set(host, controller);
  return controller;
}
