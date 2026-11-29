/**
 * GeoJSON overlays that elements draw on a bound MapLibre map. Overlays are
 * cosmetic: on a stub without style access, or when the style rejects a
 * mutation, they are skipped and the element's own state is unaffected.
 *
 * @module
 */

/**
 * Minimal duck-typed subset of `maplibre-gl.Map` that elements draw GeoJSON
 * overlays through: `<honua-measurement>`'s sketch and `<honua-locate-control>`'s
 * position marker and accuracy ring. Any MapLibre `Map` satisfies it.
 */
export interface HonuaOverlayMap {
  addSource?(id: string, source: unknown): void;
  getSource?(id: string): unknown;
  addLayer?(layer: unknown, beforeId?: string): void;
  getLayer?(id: string): unknown;
  removeLayer?(id: string): void;
  removeSource?(id: string): void;
}

/** One overlay layer; `source` is filled in with the overlay's source id. */
export interface OverlayLayer {
  readonly id: string;
  readonly type: string;
  readonly filter?: unknown;
  readonly paint?: Readonly<Record<string, unknown>>;
}

/** A GeoJSON source and the layers that draw it, bottom layer first. */
export interface GeoJsonOverlay {
  readonly sourceId: string;
  readonly layers: readonly OverlayLayer[];
}

/** Replaces the overlay source's data, or adds the source and its layers the first time. */
export function upsertGeoJsonOverlay(map: HonuaOverlayMap, overlay: GeoJsonOverlay, data: unknown): void {
  if (!map.addSource || !map.getSource) return;
  try {
    const existing = map.getSource(overlay.sourceId) as { setData?(data: unknown): void } | undefined;
    if (existing?.setData) {
      existing.setData(data);
      return;
    }
    map.addSource(overlay.sourceId, { type: "geojson", data });
    for (const layer of overlay.layers) map.addLayer?.({ ...layer, source: overlay.sourceId });
  } catch {
    // Overlay rendering is cosmetic; the element's state never depends on it.
  }
}

/** Removes the overlay's layers (topmost first) and then its source. */
export function removeGeoJsonOverlay(map: HonuaOverlayMap, overlay: GeoJsonOverlay): void {
  try {
    const drawn = [...overlay.layers].reverse().filter((layer) => map.getLayer?.(layer.id));
    for (const layer of drawn) map.removeLayer?.(layer.id);
    if (map.getSource?.(overlay.sourceId)) map.removeSource?.(overlay.sourceId);
  } catch {
    // Best-effort cleanup.
  }
}
