/**
 * Qualification cells for the scene panels, `<honua-scene-measurement>` and `<honua-scene-bookmarks>`,
 * each proven by its own suite. Real-Cesium evidence for both lives in
 * `test/playwright/cesium-scene-analysis.spec.mjs`.
 *
 * @module
 */

import type { GateDeclaration } from "./qualification-panels.js";
import type { HonuaComponentQualificationGateId } from "./qualification.js";

const MEASUREMENT = "web-components.scene-measurement";
const MEASUREMENT_SUITE = "test/web-components-scene-measurement-element.test.ts";
const BOOKMARKS = "web-components.scene-bookmarks";
const BOOKMARKS_SUITE = "test/web-components-scene-bookmarks-element.test.ts";

export const SCENE_PANEL_IDS: readonly string[] = [MEASUREMENT, BOOKMARKS];

function passing(measurementNote: string, bookmarksNote: string): GateDeclaration {
  return {
    passing: [
      { ids: [MEASUREMENT], evidence: [MEASUREMENT_SUITE], note: measurementNote },
      { ids: [BOOKMARKS], evidence: [BOOKMARKS_SUITE], note: bookmarksNote },
    ],
  };
}

export const SCENE_PANEL_DECLARATIONS: Readonly<Partial<Record<HonuaComponentQualificationGateId, GateDeclaration>>> = {
  "keyboard-behavior": passing(
    "Points are typed into native number inputs and added by submitting the form (Enter); the mode is a native select and view-centre, remove-last and clear are native buttons. The suite submits the form and clicks each button.",
    "The view name is a native text input saved by submitting the form (Enter); each saved view has native go-to and remove buttons. The suite submits the form and clicks the list buttons.",
  ),
  "screen-reader-semantics": passing(
    "A labelled section, labelled inputs and select, the points as a labelled ordered list, the result with its CRS, datum and missing-height note in one atomic role=status aria-live=polite region, and refusals in a role=alert region.",
    "A labelled section, a labelled name input, saved views as a labelled list whose buttons are named by the view, the outcome in a role=status aria-live=polite region, and refusals in a role=alert region.",
  ),
  "focus-restoration": passing(
    "Results are written into the rendered controls in place; after a point is added the form resets and focus returns to the longitude field, and when remove-last or clear disables the focused button focus moves to the longitude field.",
    "Removing a view rebuilds the list, so focus moves to the name field instead of being lost with the removed button.",
  ),
  localization: passing(
    "Label, field labels, actions, point entries, the needs-points, result, area-problem, provenance, missing-height, invalid-point, invalid-height, no-viewer, ground-loading and no-ground text resolve through HonuaSceneMeasurementMessages, and coordinates format with the locale attribute; German rendering is asserted.",
    "Label, name field, save, go-to, remove, empty, saved, restored, removed, imported, refusal and per-view summary text resolve through HonuaSceneBookmarksMessages, and the default pose summary formats with the locale attribute; German rendering is asserted.",
  ),
  "zero-console-error": passing(
    "console.error and console.warn are spied across typed, view-centre, invalid, missing-height, area, height, viewer-rejection, viewer-swap and disconnect cases; neither is called.",
    "console.error and console.warn are spied across save, restore, export, import, invalid-import, refusal, removal and message cases; neither is called.",
  ),
  "deterministic-disposal": passing(
    "Clearing, replacing the viewer and disconnecting each remove every entity the panel drew; a drawing still waiting for Cesium when superseded never adds an entity, and a render refused part way removes what it added.",
    "The panel holds no subscription or timer: it reads the store when saving and dispatches when restoring, so disconnecting leaves nothing behind.",
  ),
  "duplicate-listener": passing(
    "After repeated label re-renders, one form submit adds exactly one point.",
    "After repeated label re-renders, one form submit saves exactly one view.",
  ),
};
