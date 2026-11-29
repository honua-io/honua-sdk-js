/**
 * Qualification cells the browser accessibility scan backs: the
 * `accessibility-scan` gate for every component it mounts, and the keyboard
 * rows proven by real key events in the browser suites.
 *
 * @module
 */

import type { GateDeclaration, QualificationGroup } from "./qualification-panels.js";

const ACCESSIBILITY_SCAN_SPEC = "test/playwright/control-accessibility.spec.mjs";

/**
 * Components the browser accessibility scan mounts in every state and theme.
 * Mirrors `test/helpers/control-accessibility-ids.mjs`, which the scan reads.
 */
const ACCESSIBILITY_SCANNED_IDS = [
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
  "web-components.scene-measurement",
  "web-components.scene-bookmarks",
] as const;

export const ACCESSIBILITY_SCAN_DECLARATION: GateDeclaration = {
  passing: [
    {
      ids: ACCESSIBILITY_SCANNED_IDS,
      evidence: [ACCESSIBILITY_SCAN_SPEC],
      note: "Each state is mounted in Chromium in both themes and scanned with axe-core's WCAG 2.1 A and AA rules, Tab is walked through the control with the focus indicator and its contrast checked at every stop, and non-text contrast is measured for field boundaries, slider thumbs and chart bars.",
    },
  ],
  pendingNote:
    "This component predates the accessibility scan and is not yet mounted by it; the scan coverage suite admits no new catalog entry without it.",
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
    ids: ["controls.catalog-picker"],
    evidence: ["test/playwright/catalog-picker.spec.mjs"],
    note: "In Chromium the search box submits on Enter and a focused result is chosen with a real Enter, keeping focus on the result.",
  },
  {
    ids: ["controls.filter-builder"],
    evidence: ["test/playwright/filter-builder.spec.mjs"],
    note: "In Chromium Add filter is activated with a real Enter, focus moves to the new row's field, and Tab reaches the operator and value controls, which are driven to a live-applied filter.",
  },
];
