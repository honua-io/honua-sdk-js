---
type: reference
title: "Linked analytics and chart presentation (experimental)"
description: "The seam between accepted analytics artifacts and whatever draws them: artifact kinds, linked exploration state, the default accessible presentation, adapters and the µPlot reference adapter."
resource: "https://www.npmjs.com/package/@honua/sdk-js"
---
# Linked analytics and chart presentation (experimental)

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](native-data-paths.md). Start there for browser gRPC-Web setup, signed private URLs and regeneration after changes. OGC API and GeoServices REST examples below are compatibility workflows.

`@honua/sdk-js/analytics` is the versioned seam between accepted analytics
results and whatever draws them. It is experimental.

Honua does not ship a chart suite and is not going to. What it does ship is the
contract that lets a server-pushdown widget model, a bounded columnar
reduction, a small accessible default presentation, and a specialist chart
library participate in **one** filter / selection / temporal / capability /
provenance model.

Two rules make the seam worth having:

1. **No renderer objects in SDK core.** An adapter receives an
   `AnalyticsArtifact` and an `AnalyticsPresentationHost`, and emits
   protocol-neutral `AnalyticsInteraction` values. Canvas contexts, chart
   instances, and library option objects never cross back.
2. **No duplicate data ownership.** An artifact is accepted once and shared by
   reference. Presentations own no persistent cache, and a later artifact is
   resolved by identity into an explicit patch / invalidate / ignore decision.

## The artifact

An artifact is one of five kinds — `category`, `histogram`, `aggregate`,
`time-series`, `scatter` — and always declares units, null handling, ordering, source
identity, and provenance. Marks carry a stable `key` that is the interaction
identity: a click, a hover, and a brush all resolve back through it.

| Field | Why it exists |
|---|---|
| `identity.artifactId` / `sourceId` / `planFingerprint` | Lineage. A change to any of these invalidates a mounted presentation. |
| `identity.sequence` | Orders deltas within one lineage. A lower sequence is a late delta and is **ignored**, so numbers never rewind. |
| `identity.freshness` | `authority` / `observedAt` / `staleAfter` / `validator`, matching `ColumnarFreshnessV1` so one badge serves both. |
| `provenance.computedBy` / `pushdown` | Where the numbers were aggregated. A client reduction can never claim pushdown by default. |
| `provenance.bounds` | Structured truncation: `truncated`, `rowBudget`, `scannedRowCount`, `transferredRowCount`. Count fields are **absent** rather than approximated when the producer does not expose them. |
| `nullPolicy` | `excluded`, `counted-as-zero`, `separate-bucket`, `propagated-as-null`, or `unknown` — never implicit. |
| `ordering` | Declared once and validated at accept time, so every linked presentation shows the same sequence. |

Statuses are `ready`, `partial`, `stale`, `unsupported`, and `error`. All five
render; none of them is allowed to look authoritative when it is not.

## Accepting from a widget source

`createWidgetSource()` already prefers OData `$apply`, `source.queryAggregate`,
and typed protocol histogram/time-series adapters, and only falls back to a
bounded client scan. The bridge preserves that decision instead of flattening
it:

```ts doc-test=skip reason="requires a connected Source; the accept call itself is pure"
import { createWidgetSource } from "@honua/sdk-js/contract";
import {
  acceptWidgetCategoriesArtifact,
  assertAnalyticsPushdown,
} from "@honua/sdk-js/analytics";

const widgets = createWidgetSource(source, { maxClientRows: 10_000 });
const response = await widgets.categories({ field: "status" });

const artifact = acceptWidgetCategoriesArtifact(response, {
  artifactId: "incidents-by-status",
  title: "Incidents by status",
  rowBudget: 10_000,
});

// Dashboards that must never pull a dataset to the browser can enforce it.
assertAnalyticsPushdown(artifact.provenance, "The status widget");
```

When the widget source had to bound a client-side scan, the artifact comes back
`partial`, `provenance.bounds.truncated` is `true`, and the accessible
projection says so in words. Nothing silently rounds up to "complete".

