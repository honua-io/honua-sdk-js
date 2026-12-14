import { expect, it } from "vitest";
import {
  DEFAULT_TERRAIN_DEM_URL,
  buildDarkSkySpec,
  buildLightSkySpec,
  buildSkySpec,
  buildTerrainDemSource,
  buildTerrainHillshadeLayer,
  resolveBasemapStyle,
} from "../src/style.js";

it("builds default Terrarium DEM source, custom tile template, and TileJSON DEM source", () => {
  const def = buildTerrainDemSource();
  expect(def).toMatchObject({
    type: "raster-dem",
    tiles: [DEFAULT_TERRAIN_DEM_URL],
    encoding: "terrarium",
    tileSize: 256,
  });

  const customTiles = buildTerrainDemSource("https://dem.example.com/{z}/{x}/{y}.png");
  expect(customTiles).toMatchObject({
    type: "raster-dem",
    tiles: ["https://dem.example.com/{z}/{x}/{y}.png"],
    encoding: "terrarium",
  });

  const tileJson = buildTerrainDemSource("https://dem.example.com/tiles.json");
  expect(tileJson).toEqual({ type: "raster-dem", url: "https://dem.example.com/tiles.json" });
});

it("builds hillshade layer and light/dark sky atmosphere specs", () => {
  const hs = buildTerrainHillshadeLayer();
  expect(hs).toMatchObject({ id: "honua-terrain-hillshade", type: "hillshade", source: "honua-terrain-dem" });

  const lightSky = buildSkySpec("light");
  const darkSky = buildSkySpec("dark");
  expect(lightSky).toEqual(buildLightSkySpec());
  expect(darkSky).toEqual(buildDarkSkySpec());
  expect(buildSkySpec(true)).toEqual(darkSky);
  expect(lightSky["sky-color"]).not.toBe(darkSky["sky-color"]);
  expect(lightSky["horizon-fog-blend"]).toBeGreaterThan(0);
});

it("enables hillshade and optional 3D terrain on basemap='terrain' while keeping default URL compatible", () => {
  expect(resolveBasemapStyle("terrain")).toBe("https://tiles.openfreemap.org/styles/liberty");

  const hsStyle = resolveBasemapStyle("terrain", { hillshade: true }) as Record<string, unknown>;
  expect(hsStyle.version).toBe(8);
  expect(hsStyle.sources).toHaveProperty("honua-terrain-dem");
  expect((hsStyle.layers as Array<{ id: string }>).some((l) => l.id === "honua-terrain-hillshade")).toBe(true);
  expect(hsStyle.terrain).toBeUndefined();

  const full3d = resolveBasemapStyle("terrain", { terrain: true, exaggeration: 1.6 }) as Record<string, unknown>;
  expect(full3d.terrain).toEqual({ source: "honua-terrain-dem", exaggeration: 1.6 });
});
