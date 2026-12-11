---
name: build-a-dashboard
description: Build extent-linked GIS dashboards with @honua/ui <honua-exploration>, opt-in reactive coupling, bidirectional table/chart/legend/time-slider filters, and React hooks.
status: verified-offline
sdk: "@honua/ui@1.0.0-alpha.0"
---

# Build a Dashboard with @honua/ui

Use ONE `<honua-exploration>` backed by ONE `ExplorationContext`. Controls discover the store via W3C `context-request`, compose keyed filters with `AND`, and move together with **zero imperative `moveend` or cross-filter sync JS**. Import `maplibre-gl/dist/maplibre-gl.css` once.

## 1. Opt-in reactive coupling matrix (selective per control)

| Attribute | Applies to | Effect |
| --- | --- | --- |
| `follow-extent` | `indicator`, `chart`, `feature-table`, `legend`, `export` | Opt-in viewport coupling: recalculates live on map pan/zoom |
| `interactive` | `legend` | Opt-in swatch click cross-filtering (`legend` clause + live counts) |
| `filterable` / `zoom-on-select` | `feature-table` | Inline `table-filter` syncing map/charts; row click flies map camera |
| `follow="filters,selection,extent"` | Any `<honua-*>` | Explicitly choose which slices a control listens to (or `"none"`) |
| `publish="filters,selection"` | Any `<honua-*>` | Explicitly choose which slices a control emits (or `"none"`) |
| `isolated` | Any `<honua-*>` | Pin control to global baseline (ignores & emits no shared state) |

Custom event hooks: drop `<script type="application/json">[{"on":"feature.selected","action":"notify","title":"Selected $event.properties.tmk"}]</script>` inside `<honua-exploration>`.

## 2. Zero-glue viewport-linked BI workbench

```html
<honua-exploration source="maui-parcels" layout="grid" theme="light" color-field="zone">
  <honua-alert-banner allow-acknowledge show-nominal max-items="3"></honua-alert-banner>
  <honua-indicator stat="count" follow-extent label="Parcels in View"></honua-indicator>
  <honua-indicator stat="avg" field="assessed_value" format="currency" follow-extent label="Avg Value"></honua-indicator>
  <honua-indicator stat="count" isolated label="Dataset Total"></honua-indicator>
  <honua-basemap-switcher presets="daylight,dark,terrain,satellite"></honua-basemap-switcher>
  <honua-time-slider field="year" interval="850" label="Build Year"></honua-time-slider>
  <honua-search placeholder="Search TMK or zone"></honua-search>
  <honua-filter-builder fields="zone,assessed_value"></honua-filter-builder>
  <honua-export format="csv" fields="tmk,zone,assessed_value" follow-extent label="Export View"></honua-export>
  <honua-map center="-156.34,20.80" zoom="10" color-field="zone" popup-fields="tmk,zone,assessed_value"></honua-map>
  <honua-chart group-by="zone" stat="count" follow-extent cross-filter="true" label="By Zone"></honua-chart>
  <honua-legend title="Zoning" interactive follow-extent></honua-legend>
  <honua-feature-table fields="tmk,zone,assessed_value,acres" filterable follow-extent zoom-on-select page-size="10"></honua-feature-table>
  <honua-feature-inspection title="Parcel {tmk}" fields="zone,assessed_value,acres"></honua-feature-inspection>
</honua-exploration>
```

## 3. Programmatic `ExplorationContext` (local data, extent, pinned filters)

```ts
import { filter } from "@honua/sdk";
import { defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import type { HonuaExplorationElement } from "@honua/ui";
import type { Feature } from "geojson";

export function wireDashboard(exp: HonuaExplorationElement, features: readonly Feature[], signal: AbortSignal): void {
  defineHonuaElements();
  ensureHonuaTheme();
  registerHonuaSource("maui-parcels", { features, colorField: "zone" });

  const ctx = exp.context;
  // Pinned clauses survive <honua-filter-builder> "Reset all" (used by <honua-time-slider> too):
  ctx.setFilter("time-window", filter.between("year", 2018, 2024), { label: "2018–2024", pinned: true });
  ctx.subscribe((snap) => {
    const inView = ctx.getVisibleFeatures({ followExtent: true });
    console.log("Filtered:", snap.features.length, "in view:", inView.length);
  }, { signal });
}
```

## 4. React hooks over the same `ExplorationContext`

```tsx
import { filter } from "@honua/sdk";
import { ExplorationProvider, useFilters, useMetric, useSelection } from "@honua/ui/react";
import type { ExplorationContext } from "@honua/ui";

export function SummaryBar({ context }: { context: ExplorationContext }) {
  const { setFilter } = useFilters(context);
  const { featureId, openDrawer } = useSelection(context);
  const inView = useMetric("sum", "assessed_value", context, { followExtent: true });

  return (
    <ExplorationProvider context={context}>
      <button type="button" onClick={() => setFilter("bar", filter.eq("zone", "R-1"))}>
        R-1 ({inView.count} in view · {featureId ?? "none"})
      </button>
      <button type="button" onClick={() => openDrawer()}>Inspect</button>
    </ExplorationProvider>
  );
}
```

## 5. Safety, disposal, and error checklist

- **Automatic cleanup:** `<honua-exploration>` and `<honua-time-slider>` auto-dispose contexts/timers on `disconnectedCallback()`; pass `{ signal }` to `ctx.subscribe()` or call `ctx.dispose()`.
- **XSS-safe rendering:** All built-in controls escape templates and cell values with `escapeHtml`.
- **Capability adaptation & errors:** Controls disable when `capabilities.filter`/`query` is false; inspect `HonuaError.receipt`.
