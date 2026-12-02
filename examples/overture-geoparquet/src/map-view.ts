import "maplibre-gl/dist/maplibre-gl.css";
import "../../shared/maplibre-vite-worker.js";

import * as maplibregl from "maplibre-gl";

import { mountHonuaMapControls } from "../../shared/honua-controls.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { createOfflineBasemapStyle } from "../../shared/offline-basemap.js";
import { type MapCameraSnapshot, bindViewportQuery, readCamera } from "../../shared/viewport-query.js";
import type { Bbox, OverturePlaceRow } from "./types.js";

export interface OvertureMapOptions {
  readonly container: HTMLElement;
  readonly initialAoi: Bbox;
  readonly onViewportBbox: (bbox: Bbox) => void;
}

export interface OvertureMapHandle {
  readonly updatePlaces: (rows: readonly OverturePlaceRow[], aoi: Bbox) => void;
  readonly viewportQueryCount: () => number;
  readonly getCamera: () => MapCameraSnapshot;
  readonly dispose: () => void;
}

const AOI_SOURCE_ID = "overture-aoi";
const PLACES_SOURCE_ID = "overture-places";

function aoiCenter(aoi: Bbox): [number, number] {
  return [(aoi[0] + aoi[2]) / 2, (aoi[1] + aoi[3]) / 2];
}

function ensureLayers(map: maplibregl.Map): void {
  if (!map.getSource(AOI_SOURCE_ID)) {
    map.addSource(AOI_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "overture-aoi-outline",
      type: "line",
      source: AOI_SOURCE_ID,
      paint: { "line-color": "#38bdf8", "line-width": 2, "line-dasharray": [3, 2] },
    });
  }
  if (!map.getSource(PLACES_SOURCE_ID)) {
    map.addSource(PLACES_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "overture-places-circle",
      type: "circle",
      source: PLACES_SOURCE_ID,
      paint: {
        "circle-radius": 6,
        "circle-color": "#f59e0b",
        "circle-stroke-color": "#0b1021",
        "circle-stroke-width": 2,
      },
    });
  }
}

function setSourceFeatures(map: maplibregl.Map, sourceId: string, features: readonly Record<string, unknown>[]): void {
  const source = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
  if (!source) return;
  void source.setData({
    type: "FeatureCollection",
    features,
  } as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0]);
}

function syncPlaces(map: maplibregl.Map, rows: readonly OverturePlaceRow[], aoi: Bbox): void {
  ensureLayers(map);
  setSourceFeatures(map, AOI_SOURCE_ID, [
    {
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [aoi[0], aoi[1]],
            [aoi[2], aoi[1]],
            [aoi[2], aoi[3]],
            [aoi[0], aoi[3]],
            [aoi[0], aoi[1]],
          ],
        ],
      },
    },
  ]);
  setSourceFeatures(
    map,
    PLACES_SOURCE_ID,
    rows.map((row) => ({
      type: "Feature",
      properties: { id: row.id, name: row.name, category: row.category, confidence: row.confidence },
      geometry: { type: "Point", coordinates: [row.longitude, row.latitude] },
    })),
  );
}

interface PendingPlaces {
  readonly rows: readonly OverturePlaceRow[];
  readonly aoi: Bbox;
}

/** Mount an interactive MapLibre map with Honua controls and viewport AOI synchronization. */
export function createOvertureMap(options: OvertureMapOptions): OvertureMapHandle {
  const center = aoiCenter(options.initialAoi);
  const map = new maplibregl.Map({
    container: options.container,
    style: createOfflineBasemapStyle({ theme: "dark", backgroundColor: "#0c1722" }),
    center,
    zoom: 9.8,
    attributionControl: { compact: true },
  });
  const controls = mountHonuaMapControls(map, {
    container: options.container,
    attribution: "Honua Overture GeoParquet",
    initialCenter: center,
    initialZoom: 9.8,
    onMapError: (targetMap) => attachMapErrorStatus(targetMap),
  });
  const viewport = bindViewportQuery(map, {
    debounceMs: 220,
    onViewport: ({ bbox }) => options.onViewportBbox(bbox),
  });
  let loaded = false;
  let pending: PendingPlaces = { rows: [], aoi: options.initialAoi };
  map.on("load", () => {
    loaded = true;
    syncPlaces(map, pending.rows, pending.aoi);
  });
  return {
    updatePlaces: (rows, aoi) => {
      pending = { rows, aoi };
      if (loaded) syncPlaces(map, rows, aoi);
    },
    viewportQueryCount: () => viewport.queryCount(),
    getCamera: () => readCamera(map),
    dispose: () => {
      viewport.dispose();
      controls.dispose();
      map.remove();
    },
  };
}
