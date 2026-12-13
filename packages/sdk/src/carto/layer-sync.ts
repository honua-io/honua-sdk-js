import type { BBox, Geometry } from "geojson";
import { computeGeometryCentroid } from "../geometry/index.js";
import type { VisualizationPreset } from "../types.js";
import type { CartoTheme } from "./color.js";
import { findFirstLabelLayerId } from "./layers.js";
import { type TocLayerInput, clampLayerOpacity } from "./toc.js";

export interface MapCameraTarget {
  fitBounds?(bounds: [[number, number], [number, number]], options?: Record<string, unknown>): void;
  jumpTo?(options: Record<string, unknown>): void;
  flyTo?(options: Record<string, unknown>): void;
  easeTo?(options: Record<string, unknown>): void;
}

export interface MapCameraInput {
  readonly center?: readonly [number, number];
  readonly zoom?: number;
  readonly pitch?: number;
  readonly bearing?: number;
  readonly bounds?: BBox;
  readonly duration?: number;
}

export interface MapCameraPadding {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface MapLayerPaintTarget {
  getLayer?(id: string): unknown;
  setPaintProperty?(layerId: string, name: string, value: unknown): void;
}

export interface MapLayerOrderTarget {
  getStyle?(): { layers?: readonly Record<string, unknown>[] } | undefined;
  getLayer?(id: string): unknown;
  moveLayer?(id: string, beforeId?: string): void;
}

const IS_GHOST = ["==", ["get", "__honuaGhost"], 1];
const IS_SEL = ["==", ["get", "__honuaSelected"], 1];
const IS_ALERT = ["==", ["get", "__honuaAlert"], 1];
const POLY_FILTER = ["==", ["geometry-type"], "Polygon"];
const LINE_FILTER = ["in", ["geometry-type"], ["literal", ["Polygon", "LineString", "MultiLineString"]]];
const PT_FILTER = ["==", ["geometry-type"], "Point"];
const UNDER_LABEL_RE = /-(?:fill|selected-halo|outline|heatmap)$/;

export function resolveOverlayPaintOpacity(
  kind: string | undefined,
  opacity: number,
  theme: CartoTheme,
): { readonly fill: number; readonly line: number; readonly circle: number } {
  const op = clampLayerOpacity(opacity);
  const baseFill = kind === "zone" ? (theme === "dark" ? 0.24 : 0.18) : kind === "overlay" ? 0.3 : 0.14;
  return { fill: baseFill * op, line: op, circle: op };
}

function buildOverlayPointSpec(
  srcId: string,
  layer: { readonly kind?: string; readonly color?: string },
  circleOpacity: number,
): { readonly spec: Record<string, unknown>; readonly underLabel: boolean } {
  const isZ = layer.kind === "zone";
  return {
    underLabel: false,
    spec: {
      id: `${srcId}-point`,
      type: "circle",
      source: srcId,
      filter: PT_FILTER,
      paint: {
        "circle-radius": isZ ? 7 : 7.5,
        "circle-color": layer.color ?? (isZ ? "#f2555a" : "#f59e0b"),
        "circle-opacity": circleOpacity,
        "circle-stroke-color": "#fff",
        "circle-stroke-opacity": circleOpacity,
        "circle-stroke-width": 2,
      },
    },
  };
}

export function buildOverlayLayerSpecs(
  srcId: string,
  layer: { readonly kind?: string; readonly color?: string; readonly opacity?: number },
  palette: { readonly land: string; readonly stroke: string; readonly dark: boolean },
): Array<{ readonly spec: Record<string, unknown>; readonly underLabel: boolean }> {
  const [isZ, isO] = [layer.kind === "zone", layer.kind === "overlay"];
  const lc = layer.color;
  const op = resolveOverlayPaintOpacity(layer.kind, layer.opacity ?? 1, palette.dark ? "dark" : "light");
  const fillPaint = { "fill-color": lc ?? (isZ ? "#f2555a" : palette.land), "fill-opacity": op.fill };
  const linePaint = {
    "line-color": isZ ? (lc ?? "#f2555a") : isO ? (lc ?? palette.stroke) : palette.stroke,
    "line-width": isZ ? 2 : isO ? 2.2 : 1.3,
    "line-opacity": op.line,
    ...(isZ ? { "line-dasharray": [3, 2] } : isO ? { "line-dasharray": [4, 3] } : {}),
  };
  const out: Array<{ readonly spec: Record<string, unknown>; readonly underLabel: boolean }> = [
    {
      underLabel: true,
      spec: { id: `${srcId}-fill`, type: "fill", source: srcId, filter: POLY_FILTER, paint: fillPaint },
    },
    {
      underLabel: true,
      spec: { id: `${srcId}-line`, type: "line", source: srcId, filter: LINE_FILTER, paint: linePaint },
    },
  ];
  if (isZ || isO) out.push(buildOverlayPointSpec(srcId, layer, op.circle));
  return out;
}

function applyPrimaryPointOpacity(
  setP: (id: string, prop: string, value: unknown) => void,
  id: string,
  options: { readonly viz: VisualizationPreset | null; readonly op: number },
): void {
  const { viz, op } = options;
  if (id.endsWith("-clusters")) {
    setP(id, "circle-opacity", op);
    setP(id, "circle-stroke-opacity", op);
  } else if (id.endsWith("-cluster-count")) {
    setP(id, "text-opacity", op);
  } else if (id.endsWith("-point-halo")) {
    setP(id, "circle-opacity", ["case", IS_ALERT, 0.34 * op, IS_SEL, 0.34 * op, 0.2 * op]);
  } else if (id.endsWith("-point")) {
    const cOp =
      viz?.kind === "heatmap"
        ? ["case", IS_SEL, 0.95 * op, 0.35 * op]
        : viz?.kind === "cluster"
          ? op
          : ["case", IS_GHOST, 0.16 * op, 0.94 * op];
    setP(id, "circle-opacity", cOp);
    setP(id, "circle-stroke-opacity", viz?.kind === "cluster" ? op : ["case", IS_GHOST, 0.28 * op, op]);
  }
}

export function applyPrimaryLayerOpacity(
  map: MapLayerPaintTarget,
  layerIds: readonly string[],
  options: { readonly viz: VisualizationPreset | null; readonly opacity: number },
): void {
  const op = clampLayerOpacity(options.opacity);
  const viz = options.viz;
  const setP = (id: string, prop: string, value: unknown) => {
    if (map.getLayer?.(id)) map.setPaintProperty?.(id, prop, value);
  };
  for (const id of layerIds) {
    if (id.endsWith("-fill")) {
      const base =
        viz && "opacity" in viz && viz.opacity !== undefined
          ? viz.opacity
          : viz?.kind === "proportional-symbol"
            ? 0.36
            : 0.76;
      setP(id, "fill-opacity", ["case", IS_GHOST, 0.16 * op, IS_SEL, 0.92 * op, base * op]);
    } else if (id.endsWith("-outline")) {
      setP(id, "line-opacity", ["case", IS_GHOST, 0.32 * op, 0.92 * op]);
    } else if (id.endsWith("-selected-halo")) {
      setP(id, "line-opacity", op);
    } else if (id.endsWith("-extrusion")) {
      setP(id, "fill-extrusion-opacity", (viz?.kind === "extrusion" ? (viz.opacity ?? 0.86) : 0.86) * op);
    } else if (id.endsWith("-heatmap")) {
      setP(id, "heatmap-opacity", op);
    } else {
      applyPrimaryPointOpacity(setP, id, { viz, op });
    }
  }
}

export function syncOverlayAndPrimaryOrder(
  map: MapLayerOrderTarget,
  layers: readonly TocLayerInput[],
  primaryLayerIds: readonly string[],
): void {
  if (typeof map.moveLayer !== "function" || !layers.length) return;
  const before = findFirstLabelLayerId(map);
  const move = (id: string, beforeId?: string) => {
    if (map.getLayer?.(id)) map.moveLayer?.(id, beforeId);
  };
  const primaryUnder = primaryLayerIds.filter((id) => UNDER_LABEL_RE.test(id));
  const primaryAbove = primaryLayerIds.filter((id) => !UNDER_LABEL_RE.test(id));
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const layer = layers[i];
    const ids = layer.kind === "primary" ? primaryUnder : [`honua-ctx-${layer.id}-fill`, `honua-ctx-${layer.id}-line`];
    for (const id of ids) move(id, before);
  }
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const layer = layers[i];
    const ids = layer.kind === "primary" ? primaryAbove : [`honua-ctx-${layer.id}-point`];
    for (const id of ids) move(id);
  }
  for (const id of ["honua-draw-src-fill", "honua-draw-src-line", "honua-draw-src-pts"]) move(id);
}

