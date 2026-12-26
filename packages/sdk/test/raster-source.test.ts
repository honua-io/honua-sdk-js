import { HonuaValidationError } from "@honua/sdk";
import { buildMapServiceRasterSource, buildWmtsRasterSource } from "@honua/sdk/cartography";
import { expect, it } from "vitest";

it("builds MapServer export, MapServer tiles, and ImageServer raster specs", () => {
  const exported = buildMapServiceRasterSource({
    url: "https://gis.example/rest/services/Topo/MapServer/",
    tileSize: 512,
    opacity: 0.75,
    attribution: "Topo",
  });
  expect(exported.source).toMatchObject({ type: "raster", tileSize: 512, attribution: "Topo" });
  expect(exported.source.tiles[0]).toContain("/MapServer/export?");
  expect(exported.source.tiles[0]).toContain("bbox={bbox-epsg-3857}");
  expect(exported.source.tiles[0]).toContain("size=512,512");
  expect(exported.paint["raster-opacity"]).toBe(0.75);
  expect(exported.legendUrl).toBe("https://gis.example/rest/services/Topo/MapServer/legend?f=json");

  const tiled = buildMapServiceRasterSource({
    url: "https://gis.example/rest/services/Topo/MapServer",
    mode: "tiles",
  });
  expect(tiled.source.tiles[0]).toBe("https://gis.example/rest/services/Topo/MapServer/tile/{z}/{y}/{x}");

  const image = buildMapServiceRasterSource({
    url: "https://gis.example/rest/services/Imagery/ImageServer",
  });
  expect(image.source.tiles[0]).toContain("/ImageServer/exportImage?");
  expect(image.legendUrl).toBeUndefined();
});

it("builds WMTS raster specs and rejects unsafe URLs, missing placeholders, or invalid opacity", () => {
  const wmts = buildWmtsRasterSource({
    tileUrlTemplate: "https://tiles.example/wmts/{z}/{x}/{y}.png",
    minzoom: 2,
    maxzoom: 18,
  });
  expect(wmts.source).toEqual({
    type: "raster",
    tiles: ["https://tiles.example/wmts/{z}/{x}/{y}.png"],
    tileSize: 256,
    minzoom: 2,
    maxzoom: 18,
  });
  expect(() => buildWmtsRasterSource({ tileUrlTemplate: "http://tiles.example/{z}/{x}/{y}.png" })).toThrow(
    HonuaValidationError,
  );
  expect(() => buildWmtsRasterSource({ tileUrlTemplate: "https://tiles.example/static.png" })).toThrow(
    HonuaValidationError,
  );
  expect(() => buildMapServiceRasterSource({ url: "/rest/services/Demo/MapServer", opacity: 1.5 })).toThrow(
    HonuaValidationError,
  );
});
