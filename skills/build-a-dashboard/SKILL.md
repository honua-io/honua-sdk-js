---
name: build-a-dashboard
description: Build full-bleed or workbench GIS dashboards with @honua/ui <honua-exploration layout="canvas|workbench|grid" surface="glass|editorial" sync-url>, <honua-indicator field stat where>, <honua-export formats="csv,geojson,png">, <honua-chart>, <honua-feature-table>, and React hooks.
status: verified-offline
sdk: "@honua/ui@1.0.0-alpha.0"
---

# Build a Dashboard with @honua/ui

Use ONE `<honua-exploration>` backed by ONE `ExplorationContext`. Controls discover the store via W3C `context-request`, compose keyed `FilterClause`s (`{ ownerId, expr }`) with `AND`, and move together with **zero imperative `moveend` sync JS**. Built-in panels already include card chrome (do not double-wrap). Import `maplibre-gl/dist/maplibre-gl.css`; register local sources **before** `defineHonuaElements()`.

## 1. Cartographic Craft & Layout Selection

- **Figure-ground & palette:** Use `basemap="paper"` (monochrome parchment, zero commercial POIs) or `"dark"` for dense thematic data; pair editorial palettes (`ink-vermilion`, `parchment-ochre`, `marine-phosphor`, `alpine-slate`, `plasma`, `cyan-glow`, `blue-neutral-rust`) with neutral UI chrome + 1 accent.
- **Full-bleed vs workbench:** Prefer `layout="canvas" surface="glass"` (`100vh` map, floating `slot="top|left|right|bottom"` docks, `[data-honua-toggle]`, `Ctrl+.`), `surface="editorial"` (serif headings + tabular numerals), or `layout="workbench"` (flush 70/30 rail) — never default every app to gray `layout="grid"`.

## 2. Exact element attributes & reactive semantics

| Element | Exact Attributes | Behavior |
| --- | --- | --- |
| `honua-exploration` | `layout`, `surface`, `theme`, `sync-url`, `drawer-toggle`, `visibility-toggle`, `share-toggle`, `widget-controls` | `canvas`\|`workbench`\|`split`\|`grid`; `solid`\|`glass`\|`editorial`; opt-in bar + per-widget `visibility-toggle`/`menu` headers |
| `honua-map` | `basemap`, `terrain`, `sky`, `scale-unit`, `preset`, `field`, `palette` | 3D terrain/sky, `registerCustomLayers()`, auto-pitch on `extrusion` |
| `honua-search` | `fields`, `placeholder`, `geocode-url` (+ `geocoder` prop) | Local feature search + debounced remote geocoding (`honua:geocode-select`) |
| `honua-indicator` | `stat`, `field`, `where`, `source-mode`, `unit`, `follow-extent` | `stat="count\|sum\|avg\|min\|max\|mean\|stdDev"`; `source-mode="raster"` |
| `honua-chart` | `type`, `group-by`, `stat`, `metric`, `value-field`, `field`, `source-mode` | `bar`, `histogram`, `scatter`, `range`, `timeseries` (brush), `source-mode="raster"` |
| `honua-feature-table` | `fields`, `sort-by`, `sort-dir`, `filterable`, `zoom-on-select` | Tabular numerals on numeric columns; inline `table-filter` |
| `honua-layer-list` | `label`, `allow-reorder`, `show-opacity`, `searchable` (+ `layerActions`) | Nested `group`s (`"A / B"`), opacity sliders, reorder, custom actions |
| `honua-export` | `formats`, `format`, `fields`, `title`, `follow-extent` | `formats="csv,geojson,png,style"` composites legend + cartouche on PNG |
| `honua-time-slider` | `field`, `mode`, `speeds`, `interval`, `autoplay` | Default `mode="cumulative"` (`<= cursor`); `mode="window"` for exact slice |

## 3. Full-bleed URL-synced spatial BI workbench (`layout="canvas" surface="glass"`)

