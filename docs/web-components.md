---
type: reference
title: "Honua Web Components"
description: "Framework-neutral custom elements for maps, layer lists, legends, tables, search, editing, charts and controls, plus the application shell, measurement, time slider, secure export, and the production feature table and editor."
resource: "https://www.npmjs.com/package/@honua/sdk-js"
---
# Honua Web Components

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](native-data-paths.md). Start there for browser gRPC-Web setup, signed private URLs and regeneration after changes. OGC API and GeoServices REST examples below are compatibility workflows.

`@honua/app-platform/web-components` registers framework-neutral custom elements for
plain TypeScript applications:

- `honua-map`
- `honua-layer-list`
- `honua-legend`
- `honua-feature-table`
- `honua-search`
- `honua-editor`
- `honua-feature-editor` (production tier — see below)
- `honua-chart` (emits `honua-chart-select` when a bar, slice or point is activated)
- `honua-basemap-control`
- `honua-bookmarks`
- `honua-locate-control`
- `honua-measure-control`
- `honua-sketch-control`
- `honua-print-export`
- `honua-map-status`
- `honua-action-panel`
- `honua-time-slider` (binds to a `createTemporalPlayback` controller)
- `honua-exploration` (one shared exploration context that controls bind to by
  attribute; see [Binding controls to one exploration context](exploration-binding.md))

Key maps, announcements and the accessibility scan every control passes are in
[Control accessibility](control-accessibility.md).

Import the subpath once in a browser module. The module auto-registers the
elements when `customElements` is available and also exports
`defineHonuaWebComponents()` for scoped registries.

```ts doc-test=skip reason="partial excerpt requires application host context"
import {
  createHonuaWebComponentController,
  defineHonuaWebComponents,
} from "@honua/app-platform/web-components";

defineHonuaWebComponents();

const controller = createHonuaWebComponentController({
  mapPackage,
  featuresBySource: {
    incidents: incidentFeatures,
  },
});

document.querySelector("honua-map")!.controller = controller;
```

## Supported application shell

The canonical `@honua/app-platform/web-components` package exposes one
supported, versioned application context for the whole component suite.

```ts doc-test=skip reason="requires browser markup and a Source supplied by the application"
import { createHonuaApplicationContext, mountHonuaApplication } from "@honua/app-platform/web-components";

const context = createHonuaApplicationContext({
  binding: { source: incidents, sourceIdentity: "incidents", plan: acceptedPlan },
  authorization: { status: "authorized", principalId: "operator-17", scopes: ["incidents:read"] },
  locale: { locale: "ar", direction: "rtl" },
  theme: { accent: "#005ea8", colorScheme: "light dark" },
});

const application = await mountHonuaApplication({
  host: document.querySelector("main")!,
  context,
});

// Source or authorization replacement synchronously clears principal-bound
// selection/edit state and aborts work owned by the previous identity.
context.replaceBinding({ source: parcels, sourceIdentity: "parcels" });

// Release the observer, component bindings, listeners, and owned resources.
application.dispose();
```

`mountHonuaApplication()` registers the canonical suite once, binds existing
and later `honua-*` descendants through their `applicationContext` property,
and disconnects removed descendants. Components can implement the optional
`honuaApplicationContextConnected`, `honuaApplicationContextChanged`, and
`honuaApplicationContextDisconnected` lifecycle callbacks. The shell owns no
result cache. `runSharedRequest()` only deduplicates in-flight work, and source,
plan, or authorization invalidation aborts that work before the new identity is
published.

The supported status vocabulary is `idle`, `loading`, `ready`, `empty`,
`stale`, `degraded`, `unauthorized`, `unsupported`, `offline`, and `failed`.
`statusPresentation()` gives every component the same localized label,
`role`, `aria-live`, busy, and recovery semantics. Changes use the supported
`honua-application-context-change`, `honua-application-status-change`, and
`honua-application-diagnostic` events. Component-specific properties and
events remain at the production or survival tier recorded in the catalog;
experimental adapters remain explicitly opt-in.

Locale packs are scoped to a context and cover status messages plus
`Intl.NumberFormat` / `Intl.DateTimeFormat` / unit defaults. The mount projects
`lang` and `dir` (including RTL) on its host. Theme tokens map to the existing
`--honua-ui-*` properties, while mount-local tokens override context tokens.
Neither locale nor theme uses global mutable state, and disposal restores the
host's original attributes and token values.

`honua-map` owns a MapLibre GL JS map for package and controller bindings.
Import MapLibre's CSS in browser demos, then pass either an inline `HonuaMapDocument`,
a hosted package URL, or a controller whose state contains a package. MapLibre
6 bundler hosts must configure the ESM worker before the element creates its
map; for Vite:

```ts doc-test=skip reason="Vite worker URL import requires a browser build"
import { setWorkerUrl } from "maplibre-gl";
import maplibreWorkerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";

setWorkerUrl(maplibreWorkerUrl);
```

```html
<honua-map id="map" package-url="/fixtures/response-map-package.json"></honua-map>
```

```ts doc-test=skip reason="partial excerpt requires application host context"
const map = document.querySelector("honua-map")!;
map.mapPackage = mapPackage;
map.controller = createHonuaWebComponentController({ mapPackage });
```

If an application already created a `HonuaMapRuntime`, adapt it through
the existing controller bridge and bind that controller to the element:

```ts doc-test=skip reason="partial excerpt requires application host context"
import { createHonuaWebComponentControllerFromRuntime } from "@honua/app-platform/web-components";

document.querySelector("honua-map")!.controller = createHonuaWebComponentControllerFromRuntime(runtime);
```

Sibling controls bind to the same controller with `for="<map-id>"`.

```html
<honua-map id="map"></honua-map>
<honua-layer-list for="map"></honua-layer-list>
<honua-legend for="map"></honua-legend>
<honua-feature-table for="map" source="incidents"></honua-feature-table>
<honua-search for="map" source="incidents"></honua-search>
<honua-basemap-control for="map"></honua-basemap-control>
<honua-bookmarks
  for="map"
  bookmarks='[{"id":"north","label":"North district","viewport":{"center":[-157.86,21.3],"zoom":12}}]'
></honua-bookmarks>
<honua-locate-control for="map"></honua-locate-control>
```

The controller contract is intentionally small so this package can integrate
with the runtime today and a richer `HonuaController` later. Use
`createHonuaWebComponentControllerFromRuntime(runtime)` when a
`HonuaMapRuntime` already owns the map document and layer operations.

Components dispatch typed custom events:

- `honua-controller-ready`
- `honua-map-ready`
- `honua-map-error`
- `honua-map-click`
- `honua-map-hover`
- `honua-layer-visibility-change`
- `honua-selection-change`
- `honua-viewport-change`
- `honua-filter-change`
- `honua-search`
- `honua-edit-change`
- `honua-feature-edit-change`
- `honua-feature-edit-commit`
- `honua-basemap-change`
- `honua-bookmark-change`
- `honua-locate-change`
- `honua-measure-change`
- `honua-sketch-change`
- `honua-time-change`
- `honua-time-playback-change`
- `honua-export`
- `honua-fullscreen-change`
- `honua-action`

Styling is scoped to each component's shadow root and themed with the
`--honua-ui-*` custom properties.

### Theming an application

Set the tokens once, on the element that contains the application, and every
control inside it follows them:

```css
main.dashboard {
  color-scheme: dark;
  --honua-ui-bg: #0f172a;
  --honua-ui-surface: #1e293b;
  --honua-ui-fg: #e2e8f0;
  --honua-ui-muted: #a3b1c6;
  --honua-ui-border: #64748b;
  --honua-ui-accent: #93c5fd;
  --honua-ui-accent-fg: #0f172a;
  --honua-ui-danger: #fca5a5;
}
```

