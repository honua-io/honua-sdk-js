import "maplibre-gl/dist/maplibre-gl.css";
import "../../shared/maplibre-vite-worker.js";
import "@honua/app-platform/web-components";
import type { HonuaDirectionsElement, HonuaNearbyElement } from "@honua/app-platform/web-components";
import type { RoutingProvider } from "@honua/sdk-js/routing";
import * as maplibregl from "maplibre-gl";
import { mountHonuaMapControls } from "../../shared/honua-controls.js";
import {
  OPEN_DATA_ATTRIBUTION,
  installOfflineFallbackOnStyleError,
  resolveDemoMapStyle,
} from "../../shared/live-open-basemap.js";
import { attachMapErrorStatus } from "../../shared/map-error-status.js";
import { type MapCameraSnapshot, bindViewportQuery, readCamera } from "../../shared/viewport-query.js";

interface RoutingDemoState {
  ready: boolean;
  origin: [number, number];
  viewportQueryCount: number;
  getCamera?: () => MapCameraSnapshot;
}

declare global {
  interface Window {
    __HONUA_ROUTING_DEMO__?: RoutingDemoState;
  }
}

const ORIGIN: [number, number] = [-157.858, 21.305];

const STATIONS = [
  { id: "st-1", name: "Central Fire Station #1", lon: -157.854, lat: 21.311 },
  { id: "st-2", name: "Kakaʻako EMS Hub", lon: -157.859, lat: 21.295 },
  { id: "st-3", name: "McCully Rescue Unit", lon: -157.835, lat: 21.292 },
  { id: "st-4", name: "Waikīkī Coastal Station", lon: -157.824, lat: 21.277 },
  { id: "st-5", name: "Kalihi Valley Response", lon: -157.873, lat: 21.334 },
] as const;

function circleRing(lon: number, lat: number, minutes: number): [number, number][] {
  const radius = 0.0042 * minutes;
  const ring: [number, number][] = [];
  for (let i = 0; i <= 24; i += 1) {
    const theta = (i / 24) * Math.PI * 2;
    const lobe = 1 + 0.12 * Math.cos(theta * 2 - 0.6);
    ring.push([
      Number((lon + Math.cos(theta) * radius * lobe).toFixed(5)),
      Number((lat + Math.sin(theta) * radius * 0.88).toFixed(5)),
    ]);
  }
  return ring;
}

function createFixtureRoutingProvider(): RoutingProvider {
  return {
    id: "honua-oahu-fixture",
    capabilities: new Set(["route", "isochrone"]),
    route: async (waypoints: readonly { readonly longitude: number; readonly latitude: number }[]) => {
      const a = waypoints[0]!;
      const b = waypoints[waypoints.length - 1]!;
      const midLon = (a.longitude + b.longitude) / 2 + 0.002;
      const midLat = (a.latitude + b.latitude) / 2 - 0.001;
      const dx = (b.longitude - a.longitude) * 103_000;
      const dy = (b.latitude - a.latitude) * 111_000;
      const distanceMeters = Math.round(Math.hypot(dx, dy) * 1.18);
      const durationSeconds = Math.max(90, Math.round(distanceMeters / 10.5));
      return {
        distanceMeters,
        durationSeconds,
        geometry: {
          type: "LineString",
          coordinates: [
            [a.longitude, a.latitude],
            [midLon, midLat],
            [b.longitude, b.latitude],
          ],
        },
        legs: [{ distanceMeters, durationSeconds, summary: "Via King St & Ala Moana Blvd" }],
        provenance: { providerId: "honua-oahu-fixture", attribution: "OpenStreetMap · Illustrative Routing Fixture" },
      };
    },
    isochrones: async (
      origin: { readonly longitude: number; readonly latitude: number },
      options?: { readonly minutes?: readonly number[] },
    ) => ({
      contours: (options?.minutes ?? [5, 10, 15]).map((minutes: number) => ({
        minutes,
        geometry: { type: "Polygon", coordinates: [circleRing(origin.longitude, origin.latitude, minutes)] },
      })),
      provenance: { providerId: "honua-oahu-fixture", attribution: "OpenStreetMap · Illustrative Routing Fixture" },
    }),
  } as unknown as RoutingProvider;
}

