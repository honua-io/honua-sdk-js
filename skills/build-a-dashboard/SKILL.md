---
name: build-a-dashboard
description: Build linked GIS dashboards and real-time operational views with @honua/ui <honua-exploration>, ExplorationContext filters, alerts, and React hooks.
status: verified-offline
sdk: "@honua/ui@1.0.0-alpha.0"
---

# Build a Dashboard with @honua/ui

Use ONE `<honua-exploration>` container backed by ONE `ExplorationContext` store.
Child controls discover the store via W3C `context-request` and compose keyed filters
non-destructively with `AND`. Import `maplibre-gl/dist/maplibre-gl.css` once in your app entry.

## 1. Declarative cross-filtering dashboard (with alerts & theme toggle)

```html
<honua-exploration source="maui-parcels" layout="grid" theme="light" color-field="zone">
  <honua-alert-banner allow-acknowledge show-nominal max-items="3"></honua-alert-banner>
  <honua-indicator stat="count" label="Active Parcels"></honua-indicator>
  <honua-indicator stat="sum" field="assessed_value" format="currency" label="Assessed Value"></honua-indicator>
  <honua-search placeholder="Search TMK or zone"></honua-search>
  <honua-filter-builder fields="zone,assessed_value"></honua-filter-builder>
  <honua-export format="csv" fields="tmk,zone,assessed_value" label="Export CSV"></honua-export>
  <honua-map center="-156.34,20.80" zoom="10" color-field="zone" popup-fields="tmk,zone,assessed_value"></honua-map>
  <honua-chart group-by="zone" stat="count" label="By Zone" cross-filter="true"></honua-chart>
  <honua-feature-table fields="tmk,zone,assessed_value,acres" label="Parcels" page-size="10"></honua-feature-table>
  <honua-feature-inspection title="Parcel {tmk}" fields="zone,assessed_value,acres"></honua-feature-inspection>
</honua-exploration>
```

- Toggle light/dark mode dynamically with `exp.setAttribute("theme", "dark")` — `<honua-map>` repaints immediately.
- For remote servers, add `endpoint="https://demo.honua.io" source="maui-parcels/0"`.

## 2. Vanilla TS `ExplorationContext` (local data, pinned filters, alerts)

```ts
import { evaluateFilter, filter } from "@honua/sdk";
import { combineFilterExprs, defineHonuaElements, ensureHonuaTheme, registerHonuaSource } from "@honua/ui";
import type { HonuaExplorationElement } from "@honua/ui";
import type { Feature } from "geojson";

export function wireDashboard(exp: HonuaExplorationElement, features: readonly Feature[], signal: AbortSignal): void {
  defineHonuaElements();
  ensureHonuaTheme();
  registerHonuaSource("maui-parcels", { features, colorField: "zone" });

  const ctx = exp.context;
  // Pin temporal/scope filters so <honua-filter-builder> "Reset all" preserves them:
  ctx.setFilter("time-window", filter.between("week", 2, 3), { label: "Weeks 2–3", pinned: true });
  ctx.setFilter("severity", filter.eq("severity", "high"), { label: "High severity" });

  const alertId = ctx.notify({ severity: "critical", title: "Surge Detected", detail: "+150% critical incidents" });
  ctx.acknowledgeAlert(alertId);

  ctx.subscribe((snap) => {
    const combined = combineFilterExprs(Object.values(snap.filterClauses).map((c) => c.expr));
    const checkCount = combined ? snap.allFeatures.filter((f) => evaluateFilter(f, combined)).length : snap.allFeatures.length;
    console.log("Filtered:", snap.features.length, "verified:", checkCount);
  }, { signal });
}
```

## 3. React hooks over the same `ExplorationContext`

```tsx
import { filter } from "@honua/sdk";
import { ExplorationProvider, useFilters, useMetric, useSelection } from "@honua/ui/react";
import type { ExplorationContext } from "@honua/ui";

export function SummaryBar({ context }: { context: ExplorationContext }) {
  const { setFilter } = useFilters(context);
  const { featureId, openDrawer } = useSelection(context);
  const total = useMetric("sum", "assessed_value", context);

  return (
    <ExplorationProvider context={context}>
      <button type="button" onClick={() => setFilter("bar", filter.eq("zone", "Residential"))}>
        Residential ({total.count} · {featureId ?? "none"})
      </button>
      <button type="button" onClick={() => openDrawer()}>Inspect</button>
    </ExplorationProvider>
  );
}
```

## 4. Safety, disposal, and error checklist

- **Automatic cleanup:** `<honua-exploration>` disposes its context and client on `disconnectedCallback()`; pass `{ signal }` to `ctx.subscribe()` or call `ctx.dispose()` / `using`.
- **XSS-safe rendering:** All built-in controls escape templates and table values with `escapeHtml`.
- **Capability adaptation & errors:** Controls disable when `capabilities.filter`/`query` is false; inspect `HonuaError.receipt` instead of swallowing failures.
