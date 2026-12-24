import { createHonua } from "@honua/sdk";
import type { Feature, Polygon } from "geojson";
import { expect, it, vi } from "vitest";

const HARBOR: Feature<Polygon> = {
  type: "Feature",
  id: "harbor",
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10],
        [0, 0],
      ],
    ],
  },
  properties: {},
};
const INSIDE = [5, 5];
const OUTSIDE = [20, 20];

/** A stream of trucks with alerts for zones that load when the test says so. */
async function watchLoadingZones() {
  const honua = createHonua();
  const zones = await honua.open({ id: "zones", features: [HARBOR] });
  const trucks = await honua.open({ id: "trucks", features: [] });
  const gate = Promise.withResolvers<void>();
  const readRows = zones.query.bind(zones);
  zones.query = async (...request) => {
    await gate.promise;
    return readRows(...request);
  };
  const stream = trucks.stream();
  const alerts: string[] = [];
  const note = (kind: string) => (event: { readonly cursor?: string; readonly data: { readonly featureId: string } }) =>
    void alerts.push([kind, event.data.featureId, event.cursor].join(" "));
  const watching = [stream.onZoneEnter(zones, note("enter")), stream.onZoneExit(zones, note("exit"))];
  const move = (id: string, position: number[], cursor: string) => {
    const feature: Feature = {
      type: "Feature",
      id,
      geometry: { type: "Point", coordinates: position },
      properties: {},
    };
    stream.push({ kind: "upsert", id, feature } as Parameters<typeof stream.push>[0], cursor);
  };
  return { stream, alerts, gate, watching, move };
}

it("raises the alerts of changes that came before the zones had loaded, in their order", async () => {
  const { stream, alerts, gate, move } = await watchLoadingZones();
  move("a", INSIDE, "1");
  move("b", OUTSIDE, "2");
  move("a", OUTSIDE, "3");
  move("b", INSIDE, "4");
  expect(alerts).toEqual([]);
  gate.resolve();
  await vi.waitFor(() => expect(alerts).toHaveLength(3));
  expect(alerts.filter((alert) => alert.startsWith("enter"))).toEqual(["enter a 1", "enter b 4"]);
  expect(alerts.filter((alert) => alert.startsWith("exit"))).toEqual(["exit a 3"]);
  move("b", OUTSIDE, "5");
  expect(alerts.at(-1)).toBe("exit b 5");
  await stream.close();
});

it("forgets a feature that was deleted before the zones had loaded", async () => {
  const { stream, alerts, gate, move } = await watchLoadingZones();
  move("a", INSIDE, "1");
  stream.push({ kind: "delete", id: "a" });
  move("a", INSIDE, "2");
  gate.resolve();
  await vi.waitFor(() => expect(alerts).toEqual(["enter a 1", "enter a 2"]));
  await stream.close();
});

it("raises no alert for a watch that ended before the zones had loaded", async () => {
  const { stream, alerts, gate, watching, move } = await watchLoadingZones();
  move("a", INSIDE, "1");
  move("a", OUTSIDE, "2");
  watching[0]();
  gate.resolve();
  await vi.waitFor(() => expect(alerts).toEqual(["exit a 2"]));
  await stream.close();
});

it("raises no further alert once an alert has ended its watch", async () => {
  const honua = createHonua();
  const zones = await honua.open({ id: "zones", features: [HARBOR] });
  const trucks = await honua.open({ id: "trucks", features: [] });
  const stream = trucks.stream();
  const first = vi.fn(() => watching());
  const watching = stream.onZoneEnter(zones, first);
  const features = ["a", "b"].map((id) => ({
    type: "Feature" as const,
    id,
    geometry: { type: "Point" as const, coordinates: INSIDE },
    properties: {},
  }));
  for (const feature of features) stream.push({ kind: "upsert", id: feature.id, feature });
  await vi.waitFor(() => expect(first).toHaveBeenCalled());
  expect(first).toHaveBeenCalledTimes(1);
  await stream.close();
});

it("raises the later alerts also when the handler throws for an earlier one, and reports the error", async () => {
  const honua = createHonua();
  const zones = await honua.open({ id: "zones", features: [HARBOR] });
  const stream = (await honua.open({ id: "trucks", features: [] })).stream();
  const errors: string[] = [];
  const alerts: string[] = [];
  stream.on("error", ({ data }) => void errors.push(data.error.message));
  stream.onZoneEnter(zones, ({ data }) => {
    alerts.push(data.featureId);
    if (data.featureId === "a") throw new Error("handler of a");
  });
  for (const id of ["a", "b"]) {
    const geometry = { type: "Point" as const, coordinates: INSIDE };
    stream.push({ kind: "upsert", id, feature: { type: "Feature", id, geometry, properties: {} } });
  }
  await vi.waitFor(() => expect(alerts).toEqual(["a", "b"]));
  expect(errors).toEqual(["handler of a"]);
  await stream.close();
});

it("reports zones that cannot be read and raises no alert", async () => {
  const { stream, alerts, gate, move } = await watchLoadingZones();
  const errors: string[] = [];
  stream.on("error", ({ data }) => void errors.push(data.error.message));
  move("a", INSIDE, "1");
  gate.reject(new Error("no zones"));
  await vi.waitFor(() => expect(errors).toEqual(["no zones", "no zones"]));
  move("a", OUTSIDE, "2");
  expect(alerts).toEqual([]);
  await stream.close();
});

it("tells of a feature that is in a zone again after the stream missed changes", async () => {
  const { stream, alerts, gate, move } = await watchLoadingZones();
  gate.resolve();
  move("a", INSIDE, "1");
  move("b", INSIDE, "2");
  move("c", INSIDE, "3");
  await vi.waitFor(() => expect(alerts).toHaveLength(3));
  alerts.length = 0;
  stream.push({ kind: "reset", reason: "retention" }, "9");
  move("a", INSIDE, "10");
  move("b", OUTSIDE, "11");
  move("a", INSIDE, "12");
  expect(alerts).toEqual(["enter a 10", "exit b 11"]);
  stream.push({ kind: "delete", id: "c" });
  move("c", INSIDE, "13");
  expect(alerts.at(-1)).toBe("enter c 13");
  await stream.close();
});
