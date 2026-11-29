/**
 * Overlay styling for the dashboard panels on top of `map-overlay.ts`: a route,
 * a travel-time area, or a session layer. A GeoJSON overlay gets a fill, line
 * and circle layer, each limited to its geometry type, so mixed collections
 * draw without the caller choosing a layer type. A PMTiles overlay gets those
 * three layers per source layer, or one raster layer. Drawing reports a map
 * that rejects the overlay; layers can be shown, hidden, faded and raised.
 */

import {
  type GeoJsonOverlay,
  type HonuaOverlayMap,
  type OverlayLayer,
  drawOverlay,
  removeGeoJsonOverlay,
} from "./map-overlay.js";

export type { GeoJsonOverlay } from "./map-overlay.js";

/** The map surface a panel overlay needs beyond drawing: visibility, opacity and order. Any MapLibre map satisfies it. */
export interface HonuaPanelOverlayMap extends HonuaOverlayMap {
  setLayoutProperty?(layerId: string, name: string, value: unknown): void;
  setPaintProperty?(layerId: string, name: string, value: unknown): void;
  moveLayer?(layerId: string, beforeId?: string): void;
}

/** Paint for one overlay, as CSS colors. */
export interface HonuaOverlayPaint {
  readonly color: string;
  readonly fillOpacity?: number;
  readonly lineWidth?: number;
  readonly circleRadius?: number;
}

const VECTOR_KINDS = ["fill", "line", "circle"] as const;
type VectorKind = (typeof VECTOR_KINDS)[number];

const POLYGON_TYPES = ["Polygon", "MultiPolygon"];

function geometryTypeFilter(types: readonly string[]): unknown {
  return ["match", ["geometry-type"], types, true, false];
}

const GEOMETRY_FILTERS: Readonly<Record<VectorKind, unknown>> = {
  fill: geometryTypeFilter(POLYGON_TYPES),
  line: geometryTypeFilter(["LineString", "MultiLineString", ...POLYGON_TYPES]),
  circle: geometryTypeFilter(["Point", "MultiPoint"]),
};

const DEFAULT_FILL_OPACITY = 0.2;
const DEFAULT_LINE_WIDTH_PX = 2;
const DEFAULT_CIRCLE_RADIUS_PX = 5;

const OPACITY_PROPERTIES: Readonly<Record<string, string>> = {
  fill: "fill-opacity",
  line: "line-opacity",
  circle: "circle-opacity",
  raster: "raster-opacity",
};

function vectorPaint(kind: VectorKind, paint: HonuaOverlayPaint): Record<string, unknown> {
  switch (kind) {
    case "fill":
      return { "fill-color": paint.color, "fill-opacity": paint.fillOpacity ?? DEFAULT_FILL_OPACITY };
    case "line":
      return { "line-color": paint.color, "line-width": paint.lineWidth ?? DEFAULT_LINE_WIDTH_PX };
    case "circle":
      return { "circle-color": paint.color, "circle-radius": paint.circleRadius ?? DEFAULT_CIRCLE_RADIUS_PX };
  }
}

/**
 * The overlay's style layers. The first layer reuses the overlay id, so a
 * layer-list entry with that id toggles the overlay through the map runtime.
 */
function vectorOverlay(
  id: string,
  sourceLayers: readonly (string | undefined)[],
  paint: HonuaOverlayPaint = { color: "" },
): GeoJsonOverlay {
  const layers = sourceLayers.flatMap((sourceLayer, layerIndex) =>
    VECTOR_KINDS.map(
      (kind, kindIndex): OverlayLayer => ({
        id: layerIndex === 0 && kindIndex === 0 ? id : [id, sourceLayer, kind].filter(Boolean).join(":"),
        type: kind,
        ...(sourceLayer ? { "source-layer": sourceLayer } : {}),
        filter: GEOMETRY_FILTERS[kind],
        paint: vectorPaint(kind, paint),
      }),
    ),
  );
  return { sourceId: id, layers };
}

/** True when the map can draw overlays (adds sources and style layers). */
export function canDrawOverlay(
  map: HonuaPanelOverlayMap | undefined,
): map is Required<Pick<HonuaPanelOverlayMap, "addSource" | "addLayer" | "getSource">> & HonuaPanelOverlayMap {
  return (
    typeof map?.addSource === "function" && typeof map.addLayer === "function" && typeof map.getSource === "function"
  );
}

