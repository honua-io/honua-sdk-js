import type { BBox } from "geojson";

const IMAGERY_SOURCE_ID = "honua-coastal-imagery-src";
const IMAGERY_LAYER_ID = "honua-coastal-imagery-layer";

export interface MapLibreRuntime {
  getSource?: (id: string) => { updateImage?: (opts: { url: string; coordinates: number[][] }) => void } | undefined;
  addSource?: (id: string, spec: Record<string, unknown>) => void;
  removeSource?: (id: string) => void;
  getLayer?: (id: string) => unknown;
  addLayer?: (spec: Record<string, unknown>, beforeId?: string) => void;
  removeLayer?: (id: string) => void;
  setPaintProperty?: (id: string, prop: string, value: unknown) => void;
  getStyle?: () => { layers?: Array<{ id: string }> };
  on?: (event: string, fn: (ev: { lngLat: { lng: number; lat: number } }) => void) => void;
}

export interface ImageryLayerState {
  readonly enabled: "on" | "off";
  readonly opacity: number;
  readonly objectUrl: string | null;
  readonly bbox: BBox | null;
}

export function syncImageryLayer(map: MapLibreRuntime | null, layer: ImageryLayerState): void {
  if (!map) return;
  if (layer.enabled === "off" || !layer.objectUrl || !layer.bbox) {
    if (map.getLayer?.(IMAGERY_LAYER_ID)) map.removeLayer?.(IMAGERY_LAYER_ID);
    if (map.getSource?.(IMAGERY_SOURCE_ID)) map.removeSource?.(IMAGERY_SOURCE_ID);
    return;
  }

  const [w, s, e, n] = layer.bbox;
  const coordinates = [
    [w, n],
    [e, n],
    [e, s],
    [w, s],
  ];
  const existing = map.getSource?.(IMAGERY_SOURCE_ID);
  if (existing?.updateImage) {
    existing.updateImage({ url: layer.objectUrl, coordinates });
  } else {
    if (map.getLayer?.(IMAGERY_LAYER_ID)) map.removeLayer?.(IMAGERY_LAYER_ID);
    if (map.getSource?.(IMAGERY_SOURCE_ID)) map.removeSource?.(IMAGERY_SOURCE_ID);
    map.addSource?.(IMAGERY_SOURCE_ID, { type: "image", url: layer.objectUrl, coordinates });
  }

  if (!map.getLayer?.(IMAGERY_LAYER_ID)) {
    const firstVector = (map.getStyle?.()?.layers ?? []).find((entry) => entry.id.startsWith("honua-"))?.id;
    map.addLayer?.(
      {
        id: IMAGERY_LAYER_ID,
        type: "raster",
        source: IMAGERY_SOURCE_ID,
        paint: { "raster-opacity": layer.opacity, "raster-fade-duration": 180 },
      },
      firstVector,
    );
  } else {
    map.setPaintProperty?.(IMAGERY_LAYER_ID, "raster-opacity", layer.opacity);
  }
}