`bounds.transferredRowCount` is only populated on the pushdown path, where the
aggregate rows genuinely *are* the transfer. After a client or mixed reduction
the rows that crossed the wire are the underlying features — a number the widget
response does not expose — so the field is left absent and a provenance note
says why. Reporting "5 rows transferred" for five buckets distilled from a
10,000-row scan would understate the cost by three orders of magnitude, and an
absent number is easier to handle correctly than a confident wrong one.

## Linking to shared exploration state

`bindAnalyticsToExploration()` owns the mapping from interactions to the shared
`filters` and `selection` slices — the same slices the MapLibre and table
bindings in `@honua/sdk-js/interactions` already use.

| Interaction | Shared-state effect |
|---|---|
| `mark-select` on a category | `=` or `in` clause on the dimension (`is-null` for the null bucket); publishes the mark's `targets` as selection when it has them |
| `mark-select` on a time series | `between` clause on the temporal clause id — clicks and brushes share one temporal contract |
| `mark-select` on scatter | Publishes enumerable point `targets` as feature selection, reflected by map/table peers |
| `rectangle-brush` on scatter | Two numeric `between` clauses, one per axis, under the binding’s range namespace |
| `range-brush` | `between` clause on the range clause id |
| `temporal-brush` | `between` clause on the temporal clause id |
| `hover` | Ephemeral. Shared with peer presentations through the binding, never written into the reducer, so it cannot pollute a shareable snapshot |
| `clear` | Clears the channels this view owns |

Interactions also carry the rendered artifact sequence when emitted by the
built-in presentations and the µPlot adapter. A session ignores an event whose
`artifactId` or `artifactSequence` no longer matches the accepted artifact,
and reports the mismatch through `onWarning`. This closes the realtime race
where a queued click or brush from an older chart could otherwise apply its
mark keys to newer data. Third-party adapters should copy both identity fields
from the mounted artifact into every emitted interaction.

Every commit is invertible. `apply()` captures the previous values of *only the
slices it touched* and returns an `undo()` that restores them — never a
whole-state snapshot restore, so a concurrent change published by a peer view
survives an undo of a chart interaction.

An overflow ("other") bucket is explicitly non-filterable: selecting it writes
no clause rather than a clause that would quietly match the wrong rows. A mixed
null-plus-value selection keeps the value clause and drops the null bucket,
rather than widening to `is-null OR in (...)` in only the protocols that could
express it.

Two subtleties the binding handles for you:

- **Replacement selection clears what it replaced.** Selecting a mark that
  carries no enumerable `targets` still clears the feature selection this
  binding previously published, so the map can never highlight rows the filter
  has since excluded.
- **A binding must follow its artifact.** `retarget(next)` points the binding at
  a newly accepted artifact; mark lookups, clause projections, and feature
  targets all resolve against the artifact the binding holds, so a binding left
  on a superseded artifact would resolve a newly added mark to nothing and clear
  the filter instead of selecting it. `createAnalyticsLinkedSession()` calls
  `retarget()` on every non-ignored `accept()`, so sessions get this for free;
  call it yourself only if you drive a binding directly. `clauseIds` never
  change, so a retarget cannot orphan a clause the view already wrote.

## One artifact, many presentations

```ts doc-test=skip reason="requires an ExplorationViewController and a DOM target"
import {
  createAnalyticsAdapterRegistry,
  createAnalyticsLinkedSession,
  createDefaultAnalyticsPresentation,
} from "@honua/sdk-js/analytics";

const registry = createAnalyticsAdapterRegistry({
  adapters: [createDefaultAnalyticsPresentation()],
});

const session = createAnalyticsLinkedSession({ view, artifact, registry });
await session.present({ target: panel });                 // visual
await session.present({ id: "a11y", headlessOnly: true }); // text equivalent

session.accept(nextArtifact); // patch / invalidate / ignore, decided by identity
session.undo();               // exact inverse of the last committed interaction
session.dispose();            // every presentation, listener, and peer released
```

