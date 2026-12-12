import {
  convertWebMapToHonua,
  esriGeometryToGeoJson,
  geoJsonToEsriGeometry,
  migrateToHonuaV1,
  scanArcGisUsage,
} from "@honua/migrate";
import { describe, expect, it } from "vitest";

describe("@honua/migrate quarantine", () => {
  it("converts Esri geometries to and from GeoJSON cleanly", () => {
    const pt = esriGeometryToGeoJson({ x: -156.33, y: 20.8, spatialReference: { wkid: 4326 } });
    expect(pt).toEqual({ type: "Point", coordinates: [-156.33, 20.8] });
    expect(geoJsonToEsriGeometry(pt)).toEqual({ x: -156.33, y: 20.8, spatialReference: { wkid: 4326 } });

    const mp = esriGeometryToGeoJson({
      points: [
        [-156.33, 20.8],
        [-157.85, 21.3],
      ],
      spatialReference: { wkid: 4326 },
    });
    expect(mp).toEqual({
      type: "MultiPoint",
      coordinates: [
        [-156.33, 20.8],
        [-157.85, 21.3],
      ],
    });
    expect(geoJsonToEsriGeometry(mp)).toEqual({
      points: [
        [-156.33, 20.8],
        [-157.85, 21.3],
      ],
      spatialReference: { wkid: 4326 },
    });

    expect(() =>
      geoJsonToEsriGeometry({
        type: "GeometryCollection",
        geometries: [{ type: "Point", coordinates: [1, 2] }],
      }),
    ).toThrow(/Unsupported GeoJSON geometry type.*GeometryCollection/);
  });

  it("converts legacy WebMap JSON into Honua v1 sources", () => {
    const converted = convertWebMapToHonua({
      baseMap: { title: "Dark Gray Canvas" },
      operationalLayers: [
        { id: "parcels", url: "https://demo.honua.io/layers/maui/0" },
        { id: "broken", title: "Missing URL" },
      ],
    });
    expect(converted.basemap).toBe("dark");
    expect(converted.sources).toEqual([{ id: "parcels", url: "https://demo.honua.io/layers/maui/0" }]);
    expect(converted.warnings).toHaveLength(1);
  });

  it("scans and migrates legacy v0.8 / ArcGIS snippets to @honua/sdk v1", () => {
    const legacy = `import { createHonua } from "@honua/sdk-js/runtime";\nconst m = mounted.raw("maplibre");\nconst q = { outFields: ["id"], maxRecordCount: 100 };`;
    const findings = scanArcGisUsage(legacy);
    expect(findings.length).toBeGreaterThanOrEqual(3);

    const upgraded = migrateToHonuaV1(legacy);
    expect(upgraded).toContain('from "@honua/sdk"');
    expect(upgraded).toContain("mounted.map");
    expect(upgraded).toContain("limit: 100");
    expect(upgraded).toContain("fields:");
  });
});
