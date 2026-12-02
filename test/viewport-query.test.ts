import { afterEach, expect, it, vi } from "vitest";
import type { Query, Result, Source } from "../src/contract/types.js";
import { type DataToMapLibreMap, mountSource } from "../src/map/data-to-map-bridge.js";
import type { AdapterGeoJsonFeatureCollection } from "../src/map/geoservices-geometry-geojson.js";
import { type ViewportQueryMap, bindViewportQuery, readViewportBbox } from "../src/map/viewport-query.js";
import { explainQuery } from "../src/query-planner/planner.js";
import { maplibreRenderer } from "../src/runtime/maplibre-renderer.js";

interface FakeMapState {
  bounds: [number, number, number, number];
  zoom: number;
  listeners: Map<string, Set<() => void>>;
  sources: Map<
    string,
    { data: AdapterGeoJsonFeatureCollection; setData: (data: AdapterGeoJsonFeatureCollection) => void }
  >;
  layers: Map<string, Record<string, unknown>>;
}

function registerFakeSource(state: FakeMapState, id: string, initial?: AdapterGeoJsonFeatureCollection) {
  const setData = vi.fn((data: AdapterGeoJsonFeatureCollection) => {
    const entry = state.sources.get(id);
    if (entry) entry.data = data;
  });
  state.sources.set(id, { data: initial ?? { type: "FeatureCollection", features: [] }, setData });
  return setData;
}

function createFakeMap(initialBounds: [number, number, number, number] = [-158, 21, -157, 22]) {
  const state: FakeMapState = {
    bounds: initialBounds,
    zoom: 12,
    listeners: new Map(),
    sources: new Map(),
    layers: new Map(),
  };
  const setData = registerFakeSource(state, "parcels");
  const map: ViewportQueryMap & DataToMapLibreMap = {
    getBounds: () => ({
      getWest: () => state.bounds[0],
      getSouth: () => state.bounds[1],
      getEast: () => state.bounds[2],
      getNorth: () => state.bounds[3],
    }),
    getZoom: () => state.zoom,
    getSource: (id: string) => state.sources.get(id),
    addSource: (id: string, spec: Record<string, unknown>) => {
      registerFakeSource(state, id, spec.data as AdapterGeoJsonFeatureCollection | undefined);
    },
    removeSource: (id: string) => state.sources.delete(id),
    getLayer: (id: string) => state.layers.get(id),
    addLayer: (layer: Record<string, unknown>) => state.layers.set(String(layer.id), layer),
    removeLayer: (id: string) => state.layers.delete(id),
    on(event: string, listener: string | ((...args: unknown[]) => void)) {
      if (typeof listener !== "function") return;
      const bucket = state.listeners.get(event) ?? new Set();
      bucket.add(listener as () => void);
      state.listeners.set(event, bucket);
    },
    off(event: string, listener: string | ((...args: unknown[]) => void)) {
      if (typeof listener === "function") state.listeners.get(event)?.delete(listener as () => void);
    },
  };
  const emitMoveEnd = () => {
    for (const listener of [...(state.listeners.get("moveend") ?? [])]) listener();
  };
  return { map, state, setData, emitMoveEnd };
}

function createFakeSource(queryImpl: (query?: Query) => Promise<Result>): Source {
  const query = vi.fn(queryImpl);
  return {
    descriptor: {
      id: "parcels",
      protocol: "geoservices-feature-service",
      locator: { url: "https://api.example/rest/services/parcels/FeatureServer/0", serviceId: "parcels", layerId: 0 },
      capabilities: ["query", "filter", "pagination"],
      schema: {
        primaryKey: "id",
        fields: [
          { name: "id", type: "integer", nullable: false },
          { name: "name", type: "string", nullable: true },
          { name: "status", type: "string", nullable: true },
        ],
      },
    },
    capabilities: new Set(["query", "filter", "pagination"]),
    query,
    queryAll: query,
    queryAggregate: vi.fn(),
    queryExtent: vi.fn(),
    queryObjectIds: vi.fn(),
    queryRelated: vi.fn(),
    applyEdits: vi.fn(),
    stream: vi.fn(),
    protocol: vi.fn(),
  } as unknown as Source;
}

function pointResult(id: number, x: number, y: number): Result {
  return {
    features: [{ attributes: { id, name: `p-${id}` }, geometry: { x, y } }],
    exceededTransferLimit: false,
    totalCount: 1,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

it("readViewportBbox clamps padded viewport bbox and normalizes wrapped longitudes", () => {
  expect(readViewportBbox(createFakeMap([-179, -89, 179, 89]).map, 0.25)).toEqual([-180, -90, 180, 90]);
  expect(readViewportBbox(createFakeMap([190, 0, 200, 10]).map, 0)).toEqual([-170, 0, -160, 10]);
  expect(readViewportBbox(createFakeMap([-550, 5, -540, 15]).map, 0)).toEqual([170, 5, 180, 15]);
  expect(readViewportBbox(createFakeMap([170, 10, 190, 20]).map, 0)).toEqual([-180, 10, 180, 20]);
});

it("bindViewportQuery debounces moveend bursts into one EPSG:4326 spatialFilter query", async () => {
  vi.useFakeTimers();
  const { map, setData, emitMoveEnd } = createFakeMap([-122.5, 37.7, -122.3, 37.8]);
  const onUpdate = vi.fn();
  const source = createFakeSource(async () => pointResult(1, -122.4, 37.75));
  const handle = bindViewportQuery(map, source, { sourceId: "parcels", debounceMs: 100, onUpdate });

  emitMoveEnd();
  emitMoveEnd();
  emitMoveEnd();
  await vi.advanceTimersByTimeAsync(99);
  expect(source.query).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(1);
  expect(source.query).toHaveBeenCalledTimes(1);
  expect(source.query).toHaveBeenCalledWith(
    expect.objectContaining({
      includeGeometry: true,
      crs: 4326,
      spatialFilter: expect.objectContaining({
        geometry: expect.objectContaining({ xmin: -122.5, ymin: 37.7, xmax: -122.3, ymax: 37.8 }),
      }),
    }),
  );
  expect(setData).toHaveBeenCalledTimes(1);
  expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ sourceId: "parcels", featureCount: 1 }));
  handle.dispose();
});