Both presentations receive the session's own artifact reference. There is no
second copy of the numbers to drift.

Presentation peers are treated as disposable views, not authorities. If a
peer throws while accepting a newer artifact or linked state, the session
releases that presentation, keeps the accepted artifact and healthy peers, and
calls `onWarning` with the adapter, presentation, artifact, and error. This
prevents a failed optional chart from leaving a realtime session split between
old and new artifacts; hosts can use the warning to remount a fallback or
surface their own diagnostic.

## The default presentation

`createDefaultAnalyticsPresentation()` renders the shared table model as a real
`<table>` whose value cells carry a proportional bar, so one DOM tree serves
both the visual and the assistive-technology reading. Rows are focusable
buttons (keyboard mark selection) and brushing uses a native `<input
type="range">` pair rather than a drag surface. Null measures render as
`no data`, never as `0`.

The brush inputs are initialized from the current linked state (via
`analyticsBrushIndices()`), not from the artifact's extent, so the range the
user just brushed — or one a peer presentation published — survives the
rerender instead of snapping back to full width.

`analyticsTableModel()` is the renderer-neutral truth behind it — a caption, a
status banner, columns, rows, and a full text `description`. Chart adapters use
it for `accessibleDescription`, and the registry's fallback adapter renders it
when no chart adapter can honestly present an artifact. That is how an
unsupported visualization request degrades to a truthful table instead of an
empty box:

```ts doc-test=skip reason="requires an accepted artifact"
const resolution = registry.resolve(artifact);
resolution.fallback; // true when every chart adapter declined
resolution.rejected; // [{ adapterId, reason: "kind-not-supported", message }]
```

## Writing an adapter

An adapter is four things: an id, the kinds and channels it handles, a cheap
synchronous `describeSupport()`, and a `mount()` that returns a disposable
handle. Use `createDisposableHandle()` to inherit the shared update-disposition
and disposal semantics — it consults `resolveAnalyticsUpdateDisposition()` for
you and permanently rejects `update()` after `dispose()`, so a late realtime
delta cannot resurrect a torn-down chart.

Declining is a feature. An adapter that cannot honestly render an artifact
should say so with a machine-readable reason and let the registry fall back.

## Reference adapter: µPlot