/** A GeoJSON overlay: its source id (also the first style layer id), data and paint. */
export interface HonuaGeoJsonOverlay {
  readonly id: string;
  readonly data: unknown;
  readonly paint: HonuaOverlayPaint;
}

/**
 * Draw or replace a GeoJSON overlay. Returns what it drew, or `undefined` when
 * the map cannot draw overlays; throws when the map rejects the overlay.
 */
export function showGeoJsonOverlay(
  map: HonuaPanelOverlayMap | undefined,
  { id, data, paint }: HonuaGeoJsonOverlay,
): GeoJsonOverlay | undefined {
  if (!canDrawOverlay(map)) return undefined;
  const overlay = vectorOverlay(id, [undefined], paint);
  const existing = map.getSource(id) as { setData?(data: unknown): void } | undefined;
  if (existing?.setData) existing.setData(data);
  else drawOverlay(map, overlay, { type: "geojson", data });
  return overlay;
}

/** A tile archive overlay; `vectorLayers` names the source layers a vector archive draws. */
export interface HonuaTileOverlay {
  readonly id: string;
  readonly url: string;
  readonly tileType: "vector" | "raster";
  readonly vectorLayers?: readonly string[];
  readonly paint: HonuaOverlayPaint;
}

/**
 * Draw a PMTiles (or other TileJSON) archive. Returns what it drew, or
 * `undefined` when the map cannot draw overlays. A vector archive without
 * source layers is refused, since it would draw nothing.
 */
export function showTileOverlay(
  map: HonuaPanelOverlayMap | undefined,
  { id, url, tileType, vectorLayers = [], paint }: HonuaTileOverlay,
): GeoJsonOverlay | undefined {
  if (!canDrawOverlay(map)) return undefined;
  if (tileType === "vector" && vectorLayers.length === 0) {
    throw new RangeError("A vector tile archive needs at least one source layer to draw.");
  }
  const overlay: GeoJsonOverlay =
    tileType === "raster" ? { sourceId: id, layers: [{ id, type: "raster" }] } : vectorOverlay(id, vectorLayers, paint);
  drawOverlay(map, overlay, { type: tileType, url });
  return overlay;
}

/** Remove a GeoJSON overlay drawn by {@link showGeoJsonOverlay}, given only its id. */
export function removePanelGeoJsonOverlay(map: HonuaPanelOverlayMap | undefined, id: string): void {
  if (map) removeGeoJsonOverlay(map, vectorOverlay(id, [undefined]));
}

/** Show every style layer of an overlay. */
export function showOverlay(map: HonuaPanelOverlayMap | undefined, overlay: GeoJsonOverlay): void {
  setOverlayLayout(map, overlay, "visible");
}

/** Hide every style layer of an overlay. */
export function hideOverlay(map: HonuaPanelOverlayMap | undefined, overlay: GeoJsonOverlay): void {
  setOverlayLayout(map, overlay, "none");
}

function setOverlayLayout(
  map: HonuaPanelOverlayMap | undefined,
  overlay: GeoJsonOverlay,
  visibility: "visible" | "none",
): void {
  for (const layer of overlay.layers) {
    if (map?.getLayer?.(layer.id)) map.setLayoutProperty?.(layer.id, "visibility", visibility);
  }
}

/** Scale every style layer of an overlay to `opacity` in `[0, 1]` of its drawn paint opacity. */
export function setOverlayOpacity(
  map: HonuaPanelOverlayMap | undefined,
  overlay: GeoJsonOverlay,
  opacity: number,
): void {
  for (const layer of overlay.layers) {
    const property = OPACITY_PROPERTIES[layer.type];
    if (!property || !map?.getLayer?.(layer.id)) continue;
    const base = layer.paint?.[property];
    map.setPaintProperty?.(layer.id, property, (typeof base === "number" ? base : 1) * opacity);
  }
}

/** Move every style layer of an overlay to the top of the map, keeping their relative order. */
export function raiseOverlay(map: HonuaPanelOverlayMap | undefined, overlay: GeoJsonOverlay): void {
  for (const layer of overlay.layers) {
    if (map?.getLayer?.(layer.id)) map.moveLayer?.(layer.id);
  }
}
