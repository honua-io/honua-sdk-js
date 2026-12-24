import { type HonuaSource, createHonua } from "@honua/sdk";
import { ExplorationContext } from "@honua/ui";
import { expect, it } from "vitest";

const rowOf = (properties: Record<string, unknown>) => ({
  type: "Feature" as const,
  id: 1,
  geometry: { type: "Point" as const, coordinates: [0, 0] },
  properties,
});
const ROAD = rowOf({ name: "Main Street", lanes: 4 });
const PARK = rowOf({ name: "Oak Park" });

const openLocal = (id: string, row: typeof ROAD): Promise<HonuaSource> => createHonua().open({ id, features: [row] });
const openOn = (host: string, row: typeof ROAD): Promise<HonuaSource> =>
  createHonua({ fetch: async () => Response.json({ type: "FeatureCollection", features: [row] }) }).open({
    url: `https://${host}/city.geojson`,
    protocol: "geojson",
  });

const attach = (open: (row: typeof ROAD, turn: number) => Promise<HonuaSource>) => {
  return async (context: ExplorationContext, row: typeof ROAD, turn: number) =>
    context.attachSource(await open(row, turn));
};
type Show = (context: ExplorationContext, row: typeof ROAD, turn: number) => unknown;

it.each<[string, Show]>([
  ["sources", attach((row, turn) => openLocal(`layer-${turn}`, row))],
  ["sources with the same id", attach((row) => openLocal("city", row))],
  ["servers with the same id for a layer", attach((row, turn) => openOn(`server-${turn}.example`, row))],
  ["lists of features", (context, row, turn) => context.setFeatures([row], { sourceId: `layer-${turn}` })],
])("shows only the values of the feature itself after a switch between two %s", async (_name, show) => {
  const context = new ExplorationContext();
  await show(context, ROAD, 1);
  context.selectFeature(context.getSnapshot().features[0]);
  expect(context.getSnapshot().selectedFeature?.properties).toEqual(ROAD.properties);
  await show(context, PARK, 2);
  expect(context.getSnapshot()).toMatchObject({ selectedFeature: null, selectedFeatureId: null });
  context.selectFeature(context.getSnapshot().features[0]);
  expect(context.getSnapshot().selectedFeature?.properties).toEqual(PARK.properties);
});

it("keeps the selection when the same server layer is opened again", async () => {
  const context = new ExplorationContext();
  await context.attachSource(await openOn("server.example", ROAD));
  context.selectFeature(context.getSnapshot().features[0]);
  await context.attachSource(await openOn("server.example", ROAD));
  expect(context.getSnapshot().selectedFeature?.properties).toEqual(ROAD.properties);
});
