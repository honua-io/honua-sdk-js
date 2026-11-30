import type {
  HonuaControllerAdapter,
  HonuaTemporaryAnnotation,
  HonuaTemporaryOverlay,
  HonuaViewport,
} from "../../src/app-controller/index.js";
import type { RuntimeLayerSpecification, RuntimeLayerUpdate } from "../../src/runtime/index.js";
import type { HonuaStyleSpecification } from "../../src/style/index.js";

/** A renderer stand-in that keeps the style, overlays and notes the controller hands it. */
export interface RecordingAdapter extends HonuaControllerAdapter {
  readonly overlays: Map<string, HonuaTemporaryOverlay>;
  readonly annotations: Map<string, HonuaTemporaryAnnotation>;
  readonly style: HonuaStyleSpecification;
}

export const PARCEL_FILL: RuntimeLayerSpecification = {
  id: "parcels-fill",
  type: "fill",
  source: "parcels",
  paint: { "fill-color": "#cccccc" },
} as RuntimeLayerSpecification;

function updateLayerIn(style: HonuaStyleSpecification, layerId: string, update: RuntimeLayerUpdate): void {
  const layers = style.layers as RuntimeLayerSpecification[];
  const index = layers.findIndex((layer) => layer.id === layerId);
  if (index === -1) throw new Error(`no layer ${layerId}`);
  const { order: _order, ...rest } = update;
  layers[index] = { ...layers[index], ...rest } as RuntimeLayerSpecification;
}

export function createRecordingAdapter(): RecordingAdapter {
  const style = {
    version: 8,
    sources: { parcels: { type: "geojson", data: { type: "FeatureCollection", features: [] } } },
    layers: [structuredClone(PARCEL_FILL)],
  } as unknown as HonuaStyleSpecification;
  const overlays = new Map<string, HonuaTemporaryOverlay>();
  const annotations = new Map<string, HonuaTemporaryAnnotation>();
  let viewport: HonuaViewport = { center: [-157.85, 21.3], zoom: 11 };
  return {
    style,
    overlays,
    annotations,
    getStyle: () => style,
    getViewport: () => viewport,
    setViewport: (next) => {
      viewport = { ...viewport, ...next };
    },
    addLayer: (layer) => (style.layers as RuntimeLayerSpecification[]).push(structuredClone(layer)),
    updateLayer: (layerId, update) => updateLayerIn(style, layerId, update),
    setLayerPaint: (layerId, paint) => updateLayerIn(style, layerId, { paint } as RuntimeLayerUpdate),
    removeLayer: (layerId) => {
      const layers = style.layers as RuntimeLayerSpecification[];
      const index = layers.findIndex((layer) => layer.id === layerId);
      if (index !== -1) layers.splice(index, 1);
      return index !== -1;
    },
    moveLayer: (layerId) => {
      const layers = style.layers as RuntimeLayerSpecification[];
      const index = layers.findIndex((layer) => layer.id === layerId);
      layers.push(...layers.splice(index, 1));
    },
    removeSource: (sourceId) => {
      delete (style.sources as Record<string, unknown>)[sourceId];
      return [];
    },
    addOverlay: (overlay) => overlays.set(overlay.id, overlay),
    removeOverlay: (id) => overlays.delete(id),
    addAnnotation: (annotation) => annotations.set(annotation.id, annotation),
    removeAnnotation: (id) => annotations.delete(id),
  };
}
