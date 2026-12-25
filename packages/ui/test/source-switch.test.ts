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
const openWfs = (typeName: string, row: typeof ROAD): Promise<HonuaSource> =>
  createHonua({ fetch: async () => Response.json({ type: "FeatureCollection", features: [row] }) }).open({
    url: "https://server.example/wfs",
    protocol: "wfs",
    typeName,
  });
const inTurn =
  (...shows: Show[]): Show =>
  (context, row, turn) =>
    shows[turn - 1](context, row, turn);
const setRows: Show = (context, row) => context.setFeatures([row]);
const attachLocal = attach((row, turn) => openLocal(`layer-${turn}`, row));

type Show = (context: ExplorationContext, row: typeof ROAD, turn: number) => unknown;

it.each<[string, Show]>([
  ["sources", attach((row, turn) => openLocal(`layer-${turn}`, row))],
  ["sources with the same id", attach((row) => openLocal("city", row))],
  ["servers with the same id for a layer", attach((row, turn) => openOn(`server-${turn}.example`, row))],
  ["lists of features", (context, row, turn) => context.setFeatures([row], { sourceId: `layer-${turn}` })],
  ["layers of one WFS", attach((row, turn) => openWfs(`layer-${turn}`, row))],
  ["ways to show rows, a source and then a list", inTurn(attachLocal, setRows)],
  ["ways to show rows, a list and then a source", inTurn(setRows, attachLocal)],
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

it("does not mix the rows of the application with those of a source that returns", async () => {
  const context = new ExplorationContext();
  const roads = await openLocal("city", ROAD);
  await context.attachSource(roads);
  context.setFeatures([PARK]);
  context.selectFeature(context.getSnapshot().features[0]);
  await context.attachSource(roads);
  context.selectFeature(context.getSnapshot().features[0]);
  expect(context.getSnapshot().selectedFeature?.properties).toEqual(ROAD.properties);
});

it("keeps rows and selection when the source of the first rows is attached", async () => {
  const context = new ExplorationContext({ sourceId: "roads", features: [ROAD] });
  context.selectFeature(context.getSnapshot().features[0]);
  const attached = context.attachSource(await openLocal("roads", ROAD));
  expect(context.getSnapshot().features).toHaveLength(1);
  await attached;
  expect(context.getSnapshot().selectedFeature?.properties).toEqual(ROAD.properties);
});

it("keeps a selection that a link made before the first source", async () => {
  const context = new ExplorationContext();
  context.selectFeature(ROAD);
  await context.attachSource(await openLocal("roads", ROAD));
  expect(context.getSnapshot().selectedFeatureId).toBe("1");
});

it("keeps the selection when the same server layer is opened again", async () => {
  const context = new ExplorationContext();
  await context.attachSource(await openOn("server.example", ROAD));
  context.selectFeature(context.getSnapshot().features[0]);
  await context.attachSource(await openOn("server.example", ROAD));
  expect(context.getSnapshot().selectedFeature?.properties).toEqual(ROAD.properties);
});
