---
type: reference
title: "Honua JS SDK Quick Reference"
description: "Single-page quick reference for @honua/sdk-js core client, data-to-map mounting, cloud-native, printing, routing, offline, and Web Components APIs."
---
# Honua JS SDK Quick Reference

Single-page scannable reference for the core `@honua/sdk-js` APIs and the `@honua/app-platform/web-components` control catalog. Every snippet uses canonical 1.0 subpaths and runs against any open-standards or GeoServices endpoint.

## Core Client & Data-to-Map

### `createHonua(options?)` — `@honua/sdk-js`

Creates an instance-scoped lifecycle owner for discovery, queries, map mounting, and disposal.

```ts doc-test=compile
import { createHonua } from "@honua/sdk-js";
import { maplibreRenderer } from "@honua/sdk-js/runtime";
import * as maplibregl from "maplibre-gl";

const honua = createHonua({ discoveryCacheMaxEntries: 128 });
const data = await honua.connect("https://demo.honua.io/rest/services/maui-parcels/FeatureServer/1");
const mounted = await data.mount("#map", { renderer: maplibreRenderer(maplibregl) });
await mounted.ready;
```

| Option / Method | Type | Description |
| --- | --- | --- |
| `createHonua({ baseUrl?, discoveryCacheMaxEntries? })` | Factory | Creates an isolated SDK runtime with bounded metadata caching. |
| `honua.connect(url, options?)` | `Promise<HonuaKernelConnection>` | Discovers protocol capabilities (GeoServices, OGC API, STAC, PMTiles, COG, GeoParquet). |
| `honua.layer(serviceId, layerId, options?)` | `Promise<HonuaKernelConnection>` | Connects via `baseUrl` discovery to a GeoServices FeatureServer layer (`connection.layer(id)` returns `Source`). |
| `honua.collection(collectionId, options?)` | `Promise<HonuaKernelConnection>` | Connects via `baseUrl` discovery to an OGC API Features collection (`connection.collection(id)` returns `Source`). |
| `honua.dispose()` | `Promise<void>` | Disposes mounted maps, subscriptions, and in-flight requests (`Symbol.asyncDispose` supported). |

### `data.mount(container, options)` & `mountSource(map, source, options)` — `@honua/sdk-js/map`

Mounts a queried or live source onto a MapLibre map with optional viewport re-querying, styling, popups, tooltips, and visualization presets.

| Option | Type | Description |
| --- | --- | --- |
| `renderer` | `MapRenderer` | Renderer bridge (`maplibreRenderer(maplibregl)` from `@honua/sdk-js/runtime`). |
| `query` | `Query \| QueryPlan` | Canonical query (`where`, `fields`, `bbox`, `limit`, `spatialFilter`, `crs`). |
| `viewportQuery` | `boolean \| ViewportQueryOptions` | Automatically re-queries on `moveend` with debouncing, abort-previous, and zoom gating. |
| `visualization` | `VisualizationPresetOptions \| VisualizationPresetResult` | Declarative preset (`{ kind: "cluster" \| "heatmap" \| "choropleth", ... }`). |
| `featurePopup` / `popup` | `(feature) => string \| Node \| { title?, fields? } \| null` | Declarative click popup rendered with safe DOM text APIs and auto-disposal. |
| `tooltip` | `(feature) => string \| null` | Declarative hover callout tooltip with pointer cursor and auto-disposal. |
| `fitBounds` | `boolean \| { padding?: number; maxZoom?: number }` | Fits camera to the initial feature extent. |

### `Source` & `Query` — `@honua/sdk-js/contract`

| Member | Type | Description |
| --- | --- | --- |
| `source.query(query)` | `Promise<FeatureCollection>` | Executes a bounded feature query (`where`, `fields`, `spatialFilter`, `pagination`, `signal`). |
| `source.queryH3(request)` | `Promise<H3AggregationResult>` | Executes server-side OGC `/h3` hexagonal spatial aggregation. |
| `source.applyEdits(edits)` | `Promise<ApplyEditsResult>` | Submits adds, updates, and deletes through GeoServices or WFS-T. |
| `envelope(xmin, ymin, xmax, ymax, sr?)` | Helper | Constructs a canonical bounding-box spatial filter. |

### Map Sync & Selection Helpers — `@honua/sdk-js/map`

| Helper | Signature | Description |
| --- | --- | --- |
| `bindViewportQuery(map, source, options)` | `ViewportQueryHandle` | Debounced `moveend` viewport re-query hook with abort-previous and camera snapshot. |
| `createTemporalPlayback(options)` | `TemporalPlayback` | Frame-stepped time-window playback driving MapLibre layer filters and `<honua-time-slider>`. |
| `syncMaps(maps, options?)` | `SyncMapsHandle` | Synchronizes center, zoom, bearing, and pitch across maps (`pause()`, `resume()`, `syncNow()`, `dispose()`). |
| `createBoxSelectInteraction(map, options)` | `BoxSelectInteractionHandle` | Shift+drag rubber-band bounding-box `"select"` or `"zoom"` interaction. |

