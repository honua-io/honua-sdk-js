import type { BBox } from "geojson";
import {
  RASTER_HEIGHT,
  RASTER_WIDTH,
  type ThemeMode,
  type TransectProfile,
  type TransectSample,
} from "./terrain-config.js";

const RASTER_SRC = "honua-terrain-raster-canvas";
const RASTER_LAYER = "honua-terrain-raster-layer";
const TRANSECT_SRC = "honua-transect-lines";
const TRANSECT_VISIBLE_LAYER = "honua-transect-visible";
const TRANSECT_OCCLUDED_LAYER = "honua-transect-occluded";
const MARKERS_SRC = "honua-transect-markers";
const MARKERS_LAYER = "honua-transect-markers-layer";
const HOVER_SRC = "honua-transect-hover";
const HOVER_LAYER = "honua-transect-hover-layer";

export interface MapLibreStage {
  getSource?: (id: string) =>
    | {
        setData?: (data: unknown) => void;
        setCoordinates?: (coords: number[][]) => void;
        updateImage?: (opts: { url: string; coordinates: number[][] }) => void;
      }
    | undefined;
  addSource?: (id: string, spec: Record<string, unknown>) => void;
  removeSource?: (id: string) => void;
  getLayer?: (id: string) => unknown;
  addLayer?: (spec: Record<string, unknown>, beforeId?: string) => void;
  removeLayer?: (id: string) => void;
  setPaintProperty?: (id: string, prop: string, value: unknown) => void;
  triggerRepaint?: () => void;
  getBounds?: () => { getWest(): number; getSouth(): number; getEast(): number; getNorth(): number };
  fitBounds?: (bounds: [[number, number], [number, number]], opts?: Record<string, unknown>) => void;
  on?: (event: string, fn: (ev: { lngLat?: { lng: number; lat: number } }) => void) => void;
}

export interface CompositeDrawInput {
  readonly leftImage: HTMLImageElement;
  readonly rightImage: HTMLImageElement | null;
  readonly splitPercent: number;
  readonly splitMode: "on" | "off";
}

export function drawCompositeCanvas(canvas: HTMLCanvasElement, input: CompositeDrawInput): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, RASTER_WIDTH, RASTER_HEIGHT);
  if (input.splitMode === "off" || !input.rightImage) {
    ctx.drawImage(input.leftImage, 0, 0, RASTER_WIDTH, RASTER_HEIGHT);
    return;
  }
  const splitX = Math.max(1, Math.min(RASTER_WIDTH - 1, Math.round((input.splitPercent / 100) * RASTER_WIDTH)));
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, splitX, RASTER_HEIGHT);
  ctx.clip();
  ctx.drawImage(input.leftImage, 0, 0, RASTER_WIDTH, RASTER_HEIGHT);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.rect(splitX, 0, RASTER_WIDTH - splitX, RASTER_HEIGHT);
  ctx.clip();
  ctx.drawImage(input.rightImage, 0, 0, RASTER_WIDTH, RASTER_HEIGHT);
  ctx.restore();
}

export function syncRasterCanvasOnMap(options: {
  readonly map: MapLibreStage | null;
  readonly canvas: HTMLCanvasElement;
  readonly bbox: BBox | null;
  readonly opacity: number;
}): void {
  const { map, canvas, bbox, opacity } = options;
  if (!map || !bbox) return;
  const [w, s, e, n] = bbox;
  const coordinates = [
    [w, n],
    [e, n],
    [e, s],
    [w, s],
  ];
  const dataUrl = canvas.toDataURL("image/png");
  const existing = map.getSource?.(RASTER_SRC);
  if (existing?.updateImage) {
    existing.updateImage({ url: dataUrl, coordinates });
  } else {
    if (map.getLayer?.(RASTER_LAYER)) map.removeLayer?.(RASTER_LAYER);
    if (map.getSource?.(RASTER_SRC)) map.removeSource?.(RASTER_SRC);
    map.addSource?.(RASTER_SRC, { type: "image", url: dataUrl, coordinates });
  }
  if (!map.getLayer?.(RASTER_LAYER)) {
    const beforeId = map.getLayer?.(TRANSECT_VISIBLE_LAYER) ? TRANSECT_VISIBLE_LAYER : undefined;
    map.addLayer?.(
      {
        id: RASTER_LAYER,
        type: "raster",
        source: RASTER_SRC,
        paint: { "raster-opacity": opacity, "raster-fade-duration": 0 },
      },
      beforeId,
    );
  } else {
    map.setPaintProperty?.(RASTER_LAYER, "raster-opacity", opacity);
  }
  map.triggerRepaint?.();
}

