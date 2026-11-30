/**
 * Coordinate conversion round trips against published reference coordinates,
 * axis order, the antimeridian, the poles, invalid input and precision, and
 * the refusals for unknown systems, missing transforms and datum shifts.
 */

import { describe, expect, it } from "vitest";

import {
  type HonuaCoordinateConversionRequest,
  type HonuaCoordinateConversionResult,
  type HonuaCoordinateReferenceSystem,
  convertCoordinate,
  createHonuaCoordinateSystems,
} from "../src/coordinates/index.js";
import { project } from "../src/geometry/project.js";

function convert(request: HonuaCoordinateConversionRequest, systems = createHonuaCoordinateSystems()) {
  return convertCoordinate(request, systems);
}

function textOf(result: HonuaCoordinateConversionResult): string {
  if (result.status !== "converted") throw new Error(`refused: ${result.code}: ${result.message}`);
  return result.text;
}

/**
 * IOGP Guidance Note 7-2, Popular Visualisation Pseudo-Mercator (EPSG method
 * 1024) worked example: latitude 24°22'54.433"N, longitude 100°20'00.000"W is
 * easting -11 169 055.58 m, northing 2 800 000.00 m.
 */
const GUIDANCE_NOTE_EXAMPLE = {
  dms: `24°22'54.433"N, 100°20'00.000"W`,
  decimal: "24.381786944, -100.333333333",
  webMercator: "-11169055.58, 2800000.00",
};

describe("published reference coordinates", () => {
  it("projects the guidance-note geographic position to its published Web Mercator coordinates", () => {
    const forward = convert({
      sourceCrs: "EPSG:4326",
      targetCrs: "EPSG:3857",
      precision: 2,
      input: GUIDANCE_NOTE_EXAMPLE.dms,
    });
    expect(textOf(forward)).toBe(GUIDANCE_NOTE_EXAMPLE.webMercator);
    expect(forward).toMatchObject({ accuracyMeters: 0, axes: ["Easting", "Northing"] });
  });

  it("returns the published Web Mercator coordinates to the published degrees, minutes and seconds", () => {
    const back = convert({
      sourceCrs: "EPSG:3857",
      targetCrs: "EPSG:4326",
      precision: 3,
      format: "dms",
      input: "-11169055.576258447, 2800000.003136157",
    });
    expect(textOf(back)).toBe(GUIDANCE_NOTE_EXAMPLE.dms);
  });

  it("reads the same position in degrees, minutes and seconds and in decimal degrees", () => {
    const fromDms = convert({
      sourceCrs: "EPSG:4326",
      targetCrs: "EPSG:4326",
      precision: 9,
      input: GUIDANCE_NOTE_EXAMPLE.dms,
    });
    expect(textOf(fromDms)).toBe(GUIDANCE_NOTE_EXAMPLE.decimal);
  });
});

describe("axis order", () => {
  it("writes EPSG:4326 as latitude, longitude and CRS:84 as longitude, latitude", () => {
    const result = convert({ sourceCrs: "EPSG:4326", targetCrs: "CRS:84", precision: 4, input: "21.3069, -157.8583" });
    expect(textOf(result)).toBe("-157.8583, 21.3069");
    expect(result).toMatchObject({ axes: ["Longitude", "Latitude"], steps: ["axis order swap"] });
    expect(result.status === "converted" && result.notes[0]).toBe(
      "Written as Longitude, Latitude, the axis order of CRS:84.",
    );
  });

  it("takes hemisphere-lettered components in either order", () => {
    const request = { sourceCrs: "EPSG:4326", targetCrs: "CRS:84", precision: 4 } as const;
    expect(textOf(convert({ ...request, input: "157.8583W 21.3069N" }))).toBe("-157.8583, 21.3069");
    expect(textOf(convert({ ...request, input: "N21.3069, W157.8583" }))).toBe("-157.8583, 21.3069");
  });
});