function syncIsochroneLayers(map: maplibregl.Map, lon: number, lat: number): void {
  const isoData: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: [15, 10, 5].map((minutes) => ({
      type: "Feature",
      properties: { minutes },
      geometry: { type: "Polygon", coordinates: [circleRing(lon, lat, minutes)] },
    })),
  };
  const src = map.getSource("iso-rings") as maplibregl.GeoJSONSource | undefined;
  void src?.setData(isoData);
}

function addRoutingLayers(map: maplibregl.Map): void {
  map.addSource("iso-rings", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({
    id: "iso-fill",
    type: "fill",
    source: "iso-rings",
    paint: {
      "fill-color": ["match", ["get", "minutes"], 5, "#22c55e", 10, "#38bdf8", "#818cf8"],
      "fill-opacity": 0.24,
    },
  });
  map.addSource("stations", {
    type: "geojson",
    data: {
      type: "FeatureCollection",
      features: STATIONS.map((s) => ({
        type: "Feature",
        properties: { name: s.name },
        geometry: { type: "Point", coordinates: [s.lon, s.lat] },
      })),
    },
  });
  map.addLayer({
    id: "stations-circle",
    type: "circle",
    source: "stations",
    paint: {
      "circle-radius": 6.5,
      "circle-color": "#f59e0b",
      "circle-stroke-color": "#061522",
      "circle-stroke-width": 1.8,
    },
  });
}

function bindRoutingWidgets(map: maplibregl.Map): void {
  const nearby = document.getElementById("nearby-widget") as HonuaNearbyElement | null;
  const directions = document.getElementById("directions-widget") as HonuaDirectionsElement | null;
  if (nearby) {
    nearby.map = map as never;
    nearby.routing = createFixtureRoutingProvider();
    nearby.layers = [
      {
        id: "stations",
        title: "Emergency Stations",
        features: STATIONS.map((s) => ({ id: s.id, label: s.name, coordinates: [s.lon, s.lat] as [number, number] })),
      },
    ] as never;
    if (directions) nearby.directions = directions as never;
    nearby.origin = ORIGIN;
  }
  syncIsochroneLayers(map, ORIGIN[0], ORIGIN[1]);
  map.on("click", (event) => {
    const next: [number, number] = [Number(event.lngLat.lng.toFixed(4)), Number(event.lngLat.lat.toFixed(4))];
    syncIsochroneLayers(map, next[0], next[1]);
    if (nearby) nearby.origin = next;
    const readout = document.getElementById("origin-readout");
    if (readout) readout.textContent = `Origin: (${next[1]}, ${next[0]})`;
    window.__HONUA_ROUTING_DEMO__ = {
      ...(window.__HONUA_ROUTING_DEMO__ ?? { ready: true, origin: next, viewportQueryCount: 0 }),
      origin: next,
    };
  });
}

async function main(): Promise<void> {
  const map = new maplibregl.Map({
    container: "map",
    style: resolveDemoMapStyle({ theme: "dark", fallbackBackground: "#071725" }),
    center: ORIGIN,
    zoom: 12.3,
    attributionControl: false,
  });
  installOfflineFallbackOnStyleError(map, "dark", () => {
    if (!map.getSource("iso-rings")) addRoutingLayers(map);
    syncIsochroneLayers(map, ORIGIN[0], ORIGIN[1]);
  });
  mountHonuaMapControls(map, {
    container: map.getContainer(),
    attribution: `${OPEN_DATA_ATTRIBUTION.openFreeMap} · Honua Routing`,
    initialCenter: ORIGIN,
    initialZoom: 12.3,
    theme: "dark",
    onMapError: (targetMap) => attachMapErrorStatus(targetMap),
  });
  const viewport = bindViewportQuery(map, {
    debounceMs: 220,
    onViewport: () => {
      window.__HONUA_ROUTING_DEMO__ = {
        ...(window.__HONUA_ROUTING_DEMO__ ?? { ready: true, origin: ORIGIN, viewportQueryCount: 0 }),
        viewportQueryCount: viewport.queryCount(),
      };
    },
  });
  await map.once("load");
  addRoutingLayers(map);
  bindRoutingWidgets(map);
  window.__HONUA_ROUTING_DEMO__ = {
    ready: true,
    origin: ORIGIN,
    viewportQueryCount: 0,
    getCamera: () => readCamera(map),
  };
}

void main();
