import type { HonuaClient, HonuaQuery } from "@honua/sdk";
import type { BBox, Polygon } from "geojson";
import { afterAll, beforeAll, expect, it } from "vitest";
import { rowNamed } from "./edit-cases.js";
import { resetData } from "./environment.js";
import { type Transport, connect, openLayer } from "./sources.js";

const TRANSPORTS: readonly Transport[] = ["geoservices-rest", "ogc-features", "odata", "grpc", "wfs"];
const PLACES = [
  ["east", 175],
  ["near east", 179],
  ["near west", -179],
  ["west", -175],
  ["far", -120],
] as const;
const BOXES: Readonly<Record<string, BBox>> = {
  "with its west side east of its east side": [170, -20, -170, -10],
  "that passes 180 degrees": [170, -20, 190, -10],
  "that passes -180 degrees": [-190, -20, -170, -10],
};
const areaOf = ([west, south, east, north]: BBox): Polygon => ({
  type: "Polygon",
  coordinates: [
    [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south],
    ],
  ],
});

let client: HonuaClient;
beforeAll(async () => {
  resetData();
  client = connect();
  const adds = PLACES.map(([name, longitude]) => ({
    ...rowNamed(name),
    geometry: { type: "Point" as const, coordinates: [longitude, -17] },
  }));
  const layer = await openLayer({ transport: "geoservices-rest", layer: "editable", client });
  expect((await layer.applyEdits({ adds })).committed).toBe(true);
});
afterAll(async () => {
  resetData();
  await client.dispose();
});

async function namesIn(transport: Transport, query: HonuaQuery) {
  const source = await openLayer({ transport, layer: "editable", client });
  const { features } = await source.query(query);
  expect(await source.count(query)).toBe(features.length);
  return features.map(({ properties }) => properties.name ?? properties.Name).sort();
}

const NEAR = ["east", "near east", "near west", "west"];

it.each(TRANSPORTS.flatMap((transport) => Object.keys(BOXES).map((box) => [transport, box] as const)))(
  "reads both sides of 180 degrees over %s in a box %s",
  async (transport, box) => expect(await namesIn(transport, { bbox: BOXES[box] })).toEqual(NEAR),
);

it.each(TRANSPORTS)("reads every longitude over %s in a box that is wider than the world", async (transport) => {
  for (const side of [200, 900])
    expect(await namesIn(transport, { bbox: [-side, -20, side, -10] })).toEqual(["far", ...NEAR].sort());
});

it.each(["geoservices-rest", "ogc-features", "odata", "grpc"] as const)(
  "reads both sides of 180 degrees over %s in an area that is drawn over it",
  async (transport) => {
    expect(await namesIn(transport, { intersects: areaOf([170, -20, 190, -10]) })).toEqual(NEAR);
    expect(await namesIn(transport, { intersects: areaOf([-190, -20, -170, -10]) })).toEqual(NEAR);
  },
);
