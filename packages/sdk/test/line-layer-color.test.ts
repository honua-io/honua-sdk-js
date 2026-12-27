import { describe, expect, it } from "vitest";
import { buildPrimaryLayerSpecs } from "../src/cartography/layers.js";
import { POLYGON_FILTER } from "../src/style.js";

describe("buildPrimaryLayerSpecs line coloring", () => {
  it("colors LineString/MultiLineString geometries with __honuaColor while keeping polygon outlines", () => {
    for (const theme of ["light", "dark"] as const) {
      const specs = buildPrimaryLayerSpecs(
        "roads",
        { kind: "categorical", field: "jurisdiction", categories: { County: "#0b6e8c" } },
        theme,
      );
      const outline = specs.find((spec) => spec.id === "roads-outline");
      expect(outline).toBeDefined();
      const paint = (outline?.paint ?? {}) as Record<string, unknown>;
      const lineColor = paint["line-color"] as unknown[];
      expect(Array.isArray(lineColor)).toBe(true);
      expect(lineColor[0]).toBe("case");
      const polyIdx = lineColor.findIndex((item) => JSON.stringify(item) === JSON.stringify(POLYGON_FILTER));
      expect(polyIdx).toBeGreaterThan(0);
      expect(lineColor[polyIdx + 1]).toBe(theme === "dark" ? "#1e293b" : "#fff");
      expect(lineColor[polyIdx + 2]).toEqual(["get", "__honuaColor"]);
    }
  });
});
