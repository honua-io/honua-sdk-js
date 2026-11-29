/**
 * Catalog ids the browser accessibility scan mounts. Every catalog entry is
 * either listed here or in the legacy list `test/controls/accessibility-scan-coverage.test.ts`
 * keeps, so a new control cannot join the catalog without a scan.
 */
export const SCANNED_CONTROL_IDS = Object.freeze([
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
]);
