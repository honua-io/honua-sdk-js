import "maplibre-gl/dist/maplibre-gl.css";
import "../../shared/maplibre-vite-worker.js";
import "@honua/app-platform/web-components";
import type {
  HonuaDirectionsElement,
  HonuaNearbyElement,
  HonuaNearbyLayer,
  HonuaNearbySelectDetail,
} from "@honua/app-platform/web-components";
import type { Result } from "@honua/sdk-js/contract";
import type { IsochroneRequest, ProviderRouteResult, RouteWaypoint, RoutingProvider } from "@honua/sdk-js/routing";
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
  error?: string;
  getCamera?: () => MapCameraSnapshot;
}

declare global {
  interface Window {
    __HONUA_ROUTING_DEMO__?: RoutingDemoState;
  }
}

const ORIGIN: [number, number] = [-157.858, 21.305];
const ROUTING_ATTRIBUTION = "OpenStreetMap · Illustrative Oʻahu Routing Fixture";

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

function solveFixtureRoute(waypoints: readonly RouteWaypoint[]): ProviderRouteResult {
  const a = waypoints[0]!;
  const b = waypoints[waypoints.length - 1]!;
  const midLon = (a.longitude + b.longitude) / 2 + 0.002;
  const midLat = (a.latitude + b.latitude) / 2 - 0.001;
  const dx = (b.longitude - a.longitude) * 103_000;
  const dy = (b.latitude - a.latitude) * 111_000;
  const distanceMeters = Math.max(120, Math.round(Math.hypot(dx, dy) * 1.18));
  const durationSeconds = Math.max(90, Math.round(distanceMeters / 10.5));
  return {
    geometry: [
      [a.longitude, a.latitude],
      [midLon, midLat],
      [b.longitude, b.latitude],
    ],
    distanceMeters,
    durationSeconds,
    legs: [{ distanceMeters, durationSeconds }],
    provenance: { provider: "honua-oahu-fixture", attribution: ROUTING_ATTRIBUTION },
  };
}

function createFixtureRoutingProvider(): RoutingProvider {
  return {
    id: "honua-oahu-fixture",
    capabilities: ["route", "isochrone"],
    attribution: ROUTING_ATTRIBUTION,
    route: async (waypoints) => solveFixtureRoute(waypoints),
    isochrone: async (request: IsochroneRequest) => {
      const minutesList = "minutes" in request && request.minutes ? request.minutes : [5, 10, 15];
      return {
        contours: minutesList.map((minutes) => ({
          minutes,
          geometry: {
            type: "Polygon" as const,
            coordinates: [circleRing(request.origin.longitude, request.origin.latitude, minutes)],
          },
        })),
        provenance: { provider: "honua-oahu-fixture", attribution: ROUTING_ATTRIBUTION },
      };
    },
  };
}

function createStationNearbyLayer(): HonuaNearbyLayer {
  const result: Result = {
    features: STATIONS.map((s) => ({
      id: s.id,
      attributes: { id: s.id, name: s.name },
      geometry: { type: "Point", coordinates: [s.lon, s.lat] },
    })),
    exceededTransferLimit: false,
  };
  return {
    id: "stations",
    title: "Emergency Stations",
    titleField: "name",
    idField: "id",
    limit: 5,
    searchRadiusMeters: 15_000,
    source: { query: async () => result },
  };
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
  void (map.getSource("iso-rings") as maplibregl.GeoJSONSource | undefined)?.setData(isoData);
}

function syncActiveRouteLine(map: maplibregl.Map, coords: readonly [number, number][]): void {
  const data: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features:
      coords.length >= 2
        ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: [...coords] } }]
        : [],
  };
  void (map.getSource("active-route") as maplibregl.GeoJSONSource | undefined)?.setData(data);
}

const STATION_POINTS: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: STATIONS.map((s) => ({
    type: "Feature",
    properties: { name: s.name },
    geometry: { type: "Point", coordinates: [s.lon, s.lat] },
  })),
};

