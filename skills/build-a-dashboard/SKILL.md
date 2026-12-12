---
name: build-a-dashboard
description: Build full-bleed or workbench GIS dashboards with @honua/ui <honua-exploration layout="canvas|workbench|grid" surface="glass|editorial" sync-url>, conditional <honua-indicator where>, histogram & grouped <honua-chart>, <honua-feature-table>, and React hooks.
status: verified-offline
sdk: "@honua/ui@1.0.0-alpha.0"
---

# Build a Dashboard with @honua/ui

Use ONE `<honua-exploration>` backed by ONE `ExplorationContext`. Controls discover the store via W3C `context-request`, compose keyed filters with `AND`, and move together with **zero imperative `moveend` sync JS**. Built-in panels already include card chrome (do not double-wrap). Import `maplibre-gl/dist/maplibre-gl.css`; use extensionless relative TS imports (`./data/parcels`); register local sources **before** `defineHonuaElements()`.

## 1. Visual Diversity & Layout Selection Guide

Match layout, surface, and palette to the app's personality — **never default every app to a boxed gray `layout="grid"` page**:
- **`layout="canvas" surface="glass"`:** Full-bleed `100vh` spatial BI & collaborative maps with frosted floating `slot="top|left|right|bottom"` docks, `[data-honua-toggle="left|right|presentation"]` buttons, and `Ctrl+.` / `Cmd+.` presentation mode.
- **`theme="dark"` + `plasma` / `cyan-glow` / `blue-neutral-rust`:** Glowing dark telemetry, zero-centered diverging anomalies, and `proportional-symbol` `palette` ramps.
- **`layout="canvas" surface="editorial"`:** Cinematic story atlases with serif headings and dark-adapted warm editorial surfaces.
- **`layout="workbench"`:** Flush 70/30 borderless map + full-height scrollable right rail for dense exploration workbenches.

## 2. Opt-in reactive coupling & declarative attributes

| Attribute | Applies to | Effect |
| --- | --- | --- |
| `layout` / `surface` / `sync-url` | `exploration` | `canvas`\|`workbench`\|`split`\|`grid`, `solid`\|`glass`\|`editorial`, URL-hash persistence |
| `follow-extent` / `isolated` | `indicator`, `chart`, `table`, `legend`, `export` | Viewport coupling + `"In view"` pill, or pin to global baseline |
| `where` / `unit` / `decimals` | `indicator` | Predicate filter (`where="risk=Critical\|High"`, `where="score>=80"`), unit & precision |
| `nominal-label` / `show-nominal` | `alert-banner` | Custom nominal copy when zero alerts active (`ctx.clearAlerts()` resets to nominal) |
| `stat` / `value-field` / `type="histogram"` | `chart` | Grouped `count`/`avg`/`sum` (`field` alias) or interactive binned `bins="6"` histogram |
| `sort-by` / `sort-dir` / `filterable` | `feature-table` | Initial sort (`asc`/`desc`), inline `table-filter`, `zoom-on-select` |
| `speeds` | `time-slider` | Multiplier speed presets (e.g. `speeds="1,4,10"`) cycled via toolbar button |

## 3. Full-bleed URL-synced spatial BI workbench (`layout="canvas" surface="glass"`)

```html
<honua-exploration source="maui-parcels" layout="canvas" surface="glass" theme="dark" color-field="zone" sync-url>
  <honua-map center="-156.34,20.80" zoom="10" basemap="dark" preset="choropleth" field="delta_pct" palette="blue-neutral-rust" popup-fields="tmk,zone,assessed_value">
    <honua-basemap-switcher position="top-left" presets="dark,daylight,terrain,satellite"></honua-basemap-switcher>
  </honua-map>
  <div slot="top" class="honua-panel"><honua-search placeholder="Search TMK or zone"></honua-search><button type="button" data-honua-toggle="left">Filters</button><button type="button" data-honua-toggle="right">Metrics</button><button type="button" data-honua-toggle="presentation">Present</button></div>
  <div slot="left"><honua-alert-banner allow-acknowledge show-nominal nominal-label="All parcels nominal" max-items="2"></honua-alert-banner><honua-filter-builder fields="zone,assessed_value"></honua-filter-builder><honua-legend title="Anomaly" interactive follow-extent></honua-legend></div>
  <div slot="right"><honua-indicator stat="count" follow-extent label="In View"></honua-indicator><honua-indicator stat="count" where="assessed_value>=500000" follow-extent label="High Value"></honua-indicator><honua-chart group-by="zone" stat="avg" value-field="assessed_value" follow-extent cross-filter="true" label="Avg by Zone"></honua-chart><honua-chart type="histogram" field="assessed_value" bins="6" follow-extent label="Distribution"></honua-chart><honua-feature-table fields="tmk,zone,assessed_value" sort-by="assessed_value" sort-dir="desc" filterable follow-extent zoom-on-select page-size="8"></honua-feature-table><honua-export format="csv" fields="tmk,zone,assessed_value" follow-extent label="Export CSV"></honua-export></div>
  <div slot="bottom"><honua-time-slider field="year" interval="850" speeds="1,4,10" label="Build Year"></honua-time-slider></div>
  <honua-feature-inspection title="Parcel {tmk}" fields="zone,assessed_value,acres"></honua-feature-inspection>
</honua-exploration>
```

## 4. Programmatic `ExplorationContext` & React hooks

```ts
import { filter } from "@honua/sdk";
import { defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import type { HonuaExplorationElement } from "@honua/ui";
import type { Feature } from "geojson";

export function wireDashboard(exp: HonuaExplorationElement, features: readonly Feature[], signal: AbortSignal): void {
  ensureHonuaTheme();
  registerHonuaSource("maui-parcels", { features, colorField: "zone" });
  defineHonuaElements();
  const ctx = exp.context;
  ctx.setFilter("time-window", filter.between("year", 2018, 2024), { label: "2018–2024", pinned: true });
  ctx.clearFilter("zone"); // removes one keyed owner clause; ctx.clearFilters() clears all unpinned
  ctx.clearAlerts(); // resets <honua-alert-banner show-nominal> back to nominal state
  ctx.setCamera({ center: [-156.34, 20.8], zoom: 11, pitch: 0, bearing: 0, duration: 400 });
  ctx.subscribe((snap) => console.log("Filtered:", snap.features.length, "in view:", ctx.getVisibleFeatures({ followExtent: true }).length, snap.selectedFeatureId), { signal });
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
      <button type="button" onClick={() => setFilter("bar", filter.eq("zone", "R-1"))}>
        R-1 ({inView.count} in view · {featureId ?? "none"})
      </button>
      <button type="button" onClick={() => clearFilter("bar")}>Clear</button>
      <button type="button" onClick={() => openDrawer()}>Inspect</button>
    </ExplorationProvider>
  );
}
```

## 5. Safety, disposal, and error checklist

- **Automatic cleanup:** `<honua-exploration>` and `<honua-time-slider>` auto-dispose contexts/timers on `disconnectedCallback()`; pass `{ signal }` to `ctx.subscribe()` or call `ctx.dispose()`.
- **XSS-safe rendering:** All built-in controls escape templates and cell values with `escapeHtml`.
- **Capability adaptation & errors:** Controls disable when `capabilities.filter`/`query` is false; inspect `HonuaError.receipt`.
