/**
 * Overlays the panels draw on a MapLibre map: a route, a travel-time area, or
 * a session layer. A GeoJSON overlay is one source with a fill, line and
 * circle layer, each limited to its geometry type, so mixed collections draw
 * without the caller choosing a layer type. A PMTiles overlay is one vector
 * source with those three layers per source layer, or one raster layer.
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

/** One style layer an overlay added. */
export interface HonuaOverlayLayer {
  readonly id: string;
  readonly type: "fill" | "line" | "circle" | "raster";
  /** Paint opacity at full layer opacity. */
  readonly baseOpacity: number;
}

const VECTOR_KINDS = ["fill", "line", "circle"] as const;
type VectorKind = (typeof VECTOR_KINDS)[number];

const GEOMETRY_FILTERS: Readonly<Record<VectorKind, unknown>> = {
  fill: ["match", ["geometry-type"], ["Polygon", "MultiPolygon"], true, false],
  line: ["match", ["geometry-type"], ["LineString", "MultiLineString", "Polygon", "MultiPolygon"], true, false],
  circle: ["match", ["geometry-type"], ["Point", "MultiPoint"], true, false],
};

const DEFAULT_FILL_OPACITY = 0.2;

const OPACITY_PROPERTIES: Readonly<Record<HonuaOverlayLayer["type"], string>> = {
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
      return { "line-color": paint.color, "line-width": paint.lineWidth ?? 2 };
    case "circle":
      return { "circle-color": paint.color, "circle-radius": paint.circleRadius ?? 5 };
  }
}

/**
 * The style layers of an overlay. The first layer reuses the overlay id, so a
 * layer-list entry with that id toggles the overlay through the map runtime.
 */
function vectorLayers(
  id: string,
  sourceLayers: readonly (string | undefined)[],
  paint?: HonuaOverlayPaint,
): HonuaOverlayLayer[] {
  return sourceLayers.flatMap((sourceLayer, layerIndex) =>
    VECTOR_KINDS.map((kind, kindIndex) => ({
      id: layerIndex === 0 && kindIndex === 0 ? id : [id, sourceLayer, kind].filter(Boolean).join(":"),
      type: kind,
      baseOpacity: kind === "fill" ? (paint?.fillOpacity ?? DEFAULT_FILL_OPACITY) : 1,
    })),
  );
}

function addVectorLayers(
  map: HonuaOverlayMap,
  id: string,
  sourceLayers: readonly (string | undefined)[],
  paint: HonuaOverlayPaint,
): readonly HonuaOverlayLayer[] {
  const layers = vectorLayers(id, sourceLayers, paint);
  layers.forEach((layer, index) => {
    const sourceLayer = sourceLayers[Math.floor(index / VECTOR_KINDS.length)];
    map.addLayer?.({
      id: layer.id,
      type: layer.type,
      source: id,
      ...(sourceLayer ? { "source-layer": sourceLayer } : {}),
      filter: GEOMETRY_FILTERS[layer.type as VectorKind],
      paint: vectorPaint(layer.type as VectorKind, paint),
    });
  });
  return layers;
}

function canDraw(
  map: HonuaOverlayMap | undefined,
): map is Required<Pick<HonuaOverlayMap, "addSource" | "addLayer" | "getSource">> & HonuaOverlayMap {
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

/** Draw or replace a GeoJSON overlay. Returns its style layers, or none when the map cannot draw overlays. */
export function showGeoJsonOverlay(
  map: HonuaOverlayMap | undefined,
  overlay: HonuaGeoJsonOverlay,
): readonly HonuaOverlayLayer[] {
  if (!canDraw(map)) return [];
  const { id, data, paint } = overlay;
  const existing = map.getSource(id) as { setData?(data: unknown): void } | undefined;
  if (existing?.setData) {
    existing.setData(data);
    return vectorLayers(id, [undefined], paint);
  }
  return drawAtomically(map, { id, layers: vectorLayers(id, [undefined], paint) }, () => {
    map.addSource(id, { type: "geojson", data });
    addVectorLayers(map, id, [undefined], paint);
  });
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
 * Draw a PMTiles (or other TileJSON) archive. Returns its style layers, or none
 * when the map cannot draw overlays. A vector archive without source layers is
 * refused, since it would draw nothing.
 */
export function showTileOverlay(
  map: HonuaOverlayMap | undefined,
  overlay: HonuaTileOverlay,
): readonly HonuaOverlayLayer[] {
  if (!canDraw(map)) return [];
  const { id, url, tileType, paint } = overlay;
  const sourceLayers = overlay.vectorLayers ?? [];
  if (tileType === "vector" && sourceLayers.length === 0) {
    throw new RangeError("A vector tile archive needs at least one source layer to draw.");
  }
  const layers: readonly HonuaOverlayLayer[] =
    tileType === "raster" ? [{ id, type: "raster", baseOpacity: 1 }] : vectorLayers(id, sourceLayers, paint);
  return drawAtomically(map, { id, layers }, () => {
    map.addSource(id, { type: tileType, url });
    if (tileType === "raster") map.addLayer({ id, type: "raster", source: id });
    else addVectorLayers(map, id, sourceLayers, paint);
  });
}

/** Run `draw`; when the map rejects any part, remove what was added and rethrow. */
function drawAtomically(
  map: HonuaOverlayMap,
  overlay: { readonly id: string; readonly layers: readonly HonuaOverlayLayer[] },
  draw: () => void,
): readonly HonuaOverlayLayer[] {
  const { id, layers } = overlay;
  try {
    draw();
    return layers;
  } catch (error) {
    removeOverlay(map, id, layers);
    throw error;
  }
}

/** Remove the layers an overlay added, then its source. */
export function removeOverlay(
  map: HonuaOverlayMap | undefined,
  id: string,
  layers: readonly HonuaOverlayLayer[],
): void {
  if (!map) return;
  for (const layer of layers) {
    if (map.getLayer?.(layer.id)) map.removeLayer?.(layer.id);
  }
  if (map.getSource?.(id)) map.removeSource?.(id);
}

/** Remove a GeoJSON overlay drawn by {@link showGeoJsonOverlay}. */
export function removeGeoJsonOverlay(map: HonuaOverlayMap | undefined, id: string): void {
  removeOverlay(map, id, vectorLayers(id, [undefined]));
}

/** Show or hide every style layer of an overlay. */
export function setOverlayVisibility(
  map: HonuaOverlayMap | undefined,
  layers: readonly HonuaOverlayLayer[],
  visible: boolean,
): void {
  for (const layer of layers) {
    if (map?.getLayer?.(layer.id)) map.setLayoutProperty?.(layer.id, "visibility", visible ? "visible" : "none");
  }
}

/** Scale every style layer of an overlay to `opacity` in `[0, 1]`. */
export function setOverlayOpacity(
  map: HonuaOverlayMap | undefined,
  layers: readonly HonuaOverlayLayer[],
  opacity: number,
): void {
  for (const layer of layers) {
    if (map?.getLayer?.(layer.id)) {
      map.setPaintProperty?.(layer.id, OPACITY_PROPERTIES[layer.type], layer.baseOpacity * opacity);
    }
  }
}
