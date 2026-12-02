/**
 * Qualification cells for the panels bound through plain properties (watched
 * statistics, query sources, a map) rather than the component controller.
 * Each is proven by its own suite instead of the lifecycle harness. Their
 * styles declare no colors and no physical left/right offsets, and every
 * visible string comes from an injectable message source, so they are left
 * out of the kit-wide high-contrast, localization and RTL failure groups.
 *
 * @module
 */

import { CLASSIC_CONTROL_DECLARATIONS, CLASSIC_CONTROL_IDS } from "./qualification-classic-controls.js";
import { SCENE_PANEL_DECLARATIONS, SCENE_PANEL_IDS } from "./qualification-scene-panels.js";
import type { HonuaComponentQualificationGateId } from "./qualification.js";

export interface QualificationGroup {
  readonly ids: readonly string[];
  readonly evidence?: readonly string[];
  readonly note?: string;
}

export interface GateDeclaration {
  readonly passing?: readonly QualificationGroup[];
  readonly failing?: readonly QualificationGroup[];
  readonly notApplicable?: readonly QualificationGroup[];
  /** Pending cells with a note of their own, in place of `pendingNote`. */
  readonly pending?: readonly QualificationGroup[];
  /** Note attached to every cell this gate leaves at `pending`. */
  readonly pendingNote?: string;
}

const INDICATOR = "web-components.indicator";
const INDICATOR_SUITE = "test/web-components-indicator-element.test.ts";
const NEARBY = "web-components.nearby";
const NEARBY_SUITE = "test/web-components-nearby-element.test.ts";
const ADD_DATA = "web-components.add-data";
const ADD_DATA_SUITE = "test/web-components-add-data-element.test.ts";
const SUN_STUDY = "web-components.sun-study";
const SUN_STUDY_SUITE = "test/web-components-sun-study-element.test.ts";

/** `<honua-exploration>` renders nothing: it hosts the shared context its controls bind to. */
const EXPLORATION = "web-components.exploration";
const EXPLORATION_SUITE = "test/web-components-exploration-binding.test.ts";
const RENDERS_NOTHING =
  "The exploration context host attaches no shadow root and renders nothing, so there is no text, colour, layout or affordance to qualify.";

const COORDINATES = "web-components.coordinate-conversion";
const COORDINATES_SUITE = "test/web-components-coordinate-conversion-element.test.ts";
const TABLE_RECORDS = "web-components.feature-table-records";
const TABLE_RECORDS_SUITE = "test/web-components-feature-table-records.test.ts";

export const PANEL_IDS: readonly string[] = [
  INDICATOR,
  NEARBY,
  ADD_DATA,
  SUN_STUDY,
  EXPLORATION,
  COORDINATES,
  TABLE_RECORDS,
  ...SCENE_PANEL_IDS,
  ...CLASSIC_CONTROL_IDS,
];

const RENDERS_NOTHING_GROUP: QualificationGroup = { ids: [EXPLORATION], note: RENDERS_NOTHING };
const NOTHING_RENDERED: GateDeclaration = { notApplicable: [RENDERS_NOTHING_GROUP] };

const EXPLORATION_DECLARATIONS: Readonly<Partial<Record<HonuaComponentQualificationGateId, GateDeclaration>>> = {
  "keyboard-behavior": NOTHING_RENDERED,
  "screen-reader-semantics": NOTHING_RENDERED,
  "focus-restoration": NOTHING_RENDERED,
  "high-contrast": NOTHING_RENDERED,
  "responsive-layout": NOTHING_RENDERED,
  localization: NOTHING_RENDERED,
  rtl: NOTHING_RENDERED,
  "visual-regression": NOTHING_RENDERED,
  "zero-console-error": {
    passing: [
      {
        ids: [EXPLORATION],
        evidence: [EXPLORATION_SUITE],
        note: "Binding, rebinding and unbinding controls and compiling its interactions block log nothing; the suite fails on any console error.",
      },
    ],
  },
  "deterministic-disposal": {
    passing: [
      {
        ids: [EXPLORATION],
        evidence: [EXPLORATION_SUITE],
        note: "A control removed from the document is released from the context, and an indicator's watched statistic is disposed and cleared when it unbinds.",
      },
    ],
  },
};