`@honua/sdk-js/analytics/uplot` proves the contract against a real library.
[µPlot](https://github.com/leeoniya/uPlot) is small (~50 KiB), MIT-licensed,
and widely deployed for time-series rendering.

```ts doc-test=skip reason="requires the optional uplot peer and a DOM target"
import { createUplotAnalyticsAdapter } from "@honua/sdk-js/analytics/uplot";

registry.register(createUplotAnalyticsAdapter({ stroke: "#2563eb" }));
```

Install the optional peer with `npm i uplot`. It is declared in
`peerDependenciesMeta` as optional and is reached **only** through a dynamic
import with a variable specifier inside `mount()`, so no bundler pulls it into
a Honua entrypoint. `createUplotAnalyticsAdapter({ module })` injects a module
directly, following the same seam as `loadDeckGlPeers` and `loadApacheArrow`.

The adapter:

- supports `time-series` (epoch-second x axis), `histogram` (bin-midpoint x
  axis), and `scatter` (numeric x/y axes with points only), and declines
  `category` / `aggregate` with `kind-not-supported`;
- keeps `null` measures as `null` in the aligned data so µPlot draws a gap
  rather than a false zero;
- maps `hooks.setSelect` to `temporal-brush` / `range-brush` / `rectangle-brush`,
  `hooks.setCursor`
  to deduplicated `hover`, and a click on the plot area to `mark-select`;
- patches with `setData(data, false)` on a newer sequence, so the user's zoom,
  focus, and cursor survive a realtime delta, and rebuilds only when the
  lineage, plan, or shape changed;
- calls `destroy()` and removes its click listener on `dispose()`.

`projectAnalyticsArtifactToUplot()` is the pure projection underneath, so the
whole artifact-to-options mapping is unit-testable without a canvas.

## Dashboard statistics: whole-layer and in-view

`requestAnalyticsStatistic()` runs one statistic (`aggregate`, `category`,
`histogram` or `time-series`) through the widget source and returns the
accepted artifact. `watchAnalyticsStatistic()` keeps it current against the
shared exploration state:

- `mode: "whole-layer"` (the default) covers every feature matching the shared
  filters and spatial filter, and ignores the viewport.
- `mode: "in-view"` also restricts to the viewport extent and recalculates when
  it changes. A shared spatial filter, when set, takes precedence over the
  extent, as it does for the other linked views.

Each change aborts the superseded request and issues one new request, pushed
down when the source supports it (the provenance records which). A change that
leaves the statistic's own projection untouched issues none. A statistic never
filters itself: the clauses its own binding writes (`analyticsClauseIds(artifactId)`)
are left out of its projection, so selecting a bar filters the map and the other
widgets but not the chart that was clicked.

```ts doc-test=skip reason="requires a connected Source and a mounted exploration view"
import { createWidgetSource } from "@honua/sdk-js/contract";
import { watchAnalyticsStatistic } from "@honua/sdk-js/analytics";

const widgets = createWidgetSource(source);
const inView = watchAnalyticsStatistic(widgets, { kind: "aggregate" }, { view, mode: "in-view", artifactId: "parcels-in-view" });
const total = watchAnalyticsStatistic(widgets, { kind: "aggregate" }, { view, artifactId: "parcels-total" });
const byZone = watchAnalyticsStatistic(widgets, { kind: "category", field: "zone" }, { view, mode: "in-view", artifactId: "by-zone" });

// Any chart library: read the artifact marks on every ready snapshot.
byZone.subscribe(({ status, artifact }) => {
  if (status === "ready" && artifact?.kind === "category") myChart.setData(artifact.marks);
});
```

`inView` and `total` feed `<honua-indicator>` (see the web components guide);
`byZone.artifact` can seed `createAnalyticsLinkedSession()`, whose `accept()`
takes each later artifact in sequence order. Call `dispose()` on a watch to
abort its request and stop listening.

### Several figures in one batch

`requestAnalyticsStatistics()` takes figures keyed by id (`count`, `sum`, `mean`,
`min`, `max`, `distinct`, `grouped-count`, `histogram`) over one source and one
shared filter state, and returns one artifact per id plus `requests`, the number
of widget-source requests it sent. Scalar figures share one aggregate request
when the source pushes aggregates down (`queryAggregate`, the GeoServices
`outStatistics` list); without it each scalar falls back to its own request.
Grouped counts and distinct values take one request per field and order, and
each histogram takes one, so a batch of scalars only is one request and a mixed
batch is one plus one per grouped field and histogram. A figure never runs with
the clauses its own binding wrote, so a scalar figure that wrote a selection runs
in its own request.

When the server's capability manifest lists `query.aggregate`,
`withServerFigures(widgets, manifest, widgetSourceOptions?)` (pass the options the widget
source was created with, so realtime, TTL and cache hints carry over) gives an OGC API Features widget source a
`figures()` method and the batch sends every figure that shares a filter state and
extent as one request to the collection's aggregate route (distinct values as a
value-ordered grouped count). Field and expression filters, the time window and the
in-view extent travel on its query string. A figure the server cannot compute (an
unknown field, a field of the wrong type) is listed under `failures` as a
`HonuaAnalyticsError` with code `figure-failed` and the server's code in `detail`,
and the other figures still return; `watch.figure(id).error` carries it. The server's
bounds under `limits.analysis` are respected without failing the batch: past
`maxAggregateFigures` the figures go in further requests (all counted in `requests`),
and a grouped count or histogram asking for more than `maxAggregateGroups` or
`maxAggregateHistogramBins` is capped there with a degradation note. A histogram with only
one of `min` and `max`, which the route does not take, keeps its own request. A manifest
without the capability leaves the widget source unchanged.

