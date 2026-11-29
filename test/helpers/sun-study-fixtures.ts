import { vi } from "vitest";

import type { ShadowBuildingCollection } from "../../src/scene-workspace/sun-shadows.js";
import type { MapLibreSunStudyTarget } from "../../src/scene-workspace/sun-study-maplibre.js";

export const HONOLULU = { longitude: -157.8583, latitude: 21.3069 };

/** A 20 m by 20 m footprint centred near `HONOLULU`, as a closed ring. */
export function squareFootprint(center = HONOLULU, halfSideMeters = 10): [number, number][] {
  const dLat = halfSideMeters / 111_320;
  const dLon = halfSideMeters / (111_320 * Math.cos((center.latitude * Math.PI) / 180));
  const { longitude: x, latitude: y } = center;
  return [
    [x - dLon, y - dLat],
    [x + dLon, y - dLat],
    [x + dLon, y + dLat],
    [x - dLon, y + dLat],
    [x - dLon, y - dLat],
  ];
}

export function towers(count: number, height = 30): ShadowBuildingCollection {
  return {
    type: "FeatureCollection",
    features: Array.from({ length: count }, (_, index) => ({
      properties: { height, min_height: 0 },
      geometry: {
        type: "Polygon",
        coordinates: [squareFootprint({ longitude: HONOLULU.longitude + index * 0.001, latitude: HONOLULU.latitude })],
      },
    })),
  };
}

export type FakeSunMap = MapLibreSunStudyTarget & {
  readonly sources: Map<string, { data: unknown; setData(data: unknown): void }>;
  readonly layers: Map<string, { layer: Record<string, unknown>; beforeId?: string }>;
  readonly setLight: ReturnType<typeof vi.fn<MapLibreSunStudyTarget["setLight"]>>;
};

export function fakeSunMap(): FakeSunMap {
  const sources = new Map<string, { data: unknown; setData(data: unknown): void }>();
  const layers = new Map<string, { layer: Record<string, unknown>; beforeId?: string }>();
  return {
    sources,
    layers,
    setLight: vi.fn<MapLibreSunStudyTarget["setLight"]>(),
    getSource: (id) => sources.get(id),
    addSource: (id, source) => {
      const entry = { data: source.data, setData: (data: unknown) => Object.assign(entry, { data }) };
      sources.set(id, entry);
    },
    getLayer: (id) => layers.get(id),
    addLayer: (layer, beforeId) => layers.set(String(layer.id), { layer, ...(beforeId ? { beforeId } : {}) }),
    removeLayer: (id) => layers.delete(id),
    removeSource: (id) => sources.delete(id),
  };
}