describe("antimeridian and poles", () => {
  const request = { sourceCrs: "CRS:84", targetCrs: "EPSG:3857", precision: 2 } as const;

  it("keeps both sides of the antimeridian through a Web Mercator round trip", () => {
    for (const longitude of [180, -180]) {
      const forward = textOf(convert({ ...request, input: `${longitude}, 0` }));
      expect(forward).toBe(`${longitude < 0 ? "-" : ""}20037508.34, 0.00`);
      const back = convert({ sourceCrs: "EPSG:3857", targetCrs: "CRS:84", precision: 6, input: forward });
      expect(textOf(back)).toBe(`${longitude.toFixed(6)}, 0.000000`);
    }
  });

  it("refuses a longitude past the antimeridian instead of wrapping it", () => {
    expect(convert({ ...request, input: "180.0000001, 0" })).toMatchObject({ status: "refused", code: "out-of-range" });
  });

  it("converts the poles between geographic systems and refuses them in Web Mercator", () => {
    expect(textOf(convert({ sourceCrs: "EPSG:4326", targetCrs: "CRS:84", precision: 1, input: "90, 0" }))).toBe(
      "0.0, 90.0",
    );
    const pole = convert({ ...request, input: "0, -90" });
    expect(pole).toMatchObject({ status: "refused", code: "out-of-range" });
    expect(pole.status === "refused" && pole.message).toContain("outside Web Mercator");
  });

  it("maps the Web Mercator latitude limit to the half-world northing and back", () => {
    const edge = convert({ ...request, input: "0, 85.0511287798066" });
    expect(textOf(edge)).toBe("0.00, 20037508.34");
    const back = convert({
      sourceCrs: "EPSG:3857",
      targetCrs: "CRS:84",
      precision: 10,
      input: "0, 20037508.342789244",
    });
    expect(textOf(back)).toBe("0.0000000000, 85.0511287798");
  });
});

describe("invalid coordinates", () => {
  const request = { sourceCrs: "EPSG:4326", targetCrs: "CRS:84", precision: 4 } as const;

  it.each([
    ["not a coordinate", "abc"],
    ["three plain numbers", "1 2 3"],
    ["one hemisphere letter", "21.3N, 157.8"],
    ["a sign and a hemisphere", "-21.3S, 157.8W"],
    ["sixty minutes", `21°60'0"N, 157°0'0"W`],
    ["a fraction before the last part", `21.5°30'N, 157°W`],
    ["two latitudes", "21N, 22S"],
    ["a non-number", "1..2, 3"],
    ["a minus sign with N", "-21.3N, 157.8W"],
  ])("refuses %s", (_label, input) => {
    expect(convert({ ...request, input })).toMatchObject({ status: "refused", code: "invalid-coordinate" });
  });

  it("refuses a latitude past a pole and non-finite positions", () => {
    expect(convert({ ...request, input: "90.5, 0" })).toMatchObject({ status: "refused", code: "out-of-range" });
    expect(convert({ ...request, input: { x: Number.NaN, y: 0 } })).toMatchObject({ code: "invalid-coordinate" });
  });

  it("refuses hemisphere letters on a projected system", () => {
    const result = convert({ sourceCrs: "EPSG:3857", targetCrs: "CRS:84", precision: 4, input: "100N, 200E" });
    expect(result).toMatchObject({ status: "refused", code: "invalid-coordinate" });
  });
});

describe("precision", () => {
  const request = { sourceCrs: "CRS:84", targetCrs: "EPSG:4326", input: "-157.85833, 21.30694" } as const;

  it("requires an explicit precision and bounds it by format", () => {
    expect(convert(request)).toMatchObject({ status: "refused", code: "precision-required" });
    expect(convert({ ...request, precision: 13 })).toMatchObject({ code: "precision-out-of-range" });
    expect(convert({ ...request, precision: 7, format: "dms" })).toMatchObject({ code: "precision-out-of-range" });
    expect(convert({ ...request, precision: 1.5 })).toMatchObject({ code: "precision-out-of-range" });
  });

  it("rounds to exactly the requested places and reports the largest rounding offset", () => {
    const result = convert({ ...request, precision: 2 });
    expect(textOf(result)).toBe("21.31, -157.86");
    expect(result).toMatchObject({ roundingMeters: 558.5 });
    expect(result.status === "converted" && result.notes.at(-1)).toBe(
      "Rounded to 2 decimal places: within 560 m on the ground of the computed position.",
    );
  });

  it("carries rounded seconds into minutes and degrees", () => {
    const result = convert({
      sourceCrs: "CRS:84",
      targetCrs: "EPSG:4326",
      precision: 2,
      format: "dms",
      input: "0, 20.9999999",
    });
    expect(textOf(result)).toBe(`21°00'00.00"N, 0°00'00.00"E`);
  });
});

const NAD83: HonuaCoordinateReferenceSystem = {
  id: "EPSG:4269",
  label: "NAD83",
  kind: "geographic",
  datum: "NAD83",
  axisOrder: "lat-lon",
  bounds: { minX: -180, minY: -90, maxX: 180, maxY: 90 },
};

const UTM_4N: HonuaCoordinateReferenceSystem = {
  id: "EPSG:32604",
  label: "WGS 84 / UTM zone 4N",
  kind: "projected",
  datum: "WGS84",
  axisOrder: "east-north",
  bounds: { minX: 166_000, minY: 0, maxX: 834_000, maxY: 9_330_000 },
};

const UTM_4N_PROJ4 = "+proj=utm +zone=4 +datum=WGS84 +units=m +no_defs";

