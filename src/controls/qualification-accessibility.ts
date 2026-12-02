/**
 * Qualification cells the browser accessibility scan backs: the
 * `accessibility-scan` gate for every component it mounts, and the keyboard
 * rows proven by real key events in the browser suites.
 *
 * @module
 */

import type { GateDeclaration, QualificationGroup } from "./qualification-panels.js";

const ACCESSIBILITY_SCAN_SPEC = "test/playwright/control-accessibility.spec.mjs";

/** Components the browser accessibility scan mounts in every state and theme, in the order it scans them. */
export const ACCESSIBILITY_SCANNED_IDS = [
  "web-components.time-slider",
  "web-components.locate-control",
  "controls.swipe-control",
  "web-components.indicator",
  "web-components.nearby",
  "web-components.add-data",
  "web-components.bookmarks",
  "controls.catalog-picker",
  "controls.filter-builder",
  "web-components.chart",
  "web-components.exploration",
  "web-components.sun-study",
  "web-components.feature-inspection",
  "web-components.feature-editor",
  "web-components.map",
  "web-components.layer-list",
  "web-components.legend",
  "web-components.feature-table",
  "web-components.search",
  "web-components.editor",
  "web-components.basemap-control",
  "web-components.measure-control",
  "web-components.sketch-control",
  "web-components.print-export",
  "web-components.map-status",
  "web-components.action-panel",
  "web-components.zoom",
  "web-components.home",
  "web-components.scale-bar",
  "web-components.compass",
  "web-components.fullscreen",
  "web-components.attribution",
  "web-components.feature-pager",
  "web-components.attachments",
  "web-components.scale-range",
  "web-components.directions",
  "controls.data-export",
  "controls.basemap-switcher",
  "web-components.scene-measurement",
  "web-components.scene-bookmarks",
  "web-components.coordinate-conversion",
  "web-components.feature-table-records",
  "web-components.overview-map",
  "web-components.zoom-slider",
  "web-components.box-select",
  "web-components.split-map",
] as const;

/** Why a catalog entry is not yet scanned, and who owns scanning it. */
export interface AccessibilityScanGap {
  readonly reason: string;
  readonly owner: string;
}

const SCAN_GAP_OWNER = "SDK maintainers";
const MAP_STYLE_GAP =
  "This map-style-derived implementation shares its tag with the canonical kit element the scan page registers, and derives its rows from a MapLibre style the scan has no double for.";

/** Catalog entries the scan does not mount yet. The coverage suite admits no other unscanned entry. */
export const ACCESSIBILITY_SCAN_GAPS: Readonly<Record<string, AccessibilityScanGap>> = {
  "controls.legend": { reason: MAP_STYLE_GAP, owner: SCAN_GAP_OWNER },
  "controls.layer-list": { reason: MAP_STYLE_GAP, owner: SCAN_GAP_OWNER },
  "web-components.measurement": {
    reason:
      "The measurement panel draws on a MapLibre map; its open and result states need a map double that accepts its drawing handlers and clicks.",
    owner: SCAN_GAP_OWNER,
  },
};

export const ACCESSIBILITY_SCAN_DECLARATION: GateDeclaration = {
  passing: [
    {
      ids: ACCESSIBILITY_SCANNED_IDS,
      evidence: [ACCESSIBILITY_SCAN_SPEC],
      note: "Each state is mounted in Chromium in both themes, the dark theme applied once on the container, and scanned with axe-core's WCAG 2.1 A and AA rules, Tab is walked through the control with the focus indicator and its contrast checked at every stop, and non-text contrast is measured for field boundaries, slider thumbs and chart bars.",
    },
  ],
  pending: Object.entries(ACCESSIBILITY_SCAN_GAPS).map(([id, gap]) => ({
    ids: [id],
    note: `Not scanned yet: ${gap.reason} Owner: ${gap.owner}.`,
  })),
};

export const SCANNED_KEYBOARD_GROUPS: readonly QualificationGroup[] = [
  {
    ids: ["web-components.chart"],
    evidence: [ACCESSIBILITY_SCAN_SPEC, "test/web-components-chart-selection.test.ts"],
    note: "Each bar, slice or point is a native toggle button: in Chromium a real Enter selects the focused mark and Space clears it, and Escape clears the selection from any mark, with aria-pressed and the live announcement asserted; the jsdom suite asserts Escape is consumed and other keys are not.",
  },
  {
    ids: ["web-components.nearby"],
    evidence: [ACCESSIBILITY_SCAN_SPEC],
    note: "In Chromium Tab reaches every result and a real Enter on a focused result emits honua-nearby-select.",
  },
  {
    ids: ["web-components.feature-inspection"],
    evidence: [ACCESSIBILITY_SCAN_SPEC],
    note: "In Chromium a real Enter on a search result opens it, ArrowLeft and ArrowRight step through overlapping results, Home and End jump to the first and last, Escape closes the details, and / focuses the search box, where Enter searches.",
  },
  {
    ids: ["web-components.feature-editor"],
    evidence: [ACCESSIBILITY_SCAN_SPEC, "test/web-components-feature-editor-element.test.ts"],
    note: "In Chromium a field typed into and left with Tab is recorded and focus moves on to the next field, Ctrl+Z and Ctrl+Shift+Z undo and redo it, and Escape cancels the draft without sending it.",
  },
  {
    ids: ["web-components.coordinate-conversion"],
    evidence: [ACCESSIBILITY_SCAN_SPEC],
    note: "In Chromium a coordinate pasted into the field converts on a real Enter, Tab reaches Copy, and a real Enter on Copy writes the result to the clipboard and announces it.",
  },
  {
    ids: ["web-components.feature-table-records"],
    evidence: [ACCESSIBILITY_SCAN_SPEC],
    note: "In Chromium a real Enter on Next requests the next related page and keeps focus on Next, and Enter on Delete moves focus to Keep, whose Enter returns it to Delete without deleting.",
  },
  {
    ids: ["controls.basemap-switcher"],
    evidence: [ACCESSIBILITY_SCAN_SPEC],
    note: "In Chromium the arrow keys move the checked radio and Home and End jump to the first and last base.",
  },
  {
    ids: ["controls.catalog-picker"],
    evidence: ["test/playwright/catalog-picker.spec.mjs"],
    note: "In Chromium the search box submits on Enter and a focused result is chosen with a real Enter, keeping focus on the result.",
  },
  {
    ids: ["controls.filter-builder"],
    evidence: ["test/playwright/filter-builder.spec.mjs"],
    note: "In Chromium Add filter is activated with a real Enter, focus moves to the new row's field, and Tab reaches the operator and value controls, which are driven to a live-applied filter.",
  },
  {
    ids: ["web-components.zoom-slider"],
    evidence: [ACCESSIBILITY_SCAN_SPEC],
    note: "In Chromium ArrowUp, ArrowDown, PageUp, PageDown, Home, and End move the zoom slider thumb and update aria-valuenow and map zoom.",
  },
  {
    ids: ["web-components.overview-map", "web-components.box-select", "web-components.split-map"],
    evidence: [ACCESSIBILITY_SCAN_SPEC],
    note: "In Chromium Enter/Space toggles overview collapse, box-select activation/mode, and split-map camera sync, and arrow keys pan the overview viewport.",
  },
];
