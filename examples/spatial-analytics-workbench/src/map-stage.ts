import "maplibre-gl/dist/maplibre-gl.css";
import "../../shared/maplibre-vite-worker.js";

import type { SpatialAggregationCell, SpatialAggregationSummaryValue } from "@honua/sdk-js/contract";
import * as maplibregl from "maplibre-gl";

import { mountHonuaMapControls } from "../../shared/honua-controls.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { createOfflineBasemapStyle } from "../../shared/offline-basemap.js";
import { mountSampleOnlineBasemap } from "../../shared/online-basemap.js";
import { type MapCameraSnapshot, bindViewportQuery, readCamera } from "../../shared/viewport-query.js";
import type { AnalyticsAoi, AnalyticsFeature } from "./types.js";

export interface AnalyticsMapStageOptions {
  readonly container: HTMLElement;
  readonly initialAoi: AnalyticsAoi;
  readonly onSelectFeature: (featureId: string) => void;
  readonly onViewportMove?: (bboxLabel: string) => void;
}

export interface AnalyticsMapStageHandle {
  readonly renderFeatures: (
    aoi: AnalyticsAoi,
    features: readonly AnalyticsFeature[],
    selectedId: string | undefined,
  ) => void;
  readonly renderAggregation: (
    aoi: AnalyticsAoi,
    cells: readonly SpatialAggregationCell[],
    totalCellCount: number,
  ) => void;
  readonly viewportQueryCount: () => number;
  readonly getCamera: () => MapCameraSnapshot;
  readonly dispose: () => void;
}

const AOI_SOURCE_ID = "analytics-aoi";
const CELLS_SOURCE_ID = "analytics-agg-cells";

function extentCenter(aoi: AnalyticsAoi): [number, number] {
  return [(aoi.extent.xmin + aoi.extent.xmax) / 2, (aoi.extent.ymin + aoi.extent.ymax) / 2];
}

function extentPolygon(extent: {
  readonly xmin: number;
  readonly ymin: number;
  readonly xmax: number;
  readonly ymax: number;
}): [number, number][][] {
  return [
    [
      [extent.xmin, extent.ymin],
      [extent.xmax, extent.ymin],
      [extent.xmax, extent.ymax],
      [extent.xmin, extent.ymax],
      [extent.xmin, extent.ymin],
    ],
  ];
}

function countSummary(summary: SpatialAggregationSummaryValue | undefined): number {
  return summary && "value" in summary && typeof summary.value === "number" ? summary.value : 0;
}

function createStageLayout(container: HTMLElement): { readonly mapHost: HTMLElement; readonly caption: HTMLElement } {
  container.replaceChildren();
  container.style.position = "relative";
  const mapHost = document.createElement("div");
  mapHost.className = "analytics-maplibre-host";
  mapHost.style.cssText = "position:absolute;inset:0;width:100%;height:100%;";
  const caption = document.createElement("div");
  caption.className = "map-caption";
  caption.style.cssText =
    "position:absolute;top:10px;left:10px;bottom:auto;height:auto;width:fit-content;max-width:calc(100% - 160px);z-index:3;pointer-events:none;background:rgba(11,25,40,0.88);color:#f1f5f9;border:1px solid rgba(148,210,224,0.3);border-radius:10px;padding:6px 10px;";
  container.append(mapHost, caption);
  return { mapHost, caption };
}

function ensureOverlaySources(map: maplibregl.Map): void {
  if (!map.getSource(AOI_SOURCE_ID)) {
    map.addSource(AOI_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "analytics-aoi-fill",
      type: "fill",
      source: AOI_SOURCE_ID,
      paint: { "fill-color": "#38bdf8", "fill-opacity": 0.12 },
    });
    map.addLayer({
      id: "analytics-aoi-outline",
      type: "line",
      source: AOI_SOURCE_ID,
      paint: { "line-color": "#38bdf8", "line-width": 2, "line-dasharray": [3, 2] },
    });
  }
  if (!map.getSource(CELLS_SOURCE_ID)) {
    map.addSource(CELLS_SOURCE_ID, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "analytics-cells-fill",
      type: "fill",
      source: CELLS_SOURCE_ID,
      paint: { "fill-color": "#f59e0b", "fill-opacity": ["coalesce", ["get", "opacity"], 0.4] },
    });
    map.addLayer({
      id: "analytics-cells-outline",
      type: "line",
      source: CELLS_SOURCE_ID,
      paint: { "line-color": "#fde68a", "line-width": 1.5 },
    });
  }
}

function buildMarkerButton(
  feature: AnalyticsFeature,
  selectedId: string | undefined,
  onSelect: (featureId: string) => void,
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "map-marker";
  button.dataset.risk = feature.risk;
  button.dataset.featureId = feature.id;
  button.dataset.selected = String(feature.id === selectedId);
  button.setAttribute("aria-label", `Open ${feature.title}`);
  button.setAttribute("aria-pressed", String(feature.id === selectedId));
  button.style.position = "static";
  button.style.transform = "none";
  const label = document.createElement("span");
  label.textContent = String(feature.score);
  button.append(label);
  button.addEventListener("click", () => onSelect(feature.id));
  return button;
}

function setGeoJsonData(map: maplibregl.Map, sourceId: string, features: readonly Record<string, unknown>[]): void {
  const source = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
  if (!source) return;
  void source.setData({
    type: "FeatureCollection",
    features,
  } as unknown as Parameters<maplibregl.GeoJSONSource["setData"]>[0]);
}