it("bindViewportQuery cancels superseded in-flight queries and ignores stale responses", async () => {
  const { map, state, setData } = createFakeMap([-10, 10, -9, 11]);
  const signals: AbortSignal[] = [];
  let resolveFirst!: (value: Result) => void;
  const source = createFakeSource((query) => {
    if (query?.signal) signals.push(query.signal);
    if (signals.length === 1) {
      return new Promise<Result>((resolve) => {
        resolveFirst = resolve;
      });
    }
    return Promise.resolve(pointResult(2, 1, 2));
  });
  const handle = bindViewportQuery(map, source, { sourceId: "parcels", debounceMs: 0 });

  const first = handle.refresh();
  state.bounds = [0, 0, 2, 3];
  await handle.refresh();
  resolveFirst(pointResult(1, -9.5, 10.5));
  await first;

  expect(signals[0]?.aborted).toBe(true);
  expect(setData).toHaveBeenCalledTimes(1);
  expect(state.sources.get("parcels")?.data.features[0]?.properties).toMatchObject({ id: 2 });
  handle.dispose();
});

it("bindViewportQuery preserves existing GeoJSON on query error and reports to onError", async () => {
  const { map, state, setData } = createFakeMap();
  const initial: AdapterGeoJsonFeatureCollection = {
    type: "FeatureCollection",
    features: [
      { type: "Feature", id: 9, properties: { id: 9 }, geometry: { type: "Point", coordinates: [-157.5, 21.5] } },
    ],
  };
  state.sources.get("parcels")!.data = initial;
  const onError = vi.fn();
  const source = createFakeSource(async () => {
    throw new Error("network down");
  });

  using handle = bindViewportQuery(map, source, { sourceId: "parcels", onError });
  await handle.refresh();

  expect(onError).toHaveBeenCalledTimes(1);
  expect(setData).not.toHaveBeenCalled();
  expect(state.sources.get("parcels")?.data).toBe(initial);
});

it("bindViewportQuery respects zoom bounds, pause/resume, and Symbol.dispose teardown", async () => {
  const { map, state, emitMoveEnd } = createFakeMap();
  const source = createFakeSource(async () => pointResult(3, -157.5, 21.5));
  const handle = bindViewportQuery(map, source, { sourceId: "parcels", debounceMs: 0, minZoom: 10, maxZoom: 15 });

  state.zoom = 8;
  await handle.refresh();
  expect(source.query).not.toHaveBeenCalled();

  state.zoom = 12;
  handle.pause();
  expect(handle.state).toBe("paused");
  emitMoveEnd();
  expect(source.query).not.toHaveBeenCalled();

  handle.resume();
  await handle.refresh();
  expect(source.query).toHaveBeenCalledTimes(1);

  handle[Symbol.dispose]();
  expect(handle.state).toBe("disposed");
  expect(state.listeners.get("moveend")?.size ?? 0).toBe(0);
});

it("bindViewportQuery integrates with mountSource() and disposes cleanly on mounted.dispose()", async () => {
  const { map, state, emitMoveEnd } = createFakeMap([-158, 21, -157, 22]);
  const source = createFakeSource(async () => pointResult(5, -157.5, 21.5));
  const mounted = await mountSource(map, source, {
    sourceId: "live-parcels",
    strategy: "geojson",
    viewportQuery: { debounceMs: 0 },
  });

  expect(mounted.viewportQuery?.state).toBe("active");
  emitMoveEnd();
  await Promise.resolve();
  expect(source.query).toHaveBeenCalledTimes(2);

  mounted.dispose();
  expect(mounted.viewportQuery?.state).toBe("disposed");
  expect(state.listeners.get("moveend")?.size ?? 0).toBe(0);
});

it("maplibreRenderer preserves accepted plan filters on viewportQuery refreshes", async () => {
  const { map, emitMoveEnd } = createFakeMap([-158, 21, -157, 22]);
  const host = { ...map, once: (_event: string, fn: () => void) => fn(), triggerRepaint: () => undefined };
  const source = createFakeSource(async () => pointResult(7, -157.5, 21.5));
  const plan = explainQuery({
    descriptor: source.descriptor,
    query: {
      where: "status = 'open'",
      fields: ["id", "name"],
      pagination: { limit: 25, offset: 50 },
      includeGeometry: true,
      crs: 4326,
    },
  });
  const session = await maplibreRenderer({}).mount(host as never, {
    source,
    ownership: "borrowed",
    queryPlan: plan,
    queryIntent: "explicit",
    rendererOptions: { sourceId: "live-parcels", viewportQuery: { debounceMs: 0 } },
    execution: {},
    signal: new AbortController().signal,
    planQuery: async () => plan,
  });
  emitMoveEnd();
  await Promise.resolve();
  expect(source.query).toHaveBeenLastCalledWith(
    expect.objectContaining({ where: "status = 'open'", fields: ["id", "name"], pagination: { limit: 25 } }),
  );
  const lastCall = vi.mocked(source.query).mock.calls.at(-1)?.[0];
  expect(lastCall?.pagination).toEqual({ limit: 25 });
  await session.dispose();
});
