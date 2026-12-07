import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buffer,
  area,
  geoJsonToGeoServices,
  geoServicesToGeoJson,
  project,
  toWgs84,
} from "../../../src/geometry/index.js";

const PACKAGE_DIR = path.resolve(import.meta.dirname, "..");

interface GeometryManifest {
  name: string;
  type: string;
  sideEffects: boolean;
  dependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  exports: Record<string, { types: string; default: string }>;
}

function readGeometryManifest(): GeometryManifest {
  return JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, "package.json"), "utf8")) as GeometryManifest;
}

const UNIT_SQUARE = {
  type: "Polygon" as const,
  coordinates: [
    [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
  ],
};

describe("@honua/geometry workspace package boundary", () => {
  it("exposes authored manifest metadata aligned with the geometry contract", () => {
    const manifest = readGeometryManifest();
    expect(manifest.name).toBe("@honua/geometry");
    expect(manifest.type).toBe("module");
    expect(manifest.sideEffects).toBe(false);
    expect(manifest.exports["."]).toEqual({
      types: "./dist/geometry/index.d.ts",
      default: "./dist/geometry/index.js",
    });
    expect(manifest.dependencies["@turf/buffer"]).toBeDefined();
    expect(manifest.dependencies.proj4).toBeDefined();
    expect(manifest.peerDependencies["@honua/sdk"]).toBeDefined();
  });

  it("executes geometry operations, projection, and GeoServices conversion across the boundary", () => {
    const buffered = buffer(UNIT_SQUARE, 100, "meters");
    expect(buffered?.type === "Polygon" || buffered?.type === "MultiPolygon").toBe(true);
    expect(area(UNIT_SQUARE)).toBeGreaterThan(0);

    const mercator = project(UNIT_SQUARE, 4326, 3857);
    expect(mercator.type).toBe("Polygon");
    expect(toWgs84(mercator, 3857).type).toBe("Polygon");

    const geoServicesPoint = geoJsonToGeoServices({ type: "Point", coordinates: [-157.86, 21.31] });
    expect(geoServicesToGeoJson(geoServicesPoint)).toEqual({ type: "Point", coordinates: [-157.86, 21.31] });
  });
});
