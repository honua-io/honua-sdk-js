import { expect, test } from "vitest";
import { coordinateAxisNames, formatCoordinateText, parseCoordinateText } from "../src/coordinates/coordinate-text.js";
import {
  CRS84,
  EPSG_3857,
  EPSG_4326,
  HonuaCoordinateTextError,
  convertCoordinate,
  createHonuaCoordinateSystems,
} from "../src/coordinates/index.js";

test("convertCoordinate converts between EPSG:4326, CRS:84, and EPSG:3857 with axis-order awareness", () => {
  const result = convertCoordinate({
    sourceCrs: "EPSG:4326",
    targetCrs: "EPSG:3857",
    precision: 2,
    input: "21.3069, -157.8583",
  });
  expect(result.status).toBe("converted");
  if (result.status !== "converted") return;
  expect(result.axes).toEqual(["Easting", "Northing"]);
  expect(result.accuracyMeters).toBe(0);
  expect(result.target.position.x).toBeLessThan(-17_500_000);
  expect(result.target.position.y).toBeGreaterThan(2_400_000);

  const roundTrip = convertCoordinate({
    sourceCrs: "EPSG:3857",
    targetCrs: "CRS:84",
    precision: 4,
    input: result.target.position,
  });
  expect(roundTrip.status).toBe("converted");
  if (roundTrip.status === "converted") {
    expect(roundTrip.target.position.x).toBeCloseTo(-157.8583, 4);
    expect(roundTrip.target.position.y).toBeCloseTo(21.3069, 4);
  }
});

test("coordinate-text formats and parses DMS coordinates and reports axis names", () => {
  const registry = createHonuaCoordinateSystems();
  const epsg4326 = registry.resolve(EPSG_4326)!;
  expect(coordinateAxisNames(epsg4326)).toEqual(["Latitude", "Longitude"]);
  expect(coordinateAxisNames(registry.resolve(CRS84)!)).toEqual(["Longitude", "Latitude"]);
  expect(coordinateAxisNames(registry.resolve(EPSG_3857)!)).toEqual(["Easting", "Northing"]);

  const formatted = formatCoordinateText({ x: -157.858333, y: 21.306944 }, epsg4326, { precision: 2, format: "dms" });
  expect(formatted).toContain("N");
  expect(formatted).toContain("W");

  const parsed = parseCoordinateText(formatted, epsg4326);
  expect(parsed.x).toBeCloseTo(-157.858333, 4);
  expect(parsed.y).toBeCloseTo(21.306944, 4);
  expect(() => parseCoordinateText("not a coordinate", epsg4326)).toThrow(HonuaCoordinateTextError);
});

test("convertCoordinate refuses missing or invalid CRS, precision, and out-of-range inputs", () => {
  expect(convertCoordinate({ targetCrs: "EPSG:4326", precision: 4, input: "0, 0" })).toMatchObject({
    status: "refused",
    code: "crs-required",
  });
  expect(
    convertCoordinate({ sourceCrs: "EPSG:999999", targetCrs: "EPSG:4326", precision: 4, input: "0, 0" }),
  ).toMatchObject({ status: "refused", code: "crs-unknown" });
  expect(convertCoordinate({ sourceCrs: "EPSG:4326", targetCrs: "CRS:84", input: "0, 0" })).toMatchObject({
    status: "refused",
    code: "precision-required",
  });
  expect(
    convertCoordinate({ sourceCrs: "EPSG:4326", targetCrs: "CRS:84", precision: 99, input: "0, 0" }),
  ).toMatchObject({ status: "refused", code: "precision-out-of-range" });
  expect(
    convertCoordinate({ sourceCrs: "EPSG:4326", targetCrs: "EPSG:3857", precision: 2, input: "95.0, 0.0" }),
  ).toMatchObject({ status: "refused", code: "out-of-range" });
});

test("createHonuaCoordinateSystems refuses missing transforms and unregistered datum shifts", () => {
  const nad83 = {
    id: "EPSG:4269",
    label: "NAD83",
    kind: "geographic" as const,
    datum: "NAD83",
    axisOrder: "lat-lon" as const,
    bounds: { minX: -180, minY: -90, maxX: 180, maxY: 90 },
  };
  const custom = createHonuaCoordinateSystems({ systems: [nad83] });
  expect(
    custom.convert({ sourceCrs: "EPSG:4269", targetCrs: "EPSG:4326", precision: 5, input: "21.3, -157.8" }),
  ).toMatchObject({ status: "refused", code: "transform-unavailable" });

  const missingDatumShift = createHonuaCoordinateSystems({
    systems: [nad83],
    transforms: [
      {
        from: "EPSG:4269",
        to: "EPSG:4326",
        method: "identity-without-datum-shift",
        accuracyMeters: 2,
        datumShift: false,
        forward: (pos) => pos,
      },
    ],
  });
  expect(
    missingDatumShift.convert({ sourceCrs: "EPSG:4269", targetCrs: "EPSG:4326", precision: 5, input: "21.3, -157.8" }),
  ).toMatchObject({ status: "refused", code: "datum-shift-unavailable" });
});