`mountHonuaApplication({ host, theme })` (or a context created with a
`theme`) writes the same tokens onto its host, so mounting the application on
the container themes it the same way. Controls never declare the tokens on
themselves: each falls back to its light default (white background, text
`#172033`) only where no ancestor sets the token, so a token set on the container, the
page or the control itself always wins. Controls with no colours of their own
take their text colour from `--honua-ui-fg` when it is set and otherwise
inherit it; controls drawn in system colours follow `color-scheme`. Field
boundaries use `--honua-ui-muted`, so keep it at 3:1 or more against
`--honua-ui-bg`. The [accessibility scan](control-accessibility.md#themes)
checks the controls under the dark set above, applied once on the container.

Controller state drives the renderer after initialization. Layer
visibility updates call the runtime layer API, viewport updates call
`setViewState`, selection updates set the `selected` feature-state key,
and `controller.setFeatureState()` / `removeFeatureState()` apply
source-qualified feature-state patches to the MapLibre map.

## Expanded Map Controls

The expanded controls are framework-neutral siblings of `honua-map`. They bind
with the same `for="<map-id>"` convention and dispatch typed custom events so
applications can connect richer adapters later without replacing markup.

```html
<honua-map id="map"></honua-map>
<honua-basemap-control for="map"></honua-basemap-control>
<honua-bookmarks for="map"></honua-bookmarks>
<honua-locate-control for="map"></honua-locate-control>
<honua-measure-control for="map"></honua-measure-control>
<honua-sketch-control for="map"></honua-sketch-control>
<honua-print-export for="map" title="Operations map"></honua-print-export>
<honua-map-status for="map" attribution="Honua"></honua-map-status>
<honua-action-panel
  for="map"
  actions='[{"id":"refresh","label":"Refresh sources"}]'
></honua-action-panel>
```

`honua-basemap-control` lists background layers and layers with
`metadata.basemap === true`. Selecting a basemap toggles those layer
visibilities through the shared controller and emits `honua-basemap-change`.

`honua-bookmarks` always includes the package `initialView` as `Home` when it
is available. Additional bookmarks can be supplied as a JSON array through the
`bookmarks` attribute. Activating a bookmark calls `controller.setViewport()`
and emits both `honua-bookmark-change` and `honua-viewport-change`.

`honua-locate-control` uses a configured `latitude` / `longitude` pair when
present, otherwise it requests browser geolocation. If neither path is
available it renders an explicit unsupported state and emits
`honua-locate-change` with `status: "unsupported"`.

```html
<honua-locate-control for="map" track show-position></honua-locate-control>
```

- `track` watches the position instead of taking one fix. The first fix
  centers the map; later fixes move only the marker. The button becomes a
  pressed "Stop tracking" toggle while the watch runs (`stopTracking()` ends it
  from code).
- `show-position` draws a position marker and, when the fix reports one, an
  accuracy ring (a circle of the reported accuracy in metres) on the bound
  MapLibre map: the `map` property, or the `honua-map-ready` map of the `for`
  target.
- Every fix fires `honua-locate-position` with
  `{ position: { longitude, latitude, accuracy?, timestamp? }, tracking }`;
  `honua-locate-change` carries the same `position` on `ready`.
- `element.sortByDistance(features)` (or the standalone
  `sortFeaturesByDistance(features, position)`) returns
  `{ feature, distanceMeters }` entries nearest first. Points measure exactly,
  lines and polygons to their nearest vertex, GeoJSON and GeoServices
  geometries alike; features without geometry sort last.
- Denied, unavailable and timed-out requests render a visible status, mark
  the panel `data-locate-reason="denied" | "unavailable" | "timeout"`, and
  report the same `reason` on `honua-locate-change`. Localize them with the
  `denied`, `positionUnavailable` and `timeout` messages.

`honua-measure-control` and `honua-sketch-control` expose accessible mode
buttons and typed events (`honua-measure-change`, `honua-sketch-change`). Until
a geometry editing or measurement adapter is attached to the shared controller,
they render visible unsupported messaging instead of disappearing.

`honua-sketch-control` snapping uses the same engine as the feature editor.
Set `snappingOptions` to a partial `SnappingConfig` (`enabled`, `tolerance` in
pixels, or its alias `distance`, `kinds`, `sources`); snapping stays off unless
`enabled` is `true`. The control snaps the vertices it places with
`addVertex()` to the vertices and edges already in the sketch, and hands the
resolved config to the controller's sketch provider through
`HonuaSketchProvider.setSnapping`, so a terra-draw provider can pass it to
`createTerraDrawSnapping({ index, config })` for vertex, edge, and feature
snapping on the map.

`honua-print-export` emits `honua-export` for print, snapshot, and JSON export
actions. Browser print calls `window.print()` when available. Snapshot and state
export **fail closed** until an application supplies an export adapter — see
[Secure export](#secure-export) below.

`honua-map-status` displays an approximate scale, attribution text, and a
fullscreen action. Fullscreen emits `honua-fullscreen-change` and renders an
unsupported event when the browser does not expose `requestFullscreen()`.

`honua-action-panel` renders application-defined action buttons from an
`actions` JSON array and emits `honua-action`. Empty panels render a visible
unsupported state so apps do not appear to lose configured controls.

## Indicator

`honua-indicator` shows one figure from an aggregate statistic watched with
`watchAnalyticsStatistic()` (`@honua/sdk-js/runtime`), so it reads the same
linked state as the charts. Set `statistic` to the watch and, optionally,
`comparison` to a second watch (for example the whole-layer figure beside an
in-view one) to show the share.

```html
<honua-indicator id="parcels" label="Parcels in view" unit="parcels"></honua-indicator>
```

```ts doc-test=skip reason="requires watched statistics"
const indicator = document.querySelector("honua-indicator")!;
indicator.statistic = inView;
indicator.comparison = total;
```

Attributes: `label` (defaults to the artifact title or measure label), `unit`
and `locale` (number formatting). The rendered section carries
`data-state="unbound|loading|empty|error|ready"` and `aria-busy` while loading;
the figure is a polite live region and failures render as an alert. `messages`
(`HonuaIndicatorMessages`) replaces every visible string, including the
comparison line. Style it through the `indicator`, `label`, `value`,
`comparison` and `status` parts. The element subscribes while connected and
never disposes the watches it was given.

## Nearby

`honua-nearby` answers "what is near this place". It takes its origin from
`honua-search` (`honua-geocode-select`) and `honua-locate-control`
(`honua-locate-change`) by default; add `click` to `origin-events` to follow
`honua-map-click` too, or set the `origin` property (WGS84
`[longitude, latitude]`) directly.

```html
<honua-nearby label="Near this property" origin-events="search locate click" isochrone-minutes="5,10"></honua-nearby>
<honua-directions></honua-directions>
```

```ts doc-test=skip reason="requires connected sources and a routing provider"
const nearby = document.querySelector("honua-nearby")!;
nearby.layers = [
  { id: "schools", title: "Schools", source: schools, titleField: "name", limit: 3, searchRadiusMeters: 3000 },
  { id: "parks", title: "Parks", source: parks, titleField: "park_name" },
];
nearby.routing = valhallaRoutingProvider({ baseUrl }); // optional
nearby.directions = document.querySelector("honua-directions")!;
nearby.map = mapElement.map;
nearby.addEventListener("honua-nearby-select", (event) => console.log(event.detail.result));
```

Each layer is queried once (twice where it crosses the antimeridian) with a bounded envelope around the origin
(`searchRadiusMeters`, default 2000; `maxCandidates`, default 200) and the
closest `limit` (default 3) features are listed with straight-line distance.
Points are measured exactly; lines and polygons to their nearest vertex, and a
polygon containing the origin is at zero. With a routing provider the results
go through `findClosestFacilities()`: each carries its route and travel time,
and `rank-by="travel-time"` orders by it. A provider that advertises `matrix`
ranks the 25 closest straight-line candidates in one request and routes only the
listed ones; a destination it cannot reach is listed last as "no route". The
status line says which figures are which: "Ranked by travel time; distances are
straight-line.", "Ranked by straight-line distance; times are travel time.", or,
without a provider, that the distances are straight-line. A layer that fails
reports its own error while the others still list results. When the travel
matrix request fails, that layer is still listed, ranked by straight-line
distance, with the line "Travel times for Schools are unavailable, so it is
ranked by straight-line distance."; the other layers keep their travel-time
ranking and the next search tries the matrix again. Each layer of
`honua-nearby-change` carries `rankedBy` (`"travel-time"` or `"distance"`) and,
after a fallback, `travelTimeError`.

Selecting a result emits `honua-nearby-select` (`{ origin, result }`), gives the
route to `directions` and draws it on `map`. `isochrone-minutes` requests
travel-time areas through `requestTravelTimeAreas()`; they are drawn on `map`
and reported on `honua-nearby-change`
(`{ status, origin, layers, isochrones?, isochroneError?, isochroneUnavailable?, isochroneUnreachable?, error? }`).
When none are computed the event carries `isochroneUnavailable` and the panel says why
in a status line (not an alert): the provider does not offer them ("Travel-time areas
are not available from this routing provider.", nothing is requested), the server's
license does not include them (402), the server has no road network (501), or the
routing service is busy (503, with the retry delay when the server gives one). A limit
within which too little of the network is reachable is listed in `isochroneUnreachable`
and worded instead of drawn; a request outside the server's bounds says which bound.
`findNearbyFeatures(origin, layers, { routing, rankBy, signal })` is the same
search without the element. `messages` (`HonuaNearbyMessages`) replaces every
visible string and the distance and travel-time formats; `locale` sets number
formatting.

## Add data

`honua-add-data` lets an app user drop or choose a file, or paste a URL, and see
it on the map and in `honua-layer-list` for this session only. Files are read in
the browser and URLs are only downloaded; nothing is uploaded, and nothing is
kept after the page closes.

```html
<honua-map id="map"></honua-map>
<honua-layer-list for="map"></honua-layer-list>
<honua-add-data for="map"></honua-add-data>
```

```ts doc-test=skip reason="requires a mounted map"
import { createGeoparquetSessionReader } from "@honua/sdk-js/cloud-native";

const addData = document.querySelector("honua-add-data")!;
addData.geoparquet = createGeoparquetSessionReader(); // only needed for GeoParquet
addData.pmtiles = PMTiles; // `import { PMTiles } from "pmtiles"`; bundled apps need it for PMTiles
addData.limits = { maxBytes: 20 * 1024 * 1024, maxFeatures: 20_000 };
addData.addEventListener("honua-add-data-change", (event) => console.log(event.detail));
```

| Input | File | URL |
| --- | --- | --- |
| GeoJSON (`.geojson`, `.json`) | read locally | downloaded with GET, credentials omitted |
| CSV with `lat`/`latitude`/`y` and `lon`/`lng`/`longitude`/`x` columns (`.csv`) | read locally | downloaded |
| GeoParquet (`.parquet`, `.geoparquet`) | read in DuckDB-WASM through `geoparquet` | read in DuckDB-WASM by URL |
| PMTiles (`.pmtiles`) | drawn from an object URL | drawn by URL (`pmtiles://`) |

`for` resolves the map and controller from a `honua-map` when data is added, so
the panel can connect before the map is ready; `map` and `controller` can also
be set directly. A layer is removed from the map it was drawn on, and an add
still reading when the panel is removed draws nothing. Each layer is one GeoJSON source with
fill, line and circle layers (or one vector layer set per PMTiles source layer,
or a raster layer), added to the controller with `metadata.session: true`.
Visibility and opacity changes from the layer list apply to all of its style
layers; session layers draw above the map package and are not reordered.

Limits default to 50 MiB and 50,000 features (`DEFAULT_SESSION_DATA_LIMITS`).
The byte limit applies to data read into memory: GeoJSON, CSV and local
GeoParquet files are refused before they are read, and GeoJSON and CSV downloads
stop at the limit. PMTiles archives (files and URLs) and GeoParquet URLs are read
by range requests as the map or DuckDB needs them, so only the feature limit
applies to GeoParquet. GeoJSON must use WGS84 longitude/latitude, with lines of at
least two positions and closed polygon rings; CSV rows without valid coordinates
are skipped and counted, and a stray quote in a field is refused. Every failure is reported as a
`HonuaSessionDataError` with a `code` (`unsupported-format`, `too-large`,
`too-many-features`, `invalid-content`, `invalid-url`, `unreachable`,
`reader-missing`, `map-unavailable`) on `honua-add-data-change`
(`{ status, layer?, error? }`) and in the status line; nothing throws to the
page. `addFile()`, `addUrl()` and `removeLayer()` drive it from code, and
`readSessionDataFile()` / `readSessionDataUrl()` read data without the element.
`messages` (`HonuaAddDataMessages`) replaces every visible string.

## Sun study

`honua-sun-study` is the date and time-of-day control for the scene sun and
shadow study. It has a date field, a time-of-day slider, "Play through the day"
(advances by `step-minutes`, default 15, every `play-interval-ms`, default 250,
and stops at 23:59), and a "Show shadows" checkbox (the `quality` attribute,
`shadows` or `light-only`). It states the time zone it uses: times are wall-clock
times in the `time-zone` attribute (an IANA name; the viewer's own time zone when
it is missing or unknown), shown as for example "Times are in Pacific/Honolulu
(UTC−10:00).".

```html
<honua-sun-study time-zone="Pacific/Honolulu" longitude="-157.8583" latitude="21.3069" date="2026-06-21" time="15:00"></honua-sun-study>
```

```ts doc-test=skip reason="requires a live MapLibre map and building footprints"
const sun = document.querySelector("honua-sun-study")!;
sun.map = map;
sun.buildings = buildingFootprints; // GeoJSON with `height` (and optional `min_height`) in metres
sun.beforeLayerId = "buildings";
sun.addEventListener("honua-sun-change", (event) => console.log(event.detail.sun, event.detail.phase));
```

Every change applies `applyMapLibreSunStudy()` (see
[Scene Workspace](./scene-workspace.md#sun-and-shadow-study)) and emits
`honua-sun-change` (`{ instant, isoDate, minutes, timeZone, quality, sun?, phase?, shadowCount, applyError? }`).
The reading is announced in a `role=status` line that is silent while playing;
below the horizon it reads "Night: the sun is below the horizon, so there are no
shadows.". `messages` (`HonuaSunStudyMessages`) replaces every visible string and
`locale` formats the angles. Disconnecting stops play and removes the study
layers from the map.

## Scene measurement

`honua-scene-measurement` measures 3D distance, area and height difference on a
scene without a pointer. Points are typed into longitude, latitude and optional
height fields and added with Enter, or taken from the ground at the centre of the
view with "Add point at view centre". The `mode` attribute (`distance`, `area` or
`height`, also a select in the panel) chooses the measurement; `unit` and
`area-unit` take the same values as `honua-measurement`.

```html
<honua-scene-measurement mode="distance" unit="meters"></honua-scene-measurement>
```

```ts doc-test=skip reason="requires a live Cesium viewer"
const measure = document.querySelector("honua-scene-measurement")!;
measure.viewer = viewer; // a Cesium Viewer: the line is drawn into viewer.entities
measure.addEventListener("honua-scene-measurement-change", (event) => console.log(event.detail.measurement));
```

The result is computed in the browser by `measureScenePositions()`: slant
distance on a sphere and spherical polygon area. On the 620 m segment of the
real-Cesium evidence lane it agrees with Cesium's WGS84 chord within 0.1%; being
spherical, the gap grows with length (about 0.7% for a one-degree north–south
line at the equator). Every result states its CRS and vertical datum, and when a
point has no height the result says it is not authoritative instead of quietly
measuring at 0 m. An area outline that crosses itself or goes round a pole has
no single area, so the panel says so instead of reporting a number. The view-centre pick refuses while the globe's tiles are still
loading, because the ground it would return is a coarse approximation, and is
unavailable on a viewer without a globe. The result and its CRS, datum and
missing-height note are announced together in one `role=status` region;
refusals use `role=alert`.
`addPosition()`, `addViewCentre()`, `removeLastPosition()`, `clear()` and the
`positions` property drive it from code; `messages`
(`HonuaSceneMeasurementMessages`) replaces every visible string. Clearing,
replacing the viewer or disconnecting removes everything it drew.

## Scene bookmarks

`honua-scene-bookmarks` saves, lists, restores and removes named 3D views on a
scene store. A saved view keeps the camera position, height, heading, pitch and
roll, the `projection` and `vertical-datum` attributes, and the scene time from
the store's timeline; restoring it dispatches `apply-bookmark`, so the camera
and the clock move back together through whatever binds the store to the viewer.

```html
<honua-scene-bookmarks projection="EPSG:4978" vertical-datum="ellipsoidal-wgs84"></honua-scene-bookmarks>
```

```ts doc-test=skip reason="requires a scene store bound to a viewer"
const views = document.querySelector("honua-scene-bookmarks")!;
views.store = sceneStore; // createSceneStore(); its own bookmarks join the list
localStorage.setItem("views", views.exportBookmarks());
views.importBookmarks(localStorage.getItem("views") ?? "[]");
```

The name field saves on Enter; each view has "Go to" and "Remove" buttons. The
outcome is announced in a `role=status` line and refusals (no store, no camera
yet, no name) in `role=alert`. `saveView()`, `applyBookmark()`,
`removeBookmark()`, `exportBookmarks()` and `importBookmarks()` drive it from
code, and every imported entry is validated with `parseSceneBookmark()`. Each
change emits `honua-scene-bookmarks-change` (`{ action, bookmark?, bookmarks }`).
`messages` (`HonuaSceneBookmarksMessages`) replaces every visible string.

## Measurement

`honua-measurement` measures distance and area directly on a MapLibre map, with
no drawing provider. Click (or tap) adds a vertex; double-click or **Finish**
completes the sketch; **Escape** or **Cancel** discards it.

```html
<honua-map id="map"></honua-map>
<honua-measurement
  for="map"
  unit="miles"
  area-unit="acres"
  precision="2"
  fidelity="planar"
  planar-crs="EPSG:3857"
></honua-measurement>
```

| Attribute / property | Values | Default |
| --- | --- | --- |
| `unit` / `unit` | `auto`, `meters`, `kilometers`, `feet`, `yards`, `miles`, `nauticalmiles` | `auto` (m / km by magnitude) |
| `area-unit` / `areaUnit` | `auto`, `square-meters`, `hectares`, `square-kilometers`, `square-feet`, `acres`, `square-miles` | `auto` (m² / ha / km²) |
| `precision` / `precision` | integer `0`–`20` | per-unit default |
| `fidelity` / `fidelity` | `geodesic`, `planar` | `geodesic` |
| `planar-crs` / `planarCrs` | `local` (flat-earth meters around the sketch), `EPSG:3857` (Web Mercator meters, not scale-corrected) | `local` |

Unknown values fall back to the default. Changing a unit or precision only
reformats the canonical result; changing fidelity or the planar CRS recomputes it
from the drawn vertices.

The `honua-measure-change` event carries plain data with no renderer types:
`result.coordinates` are WGS84 `[lng, lat]` (the element's `crs`), `distance` is
in meters and `area` in square meters, and `result.crs` names the frame they
were measured in (`EPSG:4326` for geodesic results). A line that crosses the
antimeridian is measured the short way in every frame. Vertices that are not
finite, or whose latitude is outside ±90°, are rejected. An area outline that
crosses itself sets `result.invalid` to `"self-intersecting-ring"` and reports
no area.

While a mode is active the element claims the map pointer: clicks that land on
a feature still dispatch `honua-map-click`, but they do not change the shared
selection that tables, inspectors, and editors are bound to. Removing the
element releases every map listener, the sketch overlay, and the double-click
zoom suspension. Double-click zoom is only turned back on if it was on before
measuring started.

**Custom Elements Manifest.** `@honua/app-platform` publishes
`custom-elements.json`, advertised through its `customElements` package key.

**React.** React 19 binds custom elements natively, so no wrapper is needed.
Props that are element properties (`map`, `unit`, `precision`, `planarCrs`, …)
are assigned as properties, and `onhonua-measure-change` becomes an event
listener. For typed JSX, declare the tag once in your app:

```ts doc-test=skip reason="module augmentation belongs in a React application's own declaration file"
import type { HonuaMeasureChangeDetail, HonuaMeasurementElement } from "@honua/app-platform/web-components";

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "honua-measurement": Partial<
        Pick<HonuaMeasurementElement, "map" | "unit" | "areaUnit" | "precision" | "fidelity" | "planarCrs">
      > & {
        ref?: React.Ref<HonuaMeasurementElement>;
        "onhonua-measure-change"?: (event: CustomEvent<HonuaMeasureChangeDetail>) => void;
      };
    }
  }
}
```

## Coordinate conversion

`<honua-coordinate-conversion>` converts a typed, pasted or map-picked
coordinate between named coordinate systems at an explicit precision.

```html
<honua-map id="map"></honua-map>
<honua-coordinate-conversion for="map" follow="click" source-crs="EPSG:4326" target-crs="EPSG:3857"
  precision="2"></honua-coordinate-conversion>
```

- Nothing is assumed. `source-crs`, `target-crs` and `precision` must be set;
  a missing one is refused in words rather than defaulted. A map point is
  longitude and latitude on WGS 84, so map clicks (`follow="click"`) and the
  pointer (`follow="pointer"`) are read as `CRS:84` whatever `source-crs` says.
- Text is read and written in the system's axis order: `EPSG:4326` is
  latitude, longitude and `CRS:84` is longitude, latitude. Geographic input may
  also carry hemisphere letters (`21.3N 157.8W`, `21°18'25"N, 157°51'30"W`), in
  either order; `format="dms"` writes degrees, minutes and seconds.
- Built in are `CRS:84`, `EPSG:4326` and `EPSG:3857`, converted exactly (EPSG
  method 1024 for Web Mercator). Other systems and transforms are registered
  with `createHonuaCoordinateSystems({ systems, transforms })`; a transform
  states its accuracy in metres and whether it shifts datum.
- Refusals, each with a sentence saying why: an unknown system, a value outside
  the system (never wrapped or clamped, so 180.0000001° and the poles in Web
  Mercator are refused), unreadable text, a missing transform, and a datum
  change no registered transform covers.
- Each conversion lists what was done: the axis order, the method, the
  transform accuracy, any datum shift, and the largest offset rounding to the
  requested precision introduces.

```ts doc-test=skip reason="needs the optional proj4 peer and a projected system definition"
import { project } from "@honua/sdk-js/geometry";

const utm4n = "+proj=utm +zone=4 +datum=WGS84 +units=m +no_defs";
const point = (x: number, y: number) => ({ type: "Point" as const, coordinates: [x, y] });
const xy = (geometry: { coordinates: unknown }) => {
  const [x, y] = geometry.coordinates as [number, number];
  return { x, y };
};
document.querySelector("honua-coordinate-conversion")!.systems = createHonuaCoordinateSystems({
  systems: [
    {
      id: "EPSG:32604",
      label: "WGS 84 / UTM zone 4N",
      kind: "projected",
      datum: "WGS84",
      axisOrder: "east-north",
      bounds: { minX: 166_000, minY: 0, maxX: 834_000, maxY: 9_330_000 },
    },
  ],
  transforms: [
    {
      from: "CRS:84",
      to: "EPSG:32604",
      method: "Transverse Mercator (UTM zone 4N)",
      accuracyMeters: 0.001,
      forward: ({ x, y }) => xy(project(point(x, y), "EPSG:4326", utm4n)),
      inverse: ({ x, y }) => xy(project(point(x, y), utm4n, "EPSG:4326")),
    },
  ],
});
```

With an `exploration` attribute and `follow="center"` it converts the centre of
the shared extent, read in the system the extent names (or `source-crs` when
the extent names none). Enter in the field converts; Copy writes the result to
the clipboard and announces it, or says why it could not. Results arrive in
place, so the field keeps focus and its text. `honua-coordinate-change` carries
`{ origin, result }`. `convertCoordinate()` is the same conversion without the
element, and React apps use `HonuaCoordinateConversion` and
`useCoordinateConversion` from `@honua/sdk-js/react`.

## Time slider

`honua-time-slider` is a view over the headless temporal playback controller
(`createTemporalPlayback` from `@honua/sdk-js/map`). It owns no
window state and no timer of its own: every gesture becomes one controller
call, and every rendered value comes back from the controller's own `tick` /
`play` / `pause` / `end` events. Layered over a realtime source the controller
keeps its snapshot-plus-delta semantics unchanged, because the element adds
nothing between the controller and its filter sinks.

It binds through a property rather than `for="<map-id>"`, because the thing it
drives is the controller, not the map:

```html
<honua-map id="map"></honua-map>
<honua-time-slider id="time" label="Incident time"></honua-time-slider>
```

```ts doc-test=skip reason="partial excerpt requires application host context"
import { createTemporalPlayback } from "@honua/sdk-js/map";
import "@honua/app-platform/web-components";

const playback = createTemporalPlayback({
  handle: mountedSource, // or `layer: { map, layerIds }`
  timeField: "event_time",
  extent: ["2026-06-01T00:00:00Z", "2026-07-01T00:00:00Z"],
  windowMs: 24 * 60 * 60 * 1000,
  stepMs: 24 * 60 * 60 * 1000,
});

document.querySelector("honua-time-slider")!.playback = playback;
```

Attributes: `label`, `speeds` (comma-separated rate multipliers, default
`0.5,1,2,4`), `window-presets`, `histogram-buckets`, `autoplay`, and
`unavailable-reason`. Set `unavailable-reason` when the
mounted source has no usable temporal metadata: the panel still renders, names
the reason, and disables every transport control rather than offering a
scrubber that cannot move anything. The speed control is hidden entirely when
the bound controller exposes no `setSpeed`.

Window presets: `window-presets` lists the window lengths a preset control
offers, each a number with an optional unit (`ms`, `s`, `m`, `h`, `d`, `w`; a
bare number is milliseconds), plus `all` for one window over the whole extent:

```html
<honua-time-slider label="Incident time" window-presets="1d,7d,all"></honua-time-slider>
```

Presets go through the controller's `setWindow`, so they render only when the
bound controller has one (`createTemporalPlayback` does). Choosing `all`
pauses playback and disables step, play and the scrubber until a fixed preset
is chosen again. `windowPreset` reads the preset matching the current window,
`selectWindowPreset(preset)` applies one, and `honua-time-change` reports
`source: "preset"` plus the matching `preset`.

Histogram: assign `histogram` (an array of `{ start, end, count }` bins in
epoch milliseconds) or `histogramCounter` (a callback that receives
`histogram-buckets` equal buckets over the extent, default 24, and an
`AbortSignal`, and returns one count per bucket). Bars are drawn above the
scrubber, the bars the window overlaps are highlighted, and the scrubber's
accessible description reads "N of M features in the periods this window
overlaps" (whole bins, so N can exceed the window's exact count;
`messages.histogramSummary` overrides it). A newer request aborts an older
one. When the callback fails or returns the wrong number of counts, no bars are
drawn and `honua-time-histogram-change` carries the `error`.

```ts doc-test=skip reason="partial excerpt requires application host context"
const slider = document.querySelector("honua-time-slider")!;
slider.histogramCounter = async (buckets, signal) =>
  Promise.all(buckets.map((bucket) => countIncidents(bucket.start, bucket.end, signal)));
```

Playback events: `honua-time-playback-change` fires on play, pause, end
(`ended: true`), rate changes, binding, a controller apply failure (`error`)
and a declined autoplay (`autoplaySuppressed: true`). The `autoplay`
attribute starts playback once a controller is bound, except when the user
prefers reduced motion, where playback waits for an explicit Play. The element
itself declares no transitions or animations.
`createTemporalPlayback` remains `@experimental`.

The scrubber follows the WAI-ARIA slider pattern — `role="slider"` with
`aria-valuemin` / `aria-valuemax` / `aria-valuenow` in epoch milliseconds, a
readable `aria-valuetext` naming the window, and a single tab stop. Keyboard:
Arrow keys step one window (the inline axis mirrors under `dir="rtl"`), Page
Up / Page Down move ten steps, Home / End jump to the first / last window.

`TimeSliderCompat` from `@honua/sdk-client-compat` mounts this element into its
ArcGIS-style `container` once the application has called
`registerHonuaWidgetKit()`; without a registered kit the shim stays
state-model-only, exactly as before.

## Secure export

Print, snapshot, and sanitized-state export all run through one explicit
adapter contract. There is deliberately no ambient fallback for
snapshot or state export: reading renderer pixels needs a canvas the application
created with `preserveDrawingBuffer: true` and is authorized to read, and
serializing "the current state" would otherwise carry the signed tile URLs,
`Authorization` headers, SAS query strings, and OAuth scope detail that made the
map work. With no adapter, both **fail closed** — no bytes at all, and a
`HonuaCapabilityNotSupportedError` on the result — rather than degrading into a
blank image or a partially credentialed JSON file. Browser print keeps working
without an adapter because `window.print()` reads no pixels and serializes no
state.

```ts doc-test=skip reason="requires a live MapLibre map created with preserveDrawingBuffer"
import {
  createHonuaExportAdapter,
  runHonuaExport,
} from "@honua/app-platform/web-components";

const adapter = createHonuaExportAdapter({
  id: "operations-console",
  snapshot: { getCanvas: () => map.getCanvas() },
  state: true,
});

// Wire it to the element...
document.querySelector("honua-print-export")!.exportAdapter = adapter;

// ...or drive an export directly.
const result = await runHonuaExport({ kind: "snapshot", adapter, state });
if (result.status === "ready") {
  download(result.bytes!, result.filename!);
}
await result.release(); // always safe to call once; `bytes` stay valid
```

Every export is redacted by default in two independent layers: the state
document is an **allowlist projection** (a field nobody allowlisted has no path
into the output, so upstream state growth cannot silently widen an export), and
everything that survives is then scrubbed and re-scanned. A credential reaching
the final scan is a hard failure, not a silent scrub. The same treatment applies
to download filenames, to the adapter-supplied media type (validated against a
strict `type/subtype` grammar with an allowlisted parameter set, so
`text/plain; token=…` cannot ride out on the result), and to every message
placed on a `honua-export` event or a log line — a token disclosed through a
filename is exactly as disclosed as one in the payload. Binary artifacts are
scanned too: "binary" is not a security boundary, so printable runs are
extracted from every byte payload and swept, catching a token inside a PNG
`tEXt` chunk, a JPEG comment, or PDF/XMP metadata.

Attribution, licence notices, scale, export timestamp, data freshness, and
fidelity warnings travel with every artifact. Whether the artifact's **bytes**
carry the attribution is tracked separately as `provenanceEmbedded`, because
conflating the two is how an unattributed image ships: reading a WebGL canvas
captures the map's pixels and nothing else, since MapLibre renders attribution
as DOM outside the canvas. An adapter that does not composite attribution must
not claim it did, so the result reports `provenanceEmbedded: false` and carries
an explicit fidelity warning naming what the caller has to present alongside the
artifact. Pass `requireEmbeddedProvenance: true` to turn that into a hard
failure when the artifact will travel on its own with no surrounding surface to
carry the notice.

## Production Feature Table (bounded query + linked state)

`honua-feature-table` has two lanes and renders the same accessible WAI-ARIA
`grid` in both.

The **controller lane** is the original behavior: with no engine attached the
element asks the shared controller for one bounded page and renders it. Nothing
about that markup or its events changed.

The **bounded lane** is for operational applications. Assign the element's
`table` property a bounded engine created with `createHonuaFeatureTable`. The
engine owns remote paging, multi-column sort, typed filters, column semantics,
budgets, virtualization, bounded export, and realtime reconciliation; the
element only renders its snapshot and forwards input.

```ts doc-test=skip reason="partial excerpt requires application host context"
import {
  createHonuaFeatureTable,
  linkFeatureTableToExploration,
} from "@honua/app-platform/web-components";
import { explainQuery } from "@honua/sdk-js/contract";

const source = dataset.source<Incident>("incidents")!;

const table = createHonuaFeatureTable({
  source,
  sourceId: "incidents",
  columns: [
    { field: "OBJECTID", label: "ID", type: "integer" },
    { field: "NAME", label: "Incident", type: "string" },
    { field: "SEVERITY", label: "Severity", type: "number", format: (v) => `P${v}` },
    { field: "INTERNAL_NOTE", visible: false },
  ],
  budgets: { pageSize: 200, maxCachedRows: 2_000, maxRequests: 64 },
  planner: (query) => explainQuery({ descriptor: source.descriptor, query }),
});

document.querySelector("honua-feature-table")!.table = table;
await table.refresh();
```

### Bounded by construction

Every fetch is bounded by `HonuaFeatureTableBudgets` — `pageSize`,
`maxCachedRows`, `maxCachedBytes`, `maxRequests`, `maxExportRows`, and
`windowOverscan`. The engine loads only the pages the visible window needs,
evicts least-recently-used pages to hold the row and byte ceilings, and stops
issuing requests once `maxRequests` is reached. `snapshot.ledger` reports exact
consumption and names the ceiling that was hit in `ledger.exhausted`. A window
row whose page is not resident is `undefined` in `snapshot.rows`, and the grid
paints a placeholder rather than inventing values.

The row and byte ceilings are hard. If a single page cannot fit under
`maxCachedBytes`, that page is evicted too rather than left resident above the
ceiling; `ledger.exhausted` reports `bytes` and `snapshot.message` explains it.
A `pageSize` larger than `maxCachedRows` can never fit, so it is rejected up
front as `unsupported` instead of failing per page.

`maxRequests` bounds **one** filter/sort/projection identity, so
`ledger.requests` resets when that identity changes and an exhausted table can
still load a new question. `ledger.lifetimeRequests`, `ledger.rows`,
`ledger.bytes`, and `ledger.evictedRows` are lifetime totals and never reset.

`table.export({ format: "csv", maxRows })` reuses the same paged query path.
`maxRows` can only lower the ceiling — a request above `budgets.maxExportRows`
is clamped and the result reports `truncated: true` with the `limit` that
applied.

CSV serialization treats leading `=`, `+`, `-`, `@`, tab, and carriage return
as spreadsheet control syntax and prefixes those cells with an apostrophe.
This prevents source-returned text from becoming an executable formula when a
bounded CSV is opened in a spreadsheet application.

`budgets.maxFields` bounds the projected and rendered column window, while
`budgets.maxExportBytes` bounds the final UTF-8 artifact independently of the
row ceiling. The column disclosure above the grid provides native checkbox
controls for every declared field; hidden fields stay in the declarative model
but leave the projection and DOM.

Columns are horizontally virtualized independently of rows. The engine's
`setColumnScroll(...)` computes a bounded window capped by
`budgets.maxRenderedColumns`; the grid materializes only that slice plus
inert leading/trailing spacers. `aria-colcount` continues to name every
admitted visible field and each rendered header/cell carries its absolute
`aria-colindex`, so assistive technology retains the full grid coordinates.
`<honua-feature-table column-width="160">` controls the fixed width used for
the horizontal window calculation.

For downloadable artifacts, use `table.secureExport(...)`. Its required host
adapter re-authorizes the current query, receives no credentials, and records a
provenance envelope after the engine re-executes the accepted bounded query.
The envelope names the host decision, adapter, authorization scope, accepted
plan, row count, truncation, and timestamp. Aborting before authorization,
during paging, or before audit recording prevents a successful result.

### Result truth, never a manufactured count

`snapshot.state` is one of `idle`, `loading`, `ready`, `partial`, `stale`,
`cancelled`, `unsupported`, or `error`, and `snapshot.count` names the evidence
behind any number:

| `count.kind` | `count.evidence`                             | Meaning                                  |
| ------------ | -------------------------------------------- | ---------------------------------------- |
| `known`      | `result-total-count` / `exhausted-pages`     | The source reported it, or paging drained |
| `estimated`  | `plan-estimate`                              | The accepted plan estimated it            |
| `partial`    | `loaded-rows`                                | Only `count.loaded` is known             |
| `unknown`    | `none`                                       | No evidence exists                        |

`count.value` is absent for `partial` and `unknown`, the grid renders
`aria-rowcount="-1"`, and the live region says "at least N rows loaded; total
unknown".

Stable row identity is required, not best-effort. A table with no
`identityField` (or `descriptor.schema.primaryKey`) reports `unsupported`, and so
does a table whose declared identity attribute is absent, `null`, or not a
string/number on any returned row. Substituting a row's position in its page
would key it by an offset that changes with every sort, filter, and page
boundary, corrupting selection — so the engine refuses instead.

### Paging modes

`pagingMode: "offset"` (default) issues random-access `Query.pagination`
requests. `pagingMode: "cursor"` drives the source's `stream()` generator — the
protocol-neutral cursor seam — and is therefore forward-only: a jump past the
drained frontier reports `unsupported` instead of serving the wrong page. A
source without `stream` reports `unsupported` for cursor paging.

### Query evidence

`snapshot.evidence` carries the accepted plan's `planId`, `planFingerprint`,
`pushdown`, and `fidelity`, plus a `work` list that attributes each unit of work
to the `server`, `worker`, or `client` tier. Remote plan steps are server work,
non-remote residual steps are attributed to `residualExecution` (`"client"` by
default, `"worker"` when a worker executes them), filter degradation is recorded
as a residual, and virtualization plus column formatting are always recorded as
client presentation work. `featureTableWorkByTier(evidence, tier)` selects one
tier.

The grid projects that same evidence into a compact, accessible **Query
execution** badge list. A Server, Worker, or Client badge is rendered only when
the accepted evidence records work at that tier; its tooltip names every
concern and detail, so the UI never infers pushdown from a protocol name.

Page-cache identity (`featureTablePageCacheKey`) includes the source id and
version, schema identity, accepted-plan fingerprint, filter, sort, projection,
authorization scope, and freshness — so a stale page can never answer a
different question.

The table consumes only canonical `Source.query()`, so protocol translation of
its filter, sort, projection, pagination, spatial, and aggregate requests is the
adapters' job; there is no table-specific protocol branch.

### Linked exploration state

`linkFeatureTableToExploration(table, view)` binds the table to an
`ExplorationViewController` in both directions. Table selection, sort, filters,
and the virtualization window (as the shared `page` slice) publish outward; peer
changes to selection, sort, visible fields, and filters apply inward. Row keys
and exploration selection targets round-trip deterministically through
`table.keysForTargets()` and `table.selectionTargets()`, so map-to-table and
table-to-map selection agree on identity.

Extent linkage is explicit. A table starts in `"independent"` viewport mode;
`setViewportMode("linked")` applies `setViewportExtent(...)` as a bounded
spatial query. `linkFeatureTableToExploration(table, view, { extent: true })`
tracks the shared map extent, while omitting the option keeps map navigation
from changing the table question.

`table.aggregate({ groupBy, metrics })` executes a single bounded aggregate
request through the same planner, filter, extent, cancellation, and evidence
seams as row navigation. Aggregate rows never enter the page cache.

Selection is independent of cache residency: `keysForTargets()` resolves any
target for the table's own source — computed from the target's id, not looked up
in the page cache — so a map selecting a feature far outside the loaded window
still selects the right row, and selecting it does not clear the shared
selection. Targets for other sources resolve to nothing, and publishing the
table's selection outward replaces only its own source's entries, leaving a
multi-source workspace's peer selections intact.

```ts doc-test=skip reason="partial excerpt requires application host context"
const grid = context.connectView({ id: "grid", role: "grid" });
const unlink = linkFeatureTableToExploration(table, grid);
// ... later, on teardown:
unlink();
```

### Realtime deltas preserve interaction state

`table.applyRealtimeDiff(diff)` accepts a reconciliation diff from
`@honua/sdk-js/realtime` directly. Updates patch rows in place — a delta never
reorders a materialized page behind the user — so the focused cell, selected
rows, sort, and window survive. When state cannot be preserved the outcome
announces a documented conflict instead of failing silently:

| Conflict code            | Cause                                              |
| ------------------------ | -------------------------------------------------- |
| `sort-key-changed`       | An update changed a sorted column's value           |
| `selection-invalidated`  | Selected rows were deleted upstream                 |
| `focused-row-deleted`    | The focused row was deleted upstream                |
| `filter-membership-unknown` | An update may have moved a row into or out of the filtered result |
| `snapshot-reset`         | A replacement snapshot arrived                      |
| `schema-changed`         | The source schema changed                           |

Conflicts appear in `snapshot.conflicts`, are read out by the grid's polite live
region, and are dispatched as `honua-table-conflict`.

### Keyboard and screen-reader contract

The grid follows the WAI-ARIA `grid` pattern for the WCAG 2.2 AA workflow:
`role="grid"` with `aria-rowcount` / `aria-colcount` / `aria-busy`,
`role="row"` and `role="gridcell"` carrying 1-based
`aria-rowindex` / `aria-colindex` so a virtualized window still announces
absolute positions, `aria-sort` per column header, `aria-selected` per row, and
a `role="status" aria-live="polite"` region for result truth and conflicts.
Exactly one cell is tabbable (roving `tabindex`).

| Keys                    | Action                                                |
| ----------------------- | ----------------------------------------------------- |
| Arrow keys              | Move the focused cell                                 |
| `Home` / `End`          | First / last cell in the row                          |
| `Ctrl`/`Cmd` + `Home`/`End` | First / last cell in the grid                     |
| `PageUp` / `PageDown`   | Move one window, loading the page focus lands on      |
| `Enter` / `Space`       | Select the focused row                                |

Clicking a column header toggles its sort (`Shift`-click adds a secondary sort
key). The `row-height` attribute sizes the virtualization spacers; keep it in
step with any custom row CSS.

The key map runs in Chromium against the bounded lane with real key presses
(`test/playwright/control-accessibility.spec.mjs`): focus stays on the landed
cell after `PageDown` moves the window and after `Ctrl`+`Home` moves it back.

### Related records and attachments of the selected row

`<honua-feature-table-records>` shows the related records and attachments of
the feature selected in the table. Bind it and the table to one
`<honua-exploration>` and it follows the shared selection; nothing calls the
table.

```html
<honua-exploration id="parcels-view" sources="parcels"></honua-exploration>
<honua-feature-table id="parcel-table" exploration="parcels-view"></honua-feature-table>
<honua-feature-table-records exploration="parcels-view"></honua-feature-table-records>
```

```ts doc-test=skip reason="requires a connected source with relationships and attachments"
const panel = document.querySelector("honua-feature-table-records")!;
panel.records = createHonuaFeatureRecords({
  source: parcels,
  relationships: [{ id: 0, label: "Permits", outFields: ["permit_no", "status"] }],
  pageSize: 10,
  limits: { maxBytes: 10_000_000, allowedContentTypes: ["image/jpeg", "application/pdf"] },
  loadAttachmentPage, // optional: a bounded listing of existing attachments
});
```

- Related records are paged by the server: each page is one
  `Source.queryRelated` call with `pagination: { offset, limit }`. Next is
  enabled while the server reports more (`exceededTransferLimit`). A
  response larger than the page is refused rather than shown; a REST server
  must also honor `resultOffset`, which Honua servers do. A newer page
  request cancels an older one for the same relationship.
- Adding an attachment goes through `uploadAttachment()` with the configured
  `limits` (checked before anything is sent), a progress bar fed by its
  `onProgress`, and Cancel wired to its abort signal. Without `limits` the
  panel says adding is unavailable instead of offering it.
- An attachment added in this session can be undone exactly: the panel plans
  the inverse with `planCompensatingEdit()` and sends it with
  `undoCommittedEdit()`. Deleting goes through `deleteAttachments()` after a
  confirm step that says the delete cannot be undone.
- Existing attachments are listed one bounded window at a time, through
  `AttachmentApi.listPage` where the source pages attachment lists (gRPC-Web)
  or a host `loadAttachmentPage`; without either the panel says so and still
  offers adding.
- Every string comes from `messages` (`HonuaFeatureTableRecordsMessages`).
  Paging, upload, cancel, undo, delete, confirm and keep are native buttons,
  and a re-render returns focus to the control that had it.

## Production-Tier Feature Editing (`honua-feature-editor`)

`honua-feature-editor` is the production-tier editing surface. It
composes the public contract edit primitives — `createEditSketchWorkflow`,
`createEditSession`, snapping, attachment staging, undo/redo, optimistic hooks
— rather than reimplementing any protocol behavior, and it imports no
protocol-specific adapter. The survival-tier `honua-editor` remains available
as the simpler controller-bound widget.

Wire it to a `Source` through `createFeatureEditorWorkflow`:

```ts doc-test=skip reason="partial excerpt requires an editable Source and application host context"
import {
  createFeatureEditorWorkflow,
  defineHonuaWebComponents,
} from "@honua/app-platform/web-components";

defineHonuaWebComponents();

const workflow = createFeatureEditorWorkflow({
  source: dataset.source("permits")!,
  // Optional. Subtypes are a presentation contract: one field carries the
  // subtype code, and each subtype narrows the valid choices per field.
  subtypes: {
    field: "permit_kind",
    defaultCode: 1,
    subtypes: [
      { code: 1, name: "Residential" },
      {
        code: 2,
        name: "Commercial",
        fieldOverrides: {
          status: { domain: { type: "coded-value", codedValues: [{ name: "Under review", code: "review" }] } },
          inspector: { required: true },
        },
      },
    ],
  },
  // Deny-only. An override can never grant an operation the source lacks.
  operations: { delete: { available: false, reason: "Permits are archived, never deleted." } },
});

const editor = document.querySelector("honua-feature-editor")!;
editor.workflow = workflow;
editor.selectedFeature = selectedPermit; // drives update / delete availability

workflow.begin("update");
const review = workflow.preflight();
// No adapter call occurs. The review contains source/feature identity, changed
// field names, geometry/attachment counts, and validation — never values,
// coordinates, attachment payloads, locators, or credentials.
if (!review.ready) console.warn(review.blockers, review.validation.errors);
```

`editor.fieldPresentation` can select the displayed attribute controls, set their
order, and override their labels without altering the workflow's source metadata:

```ts doc-test=compile
import type { HonuaFeatureEditorElement } from "@honua/app-platform/web-components";

const editor = document.querySelector<HonuaFeatureEditorElement>("honua-feature-editor")!;
editor.fieldPresentation = [
  { name: "status", label: "Permit status" },
  { name: "permit_no", label: "Permit number" },
];
```

Names match fields exactly; a name absent from the current form renders no
control. Set the property to `undefined` to restore the complete schema form.
The element copies the configuration and escapes labels. Omitted fields keep
their original required, nullable, default, domain and read-only constraints;
their validation errors remain visible in the alert summary, and a missing
required value still blocks submission without transport. This property does
not interpret WebMap formInfo or Arcade, change permissions, or change which
attributes the workflow validates and commits. Hosts must review and translate
any external presentation definition separately.

What the element derives, and what it refuses:

- **Form from metadata.** Controls, labels, coded-value choices, numeric range
  bounds, max lengths, required and read-only state all come from the source's
  public schema (with domains projected across by `editorFieldsFromSchema`) plus
  the active subtype's overrides. No service field name is hard-coded.
- **Truthful per-operation state.** `create` / `update` / `delete` are gated
  independently. An evaluated `capabilityProfile` wins over the coarse
  `applyEdits` capability, so `authorization-required`, `authorization-denied`,
  and `policy-disabled` are surfaced with their reason codes instead of a
  disabled button with no explanation. A read-only or partially editable service
  renders each blocked operation's reason.
- **Rejection is never success.** A draft that fails validation (including a
  subtype-narrowed domain) is never transported — the commit reports
  `transported: false`. Every non-succeeded `applyEdits` outcome maps to
  `rejected`, `conflict`, `unsupported`, or `cancelled`, and a partial apply is
  reported as such.
- **Explicit conflict resolution.** A version / precondition failure, or a
  divergent external change to the drafted feature, parks the draft in
  `conflict`; submitting again is refused until `resolveConflict("keep-mine" |
  "discard-mine" | "reload")` records a decision.
- **Realtime safety.** `workflow.applyExternalChange(feature)` ignores changes to
  other features entirely (no re-render, so selection, unsaved values, focus, and
  caret survive), adopts server values only for fields the user has not touched,
  and escalates a divergent token to a conflict.
- **Redacted attachments.** Staged attachment payloads — including string URLs
  that may carry credentials — never enter component state or an emitted event;
  only name, content type, size, and status do.
- **One mutation receipt.** An accepted or attachment-partial commit carries a
  credential-free `mutationReceipt`. Feed it to
  `createHonuaFeatureMutationReconciler(...)` to update the configured map,
  table, details, counts, selection, tile, query, and offline owners once. The
  receipt's `mutationId` also deduplicates the matching realtime echo: record
  the receipt in `createHonuaFeatureMutationEchoLedger()` with the request
  correlation id or the version the write produced, look each realtime event
  up with `ledger.match(...)`, and reconcile the matched receipt, which the
  reconciler then reports as `duplicate`. A bare feature id never matches, so
  another writer's change to the same feature is still applied.
- **Review before transport.** `workflow.preflight()` is a dry-run contract for
  approval UI and audit logs. It validates the current draft and returns only a
  credential-free operation/source/identity summary plus changed field names,
  geometry state, attachment counts, and blockers. It never calls an adapter.
  Its `mutationId` is allocated when the draft opens and remains stable through
  validation fixes, transport retry, realtime reconciliation, and the accepted
  mutation receipt. The current `Source.applyEdits` contract does not accept an
  idempotency key, so this identity deduplicates application reconciliation; it
  does not yet make protocol transport idempotent.
- **Explicit offline recovery.** `queueHonuaFeatureEditorDraft(...)` persists a
  validated JSON-compatible draft through the canonical offline edit queue and
  moves the editor to `queued`. Later queue records are projected with
  `reconcileHonuaFeatureEditorOfflineEdit(...)` into retryable, conflict,
  cancelled, or committed states. Staged attachments fail closed because the
  queue cannot persist their payloads; they are never silently omitted. Resolve
  the element's `honua-feature-edit-offline-conflict` request with
  `resolveHonuaFeatureEditorOfflineConflict(...)`; the durable queue transition
  happens before the component leaves its conflict state.
- **Keyboard and screen-reader complete.** The whole workflow, geometry
  included, is usable without the map canvas: labelled native controls with
  `aria-required` / `aria-invalid` / `aria-describedby`, `role="alert"` problem
  regions, a `role="status"` live message, a GeoJSON geometry textarea with
  **Apply geometry** / **Clear geometry**, `Escape` to cancel, and
  `Ctrl`/`Cmd`+`Z` (with `Shift`) for undo / redo.

Geometry can additionally be drawn on the map. `createTerraDrawEditorSketch` is
the app-platform default: it constructs terra-draw (an optional peer) for a
MapLibre map, wires SDK snapping, reports terra-draw's real tool support so
`rectangle` / `circle` become enabled, and re-binds itself to each new draft.

```ts doc-test=skip reason="partial excerpt requires terra-draw peers and a MapLibre map"
import { createTerraDrawEditorSketch } from "@honua/app-platform/web-components";

const sketch = await createTerraDrawEditorSketch(map, { workflow, snapping: { index } });
sketch.setTool("polygon"); // arms terra-draw and the workflow together
await sketch.ready(); // resolves once bound to the current draft
```

Apps that construct terra-draw themselves use `bindEditorSketch(draw, { workflow })`
and, for snapping, `editorSnappingOptions(workflow, { index })`. Route snapping
through that helper rather than passing a model directly: terra-draw resolves its
snapping hook once per mode, and the editor builds a new contract sketch model
for every draft, so a directly-passed model would pin snapping to the first
draft and make `setSnapping(...)` on later drafts a silent no-op.

Two lifecycle details worth knowing:

- **Superseded submits.** An `AbortSignal` is advisory, so a transport may settle
  a submit the editor has already moved on from. A completion that no longer
  owns the workflow never writes to it: the commit comes back with
  `superseded: true` and `status: "cancelled"`, its `snapshot` describes the
  *current* draft, and the workflow makes no claim about the superseded edit's
  server outcome (`failures` carries whatever the service reported).
- **Detach and reattach.** The element holds its workflow subscription only
  while connected, and re-takes it — re-reading state it missed — on reconnect,
  so moving the editor in the DOM does not leave it frozen.

Events: `honua-feature-edit-change` (redacted snapshot on every state change)
and `honua-feature-edit-commit` (the submit outcome, including `transported`).

## Swipe compare

`honua-swipe-control` (from `@honua/app-platform/controls`) clips the top of
two stacked MapLibre maps along a draggable divider. The host positions both
maps; the control only clips and draws the divider.

```html
<div class="compare">
  <div id="before-map"></div>
  <div id="after-map"></div>
  <honua-swipe-control sync-cameras bottom-label="2020" top-label="2025" label="Compare years"></honua-swipe-control>
</div>
```

```ts doc-test=skip reason="partial excerpt requires two mounted maps"
document.querySelector("honua-swipe-control")!.connect(afterMap, beforeMap);
```

- `sync-cameras` keeps center, zoom, bearing and pitch in step: moving either
  map moves the other, and the copy never echoes back. The bottom map takes
  the top map's camera when sync starts. Maps without camera methods are left
  unsynchronised.
- `bottom-label` / `top-label` draw side labels against the handle: the bottom
  map's label on the side it shows through, the top map's on the other. They
  also set the divider's `aria-valuetext`, e.g. "2020 30%, 2025 70%".
- The control stacks above map overlays; override the stacking order with the
  `--honua-swipe-z-index` custom property (default 10).
- The divider is an ARIA slider: arrows step 1 (Shift steps 10), Page Up /
  Page Down step 10, Home / End jump to the ends.

## Production qualification matrix

Production support for the component kit is tracked as a matrix rather than a
claim in prose: every shipped tag against every gate that matters for
accessibility, localization, visual behaviour, CSP, lifecycle cleanup and bundle
cost. `pass` means an automated check backs the claim, `pending` means there is
no verdict yet, and `n/a` carries an argument. The `Tier` column records the
functional maturity a component has reached, which is a different axis from
clearing every gate.

<!-- component-qualification:start -->
<!-- GENERATED by scripts/component-qualification.mjs from src/controls/qualification.ts. Do not edit by hand; run npm run qualification:components. -->

931 cells across 49 components x 19 gates: **606 passing**, 58 failing, 160 pending, 107 not applicable.

2 of 49 components have cleared every gate. That is a different axis from the catalog's `supportTier`, which records the functional maturity a feature issue delivered: 2 component(s) are `production-tier` and still carry open gates, listed per component as `openGates` in the manifest.

Accessibility scan: 46 entries pass, 0 fail and 3 are not yet scanned, each with its reason and owner in the manifest.

| Component | Tier | keyboard-behavior | screen-reader-semantics | focus-restoration | reduced-motion | high-contrast | responsive-layout | localization | pseudo-locale | rtl | accessibility-scan | visual-regression | strict-csp | zero-console-error | deterministic-disposal | duplicate-listener | memory-leak | ssr-import | secure-export | bundle-budget |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `honua-catalog-picker` (controls) | survival | pass | pending | pending | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pending | pending | pending | pass | pass | n/a | pass |
| `honua-filter-builder` (controls) | survival | pass | pending | pending | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pending | pending | pending | pass | pass | n/a | pass |
| `honua-data-export` (controls) | survival | pending | pending | pending | n/a | FAIL | FAIL | FAIL | pass | FAIL | pass | pending | pass | pending | pending | pending | pass | pass | pending | pass |
| `honua-basemap-switcher` (controls) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-swipe-control` (controls) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-legend` (controls) | survival | n/a | pass | n/a | n/a | pass | pass | pass | pass | pass | pending | pending | pass | pass | pass | n/a | pass | pass | n/a | pass |
| `honua-layer-list` (controls) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pending | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-map` (web-components) | survival | pass | pass | pass | pass | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-layer-list` (web-components) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-legend` (web-components) | survival | n/a | pass | n/a | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | n/a | pass | pass | n/a | pass |
| `honua-feature-table` (web-components) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-feature-inspection` (web-components) | production | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-search` (web-components) | survival | pass | pass | pass | pass | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-editor` (web-components) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-feature-editor` (web-components) | production | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pass | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-chart` (web-components) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-basemap-control` (web-components) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-bookmarks` (web-components) | survival | pass | pass | pass | pass | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-locate-control` (web-components) | survival | pass | pass | pass | pass | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-measure-control` (web-components) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-measurement` (web-components) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pending | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-time-slider` (web-components) | survival | pass | pass | pass | pass | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-sketch-control` (web-components) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-print-export` (web-components) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | pass | pass |
| `honua-map-status` (web-components) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-action-panel` (web-components) | survival | pass | pass | pass | n/a | pass | pass | pass | pass | pass | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-zoom` (web-components) | survival | pending | pending | pending | n/a | FAIL | FAIL | FAIL | pass | FAIL | pass | pending | pass | pending | pending | pending | pass | pass | n/a | pass |
| `honua-home` (web-components) | survival | pending | pending | pending | n/a | FAIL | FAIL | FAIL | pass | FAIL | pass | pending | pass | pending | pending | pending | pass | pass | n/a | pass |
| `honua-scale-bar` (web-components) | survival | pending | pending | pending | n/a | FAIL | FAIL | FAIL | pass | FAIL | pass | pending | pass | pending | pending | pending | pass | pass | n/a | pass |
| `honua-compass` (web-components) | survival | pending | pending | pending | n/a | FAIL | FAIL | FAIL | pass | FAIL | pass | pending | pass | pending | pending | pending | pass | pass | n/a | pass |
| `honua-fullscreen` (web-components) | survival | pending | pending | pending | n/a | FAIL | FAIL | FAIL | pass | FAIL | pass | pending | pass | pending | pending | pending | pass | pass | n/a | pass |
| `honua-attribution` (web-components) | survival | pending | pending | pending | n/a | FAIL | FAIL | FAIL | pass | FAIL | pass | pending | pass | pending | pending | pending | pass | pass | n/a | pass |
| `honua-feature-pager` (web-components) | survival | pending | pending | pending | n/a | FAIL | FAIL | FAIL | pass | FAIL | pass | pending | pass | pending | pending | pending | pass | pass | n/a | pass |
| `honua-attachments` (web-components) | survival | pending | pending | pending | n/a | FAIL | FAIL | FAIL | pass | FAIL | pass | pending | pass | pending | pending | pending | pass | pass | n/a | pass |
| `honua-scale-range` (web-components) | survival | pending | pending | pending | n/a | FAIL | FAIL | FAIL | pass | FAIL | pass | pending | pass | pending | pending | pending | pass | pass | n/a | pass |
| `honua-directions` (web-components) | survival | pending | pending | pending | n/a | FAIL | FAIL | FAIL | pass | FAIL | pass | pending | pass | pending | pending | pending | pass | pass | n/a | pass |
| `honua-indicator` (web-components) | survival | n/a | pass | n/a | n/a | pending | FAIL | pass | pass | pending | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-nearby` (web-components) | survival | pass | pass | FAIL | n/a | pending | FAIL | pass | pass | pending | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-add-data` (web-components) | survival | pending | pass | FAIL | n/a | pending | FAIL | pass | pass | pending | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-sun-study` (web-components) | survival | pass | pass | pass | n/a | pending | FAIL | pass | pass | pending | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-scene-measurement` (web-components) | survival | pass | pass | pass | n/a | pending | FAIL | pass | pass | pending | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-scene-bookmarks` (web-components) | survival | pass | pass | pass | n/a | pending | FAIL | pass | pass | pending | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-exploration` (web-components) | survival | n/a | n/a | n/a | n/a | n/a | n/a | n/a | pass | n/a | pass | n/a | pass | pass | pass | pending | pass | pass | n/a | pass |
| `honua-coordinate-conversion` (web-components) | survival | pass | pass | pass | n/a | pending | FAIL | pass | pass | pending | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-feature-table-records` (web-components) | survival | pass | pass | pass | n/a | pending | FAIL | pass | pass | pending | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-overview-map` (web-components) | survival | pass | pass | pending | n/a | pending | FAIL | pending | pass | pending | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-zoom-slider` (web-components) | survival | pass | pass | pending | n/a | pending | FAIL | pending | pass | pending | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-box-select` (web-components) | survival | pass | pass | pending | n/a | pending | FAIL | pending | pass | pending | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |
| `honua-split-map` (web-components) | survival | pass | pass | pending | n/a | pending | FAIL | pending | pass | pending | pass | pending | pass | pass | pass | pass | pass | pass | n/a | pass |

Gate definitions and per-cell evidence and notes live in
[`config/component-qualification.v1.json`](../config/component-qualification.v1.json).
<!-- component-qualification:end -->

#### New feature default values

Opening a create draft preserves explicitly supplied feature/template attributes,
including `null`, `0`, `false`, and empty strings. For absent values, the workflow
chooses the configured subtype `defaultCode` first, otherwise the subtype field's
schema default. It then materializes writable field defaults from that resolved
subtype, with subtype overrides taking precedence over schema defaults. Those
values are part of the draft: displayed values, preflight and the mutation agree.
Invalid defaults still fail normal validation before transport. Server-managed
read-only fields receive no client-side default writes.

`begin("create", feature)` accepts an explicit template's prototype attributes;
the workflow does not parse WebMap template definitions itself. Initialization
applies only to a new create draft. It does not fill missing values in updates or
deletes, and changing a subtype after opening a draft does not overwrite edits
with another template's values.

## Visual filter builder

`@honua/app-platform/controls` exports the opt-in `<honua-filter-builder>`
control, `compileFilterBuilder`, and `applyFilterBuilder`. Register the element
explicitly with `defineHonuaFilterBuilder()` or through the component registry.

```ts doc-test=skip reason="partial excerpt requires a source and application host context"
import {
  defineHonuaFilterBuilder,
  HonuaFilterBuilderElement,
} from "@honua/app-platform/controls";
import { createFilterRegistry } from "@honua/sdk-js/runtime";

defineHonuaFilterBuilder();
const builder = new HonuaFilterBuilderElement();
builder.registry = createFilterRegistry();
builder.draft = {
  sourceId: "towns",
  ownerId: "town-filters",
  fields: [
    { name: "name", type: "string" },
    { name: "population", type: "number" },
    { name: "observed", type: "datetime" },
  ],
  rows: [{ field: "population", operator: "gte", value: "1000" }],
  extent: [-158, 20, -157, 22],
  time: {
    field: "observed",
    start: "2026-01-01T00:00:00Z",
    end: "2026-02-01T00:00:00Z",
  },
};
builder.addEventListener("honua-filter-change", (event) => {
  const { query, cql2 } = (event as CustomEvent).detail;
  // Pass query to the selected Source and show cql2 in the host query panel.
  console.log(query, cql2);
});
document.body.append(builder);
```

Rows, the optional WGS84 extent, and the time range are combined with AND
through the canonical query compiler. The editor supports at most 32 rows,
schema field names that are identifiers, typed numeric and boolean values,
string patterns, null checks, and timestamps with an explicit timezone. Invalid
input preserves the previously applied registry state and CQL2. Extents must be
ordered west/south/east/north. An extent crossing the antimeridian requires a
host-provided spatial editor that supports multiple extents.

### Spatial clauses

`spatialRows` hold `intersects`, `within` and `within-distance` clauses against
a geometry the host offers in `references`: the current `sketch`, the current map
`view`, or the current `selection`, each in the `envelope()` / `point()` /
`polygon()` shape in WGS84 (the CQL2 output names no filter CRS, so other
references are refused) with an optional `label` ("the selected parcel"). Each row
describes itself in words, for example "Within 500 ft of the selected parcel".
`match: "any"` joins attribute and spatial rows with OR; the extent and time range
always narrow the result.

```ts doc-test=skip reason="partial excerpt requires a sketch and a selected feature"
builder.draft = {
  sourceId: "parcels",
  ownerId: "notification",
  fields: [{ name: "zone", type: "string" }],
  rows: [{ field: "zone", operator: "eq", value: "R1" }],
  match: "any",
  references: { selection: { ...point(-157.855, 21.305), label: "the selected parcel" } },
  spatialRows: [{ operator: "within-distance", geometry: "selection", distance: 500, unit: "feet" }],
  conformsTo: server.conformsTo,
};
// cql2: (zone = 'R1') OR (S_DWITHIN(geometry, POINT(-157.855 21.305), 152.4))
```

Text and JSON output use `S_INTERSECTS`, `S_WITHIN` and `S_DWITHIN` (distance in
meters as the third argument; `S_DWITHIN` is outside CQL2 1.0).
`readFilterBuilderSpatialCql2Json()` reads a written clause back into a row when
its geometry is still on offer. Set `conformsTo` to the server's conformance list
to refuse what it does not advertise: `intersects` needs `basic-spatial-functions`
(point) or `basic-spatial-functions-plus` (a box is written as a polygon), `within` needs
`spatial-functions`, and `within-distance` needs the distance class
`FILTER_BUILDER_DISTANCE_CONFORMANCE_CLASS`
(`http://honua.dev/spec/ogcapi-features/1.0/conf/cql2-s-dwithin`), whose distance is meters
measured on the ellipsoid. A server that lists the spatial classes but not the distance
class keeps the other relations, and the panel says distance filtering is not offered.
The distance is always sent in meters: feet, kilometers and miles are converted, and the
clause's description states the meters, for example "Within 152.4 m (500 ft) of the
selection". A refused clause shows a message and sends no request. `applyFilterBuilder` writes a draft the registry's field clauses
cannot hold (`match: "any"` across several rows, `within-distance`, or more than one
area) as one `expression` clause holding the same filter the builder queries, so a
draft the builder can query is never refused. In a `<honua-exploration>` context
the builder publishes those clauses, and each area, as `expression` filters: the
indicator, chart statistics and feature table send them as `Query.filter`, and a
map layer applies the attribute-only ones and dispatches `honua-map-filter-gaps`
(`{ layerId, gaps }`) with a sentence for each filter its style cannot apply.

Set `countRows` to an async `(query, signal) => number` callback to display a
matching count. The callback and `honua-filter-change` detail contain this
builder's query only. Hosts that also use chart or table filters should compose
the shared registry query in their adapter before counting or reading rows.
Honor the abort signal to cancel superseded requests. A failed count keeps the
valid filter applied and displays a fixed unavailable status.

Each draft needs a unique `ownerId` within its registry. Applying replaces only
that owner's clauses; changing registry/source/owner or detaching removes them.
Other owners' clauses remain. Drafts are copied on assignment and retrieval.
The element performs no network requests and carries no credentials; the host
owns Source selection, request authorization, and map/table refresh.

### Operators, picklists, live apply and compact layout

Each field offers only the operators CQL2 can express for its type:
`filterBuilderOperatorsFor(field)` returns them, and a field's own `operators`
list narrows (never widens) that set. Numbers add `between` (row `values:
[lower, upper]`) and `in`; text adds `in` and `like`; booleans offer equality
and null checks; dates offer comparisons and null checks, with ranges through
the time range. An `in` row takes up to 64 values in `values`.

```ts doc-test=skip reason="partial excerpt requires a source and application host context"
builder.draft = {
  sourceId: "parcels",
  ownerId: "zoning-filters",
  fields: [
    { name: "acres", type: "number" },
    { name: "zone", type: "string", domain: [{ value: "R1", label: "Residential" }] },
    { name: "plan_area", type: "string", operators: ["eq", "in"] },
  ],
  rows: [
    { field: "acres", operator: "between", values: ["2", "40"] },
    { field: "plan_area", operator: "in", values: ["Downtown", "Harbor"] },
  ],
};
builder.distinctValues = async (field, signal) => fetchDistinctValues(field.name, signal);
builder.setAttribute("live-apply", "");
builder.setAttribute("layout", "compact");
```

A field's `domain` becomes a value picklist, and an `in` row becomes a
multiple select. For fields without a domain, set `distinctValues` to an async
`(field, signal) => string[]` callback; it is called once per field in use, its
first 200 distinct text values become the picklist, and its signal aborts when
the source changes or the element disconnects. Without a picklist, `in` takes
one value per line.

`live-apply` applies the draft after edits pause (`live-apply-delay`, default
300 ms, at most 5000 ms) instead of waiting for the Apply button; invalid edits
show the not-applied status and keep the previous filter. Every
`honua-filter-change` detail carries `cql2` (text) and `cql2Json`, the same
filter as CQL2 JSON: timestamps in their tagged UTC form, the time range as
`t_intersects` with an interval and the extent as an `s_intersects` bbox.
`layout="compact"` puts each row on one line and hides the row labels visually
while keeping them as accessible names; below a 320 px container every layout
stacks. Assign `messages` with any subset of `FILTER_BUILDER_MESSAGES` to
translate every label, status and operator name.