function buildTransectFeatures(profile: TransectProfile | null, losMode: "on" | "off"): Record<string, unknown> {
  if (!profile || profile.samples.length < 2) {
    return { type: "FeatureCollection", features: [] };
  }
  const features: Record<string, unknown>[] = [];
  for (let i = 1; i < profile.samples.length; i += 1) {
    const a = profile.samples[i - 1];
    const b = profile.samples[i];
    const status = losMode === "on" && !b.visible ? "occluded" : "visible";
    features.push({
      type: "Feature",
      properties: { status },
      geometry: {
        type: "LineString",
        coordinates: [
          [a.lng, a.lat],
          [b.lng, b.lat],
        ],
      },
    });
  }
  return { type: "FeatureCollection", features };
}

function buildEndpointFeatures(
  profile: TransectProfile | null,
  pendingStart: readonly [number, number] | null,
): Record<string, unknown> {
  const features: Record<string, unknown>[] = [];
  if (pendingStart) {
    features.push({
      type: "Feature",
      properties: { role: "start" },
      geometry: { type: "Point", coordinates: [pendingStart[0], pendingStart[1]] },
    });
  } else if (profile && profile.samples.length >= 2) {
    const first = profile.samples[0];
    const last = profile.samples[profile.samples.length - 1];
    features.push(
      {
        type: "Feature",
        properties: { role: "start" },
        geometry: { type: "Point", coordinates: [first.lng, first.lat] },
      },
      { type: "Feature", properties: { role: "end" }, geometry: { type: "Point", coordinates: [last.lng, last.lat] } },
    );
  }
  return { type: "FeatureCollection", features };
}

function upsertGeoJsonSource(map: MapLibreStage, sourceId: string, data: unknown): void {
  const existing = map.getSource?.(sourceId);
  if (existing?.setData) {
    existing.setData(data);
  } else {
    map.addSource?.(sourceId, { type: "geojson", data });
  }
}

function syncTransectLineLayer(options: {
  readonly map: MapLibreStage;
  readonly id: string;
  readonly status: "visible" | "occluded";
  readonly color: string;
}): void {
  const { map, id, status, color } = options;
  if (map.getLayer?.(id)) {
    map.setPaintProperty?.(id, "line-color", color);
    return;
  }
  const paint: Record<string, unknown> = { "line-color": color, "line-width": 3.5, "line-opacity": 0.96 };
  if (status === "occluded") paint["line-dasharray"] = [2, 1.5];
  map.addLayer?.({ id, type: "line", source: TRANSECT_SRC, filter: ["==", ["get", "status"], status], paint });
}

export function syncTransectOverlays(options: {
  readonly map: MapLibreStage | null;
  readonly profile: TransectProfile | null;
  readonly pendingStart: readonly [number, number] | null;
  readonly losMode: "on" | "off";
  readonly theme: ThemeMode;
}): void {
  const { map, profile, pendingStart, losMode, theme } = options;
  if (!map) return;

  const visibleColor = theme === "dark" ? "#34d399" : "#176b52";
  const occludedColor = theme === "dark" ? "#fb7185" : "#b94a24";

  upsertGeoJsonSource(map, TRANSECT_SRC, buildTransectFeatures(profile, losMode));
  syncTransectLineLayer({ map, id: TRANSECT_VISIBLE_LAYER, status: "visible", color: visibleColor });
  syncTransectLineLayer({ map, id: TRANSECT_OCCLUDED_LAYER, status: "occluded", color: occludedColor });

  upsertGeoJsonSource(map, MARKERS_SRC, buildEndpointFeatures(profile, pendingStart));
  if (!map.getLayer?.(MARKERS_LAYER)) {
    map.addLayer?.({
      id: MARKERS_LAYER,
      type: "circle",
      source: MARKERS_SRC,
      paint: {
        "circle-radius": 6,
        "circle-color": ["match", ["get", "role"], "start", visibleColor, occludedColor],
        "circle-stroke-color": theme === "dark" ? "#0d1110" : "#ffffff",
        "circle-stroke-width": 2,
      },
    });
  }
}

export function syncHoverMarker(map: MapLibreStage | null, sample: TransectSample | null, theme: ThemeMode): void {
  if (!map) return;
  const data = sample
    ? {
        type: "FeatureCollection",
        features: [
          { type: "Feature", properties: {}, geometry: { type: "Point", coordinates: [sample.lng, sample.lat] } },
        ],
      }
    : { type: "FeatureCollection", features: [] };

  const src = map.getSource?.(HOVER_SRC);
  if (src?.setData) {
    src.setData(data);
  } else {
    map.addSource?.(HOVER_SRC, { type: "geojson", data });
  }
  if (!map.getLayer?.(HOVER_LAYER)) {
    map.addLayer?.({
      id: HOVER_LAYER,
      type: "circle",
      source: HOVER_SRC,
      paint: {
        "circle-radius": 7,
        "circle-color": theme === "dark" ? "#f59e0b" : "#b94a24",
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 2.2,
      },
    });
  }
}