`watchAnalyticsStatistics()` keeps a batch current. Every component bound to the
same watch shares one batch per change: `watch.figure(id)` is a statistic
`<honua-indicator>` accepts and any chart can subscribe to. In-view batches wait
`DEFAULT_IN_VIEW_DEBOUNCE_MS` (150 ms, `debounceMs` to change it) for the
viewport to settle; a newer batch aborts the older one and drops its answer.

```ts doc-test=skip reason="requires a connected Source and a mounted exploration view"
import { watchAnalyticsStatistics } from "@honua/sdk-js/analytics";

const inspections = watchAnalyticsStatistics(
  widgets,
  {
    open: { kind: "count" },
    meanAge: { kind: "mean", field: "age_years" },
    byCondition: { kind: "grouped-count", field: "condition" },
  },
  { view, mode: "in-view", artifactId: "inspections" },
);
openIndicator.statistic = inspections.figure("open");
ageIndicator.statistic = inspections.figure("meanAge");
inspections.figure("byCondition").subscribe(({ artifact }) => artifact && myChart.setData(artifact.marks));
```

## Bundle cost

The `/analytics` barrel exports no adapters, and the µPlot adapter lives on its
own `/analytics/uplot` subpath with `uplot` as an optional peer, so neither enters
the root, `/honua`, or browser entrypoints.

## Limits

- `MAX_ANALYTICS_MARKS` is 2,000. A widget that needs more rows is asking for a
  table or a tile, not a chart.
- Presentation adapters own no persistent caches. Caching belongs to the widget
  source and the metadata cache, not the seam.
- Mixed null-and-value category selections drop the null bucket (see above).

## Scatter points and rectangle brushing

The experimental `@honua/sdk-js/analytics` entrypoint exports
`acceptScatterArtifact()`. Set `dimension` to the horizontal numeric field and
`yDimension` to a distinct vertical numeric field. Each mark has a stable `key`,
`label`, finite horizontal `x`, and finite vertical `value`; `measure` formats
the vertical coordinate. Attach enumerable feature `targets` to link point
selection to the map and table. Missing coordinates must be excluded by the
producer and declared through the artifact's null policy, never coerced to zero.

```ts doc-test=skip reason="requires an accepted scatter artifact and an exploration view"
import { bindAnalyticsToExploration } from "@honua/sdk-js/analytics";

const binding = bindAnalyticsToExploration(view, scatterArtifact);
const commit = binding.apply({
  kind: "rectangle-brush",
  adapterId: "dashboard",
  artifactId: scatterArtifact.identity.artifactId,
  rectangle: { x: { min: 5, max: 15 }, y: { min: 10, max: 25 } },
});
commit.undo();
binding.apply({ kind: "clear", adapterId: "dashboard", artifactId: scatterArtifact.identity.artifactId, channel: "rectangle" });
```

Both ranges must have finite, ordered bounds. Invalid rectangles leave shared
state unchanged. Clearing the rectangle preserves peer filters and point
selection; clearing `marks` releases feature selection. Selection from a map or
table updates the point highlights through the same shared exploration state.

The default presentation supplies a coordinate table, keyboard point buttons,
and native numeric minimum/maximum inputs grouped by axis. Apply rectangle
commits both axes; Clear rectangle releases them. This presentation has no chart
dependency, and its HTML projection works during server rendering. Empty results
show No points; errors and partial/stale results retain the common honesty
banner and provenance. The optional µPlot adapter supports dragging a rectangle
across both axes and publishes both bounds together without selecting the point
under the drag release. Third-party scatter renderers can consume the same
artifact and emit `rectangle-brush`; copy `artifactYDimension` along with the
existing lineage fields to reject events from a replaced vertical axis. A change
to either axis invalidates a mounted artifact rather than patching its meaning.
