import { describe, expect, it } from "vitest";

import { HONUA_COMPONENT_CATALOG } from "../../src/controls/catalog.js";
import { getComponentQualification } from "../../src/controls/qualification.js";
import { SCANNED_CONTROL_IDS } from "../helpers/control-accessibility-ids.mjs";

const SCAN_SPEC = "test/playwright/control-accessibility.spec.mjs";

/**
 * Catalog entries that predate the accessibility scan. Closed: an entry leaves
 * this list when the scan mounts it, and a new catalog entry must be scanned.
 */
const PREDATES_SCAN = Object.freeze([
  "controls.data-export",
  "controls.basemap-switcher",
  "controls.legend",
  "controls.layer-list",
  "web-components.map",
  "web-components.layer-list",
  "web-components.legend",
  "web-components.feature-table",
  "web-components.feature-inspection",
  "web-components.search",
  "web-components.editor",
  "web-components.feature-editor",
  "web-components.basemap-control",
  "web-components.measure-control",
  "web-components.measurement",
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
]);

function scanCell(id: string) {
  return getComponentQualification(id)?.gates.find((cell) => cell.gate === "accessibility-scan");
}

describe("accessibility scan coverage", () => {
  it("scans every catalog entry that does not predate the scan", () => {
    const unscanned = HONUA_COMPONENT_CATALOG.map((entry) => entry.id).filter(
      (id) => !SCANNED_CONTROL_IDS.includes(id) && !PREDATES_SCAN.includes(id),
    );
    expect(unscanned).toEqual([]);
  });

  it("keeps the closed list to entries that exist and are not scanned", () => {
    const catalogIds = HONUA_COMPONENT_CATALOG.map((entry) => entry.id);
    expect(PREDATES_SCAN.filter((id) => !catalogIds.includes(id))).toEqual([]);
    expect(PREDATES_SCAN.filter((id) => SCANNED_CONTROL_IDS.includes(id))).toEqual([]);
  });

  it("records the scan as passing qualification evidence for exactly the scanned controls", () => {
    for (const id of SCANNED_CONTROL_IDS) {
      expect(scanCell(id)?.status, id).toBe("passing");
      expect(scanCell(id)?.evidence, id).toContain(SCAN_SPEC);
    }
    for (const id of PREDATES_SCAN) expect(scanCell(id)?.status, id).toBe("pending");
  });
});
