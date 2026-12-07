---
type: guide
title: "Binding controls to one exploration context"
description: "Wire maps, tables, charts, filters and time sliders through one shared exploration context and a declarative interactions block, with no handler that updates another control."
---
# Binding controls to one exploration context

Controls stay in step by publishing to and following one shared
[exploration context](exploration-context.md), not by handlers that reach into
each other. `<honua-exploration>` declares that context in markup; every
control whose `exploration` attribute names its `id` joins it.

```html
<honua-exploration id="parcels-view" dataset="parcels" sources="parcels"></honua-exploration>
<honua-map id="map" exploration="parcels-view" exploration-layers="parcels-fill"></honua-map>
<honua-chart id="zones" exploration="parcels-view" filter-field="zone"></honua-chart>
```

`<honua-exploration>` attributes:

| Attribute | Meaning |
|---|---|
| `id` | The name controls bind to. |
| `dataset` | The context's dataset id. Defaults to the element `id`. |
| `sources` | Comma-separated source ids the context covers. |
| `preset` | Linked-view preset (`globalLinked` by default). |

Its `context` property is the live `ExplorationContext`; assign an existing
one to share it with code or an agent that already drives it. Controls added
or removed later bind and release on their own.

Per-control attributes:

| Control | Attribute | Effect |
|---|---|---|
| `honua-map` | `exploration-layers` | Comma-separated layer ids the shared filters are applied to as MapLibre filters (a clause with `appliesTo` reaches only layers drawing one of those sources). |
| `honua-chart` | `filter-field`, `filter-sources` (and the `statisticSource` property) | A selected mark becomes a filter on `filter-field` under the chart's `id`: `=` the category, or `between` a histogram bin. With `statisticSource` the chart queries its own figure (see below) and the filter goes under `panelSelectionFilterId(source)`. |
| `honua-time-slider` | `time-field` | The half-open window `[start, end)` becomes a filter on `time-field` (`>= start` and `< end`, ISO 8601 instants) under the slider's `id`, so linked tables and charts match the map; a window another view writes there moves the slider. |
| `honua-indicator` | (`statisticSource` property) | The context watches `{ widgets, statistic, artifactId, mode? }` with `watchAnalyticsStatistic` and shows it, or, for `{ widgets, figure, figureId, mode? }`, joins the shared batch below; the watch is released when the indicator unbinds. |

Controls that share a map controller (layer list, legend, search, bookmarks,
locate, measure, editor, add data, and a table without a bounded engine)
follow the shared selection and viewport through that controller, which the
context links once however many of them bind.

## Chart selection

Activating a bar, slice or point emits `honua-chart-select`
(`HonuaChartSelectDetail`): `{ selected: true, chartId, kind, index, category, label, bin?, value, series }`,
where `category` is the datum's `key` (or its label) and `series` its `series`
(or the chart id). Activating the selected mark again, or pressing Escape,
clears it and emits `{ selected: false, chartId }`. Bound to a context with
`filter-field`, the selection is published as a filter, and the chart clears
its selection when another view removes that filter.

`kind: "line"` draws a line through a point per mark and `kind: "pie"` a slice
per mark sized by its share (clockwise from the top, a series colour each,
themeable as `--honua-chart-series-1` to `-6`). The drawing is `aria-hidden`;
the same mark buttons sit beside it with a colour swatch, so selection, the
event and the keyboard (Tab, Enter or Space, Escape) are the same as for bars.
Clicking a point or slice selects it too, and the selected one is outlined.

## Charts that query their own data

Give a bound chart a `statisticSource` (`HonuaChartStatisticSource`) and it
queries its own figure instead of drawing the app's model:

```ts doc-test=skip reason="needs a widget source"
chart.statisticSource = {
  widgets,                                       // createWidgetSource(parcels)
  figure: { kind: "grouped-count", field: "zone" },
  figureId: "byZone",                            // unique in the context
  mode: "in-view",                               // default "whole-layer"
  kind: "pie",
};
indicator.statisticSource = { widgets, figure: { kind: "count" }, figureId: "parcels", mode: "in-view" };
```