export function geometryForPreset(geom: Geometry, viz: VisualizationPreset | null): Geometry {
  if (!viz) return geom;
  if (
    (viz.kind === "proportional-symbol" || viz.kind === "heatmap" || viz.kind === "cluster") &&
    (geom.type === "Polygon" || geom.type === "MultiPolygon")
  ) {
    const centroid = computeGeometryCentroid(geom);
    if (centroid) return { type: "Point", coordinates: centroid };
  }
  return geom;
}

export function applyMapCameraState(
  map: MapCameraTarget,
  cam: MapCameraInput,
  options: { readonly reducedMotion: boolean; readonly padding: number | MapCameraPadding },
): void {
  const dur = options.reducedMotion || cam.duration === 0 ? 0 : (cam.duration ?? 550);
  if (cam.bounds) {
    map.fitBounds?.(
      [
        [cam.bounds[0], cam.bounds[1]],
        [cam.bounds[2], cam.bounds[3]],
      ],
      { padding: options.padding, maxZoom: cam.zoom ?? 15, duration: dur },
    );
    return;
  }
  const target: Record<string, unknown> = {
    ...(cam.center ? { center: [cam.center[0], cam.center[1]] } : {}),
    ...(cam.zoom !== undefined ? { zoom: cam.zoom } : {}),
    ...(cam.pitch !== undefined ? { pitch: cam.pitch } : {}),
    ...(cam.bearing !== undefined ? { bearing: cam.bearing } : {}),
  };
  if (dur === 0) {
    if (map.jumpTo) map.jumpTo(target);
    else map.easeTo?.({ ...target, duration: 0 });
  } else {
    const anim = { ...target, duration: dur };
    if (map.flyTo) map.flyTo(anim);
    else map.easeTo?.(anim);
  }
}
