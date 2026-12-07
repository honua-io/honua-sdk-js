/**
 * How every catalog component takes part in a shared exploration context:
 * whether an `exploration` attribute binds it, which exploration slices it
 * publishes and follows, which declarative interaction events and verbs it
 * supports, and what is still missing. Pure metadata, like `./catalog.js`;
 * `docs/exploration-binding.md` renders it as the audit table, and the suite
 * holds it to one row per catalog entry and to the adapters that exist.
 *
 * @module
 */

import type { ExplorationSlice } from "../exploration/types.js";
import type { HonuaInteractionEvent, HonuaInteractionVerb } from "../interactions/declarative-contract.js";

export interface HonuaExplorationBindingAuditRow {
  /** Catalog id. */
  readonly id: string;
  /** Whether `exploration="<context id>"` binds the component. */
  readonly attributeBinding: boolean;
  readonly publishes: readonly ExplorationSlice[];
  readonly follows: readonly ExplorationSlice[];
  /** Events the component is a source of in an interactions block. */
  readonly events: readonly HonuaInteractionEvent[];
  /** Verbs an interactions block can target at it. */
  readonly verbs: readonly HonuaInteractionVerb[];
  /** What is not covered, or why nothing applies. */
  readonly missing: string;
}

const BOUND_VERBS: readonly HonuaInteractionVerb[] = ["setFilter"];
const CHROME = "Map chrome with no exploration state.";
const CONTROLLER_ONLY =
  "Its state has no exploration slice; it shares the map controller, whose selection and viewport the context follows.";

function unbound(id: string, missing: string): HonuaExplorationBindingAuditRow {
  return { id, attributeBinding: false, publishes: [], follows: [], events: [], verbs: [], missing };
}

function throughController(id: string, publishes: readonly ExplorationSlice[], missing: string) {
  return { id, attributeBinding: true, publishes, follows: [], events: [], verbs: BOUND_VERBS, missing };
}

