import { type NaturalLanguageResult, applyNaturalLanguageResult } from "@honua/sdk/nl";
import { expect, it, vi } from "vitest";

const OWN_STYLE = "https://tiles.example.org/own.json";

function apply(result: Partial<NaturalLanguageResult>) {
  const context = { setBasemap: vi.fn(), setVisualization: vi.fn() };
  const { applied } = applyNaturalLanguageResult(context, { prompt: "p", ...result }, { basemaps: [OWN_STYLE] });
  return { ...context, applied };
}

it.each(["dark", OWN_STYLE])("chooses the basemap %s, which the application offers", (basemap) => {
  const { setBasemap, applied } = apply({ basemap });
  expect(setBasemap).toHaveBeenCalledWith(basemap);
  expect(applied).toEqual(["basemap"]);
});

it("leaves the basemap alone when the application does not offer the one it names", () => {
  const { setBasemap, applied } = apply({ basemap: "https://elsewhere.example.net/style.json" });
  expect(setBasemap).not.toHaveBeenCalled();
  expect(applied).toEqual([]);
});

it("applies a style with its valid colors only, and can clear the style", () => {
  const visualization = { kind: "cluster", color: "not-a-color", radius: 20 } as const;
  expect(apply({ visualization }).setVisualization).toHaveBeenCalledWith({ kind: "cluster", radius: 20 });
  expect(apply({ visualization: null }).setVisualization).toHaveBeenCalledWith(null);
});