### Cloud-Native, Printing, Static Maps & Wave 2.5 Clients

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `PrintingClient` / `createPrintingClient` | `@honua/sdk-js/honua` | `listTemplates()`, `exportMap()` (PDF/PNG32/JPG sync & async jobs). |
| `StaticMapClient` / `buildStaticMapUrl` | `@honua/sdk-js/honua` | `buildUrl()`, `fetchImage()` for bounded static map thumbnails and reports. |
| `VersionManagementClient` | `@honua/sdk-js/honua` | Branch version create, reconcile, post, and edit sessions. |
| `TerrainClient` / `VectorTileServerClient` | `@honua/sdk-js/honua` | Elevation/terrain service queries and vector tile style/metadata clients. |
| `readFlatGeobufFeatures` / `readCsvFeatures` | `@honua/sdk-js/cloud-native` | Zero-dependency streaming FlatGeobuf v3 and Geo-CSV/WKT readers. |
| `createOfflineRegionManifest` | `@honua/sdk-js/offline` | Bounded downloadable offline regions, edit queues, and sync diagnostics. |
| `osrmRoutingProvider` / `valhallaRoutingProvider` | `@honua/sdk-js/routing` | Provider-pluggable routing and travel-time isochrones. |

---

## `<honua-map>` Universal Camera & Events — `@honua/app-platform/web-components`

```html
<honua-map id="main-map" center="-157.8268,21.2765" zoom="13"></honua-map>
```

| Category | Names |
| --- | --- |
| **Methods** | `setView(center, zoom)`, `flyTo(options)`, `fitBounds(bounds, options)`, `zoomIn()`, `zoomOut()`, `getCenter()`, `getZoom()`, `getBounds()`, `resize()` |
| **Events** | `honua-map-ready`, `honua-map-error`, `honua-map-click`, `honua-map-hover`, `honua-map-move`, `honua-map-moveend`, `honua-map-zoom`, `honua-map-zoomend`, `honua-map-contextmenu` |

---

## Honua Web Component Controls Catalog

Register all controls with `import "@honua/app-platform/web-components";` or selectively with `registerHonuaWebComponents({ tags: [...] })`. Theme every control natively in light or dark mode via `--honua-ui-bg`, `--honua-ui-surface`, `--honua-ui-fg`, `--honua-ui-muted`, `--honua-ui-border`, `--honua-ui-accent`, `--honua-ui-accent-fg`, and `--honua-ui-danger`.

### Map Navigation & Chrome

| Element | Key Attributes / Properties | Events | Purpose |
| --- | --- | --- | --- |
| `<honua-map>` | `center`, `zoom`, `bearing`, `pitch` | `honua-map-ready`, `honua-map-click`, `honua-map-moveend` | Renderer-agnostic map container host. |
| `<honua-zoom>` | `.map`, `label` | — | Accessible zoom-in / zoom-out button pair. |
| `<honua-zoom-slider>` | `.map`, `.zoom`, `min`, `max`, `step`, `orientation` | `honua-zoom-change` | Continuous zoom slider with live zoom readout. |
| `<honua-home>` | `.view = { goTo() }`, `label` | — | Resets camera to initial bookmark view. |
| `<honua-compass>` | `.map`, `label` | — | Bearing indicator; click resets north & pitch. |
| `<honua-scale-bar>` | `.map`, `unit` (`metric`/`imperial`) | — | Live cartographic scale bar. |
| `<honua-fullscreen>` | `for`, `label` | `honua-fullscreen-change` | Toggles container fullscreen state. |
| `<honua-attribution>` | `attribution`, `label` | — | Compact open-data attribution strip. |
| `<honua-map-status>` | `.controller`, `attribution`, `label` | `honua-fullscreen-change` | Live representative-fraction scale, attribution, and fullscreen bar. |
| `<honua-locate-control>` | `.controller`, `label` | `honua-locate-change`, `honua-locate-position` | Browser geolocation with explicit permission handling. |
| `<honua-overview-map>` | `.map`, `zoom-offset`, `collapsed`, `expand()`/`collapse()`/`toggle()` | `honua-overview-navigate`, `honua-overview-toggle` | Interactive inset minimap with live viewport extent frame. |
| `<honua-split-map>` | `.primaryMap`, `.secondaryMap`, `connect(primary, secondary)`, `orientation`, `sync` | `honua-split-sync-change` | Synchronized side-by-side map comparator. |

### Layers, Basemaps & Legends

| Element | Key Attributes / Properties | Events | Purpose |
| --- | --- | --- | --- |
| `<honua-layer-list>` | `.layers`, `.controller`, `label` | `honua-layer-visibility-change`, `honua-layer-opacity-change`, `honua-layer-order-change` | Layer visibility toggles, opacity, and ordering. |
| `<honua-legend>` | `.items`, `.controller`, `label` | — | Swatch and ramp legend synchronized with renderers. |
| `<honua-basemap-control>` | `.controller`, `.mode` (`gallery`/`toggle`) | `honua-basemap-change` | Basemap theme gallery and quick toggle. |
| `<honua-bookmarks>` | `.controller`, `label` | `honua-bookmark-change` | Saved 2D map extents and camera jumps. |
| `<honua-add-data>` | `.onAdd`, `label` | `honua-action` | Guided GeoJSON, CSV, FlatGeobuf, or service URL ingestion. |
| `<honua-scale-range>` | `min-scale`, `max-scale`, `label` | — | Scale-dependent visibility indicator. |