export const HONUA_EXPLORATION_BINDING_AUDIT: readonly HonuaExplorationBindingAuditRow[] = [
  unbound(
    "controls.catalog-picker",
    "Choosing a dataset changes the source, which is not an exploration slice; the selection event hands the source to the map, table and chart.",
  ),
  {
    id: "controls.filter-builder",
    attributeBinding: true,
    publishes: ["filters"],
    follows: ["filters"],
    events: ["change"],
    verbs: BOUND_VERBS,
    missing: "Follows a clear of its own clauses by emptying its rows; it does not show clauses other views add.",
  },
  unbound("controls.data-export", "Exports the rows it is handed; it does not read the shared filters."),
  unbound("controls.basemap-switcher", "The basemap is presentation state with no exploration slice."),
  {
    id: "controls.swipe-control",
    attributeBinding: true,
    publishes: [],
    follows: [],
    events: [],
    verbs: [],
    missing: "The swipe position is presentation state with no exploration slice, so binding records membership only.",
  },
  unbound("controls.legend", "The non-default legend registrant derives from the map style."),
  unbound("controls.layer-list", "The non-default layer list registrant; layer visibility has no exploration slice."),
  {
    id: "web-components.map",
    attributeBinding: true,
    publishes: ["selection", "extent"],
    follows: ["selection", "extent", "filters"],
    events: ["featureSelect", "featureHover", "viewportChange"],
    verbs: ["setViewport", "setFilter", "selectFeature"],
    missing: "Shared filters reach only the layers named in exploration-layers, replacing those layers' own filters.",
  },
  throughController("web-components.layer-list", [], CONTROLLER_ONLY),
  throughController("web-components.legend", [], CONTROLLER_ONLY),
  {
    id: "web-components.feature-table",
    attributeBinding: true,
    publishes: ["selection", "sort", "filters", "page"],
    follows: ["selection", "sort", "visibleFields", "filters"],
    events: ["selection"],
    verbs: ["setFilter", "selectFeature"],
    missing:
      "Without a bounded engine (the table property) the table shares selection only, through its map controller.",
  },
  {
    id: "web-components.feature-inspection",
    attributeBinding: true,
    publishes: [],
    follows: ["selection"],
    events: [],
    verbs: [],
    missing:
      "Opens the first selected feature and closes on an empty selection; its own selection changes reach the context only through the selection adapter the host configures.",
  },
  throughController(
    "web-components.search",
    ["selection", "extent"],
    "Publishes through its map controller; it does not follow shared filters.",
  ),
  {
    ...throughController("web-components.editor", [], "Follows the shared selection through its map controller."),
    follows: ["selection"],
  },
  unbound("web-components.feature-editor", "Edits a source directly; its selection arrives through its own adapter."),
  {
    id: "web-components.chart",
    attributeBinding: true,
    publishes: ["filters"],
    follows: ["filters", "spatialFilter", "extent"],
    events: ["selection"],
    verbs: BOUND_VERBS,
    missing:
      "Re-queries only when it names a figure in statisticSource; otherwise it draws the app's chart model. It follows the extent only in in-view mode.",
  },
  unbound("web-components.basemap-control", "The basemap is presentation state with no exploration slice."),
  throughController(
    "web-components.bookmarks",
    ["extent"],
    "Publishes the bookmarked view through its map controller.",
  ),
  throughController(
    "web-components.locate-control",
    ["extent"],
    "Publishes the located view through its map controller.",
  ),
  throughController("web-components.measure-control", [], "Measurements have no exploration slice."),
  unbound("web-components.measurement", "Owns its map binding; measurements have no exploration slice."),
  {
    id: "web-components.time-slider",
    attributeBinding: true,
    publishes: ["filters"],
    follows: ["filters"],
    events: ["change"],
    verbs: BOUND_VERBS,
    missing:
      "Publishes the half-open window as a filter on time-field and moves its window start to one another view writes there; the window length stays its own.",
  },
  {
    ...throughController(
      "web-components.sketch-control",
      ["spatialFilter"],
      "Polygons become the shared spatial filter; points and lines are not published.",
    ),
  },
  unbound("web-components.print-export", "Exports the map as drawn; no exploration slice."),
  unbound("web-components.map-status", CHROME),
  unbound("web-components.action-panel", "Runs app-defined actions; no exploration slice."),
  unbound("web-components.zoom", CHROME),
  unbound("web-components.home", CHROME),
  unbound("web-components.scale-bar", CHROME),
  unbound("web-components.compass", CHROME),
  unbound("web-components.fullscreen", CHROME),
  unbound("web-components.attribution", CHROME),
  unbound("web-components.feature-pager", "Pages through the inspected feature's results; no exploration slice."),
  unbound("web-components.attachments", "Shows the inspected feature's attachments; no exploration slice."),
  unbound("web-components.scale-range", CHROME),
  unbound("web-components.directions", "Shows a route it is handed; no exploration slice."),
  {
    id: "web-components.indicator",
    attributeBinding: true,
    publishes: [],
    follows: ["filters", "spatialFilter", "extent"],
    events: [],
    verbs: [],
    missing: "Publishes nothing; the statistic it names in statisticSource follows the extent only in in-view mode.",
  },
  {
    id: "web-components.nearby",
    attributeBinding: true,
    publishes: ["selection"],
    follows: [],
    events: ["selection"],
    verbs: BOUND_VERBS,
    missing: "The search origin comes from the map or the app, not from the shared selection.",
  },
  throughController(
    "web-components.add-data",
    [],
    "Session layers join the map controller; they have no exploration slice.",
  ),
  unbound("web-components.exploration", "Hosts the context the other components bind to."),
  unbound("web-components.sun-study", "Sets the scene's sun and shadow time, which has no exploration slice."),
  unbound("web-components.scene-measurement", "Measures points on a scene viewer, which has no exploration slice."),
  unbound("web-components.scene-bookmarks", "Saves and restores scene store views, which have no exploration slice."),
  {
    id: "web-components.coordinate-conversion",
    attributeBinding: true,
    publishes: [],
    follows: ["extent"],
    events: [],
    verbs: [],
    missing:
      'Follows the extent centre only with follow="center"; map clicks and the pointer come from the map named by its for attribute, not from a slice.',
  },
  {
    id: "web-components.feature-table-records",
    attributeBinding: true,
    publishes: [],
    follows: ["selection"],
    events: [],
    verbs: [],
    missing: "Publishes nothing; it shows the first selected feature of its own source.",
  },
  unbound("web-components.overview-map", "Map inset chrome bound directly to a map viewport; no exploration slice."),
  unbound("web-components.zoom-slider", "Map zoom chrome bound directly to a map viewport; no exploration slice."),
  unbound(
    "web-components.box-select",
    "Marquee box-select/box-zoom interaction bound to a map and optional controller; no exploration slice.",
  ),
  unbound("web-components.split-map", "Dual-map camera sync container; no exploration slice."),
];
