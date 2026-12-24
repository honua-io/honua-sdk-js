import { createHonua } from "@honua/sdk";
import type { Feature, Position } from "geojson";
import { describe, expect, it } from "vitest";

const placeAt = (id: string, coordinates: Position): Feature => ({
  type: "Feature",
  id,
  geometry: { type: "Point", coordinates },
  properties: {},
});
const PLACES = [placeAt("Suva", [178.4, -18.1]), placeAt("Apia", [-171.8, -13.8]), placeAt("Lima", [-77, -12])];

describe("a box over the antimeridian", () => {
  it.each([
    ["with its west side east of its east side", [170, -20, -170, -10]],
    ["that passes 180 degrees", [170, -20, 190, -10]],
    ["that passes -180 degrees", [-190, -20, -170, -10]],
  ] as const)("%s selects the rows on both sides", async (_name, [west, south, east, north]) => {
    const source = await createHonua().open({ id: "places", features: PLACES });
    const { features } = await source.query({ bbox: [west, south, east, north] });
    expect(features.map(({ id }) => id).sort()).toEqual(["Apia", "Suva"]);
  });
});
