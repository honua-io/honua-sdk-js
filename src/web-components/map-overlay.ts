/**
 * GeoJSON overlays the panels draw on a MapLibre map: a route, a travel-time
 * area, or a session layer. One GeoJSON source per overlay with a fill, line
 * and circle layer, each limited to its geometry type, so mixed collections
 * draw without the caller choosing a layer type.
 */

/** The subset of a MapLibre `Map` an overlay needs. Any MapLibre map satisfies it. */
export interface HonuaOverlayMap {
  addSource?(id: string, source: unknown): void;
  getSource?(id: string): unknown;
  removeSource?(id: string): void;
  addLayer?(layer: unknown, beforeId?: string): void;
  getLayer?(id: string): unknown;
  removeLayer?(id: string): void;
  setLayoutProperty?(layerId: string, name: string, value: unknown): void;
  setPaintProperty?(layerId: string, name: string, value: unknown): void;
}

/** Paint for one overlay, as CSS colors. */
export interface HonuaOverlayPaint {
  readonly color: string;
  readonly fillOpacity?: number;
  readonly lineWidth?: number;
  readonly circleRadius?: number;
}

const GEOMETRY_KINDS = ["fill", "line", "circle"] as const;
type OverlayLayerKind = (typeof GEOMETRY_KINDS)[number];

const GEOMETRY_FILTERS: Readonly<Record<OverlayLayerKind, unknown>> = {
  fill: ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false],
  line: ["match", ["geometry-type"], ["LineString", "MultiLineString", "Polygon", "MultiPolygon"], true, false],
  circle: ["match", ["geometry-type"], ["Point", "MultiPoint"], true, false],
};

/**
 * Style layer ids of an overlay. The fill layer reuses the overlay id, so a
 * layer-list entry with that id toggles the overlay through the map runtime.
 */
export function overlayLayerIds(id: string): readonly string[] {
  return GEOMETRY_KINDS.map((kind) => overlayLayerId(id, kind));
}

function overlayLayerId(id: string, kind: OverlayLayerKind): string {
  return kind === "fill" ? id : `${id}:${kind}`;
}

function overlayLayer(id: string, kind: OverlayLayerKind, paint: HonuaOverlayPaint): Record<string, unknown> {
  const paintByKind: Readonly<Record<OverlayLayerKind, Record<string, unknown>>> = {
    fill: { "fill-color": paint.color, "fill-opacity": paint.fillOpacity ?? 0.2 },
    line: { "line-color": paint.color, "line-width": paint.lineWidth ?? 2 },
    circle: { "circle-color": paint.color, "circle-radius": paint.circleRadius ?? 5 },
  };
  return {
    id: overlayLayerId(id, kind),
    type: kind,
    source: id,
    filter: GEOMETRY_FILTERS[kind],
    paint: paintByKind[kind],
  };
}

/** Draw or replace a GeoJSON overlay. Returns false when the map cannot draw overlays. */
export function showGeoJsonOverlay(
  map: HonuaOverlayMap | undefined,
  id: string,
  data: unknown,
  paint: HonuaOverlayPaint,
): boolean {
  if (!map?.addSource || !map.addLayer || !map.getSource) return false;
  const existing = map.getSource(id) as { setData?(data: unknown): void } | undefined;
  if (existing?.setData) {
    existing.setData(data);
    return true;
  }
  map.addSource(id, { type: "geojson", data });
  for (const kind of GEOMETRY_KINDS) map.addLayer(overlayLayer(id, kind, paint));
  return true;
}

/** Show or hide every style layer of an overlay. */
export function setOverlayVisibility(map: HonuaOverlayMap | undefined, id: string, visible: boolean): void {
  for (const layerId of overlayLayerIds(id)) {
    if (map?.getLayer?.(layerId)) map.setLayoutProperty?.(layerId, "visibility", visible ? "visible" : "none");
  }
}

/** Remove an overlay's style layers and source when present. */
export function removeGeoJsonOverlay(map: HonuaOverlayMap | undefined, id: string): void {
  if (!map) return;
  for (const layerId of overlayLayerIds(id)) {
    if (map.getLayer?.(layerId)) map.removeLayer?.(layerId);
  }
  if (map.getSource?.(id)) map.removeSource?.(id);
}
