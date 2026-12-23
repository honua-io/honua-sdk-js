import type { HonuaRequestOptions, HonuaSource } from "@honua/sdk";
import type { BBox } from "geojson";
import { afterEach, expect, it, vi } from "vitest";
import { openPointLayer } from "./support/point-layer.js";

const LARGE = 12_000;
const [FIRST, SECOND, THIRD]: BBox[] = [
  [-150, -40, -140, -30],
  [-120, -40, -110, -30],
  [-90, -40, -80, -30],
];

afterEach(() => vi.restoreAllMocks());

/** A map that shows an area and says when it moved to another one. */
function createMapLibrary(area: BBox) {
  const moved = new Set<() => void>();
  const shown = { area, features: [] as readonly { readonly id?: string | number }[] };
  const show = ({ features }: { features: typeof shown.features }) => {
    shown.features = features;
  };
  const sources = new Map<string, object>();
  class MovableMap {
    loaded = () => true;
    isStyleLoaded = () => true;
    getSource = (id: string) => sources.get(id);
    addSource(id: string, { data }: { data: typeof shown }) {
      sources.set(id, { setData: show });
      show(data);
    }
    addLayer() {}
    on(event: string, handler: () => void) {
      if (event === "moveend") moved.add(handler);
    }
    off(_event: string, handler: () => void) {
      moved.delete(handler);
    }
    getBounds = () => ({
      getSouthWest: () => ({ lng: shown.area[0], lat: shown.area[1] }),
      getNorthEast: () => ({ lng: shown.area[2], lat: shown.area[3] }),
    });
    remove() {}
  }
  const moveTo = (next: BBox) => {
    shown.area = next;
    for (const handler of moved) handler();
  };
  return { Map: MovableMap, shown, moveTo };
}

/** Holds back the rows of the source. Each question for rows keeps its area and its signal. */
function holdRows(source: HonuaSource<any>) {
  const asked: { readonly bbox?: BBox; readonly signal?: AbortSignal; readonly answer: () => void }[] = [];
  const query = source.query.bind(source);
  vi.spyOn(source, "query").mockImplementation(async (request, options?: HonuaRequestOptions) => {
    const reply = Promise.withResolvers<void>();
    const signal = options?.signal;
    signal?.addEventListener("abort", () => reply.reject(signal.reason));
    asked.push({ bbox: request?.bbox, signal, answer: reply.resolve });
    await reply.promise;
    return query(request);
  });
  return asked;
}

const mountSlowly = (load: "viewport" | "page") => {
  const { client, source } = openPointLayer(LARGE);
  const library = createMapLibrary(FIRST);
  const asked = holdRows(source);
  const mounting = client.mount({} as HTMLElement, { source, maplibre: library, center: [0, 0], load });
  return { library, asked, mounting };
};

it("stops reading the first area when the map moves on before its rows arrived", async () => {
  const { library, asked, mounting } = mountSlowly("viewport");
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  library.moveTo(SECOND);
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  expect(asked.map(({ bbox, signal }) => [bbox, signal?.aborted])).toEqual([
    [FIRST, true],
    [SECOND, false],
  ]);
  asked[1].answer();
  const map = await mounting;
  expect(library.shown.features.length).toBeGreaterThan(0);
  library.moveTo(THIRD);
  await vi.waitFor(() => expect(asked).toHaveLength(3));
  library.moveTo(SECOND);
  await vi.waitFor(() => expect(asked).toHaveLength(4));
  expect(asked[2].signal?.aborted).toBe(true);
  await map.dispose();
  expect(asked[3].signal?.aborted).toBe(true);
});

it("does not ask again when the map moves during the load of a page", async () => {
  const { library, asked, mounting } = mountSlowly("page");
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  library.moveTo(SECOND);
  await new Promise((done) => setTimeout(done, 300));
  expect(asked).toHaveLength(1);
  asked[0].answer();
  await (await mounting).dispose();
});

it("does not replace the features of the app when the map moves", async () => {
  const { library, asked, mounting } = mountSlowly("viewport");
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  asked[0].answer();
  const map = await mounting;
  map.setFeatures([]);
  library.moveTo(SECOND);
  await new Promise((done) => setTimeout(done, 300));
  expect(asked).toHaveLength(1);
  await map.dispose();
});
