import { type HonuaClient, createHonua } from "@honua/sdk";
import type { MountedMap } from "@honua/sdk";
import type { Feature } from "geojson";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const ABORTED = { code: "honua.aborted" };
const PLACE: Feature = { type: "Feature", id: 1, geometry: { type: "Point", coordinates: [0, 0] }, properties: {} };

/** A map that writes down everything it is asked for after it is taken off the page. */
function createMapLibrary() {
  const lateCalls: string[] = [];
  class RemovableMap {
    constructor() {
      let isRemoved = false;
      const sources = new Map<string, object>();
      const parts = {
        loaded: () => true,
        isStyleLoaded: () => true,
        addSource: (id: string) => void sources.set(id, { setData() {} }),
        getSource: (id: string) => sources.get(id),
        addLayer() {},
        fitBounds() {},
        on() {},
        off() {},
      };
      const record = (name: string, call: (...input: never[]) => unknown) => [
        name,
        (...input: never[]) => {
          if (isRemoved) lateCalls.push(name);
          return call(...input);
        },
      ];
      Object.assign(this, Object.fromEntries(Object.entries(parts).map(([name, call]) => record(name, call))), {
        remove() {
          isRemoved = true;
        },
      });
    }
  }
  return { Map: RemovableMap, lateCalls };
}

let client: HonuaClient;
let library: ReturnType<typeof createMapLibrary>;
let mounted: MountedMap;
beforeEach(async () => {
  library = createMapLibrary();
  client = createHonua();
  mounted = await client.mount({} as HTMLElement, { source: await placesNamed("base"), maplibre: library });
});
afterEach(() => client.dispose());

const placesNamed = (id: string) => client.open({ id, features: [PLACE] });

it("refuses another layer for a map that was disposed", async () => {
  await mounted.dispose();
  await expect(mounted.addLayer(await placesNamed("late"))).rejects.toMatchObject(ABORTED);
  await expect(mounted.addLayer("")).rejects.toMatchObject(ABORTED);
  expect(library.lateCalls).toEqual([]);
});

it("does not add a layer whose source was still being opened when the map was disposed", async () => {
  const adding = mounted.addLayer({ id: "late", features: [PLACE] });
  await mounted.dispose();
  await expect(adding).rejects.toMatchObject(ABORTED);
  expect(library.lateCalls).toEqual([]);
});

it("does not report a layer as added when the map was disposed while its rows were loading", async () => {
  const source = await placesNamed("late");
  const reply = Promise.withResolvers<never>();
  const query = vi.spyOn(source, "query").mockReturnValue(reply.promise);
  const adding = mounted.addLayer(source, { load: "page" });
  await vi.waitFor(() => expect(query).toHaveBeenCalled());
  await mounted.dispose();
  reply.reject(new Error("too late"));
  await expect(adding).rejects.toMatchObject(ABORTED);
  expect(library.lateCalls).toEqual([]);
});

it("leaves a disposed map alone when features, a view or a style are set", async () => {
  await mounted.dispose();
  mounted.setFeatures([PLACE]);
  mounted.fitBounds([0, 0, 1, 1]);
  mounted.setVisualization(null);
  await mounted.setFilter(null);
  expect(library.lateCalls).toEqual([]);
});
