---
type: reference
title: "HonuaController Application API"
description: "HonuaController, the renderer-neutral application API: selection, visibility, overlays, annotations, layer and source CRUD, and snapshots."
resource: "https://www.npmjs.com/package/@honua/app-platform"
---
# HonuaController Application API

> **Native application path:** [gRPC for live data and edits; PMTiles, GeoParquet and COG through the CDN](native-data-paths.md). Start there for browser gRPC-Web setup, signed private URLs and regeneration after changes. OGC API and GeoServices REST examples below are compatibility workflows.

`HonuaController` is the renderer-neutral application API for common map app
flows. It composes existing `HonuaMapRuntime`, generated-app runtime, and
`ExplorationContext` primitives instead of owning a separate state engine.

```ts doc-test=skip reason="partial excerpt requires application host context"
import { createHonuaController } from "@honua/app-platform/app-controller";
import { loadMapDocument } from "@honua/sdk-js/runtime";

const runtime = await loadMapDocument(mapPackage, map, {
  client,
  skipCompatibilityCheck: true,
});

const controller = createHonuaController({
  runtime,
  layerGroups: {
    operations: ["incident-points", "unit-lines"],
  },
  legendItemLayers: {
    "incidents-0": ["incident-points"],
  },
});

controller.onSelectionChange((event) => {
  renderInspector(event.selection);
});

controller.onIdle((event) => {
  persistSessionState(event.snapshot);
});

controller.fitBounds([-159, 19, -155, 22], { padding: 32 });
controller.selectFeature("incidents", 1001);
controller.setVisibility({
  hide: [{ kind: "layer-group", id: "operations" }],
  show: [{ kind: "legend-item", id: "incidents-0" }],
});

controller.addOverlay({
  id: "dispatch-point",
  kind: "point",
  coordinate: [-157.85, 21.31],
  properties: { status: "active" },
});

controller.addAnnotation({
  id: "dispatch-note",
  kind: "note",
  coordinate: [-157.85, 21.31],
  text: "Temporary session note",
});
```

## Layer and Source CRUD

`HonuaController` exposes Mapbox-style source and layer operations at the
application boundary. When the controller wraps `HonuaMapRuntime`, these
methods delegate to the runtime's MapLibre adapter; custom adapters can provide
the same methods without exposing a renderer directly.

```ts doc-test=skip reason="partial excerpt requires application host context"
const controller = createHonuaController({
  runtime,
  layerSourcePersistence: {
    async save(payload) {
      await saveDraftMap({
        packageId: payload.mapPackage?.mapPackageId,
        style: payload.style,
        mutations: payload.mutations,
        ifMatch: payload.concurrencyToken,
      });
      return { version: "map-version-42" };
    },
    async discard(payload) {
      await discardDraftMap(payload.mapPackage?.mapPackageId);
    },
  },
});

controller.addSource("dispatch", {
  type: "geojson",
  data: { type: "FeatureCollection", features: [] },
});

controller.addLayer(
  {
    id: "dispatch-points",
    type: "circle",
    source: "dispatch",
    paint: { "circle-color": "#00a884", "circle-radius": 6 },
    metadata: { editable: true },
  },
  { beforeId: "incident-points" },
);

controller.setLayerPaint("dispatch-points", { "circle-color": "#006f5f" });
controller.moveLayer("dispatch-points", { position: "top" });
controller.setLayerVisibility("dispatch-points", false);

await controller.saveLayerSourceChanges({ concurrencyToken: "etag-from-server" });
```

The source shape follows MapLibre source entries for native `geojson`,
`vector`, `raster`, `raster-dem`, and protocol-backed sources. Honua custom
sources such as `honua-feature-service`, `honua-map-service`,
`honua-ogc-features`, `honua-wms`, and `honua-wmts` can also be passed through
when the runtime has the corresponding adapter support. Query-tile and hosted
map document bindings should be materialized as runtime source specifications
before calling `addSource`.

Layer operations mirror the Felt-style app workflow: create a source, add one
or more styled layers, update paint/layout/filter/metadata, move the layer in
the render stack, toggle visibility, refresh the backing source, and remove the
layer or source. Invalid mutations fail before the pending mutation list is
updated; runtime-backed controllers surface `HonuaRuntimeDiagnosticError`
diagnostics from the MapLibre style checks.

Runtime-only mutations are ephemeral. `saveLayerSourceChanges()` and
`discardLayerSourceChanges()` call optional hooks with a traceable payload:
pending mutations, current composed style, current map document, and optional
version or concurrency tokens. When no hook is configured, the controller still
tracks and clears local pending mutation state, but it does not write to a
server or restore a previous renderer style.

Snapshots carry exploration state, viewport, visibility, overlays, and
annotations:

```ts doc-test=skip reason="partial excerpt requires application host context"
const snapshot = controller.snapshot();
controller.restore(snapshot);
controller.dispose();
```

After `dispose()`, controller operations throw `HonuaControllerError` with
`code: "disposed"` so application teardown can be handled predictably.

## Workbench: tools, panels, actions and drafts