const PANEL_DECLARATIONS: Readonly<Partial<Record<HonuaComponentQualificationGateId, GateDeclaration>>> = {
  "keyboard-behavior": {
    passing: [
      {
        ids: [COORDINATES],
        evidence: [COORDINATES_SUITE],
        note: "The coordinate field and Convert are a native form, so Enter converts from the field, and Copy is a native button; the suite submits by Enter and pastes into the field.",
      },
      {
        ids: [TABLE_RECORDS],
        evidence: [TABLE_RECORDS_SUITE],
        note: "Related-record paging, upload, cancel, undo, delete and its confirm and keep steps are native buttons and the file picker a native file input, each reachable by Tab and operated by Enter or Space.",
      },
      {
        ids: [SUN_STUDY],
        evidence: [SUN_STUDY_SUITE],
        note: "Date, time-of-day and shadow controls are native date, range and checkbox inputs and play is a native button, so each is reachable and operable from the keyboard; the suite drives each through its input or change event.",
      },
    ],
    notApplicable: [
      {
        ids: [INDICATOR],
        note: "The indicator renders a read-only figure with no interactive affordance; its suite asserts the rendered tree contains no control.",
      },
    ],
  },
  "screen-reader-semantics": {
    passing: [
      {
        ids: [COORDINATES],
        evidence: [COORDINATES_SUITE],
        note: "A labelled section, the field labelled with the source system and its axis order, the result in an output named by the target system and its axis order, notes as a list, copy and idle text in a role=status aria-live=polite line and a refusal in a role=alert line.",
      },
      {
        ids: [TABLE_RECORDS],
        evidence: [TABLE_RECORDS_SUITE],
        note: "A labelled section, one section per relationship labelled by its heading with aria-busy while a page loads and a captioned table with column headers, attachment actions named with the attachment, a labelled progress bar, and outcomes in a polite status line that becomes role=alert on failure.",
      },
      {
        ids: [INDICATOR],
        evidence: [INDICATOR_SUITE],
        note: "A labelled section with aria-busy while loading, the figure in a role=status aria-live=polite region, and failures in a role=alert region.",
      },
      {
        ids: [NEARBY],
        evidence: [NEARBY_SUITE],
        note: "A labelled section with aria-busy while searching, a role=status aria-live=polite status line, role=alert for search and per-layer failures, and results as native buttons named by their visible text.",
      },
      {
        ids: [ADD_DATA],
        evidence: [ADD_DATA_SUITE],
        note: "A labelled section, a file input and a URL input each with an associated label, a role=status aria-live=polite status line that becomes role=alert on failure, and remove actions as native buttons named by their visible text.",
      },
      {
        ids: [SUN_STUDY],
        evidence: [SUN_STUDY_SUITE],
        note: "A labelled section, labelled date, range and checkbox inputs, a range aria-valuetext of the clock time, play as an aria-pressed button, and the sun reading in a role=status region that is polite when paused and silent while playing.",
      },
    ],
  },
  "focus-restoration": {
    passing: [
      {
        ids: [COORDINATES],
        evidence: [COORDINATES_SUITE],
        note: "A conversion rewrites only the output, notes and status in place, so the focused field keeps focus and its text while results arrive from typing, map clicks or the extent.",
      },
      {
        ids: [TABLE_RECORDS],
        evidence: [TABLE_RECORDS_SUITE],
        note: "A re-render returns focus to the control with the same data-focus key, so paging keeps focus on Next, and the delete step moves focus to Keep and back to Delete.",
      },
      {
        ids: [SUN_STUDY],
        evidence: [SUN_STUDY_SUITE],
        note: "Readings are written into the rendered inputs in place, so the focused time slider keeps focus while the time changes and while play advances it.",
      },
    ],
    failing: [
      {
        ids: [NEARBY],
        note: "Each status change replaces the panel's shadow content, so a focused result button loses focus when a new search starts or settles; focus outside the panel is unaffected.",
      },
      {
        ids: [ADD_DATA],
        note: "Each status change re-renders the panel, so a focused URL field or remove button loses focus after an add or remove.",
      },
    ],
    notApplicable: [
      {
        ids: [INDICATOR],
        note: "The indicator renders no focusable control; there is no active element to preserve.",
      },
    ],
  },
  localization: {
    passing: [
      {
        ids: [COORDINATES],
        evidence: [COORDINATES_SUITE],
        note: "Label, field and result labels, Convert, Copy, copied, copy-failed and idle text resolve through HonuaCoordinateConversionMessages, and refusals can be reworded by code; German rendering is asserted.",
      },
      {
        ids: [TABLE_RECORDS],
        evidence: [TABLE_RECORDS_SUITE],
        note: "Every label, action, page and empty text resolves through HonuaFeatureTableRecordsMessages; German rendering is asserted.",
      },
      {
        ids: [INDICATOR],
        evidence: [INDICATOR_SUITE],
        note: "Label, unbound, loading, empty, error and comparison text resolve through HonuaIndicatorMessages and numbers format with the locale attribute; German rendering is asserted.",
      },
      {
        ids: [NEARBY],
        evidence: [NEARBY_SUITE],
        note: "Label, idle, searching, distance-only, empty, error and per-layer error text resolve through HonuaNearbyMessages, with distance and travel-time formatters overridable and Intl unit formatting by the locale attribute; German rendering is asserted.",
      },
      {
        ids: [ADD_DATA],
        evidence: [ADD_DATA_SUITE],
        note: "Label, file and URL field labels, the add and remove actions, and idle, reading, added, removed and error text resolve through HonuaAddDataMessages; German rendering is asserted.",
      },
      {
        ids: [SUN_STUDY],
        evidence: [SUN_STUDY_SUITE],
        note: "Label, field labels, play and pause, the time-zone line and the day, night and no-location readings resolve through HonuaSunStudyMessages, and angles format with the locale attribute; German rendering is asserted.",
      },
    ],
  },
  "zero-console-error": {
    passing: [
      {
        ids: [COORDINATES],
        evidence: [COORDINATES_SUITE],
        note: "console.error and console.warn are spied across conversion, refusal, copy, map-click, extent and disconnect cases; neither is called.",
      },
      {
        ids: [TABLE_RECORDS],
        evidence: [TABLE_RECORDS_SUITE],
        note: "console.error and console.warn are spied across paging, upload, cancel, undo, delete and failure cases; neither is called.",
      },
      {
        ids: [INDICATOR],
        evidence: [INDICATOR_SUITE],
        note: "console.error and console.warn are spied across every state, comparison, message, attribute and reconnect case; neither is called.",
      },
      {
        ids: [NEARBY],
        evidence: [NEARBY_SUITE],
        note: "console.error and console.warn are spied across search, routing, isochrone, selection, failure, message and reconnect cases; neither is called.",
      },
      {
        ids: [ADD_DATA],
        evidence: [ADD_DATA_SUITE],
        note: "console.error and console.warn are spied across GeoJSON, PMTiles, URL, invalid, over-limit, missing-map, removal and disconnect cases; neither is called.",
      },
      {
        ids: [SUN_STUDY],
        evidence: [SUN_STUDY_SUITE],
        note: "console.error and console.warn are spied across day, night, play, quality, map-rejection, message and disconnect cases; neither is called.",
      },
    ],
  },
  "deterministic-disposal": {
    passing: [
      {
        ids: [COORDINATES],
        evidence: [COORDINATES_SUITE],
        note: "Disconnecting removes the map event listeners: a map click after detach is ignored and one after reconnect is converted.",
      },
      {
        ids: [TABLE_RECORDS],
        evidence: [TABLE_RECORDS_SUITE],
        note: "Disconnecting drops the controller subscription and aborts an upload in flight; the aborted upload is reported as cancelled.",
      },
      {
        ids: [INDICATOR],
        evidence: [INDICATOR_SUITE],
        note: "Disconnecting drops the statistic and comparison subscriptions to zero, an update after detach is not rendered until reconnect, and reconnect takes exactly one subscription per statistic.",
      },
      {
        ids: [NEARBY],
        evidence: [NEARBY_SUITE],
        note: "Disconnecting aborts the in-flight layer query, removes the route and travel-time overlays from the map, and releases the origin event listeners: an origin event after detach is ignored and one after reconnect is followed.",
      },
      {
        ids: [ADD_DATA],
        evidence: [ADD_DATA_SUITE],
        note: "Disconnecting removes every session layer and source it drew from the map it drew them on, removes its controller layer-list entries, and releases its controller subscription (asserted by counting the subscription's remove call); an add still reading when the panel is removed draws nothing.",
      },
      {
        ids: [SUN_STUDY],
        evidence: [SUN_STUDY_SUITE],
        note: "Disconnecting stops play (no tick after detach) and removes the shadow and night layers and sources from the map; replacing the map clears them from the previous one.",
      },
    ],
  },
  "duplicate-listener": {
    passing: [
      {
        ids: [COORDINATES],
        evidence: [COORDINATES_SUITE],
        note: "After repeated label and system re-renders, one Enter in the field emits exactly one honua-coordinate-change.",
      },
      {
        ids: [TABLE_RECORDS],
        evidence: [TABLE_RECORDS_SUITE],
        note: "After repeated re-renders, one click on Next requests exactly one related-record page.",
      },
      {
        ids: [INDICATOR],
        evidence: [INDICATOR_SUITE],
        note: "The indicator binds no DOM event handler; reassigning a statistic replaces its subscription, asserted by counting exactly one live subscriber per statistic after repeated assignment and reconnect.",
      },
      {
        ids: [NEARBY],
        evidence: [NEARBY_SUITE],
        note: "After repeated label re-renders, one click on a result emits exactly one honua-nearby-select.",
      },
      {
        ids: [ADD_DATA],
        evidence: [ADD_DATA_SUITE],
        note: "After repeated label re-renders, one drop adds exactly one layer and one map source.",
      },
      {
        ids: [SUN_STUDY],
        evidence: [SUN_STUDY_SUITE],
        note: "After repeated label re-renders, one click on play starts exactly one timer and one input on the slider emits exactly one honua-sun-change.",
      },
    ],
  },
};

/** Add the panel groups to the kit-wide declarations, gate by gate. */
export function withPanelDeclarations<D extends Readonly<Record<HonuaComponentQualificationGateId, GateDeclaration>>>(
  declarations: D,
): D {
  const merged: Record<string, GateDeclaration> = { ...declarations };
  for (const [gate, panels] of [
    ...Object.entries(PANEL_DECLARATIONS),
    ...Object.entries(EXPLORATION_DECLARATIONS),
    ...Object.entries(SCENE_PANEL_DECLARATIONS),
    ...Object.entries(CLASSIC_CONTROL_DECLARATIONS),
  ]) {
    const base = merged[gate] ?? {};
    merged[gate] = {
      ...base,
      passing: [...(base.passing ?? []), ...(panels.passing ?? [])],
      failing: [...(base.failing ?? []), ...(panels.failing ?? [])],
      notApplicable: [...(base.notApplicable ?? []), ...(panels.notApplicable ?? [])],
    };
  }
  return merged as D;
}
