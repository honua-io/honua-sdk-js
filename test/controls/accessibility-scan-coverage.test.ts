import { describe, expect, it } from "vitest";

import { HONUA_COMPONENT_CATALOG } from "../../src/controls/catalog.js";
import { ACCESSIBILITY_SCANNED_IDS, ACCESSIBILITY_SCAN_GAPS } from "../../src/controls/qualification-accessibility.js";
import { getComponentQualification, isComponentProductionQualified } from "../../src/controls/qualification.js";

const SCAN_SPEC = "test/playwright/control-accessibility.spec.mjs";
const UNSCANNED = Object.keys(ACCESSIBILITY_SCAN_GAPS);
const SCANNED_CONTROL_IDS: readonly string[] = ACCESSIBILITY_SCANNED_IDS;

function scanCell(id: string) {
  return getComponentQualification(id)?.gates.find((cell) => cell.gate === "accessibility-scan");
}

describe("accessibility scan coverage", () => {
  it("scans every catalog entry with zero unscanned gaps", () => {
    const unscanned = HONUA_COMPONENT_CATALOG.map((entry) => entry.id).filter(
      (id) => !SCANNED_CONTROL_IDS.includes(id) && !UNSCANNED.includes(id),
    );
    expect(unscanned).toEqual([]);
    expect(UNSCANNED).toEqual([]);
    expect(SCANNED_CONTROL_IDS).toHaveLength(HONUA_COMPONENT_CATALOG.length);
  });

  it("keeps each recorded gap to an entry that exists, is not scanned, and names a reason and an owner", () => {
    const catalogIds = HONUA_COMPONENT_CATALOG.map((entry) => entry.id);
    expect(UNSCANNED.filter((id) => !catalogIds.includes(id))).toEqual([]);
    expect(UNSCANNED.filter((id) => SCANNED_CONTROL_IDS.includes(id))).toEqual([]);
    for (const gap of Object.values(ACCESSIBILITY_SCAN_GAPS)) {
      expect(gap.reason.length).toBeGreaterThan(20);
      expect(gap.owner).toMatch(/\S/);
    }
  });

  it("records the scan as passing for exactly the scanned controls and pending, with its reason, for each gap", () => {
    for (const id of SCANNED_CONTROL_IDS) {
      expect(scanCell(id)?.status, id).toBe("passing");
      expect(scanCell(id)?.evidence, id).toContain(SCAN_SPEC);
    }
    for (const [id, gap] of Object.entries(ACCESSIBILITY_SCAN_GAPS)) {
      expect(scanCell(id)?.status, id).toBe("pending");
      expect(scanCell(id)?.note, id).toContain(gap.reason);
      expect(scanCell(id)?.note, id).toContain(gap.owner);
    }
  });

  it("reports the feature inspection and feature editor controls production-qualified", () => {
    expect(isComponentProductionQualified("web-components.feature-inspection")).toBe(true);
    expect(isComponentProductionQualified("web-components.feature-editor")).toBe(true);
  });
});