```html
<honua-exploration source="maui-parcels" layout="canvas" surface="glass" theme="dark" color-field="zone" sync-url>
  <honua-map center="-156.34,20.80" zoom="10" basemap="dark" scale-unit="metric" preset="choropleth" field="delta_pct" palette="blue-neutral-rust" popup-fields="tmk,zone,assessed_value">
    <honua-basemap-switcher position="top-left" compact presets="paper,dark,daylight,terrain,satellite"></honua-basemap-switcher>
  </honua-map>
  <div slot="top" class="honua-panel"><honua-search placeholder="Search TMK or address" geocode-url="https://demo.honua.io/geocode?q={query}"></honua-search><honua-export formats="csv,geojson,png" fields="tmk,zone,assessed_value" follow-extent title="Maui Parcels"></honua-export><button type="button" data-honua-toggle="left">Filters</button><button type="button" data-honua-toggle="right">Metrics</button><button type="button" data-honua-toggle="presentation">Present</button></div>
  <div slot="left"><honua-alert-banner allow-acknowledge show-nominal nominal-label="All parcels nominal" max-items="2"></honua-alert-banner><honua-layer-list label="Layers" allow-reorder show-opacity searchable></honua-layer-list><honua-filter-builder fields="zone,assessed_value"></honua-filter-builder><honua-legend title="Anomaly" interactive follow-extent></honua-legend></div>
  <div slot="right"><honua-indicator stat="count" follow-extent label="In View"></honua-indicator><honua-indicator stat="mean" source-mode="raster" label="COG Mean"></honua-indicator><honua-chart type="timeseries" field="recorded_at" metric="avg" value-field="assessed_value" follow-extent label="Value Trend"></honua-chart><honua-chart group-by="zone" stat="avg" value-field="assessed_value" follow-extent cross-filter="true" label="Avg by Zone"></honua-chart><honua-chart type="range" field="assessed_value" bins="10" follow-extent label="Value Brush"></honua-chart><honua-chart source-mode="raster" label="COG Histogram"></honua-chart><honua-feature-table fields="tmk,zone,assessed_value" sort-by="assessed_value" sort-dir="desc" filterable follow-extent zoom-on-select page-size="8"></honua-feature-table></div>
  <div slot="bottom"><honua-time-slider field="year" interval="850" speeds="1,4,10" label="Build Year"></honua-time-slider></div>
  <honua-feature-inspection title="Parcel {tmk}" fields="zone,assessed_value,acres"></honua-feature-inspection>
</honua-exploration>
```

## 4. Programmatic `ExplorationContext`, aggregation pushdown & React hooks

```ts
import { filter } from "@honua/sdk";
import { defineHonuaElements, ensureHonuaTheme, escapeHtml, registerHonuaSource } from "@honua/ui";
import type { FilterClause, HonuaExplorationElement, HonuaLayerListElement, WidgetAggregationProvider } from "@honua/ui";
import type { Feature } from "geojson";

export function wireDashboard(exp: HonuaExplorationElement, layerList: HonuaLayerListElement, features: readonly Feature[], signal: AbortSignal): void {
  ensureHonuaTheme(); registerHonuaSource("maui-parcels", { features, colorField: "zone", layers: [{ id: "res", label: "Residential", group: "Parcels / Residential", visible: true, kind: "overlay", features }] }); defineHonuaElements();
  const ctx = exp.context;
  layerList.layerActions = (layer) => [{ id: "focus", label: "Filter", onClick: () => ctx.setSearch(layer.label) }];
  const pushdown: WidgetAggregationProvider = { aggregate: (req) => (req.kind === "count" ? { value: 250_000, count: 250_000, totalCount: 1_000_000 } : null) };
  ctx.setAggregationProvider(pushdown); ctx.setBasemap("paper"); // plug server/DuckDB/GeoParquet pushdown for >100k rows
  ctx.setRasterStats({ min: 0, max: 255, mean: 112.4, count: 4096, histogram: [{ min: 0, max: 128, count: 2200 }, { min: 128, max: 255, count: 1896 }] });
  ctx.setFilter("zones", filter.in("zone", ["R-1", "AG"]), { label: "R-1 / AG" });
  ctx.setFilter("time-window", filter.between("year", 2018, 2024), { label: "2018–2024", pinned: true });
  ctx.clearFilter("zones"); ctx.selectFeature(null); ctx.clearAlerts(); // clearFilter removes one owner; clearFilters clears unpinned
  ctx.setCamera({ center: [-156.34, 20.8], zoom: 11, pitch: 0, bearing: 0, duration: 400 });
  ctx.subscribe((snap) => {
    const clauses: readonly FilterClause[] = Object.values(snap.filterClauses);
    console.log(escapeHtml(clauses.map((c) => c.ownerId).join(",")), snap.features.length, ctx.getVisibleFeatures({ followExtent: true }).length);
  }, { signal });
}
```

```tsx
import { filter } from "@honua/sdk";
import { ExplorationProvider, useFilters, useMetric, useSelection } from "@honua/ui/react";
import type { ExplorationContext } from "@honua/ui";

export function SummaryBar({ context }: { context: ExplorationContext }) {
  const { setFilter, clearFilter } = useFilters(context);
  const { featureId, openDrawer } = useSelection(context);
  const inView = useMetric("sum", "assessed_value", context, { followExtent: true });
  return (
    <ExplorationProvider context={context}>
      <button type="button" onClick={() => setFilter("bar", filter.in("zone", ["R-1", "R-2"]))}>Residential ({inView.count} in view · {featureId ?? "none"})</button>
      <button type="button" onClick={() => clearFilter("bar")}>Clear</button>
      <button type="button" onClick={() => openDrawer()}>Inspect</button>
    </ExplorationProvider>
  );
}
```

## 5. Safety, disposal, and error checklist

- **Automatic cleanup:** `<honua-exploration>` and `<honua-time-slider>` auto-dispose contexts/timers on `disconnectedCallback()`; pass `{ signal }` to `ctx.subscribe()` or call `ctx.dispose()`.
- **XSS-safe rendering:** Built-in controls auto-escape; `escapeHtml` is exported from both `@honua/sdk` and `@honua/ui`.
- **Capability adaptation & errors:** Controls disable when `capabilities.filter`/`query` is false; inspect `HonuaError.receipt`.