`HonuaWorkbench` is the embedded-authoring surface over one controller. It
adds tools, panels, actions, authored elements, comments and shared filters,
and saves and reopens all of it as one draft document. It keeps no second
state model: selection, filters and extent stay in the controller's
exploration context, elements are drawn through controller overlays and
comments through controller notes, so renderer details stay behind the
controller's adapter. If the host clears or restores the controller's
overlays, the workbench draws its elements and comments again: its records
are the source of truth. Element and comment ids are random per session, so
a drawing made after reopening a draft never reuses a saved id.

```ts doc-test=skip reason="partial excerpt requires application host context"
import { createHonuaController, createHonuaWorkbench } from "@honua/app-platform/app-controller";

const workbench = createHonuaWorkbench({
  controller,
  tools: [
    { id: "select", label: "Select", kind: "select" },
    { id: "point", label: "Draw point", kind: "draw-point" },
  ],
  panels: [{ id: "comments", title: "Comments", placement: "end" }],
  actions: [
    {
      id: "highlight",
      label: "Highlight selected",
      mutationClass: "draft",
      run: ({ workbench }) => {
        for (const element of workbench.getSelectedElements()) {
          workbench.updateElement(element.id, { style: { pointColor: "#b3261e" } });
        }
      },
    },
  ],
  persistence: {
    saveDraft: (document, base) => draftStore.put(document, base.concurrencyToken),
    proposePublication: (document, base) => proposals.create(document, base.version),
  },
});

workbench.activateTool("point");
const permit = workbench.completeDrawing({ geometry: { type: "Point", coordinates: [-157.86, 21.31] } });
workbench.selectElement(permit.id);
workbench.addComment({ targetId: permit.id, text: "Check the setback." });
workbench.setFilter("open", { field: "status", operator: "=", value: "open" });

const outcome = await workbench.saveDraft();
if (outcome.conflict) showReopenPrompt();
```

Events are typed and each says which mutation class produced it:
`tool-change`, `panel-change`, `action-run`, `element-change`,
`comment-change`, `filter-change`, `draft-saved`, `draft-conflict`,
`draft-opened` and `publication-proposed`. `on()` returns the unsubscribe
function, and `dispose()` (or disposing the controller) releases every
listener and removes the workbench's drawings.

`filter-change` reports every shared clause in both forms, a field comparison
or a filter expression, and lists the expression clauses in
`expressionClauseIds` so a view that can only apply field comparisons can say
which filters it leaves out.

### Mutation classes

Every mutation is listed in `HONUA_CONTROLLER_MUTATION_CLASSES` and
`HONUA_WORKBENCH_MUTATION_CLASSES`, and a registered action declares its own:

| Class | Lasts | Examples |
|---|---|---|
| `local` | This session only | viewport, selection, visibility, overlays, tools, panels, filters |
| `draft` | The draft document the `saveDraft` hook stores | layer and source edits, elements, comments, `saveDraft`, `openDraft` |
| `published` | The server, after it authorizes the change and a person approves it | `proposePublication`, actions classed `published` |

The draft document (`honua_workbench_document.v1`) carries the controller
snapshot, elements, comments, the whole map style at save time (every source,
and every layer in render order, so deletions and reordering come back on
reopen), the active tool and open panels. `openDraft` checks every nested
record before it changes anything: element and comment fields, that every
layer has an id and draws from a source the draft carries, and the
controller snapshot run through the same viewport, overlay and annotation
checks `restore` applies. It then restores sources, layers and their order
before the controller snapshot. It is not transactional: if the renderer
itself rejects a step part way through, the error is thrown and the style may
be partly restored, so reload the map before opening the draft again. It carries no actor, tenant or authorization fields: the
persistence hook is the server boundary, and the server owns identity,
permissions, approval and provenance. `saveDraft` sends the version and
concurrency token the workbench last saved or opened; a hook that answers
`conflict: true` leaves every local change and the base version in place, so
the user can reopen the current draft and continue. Saves run one at a time,
and a save still in flight when another draft is opened changes nothing
(`saved: false`, `conflict: false`). A `published` action, or
`proposePublication`, is refused when no `proposePublication` hook is
configured. The SDK never approves anything; an agent-made change on a Honua
Server still waits for one human approval.

Live collaboration (presence, cursors and shared comments between sessions)
needs a server collaboration transport that does not exist yet. Until then,
comments travel inside the draft document.

### One state model with `<honua-exploration>`

`createExplorationHostController(host, options)` creates a controller on the
context a `<honua-exploration>` element declares. A selection made through the
controller reaches every control bound to the host, and a filter a bound
chart publishes reaches the workbench as a `filter-change`. Assign the host's
`context` before creating the controller; a controller stays on the context it
was created with, and disposing it leaves the host's context running.

### React

`@honua/sdk-js/react` exports `useHonuaController(create, deps)`,
`useHonuaWorkbench(controller, create)`, `useHonuaControllerEvent`,
`useHonuaWorkbenchEvent` and `useHonuaWorkbenchState(workbench, select)`.
Instances are created in an effect and disposed in its cleanup, so StrictMode
leaves exactly one live controller and workbench; the hooks return
`undefined` until the first effect has run.

The packed-tarball journey in `test/playwright/app-workbench-journey.spec.mjs`
creates, selects, styles and comments on a point, saves the draft, reloads and
reopens it, loses a save to a second session, and runs the accessibility scan
over the workbench controls.
