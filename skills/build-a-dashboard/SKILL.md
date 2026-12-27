---
name: build-a-dashboard
description: Build a dashboard of linked totals, charts, a table, filters and a map over one Layer with the @honua/ui elements and React hooks. Covers whole-Layer totals, partial rows, shared filters and checking the numbers.
---

# Build a dashboard with @honua/ui

One `<honua-exploration>` holds one shared state. Every element inside it follows the same filters, selection and visible area, so write no code that keeps them in step.

## 1. Install, sign in and inspect

```bash
npm install @honua/sdk @honua/ui maplibre-gl
```

Import `@honua/ui` and `maplibre-gl/dist/maplibre-gl.css` once. For a Layer that needs a sign-in, create a client with `createHonua({ baseUrl, apiKey })`; in a web page prefer a `token` callback, because everyone can read a key in it. Read service names and Layer numbers from `<server>/rest/services?f=json` and `<server>/rest/services/<service>/FeatureServer?f=json`, and field names from `await client.layer(service, layerId).inspect()`. Never guess them.

## 2. Lay out the elements

Replace every word in capitals. `endpoint` and `source` load public data; for a client that signs in, leave both out and use the code in section 3.

```html
<honua-exploration endpoint="HONUA_URL" source="SERVICE/LAYER_ID" layout="workbench" color-field="CATEGORY_FIELD" sync-url>
  <honua-map basemap="paper" preset="categorical" field="CATEGORY_FIELD" popup-title="{NAME_FIELD}" popup-fields="CATEGORY_FIELD,NUMBER_FIELD"></honua-map>
  <div>
    <honua-indicator stat="count" label="Rows"></honua-indicator>
    <honua-indicator stat="sum" field="NUMBER_FIELD" format="number" label="Total"></honua-indicator>
    <honua-chart group-by="CATEGORY_FIELD" stat="sum" value-field="NUMBER_FIELD" cross-filter="true" label="Total by category"></honua-chart>
    <honua-filter-builder fields="CATEGORY_FIELD,NUMBER_FIELD"></honua-filter-builder>
    <honua-feature-table fields="NAME_FIELD,CATEGORY_FIELD,NUMBER_FIELD" sort-by="NUMBER_FIELD" sort-dir="desc"></honua-feature-table>
    <honua-export formats="csv,geojson" title="Export"></honua-export>
  </div>
  <honua-feature-inspection title="{NAME_FIELD}" fields="CATEGORY_FIELD,NUMBER_FIELD"></honua-feature-inspection>
</honua-exploration>
```

- Layouts: `workbench` (map and a panel that scrolls), `split`, `grid`, and `canvas` (map over the full page). Only `canvas` places panels by `slot`: `top`, `left`, `right` or `bottom`.
- `follow-extent` on an indicator, chart or table limits it to the visible area. `stat` is `count`, `sum`, `avg`, `min` or `max`. Use `type="histogram"` with `field` (or `x-field`) and `bins` for distributions.
- A number shows every digit and no separators until `format` says `number`, `decimal`, `compact`, `percent` or `currency`.

## 3. Connect a signed-in client and check the numbers

A Layer of up to 10,000 rows loads whole. For a larger one the totals and bar charts come from server statistics, and the loaded rows are only a part: elements that draw them say "Partial". Do not add up `snapshot.features` yourself. Ask `computeMetric()`, and use its value only when `status` is `ready`.

```ts
import type { FilterExpr, HonuaClient } from "@honua/sdk";
import type { ExplorationContext, HonuaExplorationElement, MetricResult, MetricStat } from "@honua/ui";
export async function openDashboard(exploration: HonuaExplorationElement, client: HonuaClient, service: string, layerId: number): Promise<ExplorationContext> {
  const { context } = exploration;
  await context.attachSource(client.layer(service, layerId));
  const { error } = context.getSnapshot();
  if (error) throw new Error(error);
  return context;
}

/** Resolves once the total for the current filters is known. */
export function readTotal(context: ExplorationContext, stat: MetricStat, field?: string): Promise<MetricResult> {
  return new Promise((resolve, reject) => {
    const finish = () => {
      const metric = context.computeMetric(stat, field);
      if (metric.status === "loading") return;
      stop();
      if (metric.status === "ready") resolve(metric);
      else reject(new Error(`The ${stat} of the Layer could not be read`));
    };
    const stop = context.subscribe(finish);
    finish();
  });
}

/** Filters with different owners are combined. The same owner replaces its own filter, and `null` removes it. */
export const setDashboardFilter = (context: ExplorationContext, owner: string, expr: FilterExpr | null) => context.setFilter(owner, expr);
```

Check: `readTotal(context, "count")` equals `await layer.count()`, and after a filter it equals `await layer.count({ filter })`. To collect every row for a report, use `queryAll` from `@honua/sdk/query`.

## 4. Read the same state from React

```tsx
import { ExplorationProvider, useFilters, useMetric } from "@honua/ui/react";
import type { ExplorationContext } from "@honua/ui";
function TotalText({ field }: { field: string }) {
  const { clearFilters } = useFilters();
  const total = useMetric("sum", field);
  const text = total.status === "ready" ? total.value.toLocaleString("en-US") : total.status === "failed" ? "Not available" : "Loading…";
  return <button type="button" onClick={() => clearFilters()}>{text}</button>;
}

export const DashboardTotal = ({ context, field }: { context: ExplorationContext; field: string }) => (
  <ExplorationProvider context={context}><TotalText field={field} /></ExplorationProvider>
);
```

## 5. Before you finish

- After a failed load the map, totals, charts and table show an error, never zero. The filter, export and inspection elements do not, so keep one of the others on the page. Read `snapshot.error` (in React, `useExploration()`); client errors are `HonuaError`s with `kind` and `receipt`.
- Removing `<honua-exploration>` disposes its state. Call `await client.dispose()` for a client that you created.
- The elements escape values. Use `escapeHtml` in your own HTML (XSS).
