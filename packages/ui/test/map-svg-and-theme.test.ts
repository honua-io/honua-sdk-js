// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { createExplorationContext } from "../src/context.js";
import { ensureWorkerUrl } from "../src/elements/map-gl.js";
import { drawSvgMap } from "../src/elements/map-svg.js";
import type { MapGlHost } from "../src/elements/map.js";
import { HONUA_THEME_CSS } from "../src/theme.js";

function svgHost(container: HTMLDivElement): MapGlHost {
  return {
    glDom: { cv: container },
    glBridge: {
      bmK: () => "light",
      gViz: () => null,
      ghosts: () => [],
      dGeom: () => null,
      onDbl: vi.fn(),
      isDrw: () => false,
      onPt: vi.fn(),
      noCk: () => false,
      sn: () => null,
      onSel: vi.fn(),
    },
    followsSlice: () => false,
    ga: () => null,
    emit: vi.fn(),
  } as unknown as MapGlHost;
}

describe("SVG fallback map undrawable rows", () => {
  it("reports rows without geometry or with unsupported geometry types", () => {
    const container = document.createElement("div");
    const ctx = createExplorationContext({
      features: [
        { type: "Feature", id: "pt", geometry: { type: "Point", coordinates: [0, 0] }, properties: {} },
        { type: "Feature", id: "empty", geometry: null, properties: {} },
        {
          type: "Feature",
          id: "ml",
          geometry: {
            type: "MultiLineString",
            coordinates: [
              [
                [0, 0],
                [1, 1],
              ],
            ],
          },
          properties: {},
        },
      ],
    });
    drawSvgMap(svgHost(container), ctx.getSnapshot(), [-1, -1, 1, 1]);
    const note = container.querySelector<HTMLElement>("[data-svg-skipped]")?.textContent ?? "";
    expect(note).toContain("1 row has no geometry");
    expect(note).toContain("1 MultiLineString row cannot be drawn without WebGL");
    ctx.dispose();
  });
});

describe("dark canvas bare search styling", () => {
  it("keeps search icon and metadata above glass input with a surface behind partial notices", () => {
    expect(HONUA_THEME_CSS).toMatch(/\.honua-search-box \.honua-search-icon\{[^}]*z-index:1/);
    expect(HONUA_THEME_CSS).toMatch(/\.honua-search-meta\{[^}]*z-index:1/);
    expect(HONUA_THEME_CSS).toMatch(/\.honua-search-meta\[data-partial\]\{[^}]*background:var\(--honua-surface\)/);
  });
});

describe("map element worker URL resolution", () => {
  it("normalizes dev-server nested node_modules worker URLs", () => {
    const setWorkerUrl = vi.fn();
    ensureWorkerUrl(
      { setWorkerUrl },
      "http://localhost:5173/node_modules/@honua/ui/dist/maplibre-gl/dist/maplibre-gl-worker.mjs",
    );
    expect(setWorkerUrl).toHaveBeenCalledWith(
      "http://localhost:5173/node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs",
    );
  });
});