function syncOverlayLayers(map: maplibregl.Map, aoi: AnalyticsAoi, cells: readonly SpatialAggregationCell[]): void {
  ensureOverlaySources(map);
  setGeoJsonData(map, AOI_SOURCE_ID, [
    {
      type: "Feature",
      properties: { id: aoi.id },
      geometry: { type: "Polygon", coordinates: extentPolygon(aoi.extent) },
    },
  ]);
  const maxCount = Math.max(1, ...cells.map((cell) => countSummary(cell.summaries.totalIncidents)));
  const cellFeatures = cells.flatMap((cell) => {
    if (!cell.extent) return [];
    const count = countSummary(cell.summaries.totalIncidents);
    return [
      {
        type: "Feature",
        properties: { id: cell.id, count, opacity: 0.28 + Math.min(0.62, count / maxCount / 1.6) },
        geometry: { type: "Polygon", coordinates: extentPolygon(cell.extent) },
      },
    ];
  });
  setGeoJsonData(map, CELLS_SOURCE_ID, cellFeatures);
}

function updateCaption(caption: HTMLElement, title: string, subtitle: string): void {
  caption.replaceChildren();
  const strong = document.createElement("strong");
  strong.textContent = title;
  const span = document.createElement("span");
  span.textContent = subtitle;
  caption.append(strong, span);
}

function fitAoiBounds(map: maplibregl.Map, aoi: AnalyticsAoi): void {
  map.fitBounds(
    [
      [aoi.extent.xmin, aoi.extent.ymin],
      [aoi.extent.xmax, aoi.extent.ymax],
    ],
    { padding: 40, duration: 0, maxZoom: 13.5 },
  );
}

class AnalyticsMapStage implements AnalyticsMapStageHandle {
  readonly #map: maplibregl.Map;
  readonly #caption: HTMLElement;
  readonly #controls: ReturnType<typeof mountHonuaMapControls>;
  readonly #viewport: ReturnType<typeof bindViewportQuery>;
  readonly #onSelectFeature: (featureId: string) => void;
  #activeAoiId: string;
  #pendingAoi: AnalyticsAoi;
  #pendingCells: readonly SpatialAggregationCell[] = [];
  #styleReady = false;
  #markers: maplibregl.Marker[] = [];

  public constructor(options: AnalyticsMapStageOptions) {
    const { mapHost, caption } = createStageLayout(options.container);
    const initialCenter = extentCenter(options.initialAoi);
    this.#caption = caption;
    this.#onSelectFeature = options.onSelectFeature;
    this.#activeAoiId = options.initialAoi.id;
    this.#pendingAoi = options.initialAoi;
    this.#map = new maplibregl.Map({
      container: mapHost,
      style: createOfflineBasemapStyle({ theme: "dark", backgroundColor: "#0e1a24" }),
      center: initialCenter,
      zoom: 12.2,
      attributionControl: false,
    });
    const isOffline = new URLSearchParams(window.location.search).get("offline") === "1";
    if (!isOffline) {
      document.documentElement.dataset.theme = "dark";
      mountSampleOnlineBasemap(this.#map);
    }
    this.#controls = mountHonuaMapControls(this.#map, {
      container: mapHost,
      attribution: "OpenFreeMap © OpenMapTiles · OpenStreetMap · Honua Spatial Analytics",
      initialCenter,
      initialZoom: 12.2,
      theme: "dark",
      onMapError: (targetMap) => attachMapErrorStatus(targetMap),
    });
    this.#viewport = bindViewportQuery(this.#map, {
      debounceMs: 200,
      onViewport: ({ bbox }) => options.onViewportMove?.(bbox.map((v) => v.toFixed(3)).join(", ")),
    });
    this.#map.on("load", () => {
      this.#styleReady = true;
      syncOverlayLayers(this.#map, this.#pendingAoi, this.#pendingCells);
    });
  }

  public renderFeatures(
    aoi: AnalyticsAoi,
    features: readonly AnalyticsFeature[],
    selectedId: string | undefined,
  ): void {
    this.#syncAoi(aoi, []);
    this.#clearMarkers();
    for (const feature of features) {
      const button = buildMarkerButton(feature, selectedId, this.#onSelectFeature);
      this.#markers.push(new maplibregl.Marker({ element: button }).setLngLat([feature.x, feature.y]).addTo(this.#map));
    }
    updateCaption(this.#caption, aoi.title, `${features.length} linked result(s)`);
  }

  public renderAggregation(aoi: AnalyticsAoi, cells: readonly SpatialAggregationCell[], totalCellCount: number): void {
    this.#syncAoi(aoi, cells);
    this.#clearMarkers();
    updateCaption(this.#caption, aoi.title, `${cells.length} indexed cell(s) loaded; ${totalCellCount} available`);
  }

  public viewportQueryCount(): number {
    return this.#viewport.queryCount();
  }

  public getCamera(): MapCameraSnapshot {
    return readCamera(this.#map);
  }

  public dispose(): void {
    this.#clearMarkers();
    this.#viewport.dispose();
    this.#controls.dispose();
    this.#map.remove();
  }

  #syncAoi(aoi: AnalyticsAoi, cells: readonly SpatialAggregationCell[]): void {
    this.#pendingAoi = aoi;
    this.#pendingCells = cells;
    if (aoi.id !== this.#activeAoiId) {
      this.#activeAoiId = aoi.id;
      fitAoiBounds(this.#map, aoi);
    }
    if (this.#styleReady) syncOverlayLayers(this.#map, aoi, cells);
  }

  #clearMarkers(): void {
    for (const marker of this.#markers) marker.remove();
    this.#markers = [];
  }
}

/** Mount a real MapLibre map with Honua controls inside the Spatial Analytics Workbench stage. */
export function createAnalyticsMapStage(options: AnalyticsMapStageOptions): AnalyticsMapStageHandle {
  return new AnalyticsMapStage(options);
}