function addRoutingLayers(map: maplibregl.Map): void {
  if (map.getSource("iso-rings")) return;
  const empty: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
  map.addSource("iso-rings", { type: "geojson", data: empty });
  map.addLayer({
    id: "iso-fill",
    type: "fill",
    source: "iso-rings",
    paint: {
      "fill-color": ["match", ["get", "minutes"], 5, "#22c55e", 10, "#38bdf8", "#818cf8"],
      "fill-opacity": 0.24,
    },
  });
  map.addSource("active-route", { type: "geojson", data: empty });
  map.addLayer({
    id: "active-route-line",
    type: "line",
    source: "active-route",
    paint: { "line-color": "#38bdf8", "line-width": 4, "line-opacity": 0.92 },
  });
  map.addSource("stations", { type: "geojson", data: STATION_POINTS });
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

const NEARBY_SHADOW_CSS = `
:host { display: block; color: #f1f7fb; }
h2, h3 { margin: 0 0 6px; font-size: 0.9rem; font-weight: 700; color: #f1f7fb; letter-spacing: -0.01em; }
p { margin: 0 0 8px; font-size: 0.76rem; color: #a9c6d8; line-height: 1.4; }
ol, ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px; }
li { margin: 0; }
button {
  width: 100%;
  text-align: left;
  padding: 8px 11px;
  border-radius: 9px;
  border: 1px solid rgba(148, 210, 224, 0.3);
  background: rgba(16, 44, 70, 0.86);
  color: #f1f7fb;
  font: inherit;
  font-size: 0.78rem;
  font-weight: 500;
  line-height: 1.35;
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease;
}
button:hover, button:focus-visible {
  background: rgba(14, 116, 144, 0.48);
  border-color: #7dd3fc;
  outline: none;
}
`;

function applyDarkGlassShadow(element: HTMLElement | null): void {
  const root = element?.shadowRoot;
  if (!root || typeof CSSStyleSheet === "undefined" || !("adoptedStyleSheets" in root)) return;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(NEARBY_SHADOW_CSS);
  root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
}

function showDirectionsItinerary(
  directions: HonuaDirectionsElement | null,
  destinationName: string,
  route: ProviderRouteResult,
): void {
  if (!directions) return;
  const km = (route.distanceMeters / 1000).toFixed(1);
  const mins = Math.max(1, Math.round(route.durationSeconds / 60));
  directions.route = {
    summary: `${km} km · ${mins} min to ${destinationName}`,
    steps: [
      { text: "Depart Honolulu origin via King St" },
      { text: `Continue ${km} km toward ${destinationName}` },
      { text: `Arrive at ${destinationName}` },
    ],
  };
}

function wireMapReorigin(map: maplibregl.Map, nearby: HonuaNearbyElement | null): void {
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

function bindRoutingWidgets(map: maplibregl.Map): void {
  const provider = createFixtureRoutingProvider();
  const nearby = document.getElementById("nearby-widget") as HonuaNearbyElement | null;
  const directions = document.getElementById("directions-widget") as HonuaDirectionsElement | null;
  applyDarkGlassShadow(nearby);
  applyDarkGlassShadow(directions);
  const initialRoute = solveFixtureRoute([
    { longitude: ORIGIN[0], latitude: ORIGIN[1], name: "Origin" },
    { longitude: STATIONS[0].lon, latitude: STATIONS[0].lat, name: STATIONS[0].name },
  ]);
  syncActiveRouteLine(map, initialRoute.geometry);
  showDirectionsItinerary(directions, STATIONS[0].name, initialRoute);
  if (nearby) {
    nearby.map = map;
    nearby.routing = provider;
    nearby.layers = [createStationNearbyLayer()];
    if (directions) nearby.directions = directions;
    nearby.origin = ORIGIN;
    nearby.addEventListener("honua-nearby-select", (event) => {
      const result = (event as CustomEvent<HonuaNearbySelectDetail>).detail?.result;
      if (!result) return;
      const route =
        result.route ??
        solveFixtureRoute([
          { longitude: nearby.origin?.[0] ?? ORIGIN[0], latitude: nearby.origin?.[1] ?? ORIGIN[1] },
          { longitude: result.location[0], latitude: result.location[1] },
        ]);
      syncActiveRouteLine(map, route.geometry);
      showDirectionsItinerary(directions, result.title, route);
    });
  }
  syncIsochroneLayers(map, ORIGIN[0], ORIGIN[1]);
  wireMapReorigin(map, nearby);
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

void main().catch((error: unknown) => {
  window.__HONUA_ROUTING_DEMO__ = {
    ...(window.__HONUA_ROUTING_DEMO__ ?? { ready: true, origin: ORIGIN, viewportQueryCount: 0 }),
    ready: true,
    error: error instanceof Error ? error.message : String(error),
  };
});
