import { expect, it } from "vitest";

import {
  MIN_SHADOW_ALTITUDE_DEGREES,
  applyMapLibreSunStudy,
  buildingShadows,
  clearMapLibreSunStudy,
  computeSunPosition,
  sunLight,
} from "../src/scene-workspace/index.js";
import { HONOLULU, fakeSunMap, squareFootprint, towers } from "./helpers/sun-study-fixtures.js";

/**
 * Reference values: rows of the NOAA Global Monitoring Laboratory solar calculation spreadsheet
 * (NOAA_Solar_Calculations_day.xls: 40° N, 105° W, UTC−6, 21 June 2010, refraction-corrected elevation)
 * and the worked example of the NREL Solar Position Algorithm report (Reda and Andreas, NREL/TP-560-34302).
 */
const REFERENCES = [
  {
    source: "NOAA 08:00",
    at: "2010-06-21T14:00:00Z",
    place: { longitude: -105, latitude: 40 },
    altitude: 25.64794,
    azimuth: 80.006,
  },
  {
    source: "NOAA 13:00",
    at: "2010-06-21T19:00:00Z",
    place: { longitude: -105, latitude: 40 },
    altitude: 73.43848,
    azimuth: 178.53323,
  },
  {
    source: "NOAA 19:00",
    at: "2010-06-22T01:00:00Z",
    place: { longitude: -105, latitude: 40 },
    altitude: 15.2132,
    azimuth: 288.09927,
  },
  {
    source: "NREL SPA",
    at: "2003-10-17T19:30:30Z",
    place: { longitude: -105.1786, latitude: 39.742476 },
    altitude: 39.888378,
    azimuth: 194.340241,
  },
];

it("sun position: matches the published references to within one degree", () => {
  for (const reference of REFERENCES) {
    const sun = computeSunPosition(new Date(reference.at), reference.place);
    expect(Math.abs(sun.altitudeDegrees - reference.altitude), reference.source).toBeLessThan(1);
    expect(Math.abs(sun.azimuthDegrees - reference.azimuth), reference.source).toBeLessThan(1);
    expect(sun.aboveHorizon).toBe(true);
  }
});

it("sun position: below the horizon at night, and rejects invalid input", () => {
  const midnight = computeSunPosition(new Date("2010-06-21T06:06:00Z"), { longitude: -105, latitude: 40 });
  expect(midnight.altitudeDegrees).toBeCloseTo(-25.2335, 2);
  expect(midnight.aboveHorizon).toBe(false);
  expect(() => computeSunPosition(new Date(Number.NaN), HONOLULU)).toThrow(RangeError);
  expect(() => computeSunPosition(new Date(0), { longitude: 0, latitude: 91 })).toThrow(RangeError);
  expect(() => computeSunPosition(new Date(0), { longitude: Number.NaN, latitude: 0 })).toThrow(RangeError);
});

it("building shadows: a tower casts a shadow away from the sun, height / tan(altitude) long", () => {
  const sun = { azimuthDegrees: 90, altitudeDegrees: 45, aboveHorizon: true };
  const shadows = buildingShadows(towers(1, 30), sun);
  expect(shadows.features).toHaveLength(1);
  const ring = shadows.features[0]?.geometry.coordinates[0] ?? [];
  const footprint = squareFootprint();
  const westMost = Math.min(...ring.map(([longitude]) => longitude));
  const footprintWest = Math.min(...footprint.map(([longitude]) => longitude));
  const metersPerDegree = 111_320 * Math.cos((HONOLULU.latitude * Math.PI) / 180);
  expect((footprintWest - westMost) * metersPerDegree).toBeCloseTo(30, 5);
  expect(Math.max(...ring.map(([longitude]) => longitude))).toBeCloseTo(Math.max(...footprint.map(([x]) => x)), 9);
  expect(ring[0]).toEqual(ring.at(-1));
  expect(shadows.features[0]?.properties.heightMeters).toBe(30);
});

it("building shadows: none at night, capped near the horizon, invalid heights skipped", () => {
  expect(buildingShadows(towers(2), { azimuthDegrees: 0, altitudeDegrees: -5, aboveHorizon: false }).features).toEqual(
    [],
  );
  const low = buildingShadows(towers(1, 10), { azimuthDegrees: 180, altitudeDegrees: 0.1, aboveHorizon: true });
  const ring = low.features[0]?.geometry.coordinates[0] ?? [];
  const reach = (Math.max(...ring.map(([, latitude]) => latitude)) - squareFootprint()[2]![1]) * 111_320;
  expect(reach).toBeCloseTo(10 / Math.tan((MIN_SHADOW_ALTITUDE_DEGREES * Math.PI) / 180), 3);
  const odd = {
    type: "FeatureCollection" as const,
    features: [
      { properties: { height: "tall" }, geometry: { type: "Polygon", coordinates: [squareFootprint()] } },
      { properties: { height: 5, min_height: 8 }, geometry: { type: "Polygon", coordinates: [squareFootprint()] } },
      { properties: { height: 5 }, geometry: { type: "Point", coordinates: [0, 0] } },
      {
        properties: { height: 5 },
        geometry: { type: "MultiPolygon", coordinates: [[squareFootprint()], [squareFootprint()]] },
      },
    ],
  };
  expect(buildingShadows(odd, { azimuthDegrees: 90, altitudeDegrees: 30, aboveHorizon: true }).features).toHaveLength(
    2,
  );
});

it("MapLibre sun study: lights from the sun and draws shadows below the extrusion layer", () => {
  const map = fakeSunMap();
  const date = new Date("2026-06-21T22:00:00Z");
  const result = applyMapLibreSunStudy(map, {
    date,
    location: HONOLULU,
    buildings: towers(3),
    beforeLayerId: "buildings",
  });
  const sun = computeSunPosition(date, HONOLULU);
  expect(result).toEqual({ sun, phase: "day", shadowCount: 3 });
  expect(map.setLight).toHaveBeenCalledWith(sunLight(sun));
  expect(sunLight(sun).position).toEqual([1.5, sun.azimuthDegrees, 90 - sun.altitudeDegrees]);
  expect(map.layers.get("honua-sun-study-shadows")).toMatchObject({ beforeId: "buildings", layer: { type: "fill" } });
  expect(map.layers.has("honua-sun-study-night")).toBe(false);
  applyMapLibreSunStudy(map, { date, location: HONOLULU, buildings: towers(3), quality: "light-only" });
  expect(map.layers.has("honua-sun-study-shadows")).toBe(false);
  expect(map.sources.has("honua-sun-study-shadows")).toBe(false);
});

it("MapLibre sun study: below the horizon shows night and no shadows, and clears cleanly", () => {
  const map = fakeSunMap();
  applyMapLibreSunStudy(map, { date: new Date("2026-06-21T22:00:00Z"), location: HONOLULU, buildings: towers(2) });
  const night = applyMapLibreSunStudy(map, {
    date: new Date("2026-06-21T10:00:00Z"),
    location: HONOLULU,
    buildings: towers(2),
  });
  expect(night.phase).toBe("night");
  expect(night.shadowCount).toBe(0);
  expect(map.layers.has("honua-sun-study-night")).toBe(true);
  expect(map.layers.has("honua-sun-study-shadows")).toBe(false);
  expect(map.setLight).toHaveBeenLastCalledWith(expect.objectContaining({ color: "#3b4a7a", intensity: 0.15 }));
  expect(sunLight(night.sun).position[2]).toBe(90);
  clearMapLibreSunStudy(map);
  expect([...map.layers.keys(), ...map.sources.keys()]).toEqual([]);
});
