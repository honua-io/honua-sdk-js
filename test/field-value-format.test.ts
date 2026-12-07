// @vitest-environment jsdom

import { describe, expect, it } from "vitest";

import { formatFieldValue } from "../src/core/field-value-format.js";
import type { HonuaFieldInfo } from "../src/core/types.js";
import { defaultPopupRenderer } from "../src/runtime/popups.js";
import { resolveColumns, toCsv } from "../src/web-components/feature-table/helpers.js";

const LAND_USE: HonuaFieldInfo = {
  name: "LAND_USE",
  type: "esriFieldTypeInteger",
  domain: { type: "codedValue", codedValues: [{ name: "Residential", code: 3 }] },
};
const OPENED: HonuaFieldInfo = { name: "OPENED", type: "esriFieldTypeDate" };

describe("formatFieldValue", () => {
  it("shows a coded value's name, a date field as a date and null as blank", () => {
    expect(formatFieldValue(3, LAND_USE)).toBe("Residential");
    expect(formatFieldValue(1767225600000, OPENED)).toBe("2026-01-01T00:00:00.000Z");
    expect(formatFieldValue(null, OPENED)).toBe("");
    expect(formatFieldValue(9, LAND_USE)).toBe("9");
    expect(formatFieldValue(1767225600000, undefined)).toBe("1767225600000");
  });
});

describe("feature table default formatting", () => {
  it("formats schema fields in cells and in the CSV export alike", () => {
    const columns = resolveColumns(
      [{ field: "LAND_USE" }, { field: "OPENED" }, { field: "NOTE", format: () => "kept" }],
      [LAND_USE, OPENED],
    );
    const attributes = { LAND_USE: 3, OPENED: 1767225600000, NOTE: "raw" };
    const rows = [{ key: "1", id: 1, sourceId: "parcels", index: 0, attributes, target: 1 }];
    expect(columns.map((column) => column.format?.(attributes[column.field as keyof typeof attributes]))).toEqual([
      "Residential",
      "2026-01-01T00:00:00.000Z",
      "kept",
    ]);
    expect(toCsv(rows, ["LAND_USE", "OPENED"], columns).split("\n")[1]).toBe("Residential,2026-01-01T00:00:00.000Z");
  });
});

describe("default map popup", () => {
  it("formats values by the source's schema fields and shows null as blank", () => {
    const node = defaultPopupRenderer({
      binding: { sourceId: "parcels", template: "{LAND_USE} since {OPENED}" },
      features: [{ properties: { LAND_USE: 3, OPENED: 1767225600000 } }],
      lngLat: [0, 0],
      fields: [LAND_USE, OPENED],
    });
    expect(node?.textContent).toBe("Residential since 2026-01-01T00:00:00.000Z");

    const list = defaultPopupRenderer({
      binding: { sourceId: "parcels" },
      features: [{ properties: { NOTE: null } }],
      lngLat: [0, 0],
    });
    expect((list as HTMLElement | undefined)?.querySelector("dd")?.textContent).toBe("");
  });
});