/** A configured projected system through the existing proj4-backed `project()` helper. */
function utmTransform() {
  const point = (x: number, y: number) => ({ type: "Point" as const, coordinates: [x, y] });
  const unwrap = (geometry: { coordinates: unknown }) => {
    const [x, y] = geometry.coordinates as [number, number];
    return { x, y };
  };
  return {
    from: "CRS:84",
    to: "EPSG:32604",
    method: "Transverse Mercator (UTM zone 4N)",
    accuracyMeters: 0.001,
    forward: ({ x, y }: { x: number; y: number }) => unwrap(project(point(x, y), "EPSG:4326", UTM_4N_PROJ4)),
    inverse: ({ x, y }: { x: number; y: number }) => unwrap(project(point(x, y), UTM_4N_PROJ4, "EPSG:4326")),
  };
}

it("requires both systems and refuses an unknown one", () => {
  expect(convert({ targetCrs: "CRS:84", precision: 2, input: "0, 0" })).toMatchObject({ code: "crs-required" });
  expect(convert({ sourceCrs: "CRS:84", targetCrs: " ", precision: 2, input: "0, 0" })).toMatchObject({
    code: "crs-required",
  });
  expect(convert({ sourceCrs: "EPSG:9999", targetCrs: "CRS:84", precision: 2, input: "0, 0" })).toMatchObject({
    code: "crs-unknown",
  });
});

it("resolves identifier aliases without changing the system", () => {
  expect(textOf(convert({ sourceCrs: "epsg:102100", targetCrs: "OGC:CRS84", precision: 1, input: "0, 0" }))).toBe(
    "0.0, 0.0",
  );
});

it("refuses a registered system with no transform to it", () => {
  const systems = createHonuaCoordinateSystems({ systems: [UTM_4N] });
  const result = convert(
    { sourceCrs: "CRS:84", targetCrs: "EPSG:32604", precision: 2, input: "-157.8, 21.3" },
    systems,
  );
  expect(result).toMatchObject({ status: "refused", code: "transform-unavailable" });
});

it("converts through a host transform and round-trips within its stated accuracy", () => {
  const systems = createHonuaCoordinateSystems({ systems: [UTM_4N], transforms: [utmTransform()] });
  const forward = convert(
    { sourceCrs: "EPSG:4326", targetCrs: "EPSG:32604", precision: 3, input: "21.3069, -157.8583" },
    systems,
  );
  expect(forward).toMatchObject({ status: "converted", accuracyMeters: 0.001 });
  expect(forward.status === "converted" && forward.steps).toEqual([
    "axis order swap",
    "Transverse Mercator (UTM zone 4N)",
  ]);
  const back = convert(
    { sourceCrs: "EPSG:32604", targetCrs: "EPSG:4326", precision: 7, input: textOf(forward) },
    systems,
  );
  expect(textOf(back)).toBe("21.3069000, -157.8583000");
});

it("refuses a datum change no registered transform covers, and applies one that is registered", () => {
  const without = createHonuaCoordinateSystems({
    systems: [NAD83],
    transforms: [{ from: "EPSG:4269", to: "CRS:84", method: "assumed equal", accuracyMeters: 0, forward: (p) => p }],
  });
  const refused = convert(
    { sourceCrs: "EPSG:4269", targetCrs: "CRS:84", precision: 6, input: "21.3, -157.8" },
    without,
  );
  expect(refused).toMatchObject({ status: "refused", code: "datum-shift-unavailable" });
  expect(refused.status === "refused" && refused.message).toContain("from NAD83 to WGS84");

  const withShift = createHonuaCoordinateSystems({
    systems: [NAD83],
    transforms: [
      {
        from: "EPSG:4269",
        to: "CRS:84",
        method: "NAD83 to WGS 84 (1)",
        accuracyMeters: 4,
        datumShift: true,
        forward: (p) => p,
      },
    ],
  });
  const shifted = convert(
    { sourceCrs: "EPSG:4269", targetCrs: "CRS:84", precision: 6, input: "21.3, -157.8" },
    withShift,
  );
  expect(shifted).toMatchObject({
    status: "converted",
    accuracyMeters: 4,
    datumShift: { from: "NAD83", to: "WGS84" },
  });
  expect(shifted.status === "converted" && shifted.notes).toContain("The transform is accurate to about 4 m.");
});

it("refuses degree marks and several numbers per axis on a projected system", () => {
  for (const input of ["100 30, 200", "100° 30', 200", `100", 200`]) {
    const result = convert({ sourceCrs: "EPSG:3857", targetCrs: "CRS:84", precision: 4, input });
    expect(result, input).toMatchObject({ status: "refused", code: "invalid-coordinate" });
  }
  expect(convert({ sourceCrs: "EPSG:3857", targetCrs: "EPSG:3857", precision: 1, input: "-100, 200" })).toMatchObject({
    text: "-100.0, 200.0",
  });
});
