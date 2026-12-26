// @vitest-environment jsdom
import { createExplorationContext } from "@honua/ui";
import { expect, it } from "vitest";
import { MapGlLayerManager } from "../src/elements/map-gl-layers.js";
import type { MapGlHost, MapLibreLike } from "../src/elements/map.js";

it("reports terrain and sky failures to ExplorationContext instead of swallowing them", () => {
  const cx = createExplorationContext();
  const map: MapLibreLike = {
    getSource: () => ({ id: "honua-terrain-dem" }),
    getLayer: () => undefined,
    setTerrain: () => {
      throw new Error("terrain unsupported");
    },
    setSky: () => {
      throw new Error("sky unsupported");
    },
  };
  const host = {
    cx,
    ml: map,
    ready: true,
    lBm: "light",
    ls: cx.getSnapshot(),
    hasAttribute: (name: string) => name === "terrain" || name === "sky",
    getAttribute: (name: string) => (name === "terrain" || name === "sky" ? "true" : null),
    gn: () => null,
    glBridge: { bmK: () => "light" },
  } as unknown as MapGlHost;

  new MapGlLayerManager(host).applyTerrainSky();
  const titles = cx.getSnapshot().alerts.map((alert) => `${alert.title}: ${alert.detail}`);
  expect(titles).toContain("Terrain could not be applied: terrain unsupported");
  expect(titles).toContain("Sky could not be applied: sky unsupported");
  cx.dispose();
});