### Search, Query, Filtering & Tables

| Element | Key Attributes / Properties | Events | Purpose |
| --- | --- | --- | --- |
| `<honua-search>` | `.geocoder`, `placeholder`, `debounce`, `zoom` | `honua-search`, `honua-geocode-select` | ARIA combobox address geocoder and feature search. |
| `<honua-feature-table>` | `.controller`, `.features`, `label` | `honua-selection-change`, `honua-filter-change` | Sortable, keyboard-navigable attribute table. |
| `<honua-feature-table-records>` | `.records`, `label` | `honua-selection-change` | Virtualized paged record grid for exploration contexts. |
| `<honua-feature-inspection>` | `.inspection`, `label` | `honua-selection-change` | Structured feature attribute and attachment inspector. |
| `<honua-feature-pager>` | `.features`, `label` | — | Multi-feature cycling card for overlapping hits. |
| `<honua-attachments>` | `.attachments`, `label` | — | Feature media attachment list viewer. |
| `<honua-box-select>` | `.map`, `.layers`, `mode`, `trigger`, `label` | `honua-box-select`, `honua-box-zoom`, `honua-box-cancel` | Rubber-band rectangle selection or box-zoom tool toggle. |
| `<honua-exploration>` | `.context`, `label` | `honua-filter-change`, `honua-selection-change` | Shared multi-view exploration coordinator host. |

### Editing, Sketching & Measurement

| Element | Key Attributes / Properties | Events | Purpose |
| --- | --- | --- | --- |
| `<honua-sketch-control>` | `.controller`, `.snappingOptions`, `label` | `honua-sketch-change` | Point, line, and polygon drawing modes with snapping. |
| `<honua-editor>` | `.controller`, `label` | `honua-edit-change` | Feature attribute & geometry editing form. |
| `<honua-feature-editor>` | `.controller`, `label` | `honua-feature-edit-change`, `honua-feature-edit-commit`, `honua-feature-edit-offline-conflict` | Offline-aware feature editor with conflict surfacing. |
| `<honua-measurement>` | `.map`, `mode`, `unit`, `area-unit` | `honua-measure-change` | Interactive 2D geodesic distance and area measurement. |
| `<honua-measure-control>` | `.controller`, `label` | `honua-measure-change` | Controller-bound measurement mode toolbar. |
| `<honua-coordinate-conversion>` | `source-crs`, `target-crs`, `precision`, `format` | `honua-coordinate-change` | Exact CRS transformation panel (`convertPosition`, `convertText`). |

### Time, Analytics, Routing & Export

| Element | Key Attributes / Properties | Events | Purpose |
| --- | --- | --- | --- |
| `<honua-time-slider>` | `.playback`, `label` | `honua-time-change`, `honua-time-playback-change`, `honua-time-histogram-change` | Play/pause, scrub, and time-window playback bar. |
| `<honua-chart>` | `.chartModel`, `label` | `honua-chart-select` | Bar, line, and histogram analytics chart with cross-filtering. |
| `<honua-indicator>` | `.statistic`, `label` | — | Single-value KPI readout bound to aggregate statistics. |
| `<honua-nearby>` | `.map`, `.routing`, `.layers`, `.origin`, `isochrone-minutes` | `honua-nearby-change`, `honua-nearby-select` | Travel-time isochrones and nearest-facility finder. |
| `<honua-directions>` | `.route`, `label` | — | Turn-by-turn route summary and itinerary panel. |
| `<honua-print-export>` | `.exportAdapter`, `title`, `label` | `honua-export` | Fail-closed browser print, PNG snapshot, and sanitized JSON export. |
| `<honua-action-panel>` | `.actions`, `label` | `honua-action` | Grouped workflow toolbar panel. |

### 3D Scene Workspace (`@honua/app-platform/scene-workspace`)

| Element | Key Attributes / Properties | Events | Purpose |
| --- | --- | --- | --- |
| `<honua-sun-study>` | `.map`, `.buildings`, `date`, `time`, `time-zone`, `longitude`, `latitude`, `quality` | `honua-sun-change` | Live solar azimuth/elevation lighting and projected 3D building shadows. |
| `<honua-scene-bookmarks>` | `.store`, `.bookmarks`, `projection`, `vertical-datum` | `honua-scene-bookmarks-change` | Save, restore, and remove 3D camera + time viewpoints. |
| `<honua-scene-measurement>` | `.viewer`, `mode` (`distance`/`area`/`height`), `unit` | `honua-scene-measurement-change` | Keyboard-operable 3D distance, area, and elevation measurement. |
