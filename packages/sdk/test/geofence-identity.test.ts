import { type FeatureDelta, createHonua } from "@honua/sdk";
import type { Feature, Geometry, Polygon } from "geojson";
import { expect, it } from "vitest";

function square(west: number, zone: Partial<Feature> = {}): Feature<Polygon, Record<string, unknown>> {
  const [east, south, north] = [west + 10, 0, 10];
  const ring = [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
  return { type: "Feature", properties: {}, ...zone, geometry: { type: "Polygon", coordinates: [ring] } };
}

const INSIDE: Geometry = { type: "Point", coordinates: [5, 5] };
const OUTSIDE: Geometry = { type: "Point", coordinates: [-50, 5] };
const truck = (geometry: Geometry | null, id?: string) =>
  ({ type: "Feature", ...(id && { id }), geometry, properties: {} }) as Feature<Geometry, Record<string, unknown>>;
const moved = (geometry: Geometry | null, id = "truck"): FeatureDelta => ({
  kind: "upsert",
  id,
  feature: truck(geometry, id),
});

/** The alerts that these changes raise, in their order. */
async function alertsOf(zones: Feature<Polygon, Record<string, unknown>>[], changes: readonly FeatureDelta[]) {
  const stream = (await createHonua().open({ id: "trucks", features: [] })).stream();
  const alerts: string[] = [];
  stream.onZoneEnter(zones, ({ data }) => void alerts.push(`${data.featureId} enters ${data.zoneId}`));
  stream.onZoneExit(zones, ({ data }) => void alerts.push(`${data.featureId} leaves ${data.zoneId}`));
  for (const change of changes) stream.push(change);
  await stream.close();
  return alerts;
}

it.each<[string, Partial<Feature>, string[]]>([
  ["a name", { properties: { name: "School" } }, ["zone-0", "zone-1"]],
  ["an id", { id: "school" }, ["school", "school"]],
])("keeps zones that share %s apart", async (_shared, zone, [first, second]) => {
  const zones = [square(0, zone), square(100, zone)];
  const there: Geometry = { type: "Point", coordinates: [105, 5] };
  const changes = [moved(INSIDE), moved(INSIDE), moved(there), moved(there)];
  expect((await alertsOf(zones, changes)).toSorted()).toEqual([
    `truck enters ${first}`,
    `truck enters ${second}`,
    `truck leaves ${first}`,
  ]);
});

it("names a zone by its own name while no other zone has it", async () => {
  const zones = [square(0, { properties: { name: "School" } }), square(100, { properties: { name: "Park" } })];
  expect(await alertsOf(zones, [moved(INSIDE)])).toEqual(["truck enters School"]);
});

it("numbers a zone whose name is null", async () => {
  expect(await alertsOf([square(0, { properties: { name: null } })], [moved(INSIDE)])).toEqual(["truck enters zone-0"]);
});

it("raises the entry of a feature again when a snapshot had left the feature out", async () => {
  const snapshot = (...ids: string[]): FeatureDelta => ({
    kind: "snapshot",
    features: ids.map((id) => truck(INSIDE, id)),
  });
  const changes = [snapshot("a", "b"), snapshot("b"), snapshot("a", "b")];
  const zones = [square(0, { id: "yard" })];
  expect(await alertsOf(zones, changes)).toEqual(["a enters yard", "b enters yard", "a enters yard"]);
});

it("raises nothing for a change without a shape, and remembers where the feature was", async () => {
  const changes = [moved(INSIDE), moved(null), moved(INSIDE), moved(null), moved(OUTSIDE)];
  expect(await alertsOf([square(0, { id: "yard" })], changes)).toEqual(["truck enters yard", "truck leaves yard"]);
});

it("tells features apart by the id of their change", async () => {
  const change = (id: string, geometry: Geometry): FeatureDelta => ({ kind: "upsert", id, feature: truck(geometry) });
  const changes = [change("a", INSIDE), change("b", OUTSIDE), change("a", INSIDE)];
  expect(await alertsOf([square(0, { id: "yard" })], changes)).toEqual(["a enters yard"]);
});