Every chart and indicator in the context that names a figure over the same
`widgets` and `mode` joins one `watchAnalyticsStatistics` batch, so a change to
the filters, the time window (a time slider's filter) or, in in-view mode, the
extent sends one set of requests for all of them, and a superseded answer is
dropped. The chart's selection is published under
`panelSelectionFilterId(source)`, which its own figure leaves out: selecting a
slice filters the other panels and the map but not the chart itself. When the
source cannot evaluate part of the shared filter (a distance its protocol has
no predicate for, say) the query fails closed and the chart and indicator say
so: "This source cannot apply part of the shared filter (…), so the figure is
not shown."

## Interactions block

A `<script type="application/json">` child of `<honua-exploration>` (or its
`interactions` property) is compiled with `compileHonuaInteractions` against
the bound controls: the bound map is `map`; each layer named in
`exploration-layers` is `layer:{id}`, carrying its style source and source
layer, and a `setFilter` on it is scoped to that source unless the arguments
name `appliesTo`; a bound control with an `id` is `widget:{id}` when it is a
source of `selection` and `control:{id}` when it is a source of `change` (a
reference to anything else fails to resolve rather than listening to another
control). `compiledInteractions` reports what
bound, what this runtime cannot honour, and any issues.

| Control | Event it is a source of | Payload |
|---|---|---|
| `honua-chart` | `selection` (widget) | the `honua-chart-select` detail |
| `honua-nearby` | `selection` (widget) | `{ sourceId, featureId, title }` |
| `honua-feature-table` | `selection` (widget) | the shared feature selection |
| `honua-filter-builder` | `change` (control) | `{ cql2, clauses }` |
| `honua-time-slider` | `change` (control) | `{ start, end, playing }` |
| `honua-map` layers | `featureSelect`, `featureHover` (layer) | the feature target |
| `honua-map` | `viewportChange` (map) | `{ bbox, extent }` |

### Vocabulary gaps

The standard's event set is closed. These control changes have no event in it
and are recorded as a proposal through the standard's issue and ADR process
([geospatial-mcp#222](https://github.com/honua-io/geospatial-mcp/issues/222)):

- layer visibility, opacity and order changes from a layer list;
- a finished sketch or measurement;
- a dataset chosen in a catalog picker;
- a session layer added from local data;
- the swipe position and the basemap choice.

Until then, a sketch reaches other views as the shared spatial filter, and
bookmarks and locate reach them as the shared extent (`viewportChange`).

## Example: a dashboard with no glue code

Map, table, chart, filter builder and time slider, wired only by the
`exploration` attributes and the interactions block. The script hands each
control its data and touches no other control.

```html
<honua-exploration id="parcels-view" dataset="parcels" sources="parcels">
  <script type="application/json">
    [
      {
        "id": "zone-filters-map",
        "on": { "ref": "widget:zone-chart", "event": "selection" },
        "do": { "ref": "layer:parcels-fill", "verb": "setFilter", "args": { "field": "zone", "value": "$event.category" } }
      },
      {
        "id": "parcel-click-selects",
        "on": { "ref": "layer:parcels-fill", "event": "featureSelect" },
        "do": { "ref": "widget:parcel-table", "verb": "selectFeature", "args": { "sourceId": "parcels", "featureId": "$event.featureId" } }
      }
    ]
  </script>
</honua-exploration>
<honua-map id="map" package-url="/maps/parcels.json" exploration="parcels-view" exploration-layers="parcels-fill" label="Parcels"></honua-map>
<honua-feature-table id="parcel-table" for="map" source="parcels" exploration="parcels-view" label="Parcels"></honua-feature-table>
<honua-chart id="zone-chart" exploration="parcels-view" label="Parcels by zone"></honua-chart>
<honua-filter-builder id="parcel-filters" exploration="parcels-view" label="Filter parcels"></honua-filter-builder>
<honua-time-slider id="permit-time" exploration="parcels-view" time-field="permit_date" label="Permit date"></honua-time-slider>
<script type="module">
  import "@honua/app-platform/web-components";
  import { createTemporalPlayback } from "@honua/sdk-js/map";

  const chart = document.querySelector("#zone-chart");
  chart.chartModel = {
    id: "zones",
    title: "Parcels by zone",
    kind: "bar",
    status: "ready",
    data: [
      { label: "Residential", key: "R1", value: 120 },
      { label: "Commercial", key: "C2", value: 45 },
    ],
  };
  const filters = document.querySelector("#parcel-filters");
  filters.draft = {
    ownerId: "parcel-filters",
    sourceId: "parcels",
    fields: [{ name: "acres", label: "Acres", type: "number" }],
    rows: [],
  };
  const slider = document.querySelector("#permit-time");
  slider.playback = createTemporalPlayback({
    extent: ["2026-01-01", "2026-12-31"],
    windowMs: 30 * 24 * 60 * 60 * 1000,
    apply: () => undefined,
  });
</script>
```

`test/web-components-exploration-docs.test.ts` mounts this markup and
checks that every pair compiles and that the lint below finds nothing in its
script.

## Finding imperative cross-control updates

`findImperativeCrossControlUpdates(source, { file })` from `@honua/sdk-js/runtime`
scans app source text for `addEventListener("honua-…")` handlers on one
control that assign a property of, or call a method on, another control. Each
finding names the file, the line, the event, the variable written to, the
control it holds (its selector, `#id` or tag) and the member written, plus
`via` when a helper function makes the write. Run it in an app's own test
suite:

```ts doc-test=skip reason="reads an application source file from disk"
import { readFileSync } from "node:fs";
import { findImperativeCrossControlUpdates } from "@honua/sdk-js/runtime";

const file = "src/dashboard.ts";
const findings = findImperativeCrossControlUpdates(readFileSync(file, "utf8"), { file });
if (findings.length > 0) throw new Error(JSON.stringify(findings, null, 2));
```

It follows a control through a variable assigned from another
(`const view = table;`) and through one level of helper function declared in
the same file: a function declaration, function expression or arrow function
(with or without parentheses or type annotations) the handler calls or passes
as the handler, whether the helper names the control or receives it as an
argument that is the control's variable on its own. A control writing to itself through an
alias is not reported.

Known limits: it reads tokens, not scopes or types. A variable that shadows a
control's name is treated as that control, except a helper's own parameter. It
does not follow helpers that call helpers, imported functions or methods, and it
does not see writes through destructuring, computed members
(`table["filter"]`), compound assignment (`+=`), a control written without a
variable (`document.querySelector("honua-map").zoomTo()`), a helper whose
return type annotation is an object literal type, or code inside a template
literal's `${…}`. Comments are skipped; a regular expression literal that
contains a quote or a bracket can hide the code after it.

## Agents act on the same state

The agent tools drive the same context the controls follow. Pass the context
as the controller and an agent's `setFilter`, `selectFeature` and
`setViewport` reach every bound control:

```ts doc-test=skip reason="requires a mounted honua-exploration element"
import { createHonuaAiMapKit } from "@honua/sdk-js/agent-tools";

const exploration = document.querySelector("honua-exploration");
const kit = createHonuaAiMapKit({
  controller: { context: exploration.context },
  policy: { actor: "assistant", allowActions: true },
});
await kit.execute({ name: "setFilter", args: { id: "zone-chart" } });
```

## Audit

Every catalog component, whether the attribute binds it, the exploration
slices it publishes and follows, the interaction events it is a source of and
the verbs an interactions block can target at it, and what is missing.
`HONUA_EXPLORATION_BINDING_AUDIT` holds the same rows, and the suite keeps them
in step with the catalog and the adapters.

| Component | Attribute binding | Publishes | Follows | Events | Verbs | Missing |
|---|---|---|---|---|---|---|
| `controls.catalog-picker` | no | none | none | none | none | Choosing a dataset changes the source, which is not an exploration slice; the selection event hands the source to the map, table and chart. |
| `controls.filter-builder` | yes | `filters` | `filters` | `change` | `setFilter` | Follows a clear of its own clauses by emptying its rows; it does not show clauses other views add. |
| `controls.data-export` | no | none | none | none | none | Exports the rows it is handed; it does not read the shared filters. |
| `controls.basemap-switcher` | no | none | none | none | none | The basemap is presentation state with no exploration slice. |
| `controls.swipe-control` | yes | none | none | none | none | The swipe position is presentation state with no exploration slice, so binding records membership only. |
| `controls.legend` | no | none | none | none | none | The non-default legend registrant derives from the map style. |
| `controls.layer-list` | no | none | none | none | none | The non-default layer list registrant; layer visibility has no exploration slice. |
| `web-components.map` | yes | `selection`, `extent` | `selection`, `extent`, `filters` | `featureSelect`, `featureHover`, `viewportChange` | `setViewport`, `setFilter`, `selectFeature` | Shared filters reach only the layers named in exploration-layers, replacing those layers' own filters. |
| `web-components.layer-list` | yes | none | none | none | `setFilter` | Its state has no exploration slice; it shares the map controller, whose selection and viewport the context follows. |
| `web-components.legend` | yes | none | none | none | `setFilter` | Its state has no exploration slice; it shares the map controller, whose selection and viewport the context follows. |
| `web-components.feature-table` | yes | `selection`, `sort`, `filters`, `page` | `selection`, `sort`, `visibleFields`, `filters` | `selection` | `setFilter`, `selectFeature` | Without a bounded engine (the table property) the table shares selection only, through its map controller. |
| `web-components.feature-inspection` | yes | none | `selection` | none | none | Opens the first selected feature and closes on an empty selection; its own selection changes reach the context only through the selection adapter the host configures. |
| `web-components.search` | yes | `selection`, `extent` | none | none | `setFilter` | Publishes through its map controller; it does not follow shared filters. |
| `web-components.editor` | yes | none | `selection` | none | `setFilter` | Follows the shared selection through its map controller. |
| `web-components.feature-editor` | no | none | none | none | none | Edits a source directly; its selection arrives through its own adapter. |
| `web-components.chart` | yes | `filters` | `filters`, `spatialFilter`, `extent` | `selection` | `setFilter` | Re-queries only when it names a figure in statisticSource; otherwise it draws the app's chart model. It follows the extent only in in-view mode. |
| `web-components.basemap-control` | no | none | none | none | none | The basemap is presentation state with no exploration slice. |
| `web-components.bookmarks` | yes | `extent` | none | none | `setFilter` | Publishes the bookmarked view through its map controller. |
| `web-components.locate-control` | yes | `extent` | none | none | `setFilter` | Publishes the located view through its map controller. |
| `web-components.measure-control` | yes | none | none | none | `setFilter` | Measurements have no exploration slice. |
| `web-components.measurement` | no | none | none | none | none | Owns its map binding; measurements have no exploration slice. |
| `web-components.time-slider` | yes | `filters` | `filters` | `change` | `setFilter` | Publishes the half-open window as a filter on time-field and moves its window start to one another view writes there; the window length stays its own. |
| `web-components.sketch-control` | yes | `spatialFilter` | none | none | `setFilter` | Polygons become the shared spatial filter; points and lines are not published. |
| `web-components.print-export` | no | none | none | none | none | Exports the map as drawn; no exploration slice. |
| `web-components.map-status` | no | none | none | none | none | Map chrome with no exploration state. |
| `web-components.action-panel` | no | none | none | none | none | Runs app-defined actions; no exploration slice. |
| `web-components.zoom` | no | none | none | none | none | Map chrome with no exploration state. |
| `web-components.home` | no | none | none | none | none | Map chrome with no exploration state. |
| `web-components.scale-bar` | no | none | none | none | none | Map chrome with no exploration state. |
| `web-components.compass` | no | none | none | none | none | Map chrome with no exploration state. |
| `web-components.fullscreen` | no | none | none | none | none | Map chrome with no exploration state. |
| `web-components.attribution` | no | none | none | none | none | Map chrome with no exploration state. |
| `web-components.feature-pager` | no | none | none | none | none | Pages through the inspected feature's results; no exploration slice. |
| `web-components.attachments` | no | none | none | none | none | Shows the inspected feature's attachments; no exploration slice. |
| `web-components.scale-range` | no | none | none | none | none | Map chrome with no exploration state. |
| `web-components.directions` | no | none | none | none | none | Shows a route it is handed; no exploration slice. |
| `web-components.indicator` | yes | none | `filters`, `spatialFilter`, `extent` | none | none | Publishes nothing; the statistic it names in statisticSource follows the extent only in in-view mode. |
| `web-components.nearby` | yes | `selection` | none | `selection` | `setFilter` | The search origin comes from the map or the app, not from the shared selection. |
| `web-components.add-data` | yes | none | none | none | `setFilter` | Session layers join the map controller; they have no exploration slice. |
| `web-components.exploration` | no | none | none | none | none | Hosts the context the other components bind to. |
| `web-components.sun-study` | no | none | none | none | none | Sets the scene's sun and shadow time, which has no exploration slice. |
| `web-components.scene-measurement` | no | none | none | none | none | Measures points on a scene viewer, which has no exploration slice. |
| `web-components.scene-bookmarks` | no | none | none | none | none | Saves and restores scene store views, which have no exploration slice. |
| `web-components.coordinate-conversion` | yes | none | `extent` | none | none | Follows the extent centre only with follow="center"; map clicks and the pointer come from the map named by its for attribute, not from a slice. |
| `web-components.feature-table-records` | yes | none | `selection` | none | none | Publishes nothing; it shows the first selected feature of its own source. |
| `web-components.overview-map` | no | none | none | none | none | Map inset chrome bound directly to a map viewport; no exploration slice. |
| `web-components.zoom-slider` | no | none | none | none | none | Map zoom chrome bound directly to a map viewport; no exploration slice. |
| `web-components.box-select` | no | none | none | none | none | Marquee box-select/box-zoom interaction bound to a map and optional controller; no exploration slice. |
| `web-components.split-map` | no | none | none | none | none | Dual-map camera sync container; no exploration slice. |
